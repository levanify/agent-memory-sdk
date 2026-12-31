/**
 * Finding things by words (BM25, in plain Postgres), by meaning (vectors) and by date. Facts and turns
 * compete in one ranking. Every candidate gets one score: the share of the question's words it holds,
 * rare words counting more, plus how alike the two are in meaning. Both parts have a fixed scale, so
 * the same score also tells whether a match is good enough to mention unasked.
 *
 * The steps: find candidates, rank them, reread the best with a reranker if there is one, choose, show.
 * No database connection is held while a model works.
 */
import { TRUST, trustName, type RecallItem, type RecallQuery as RecallSchema } from '../types.js';
import { visible, type View } from './access.js';
import { findCandidates, type Asked, type Candidate, type Found } from './candidates.js';
import { Clock, DateTime, Effect, Option } from 'effect';
import { asUser, query } from './db.js';
import type { Embeds, Rereads } from './models.js';
import { MODEL_FAILURES, type ModelFailure } from './problem.js';
import { EVENT_COLUMNS, type EventRow } from './records.js';
import { day, estimateTokens, oneLine, snippet, words } from './text.js';
import { days } from './when.js';

const MAX_ASKED = 120;
const K1 = 1.2;
const B = 0.75;
/** What similarity of meaning counts for, next to a full match of the words. */
const MEANING = 0.75;
/** Added when a record is from the days the question names. */
const ON_THE_DAY = 0.2;
/** How much of a turn is shown: the best two at length, as they usually hold the answer, and longer the more room there is. */
const firstChars = (budget: number): number => Math.min(2500, Math.max(1000, budget * 0.625));
const REST_CHARS = 500;
/** In what room is left, what else the user said in the same conversations: so many of the nearest turns, and so much of each. */
const AROUND = 8;
const AROUND_CHARS = 500;
/** What the agent's side of a turn gets at least, when it has that much to say. */
const AGENT_SHARE = 0.2;
/** Outside content may fill at most this share of an answer, however well it matches. */
const EXTERNAL_SHARE = 1 / 3;
/** The match a record needs before it is offered unasked, with and without a vector for the question. See evals/README.md. */
const CLEAR = 0.7;
const CLEAR_BY_WORDS = 0.35;
/** When more records than this match clearly, it is routine work and none of them is news. */
const ROUTINE = 20;

/** A question waits this long for its vector, then goes by words alone. Hooks have to answer within 2.5 seconds. */
const PATIENCE_MS = 1500;

/** How many of the best a reranker reads, and how many of those may be from one conversation. */
const REREAD = 60;
const REREAD_PER_CONVERSATION = 3;
/** Brings a reranker's scores to about the scale of ours, so that the two can be added. */
const RERANK_SPREAD = 2.5;
/** What it gets to read of a turn. */
const READ_BEFORE = 300;
const READ_USER = 1500;
const READ_AGENT = 700;

type Query = typeof RecallSchema.Type;
/** What a search asks. `floor` is how alike the embedder finds things that have nothing in common. */
export interface Models { readonly embedder: Embeds; readonly floor: Effect.Effect<number, ModelFailure>; readonly reranker: Rereads | null }
interface Args { query: Query; userId: string; view: View; models: Models }
interface Ranked { c: Candidate; /** Of words and meaning alone. */ match: number; score: number }

/** What was found, and the ids of all that is shown in it: with a fact also the one it replaced. */
export interface Shown { items: RecallItem[]; ids: string[] }

const nothing = (): Shown => ({ items: [], ids: [] });
export const search = Effect.fnUntraced(function* ({ query: q, userId, view, models: { embedder, floor: lowest, reranker } }: Args) {
  const run = asUser(userId);
  const { asked, floor } = yield* understand(q, embedder, lowest);
  if (!asked.words.length && !asked.vector && !asked.when) return nothing();

  const found = yield* run(findCandidates(userId, view, asked));
  let ranked = rank(found, asked, floor, q, yield* Clock.currentTimeMillis);
  if (q.mode === 'search' && reranker?.isReady() && ranked.length > 1) ranked = yield* reread(ranked, q.query, reranker, userId, view);
  const chosen = choose(ranked, q);
  return chosen.length ? yield* run(show(userId, view, chosen, found.weight, q)) : nothing();
});

const understand = Effect.fnUntraced(function* (q: Query, embedder: Embeds, lowest: Models['floor']) {
  const all = words(q.query, 4000);
  const [values, floor] = yield* Effect.all([Effect.map(embedder.embed([q.query.slice(0, 6000)]), (v) => v[0] ?? null), lowest], { concurrency: 2 }).pipe(
    // Whatever is wrong with the model, words still find most.
    Effect.timeoutOption(PATIENCE_MS), Effect.catchTag(MODEL_FAILURES, () => Effect.succeedNone), Effect.map(Option.getOrElse(() => [null, 0] as const)));
  return {
    floor,
    asked: {
      // A long prompt says what it is about at its start and asks at its end.
      words: all.length > MAX_ASKED ? [...all.slice(0, MAX_ASKED * 2 / 3), ...all.slice(-MAX_ASKED / 3)] : all,
      vector: values && { values, model: embedder.name }, when: days(q.query, yield* DateTime.nowAsDate), session: q.session ?? null,
    },
  };
});

/** Best first. In `auto` mode only what matches clearly, and nothing when that is a lot. */
function rank({ rows, weight, asked: weightAsked, averageLength }: Found, { vector, when }: Asked, floor: number, q: Query, now: number): Ranked[] {
  const excluded = new Set(q.exclude);
  /** What a record scores that is full of everything asked. */
  const full = (K1 + 1) * weightAsked || 1;
  const ranked = rows.filter((c) => !excluded.has(c.id)).map((c): Ranked => {
    const byWords = c.words.reduce((sum, w, i) => {
      const tf = c.counts[i]!;
      return sum + weight.get(w)! * (tf * (K1 + 1)) / (tf + K1 * (1 - B + B * (c.length / averageLength[c.kind])));
    }, 0) / full;
    const match = byWords + MEANING * Math.max(0, ((c.similarity ?? 0) - floor) / (1 - floor));
    const age = Math.max(0, now - c.at.getTime()) / 86_400_000;
    const score = (match + (when && c.at >= when.from && c.at < when.to ? ON_THE_DAY : 0))
      * (0.85 + 0.15 * Math.exp(-age / 180)) * (q.project && c.project === q.project ? 1.15 : 1) * (c.kind === 'fact' ? 1.1 : 1);
    return { c, match, score };
  }).filter(({ match, score }) => (q.mode === 'search' ? score > 0 : match >= (vector ? CLEAR : CLEAR_BY_WORDS))).sort((a, b) => b.score - a.score);
  return q.mode === 'auto' && ranked.length > ROUTINE ? [] : ranked;
}

/** The best records, in the order a reranker and our own score agree on, then what was not read for the sake of variety. Unchanged if it has no opinion. */
const reread = Effect.fnUntraced(function* (ranked: Ranked[], question: string, reranker: Rereads, userId: string, view: View) {
  const perConversation = new Map<string, number>();
  const best: Ranked[] = [];
  const unread: Ranked[] = [];
  for (const r of ranked) {
    if (best.length >= REREAD) break;
    const { conversation } = r.c;
    if (conversation !== null) {
      const n = perConversation.get(conversation) ?? 0;
      if (n >= REREAD_PER_CONVERSATION) { unread.push(r); continue; }
      perConversation.set(conversation, n + 1);
    }
    best.push(r);
  }
  const texts = yield* asUser(userId)(passages(userId, view, best.map((r) => r.c.id)));
  const readable = best.filter((r) => texts.has(r.c.id));
  const opinions = yield* reranker.score(question, readable.map((r) => texts.get(r.c.id)!));
  if (!opinions) return ranked;
  const reread = readable.map((r, i) => ({ ...r, score: 1 / (1 + Math.exp(-(opinions[i]! / RERANK_SPREAD + r.score))) }));
  // The other turns of a conversation were weaker than those read, so they get a share of the least of these.
  const least = new Map<string, { before: number; after: number }>();
  readable.forEach((r, i) => {
    const { conversation } = r.c;
    if (conversation !== null) least.set(conversation, { before: r.score, after: Math.min(least.get(conversation)?.after ?? 1, reread[i]!.score) });
  });
  const others = unread.flatMap((r) => { const l = least.get(r.c.conversation!); return l ? [{ ...r, score: l.after * r.score / l.before }] : []; });
  const byScore = (a: Ranked, b: Ranked) => b.score - a.score;
  return [...reread.sort(byScore), ...others.sort(byScore)];
});

const LONG_DAY = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric', timeZone: 'UTC' });
/** What a reranker reads of each record: for a turn also its date and what the user said just before, without which "yes, the second one" says nothing. */
const passages = Effect.fnUntraced(function* (userId: string, view: View, ids: string[]) {
  const { rows: turns } = yield* query<{ id: string; at: Date; said: string; answered: string; before: string | null }>(
    `select e.id, e.at, left(e.user_text, ${READ_USER}) as said, left(e.assistant_text, ${READ_AGENT}) as answered, b.said as before
       from events e left join lateral (
         select left(p.user_text, ${READ_BEFORE}) as said from events p
          where p.user_id = e.user_id and p.platform = e.platform and p.session = e.session and (p.at, p.id) < (e.at, e.id) and ${visible('p', 3, 4)}
          order by p.at desc, p.id desc limit 1) b on true
      where e.user_id = $1 and e.id = any($2::text[])`, [userId, ids, view.spaces, view.muted]);
  const { rows: facts } = yield* query<{ id: string; text: string }>('select f.id, f.text from facts f where f.user_id = $1 and f.id = any($2::text[])', [userId, ids]);
  return new Map([
    ...turns.map((t) => [t.id, `Conversation on ${LONG_DAY.format(t.at).replace(',', '')}\n${t.before ? `Before: ${t.before}\n` : ''}User: ${t.said}\nAssistant: ${t.answered}`] as const),
    ...facts.map((f) => [f.id, f.text] as const),
  ]);
});

function choose(ranked: Ranked[], q: Query): Ranked[] {
  const best = ranked[0]?.score ?? 0;
  const mostExternal = Math.max(1, Math.floor(q.limit * EXTERNAL_SHARE));
  const chosen: Ranked[] = [];
  let external = 0;
  for (const r of ranked) {
    if (chosen.length >= q.limit) break;
    if (r.score < best * (q.mode === 'auto' ? 0.5 : 0.1)) continue;
    if (r.c.trust === TRUST.external && ++external > mostExternal) continue;
    chosen.push(r);
  }
  return chosen;
}

/** The chosen records as an agent sees them, as many as fit the budget. One erased since it was found is left out. */
const show = Effect.fnUntraced(function* (userId: string, view: View, chosen: Ranked[], weight: Map<string, number>, q: Query) {
  const found = chosen.map((x) => x.c.id);
  const events = new Map((yield* query<EventRow>(`select ${EVENT_COLUMNS} from events e where e.user_id = $1 and e.id = any($2::text[])`, [userId, found])).rows.map((r) => [r.id, r]));
  const facts = new Map((yield* query<{ id: string; text: string; space: string; platform: string; was_id: string | null; was: string | null; was_until: Date | null }>(
    `select f.id, f.text, f.space, f.platform, o.id as was_id, o.text as was, o.until as was_until from facts f
       left join lateral (select id, text, until from facts p where p.user_id = f.user_id and p.replaced_by = f.id and p.status = 'superseded' and ${visible('p', 3, 4)} order by p.until desc limit 1) o on true
      where f.user_id = $1 and f.id = any($2::text[])`, [userId, found, view.spaces, view.muted])).rows.map((r) => [r.id, r]));
  const out: RecallItem[] = [];
  const ids: string[] = [];
  /** The first item of each conversation. */
  const first = new Map<string, RecallItem>();
  let left = q.budget;
  for (const { c, score } of chosen) {
    const e = events.get(c.id);
    const f = facts.get(c.id);
    const from = e ?? f;
    if (!from) continue;
    const room = Math.min(out.length < 2 ? firstChars(q.budget) : REST_CHARS, left * 4 - 80);
    if (room < 120 && out.length) break;
    const shown = e ? shownTurn(e, weight, Math.max(120, room)) : f!.text + (f!.was ? ` (until ${day(f!.was_until!)}: ${oneLine(f!.was, 200)})` : '');
    left -= estimateTokens(shown) + 20;
    out.push({ id: c.id, type: c.kind, text: shown, at: c.at.toISOString(), platform: from.platform, project: c.project, space: from.space, trust: trustName(c.trust), score: Math.round(score * 1e4) / 1e4 });
    ids.push(c.id, ...(f?.was_id ? [f.was_id] : []));
    if (c.conversation !== null && !first.has(c.conversation)) first.set(c.conversation, out.at(-1)!);
    if (left <= 0) break;
  }
  if (q.mode === 'search' && first.size && left > 0) ids.push(...yield* addAround(userId, view, [...first.values()], [...ids, ...q.exclude], weight, left));
  return { items: out, ids };
});

/**
 * The answer is often spread over a conversation of which only one turn matched. What the user said is short
 * and holds most of it, so it is worth more than whole replies. Best conversation first. Returns the ids used.
 */
const addAround = Effect.fnUntraced(function* (userId: string, view: View, items: RecallItem[], shown: string[], weight: Map<string, number>, tokens: number) {
  const { rows } = yield* query<{ beside: string; id: string; said: string }>(
    `select e.id as beside, n.id, n.user_text as said from events e cross join lateral (
       select p.id, p.at, p.user_text from events p
        where p.user_id = e.user_id and p.platform = e.platform and p.session = e.session and p.user_text <> '' and p.trust > ${TRUST.external} and p.id <> all($5::text[]) and ${visible('p', 3, 4)}
        order by abs(extract(epoch from p.at - e.at)), p.id limit ${AROUND}) n
      where e.user_id = $1 and e.id = any($2::text[]) order by n.at, n.id`, [userId, items.map((i) => i.id), view.spaces, view.muted, shown]);
  const used: string[] = [];
  for (const item of items) {
    const said: string[] = [];
    for (const r of rows) {
      if (r.beside !== item.id) continue;
      const text = snippet(oneLine(r.said), weight, AROUND_CHARS);
      const cost = estimateTokens(text) + (said.length ? 1 : 15);
      if (cost > tokens) return used;
      tokens -= cost;
      said.push(text);
      item.around = said.join(' / ');
      used.push(r.id);
    }
  }
  return used;
});

/** The user's own words come first and nearly whole, because that is where they say what is true of them. */
function shownTurn(e: EventRow, weight: Map<string, number>, room: number): string {
  const user = oneLine(e.user_text);
  const agent = oneLine(e.assistant_text);
  const said = snippet(user, weight, Math.floor(room - Math.min(agent.length, room * AGENT_SHARE)));
  const rest = room - said.length;
  return [said && `User: ${said}`, agent && rest > 60 && `Agent: ${snippet(agent, weight, rest)}`].filter(Boolean).join(' ');
}
