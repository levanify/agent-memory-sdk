/**
 * Finding things by words (BM25, in plain Postgres), by meaning (vectors) and by date. Facts and turns
 * compete in one ranking. Every candidate gets one score: the share of the question's words it holds,
 * rare words counting more, plus how alike the two are in meaning. Both parts have a fixed scale, so
 * the same score also tells whether a match is good enough to mention unasked.
 *
 * There is no vector index on purpose. One user has thousands of rows, not billions, and an exact
 * scan of those takes milliseconds; a shared approximate index quietly loses results for small users.
 */
import { TRUST, trustName, type RecallItem, type RecallQuery as RecallSchema } from '../types.js';
import type { z } from 'zod';
import type { Sql } from './db.js';
import { EVENT_COLUMNS, visible, wordPrefix, type EventRow } from './engine.js';
import { floorOf } from './meaning.js';
import type { Embedder } from './models.js';
import { day, estimateTokens, oneLine, snippet, words } from './text.js';
import { days } from './when.js';

/** A word in more rows than this says little; it scores, but never selects. */
const COMMON = 4000;
const MAX_ASKED = 120;
const MAX_WORDS = 48;
const CANDIDATES = 2000;
/** How many rows are considered for their meaning alone, or for their date alone. */
const NEAREST = 100;
const K1 = 1.2;
const B = 0.75;
/** What similarity of meaning counts for, next to a full match of the words. */
const MEANING = 0.75;
/** Added when a record is from the days the question names. */
const ON_THE_DAY = 0.2;
/** With only a few records nothing looks rare, so rarity is judged as if there were at least this many. */
const ENOUGH = 1000;
/** How much of a turn is shown: the best two at length, as they usually hold the answer, and more of the others instead. */
const FIRST_CHARS = 1000;
const REST_CHARS = 500;
/** What the agent's side of a turn gets at least, when it has that much to say. */
const AGENT_SHARE = 0.2;
/** Outside content may fill at most this share of an answer, however well it matches. */
const EXTERNAL_SHARE = 1 / 3;
/** The match a record needs before it is offered unasked, with and without a vector for the question. See evals/README.md. */
const CLEAR = 0.7;
const CLEAR_BY_WORDS = 0.35;
/** When more records than this match clearly, it is routine work and none of them is news. */
const ROUTINE = 20;

type Query = z.output<typeof RecallSchema>;
interface Args {
  query: Query; userId: string; view: { spaces: string[] | null; muted: string[] };
  embedder: Embedder; run<T>(work: (sql: Sql) => Promise<T>): Promise<T>;
}
interface Candidate {
  id: string; kind: 'fact' | 'event'; at: Date; project: string | null; trust: number; length: number;
  words: string[] | null; counts: number[] | null; similarity: number | null;
}

export async function search({ query: q, userId, view, embedder, run }: Args): Promise<RecallItem[]> {
  const prefix = wordPrefix(userId);
  const all = words(q.query, 4000);
  // A long prompt says what it is about at its start and asks at its end.
  const asked = all.length > MAX_ASKED ? [...all.slice(0, MAX_ASKED * 2 / 3), ...all.slice(-MAX_ASKED / 3)] : all;
  // Outside the transaction: a slow embedding server must not hold a database connection.
  const [vector, floor] = await Promise.all([embedder.embed([q.query.slice(0, 6000)]).then((v) => v[0] ?? null), floorOf(embedder)]).catch(() => [null, 0] as const);
  const when = days(q.query);
  if (!asked.length && !vector && !when) return [];

  return run(async (sql) => {
    const size = await sizes(userId, view, async () => (await sql.query<Size>(
      `select e.n + f.n as n, e.len as events, f.len as facts from
        (select count(*)::int as n, coalesce(avg(length), 1)::float as len from events t where user_id = $1 and ${visible('t', 2, 3)}) e,
        (select count(*)::int as n, coalesce(avg(length), 1)::float as len from facts t where user_id = $1 and status = 'active' and ${visible('t', 2, 3)}) f`, [userId, view.spaces, view.muted])).rows[0]!);
    if (!size.n) return [];

    // How many rows hold each word. Rare words carry the meaning; "the usual words" select nothing.
    const frequency = new Map<string, number>();
    if (asked.length) {
      const keyed = asked.map((w) => `${prefix}:${w}`);
      for (const table of ['events', 'facts']) {
        for (const r of (await sql.query<{ word: string; n: number }>(`select word, n from ${table}_frequency($1::text[], ${COMMON}, $2::text[], $3::text[])`, [keyed, view.spaces, view.muted])).rows) {
          const w = r.word.slice(prefix.length + 1);
          frequency.set(w, (frequency.get(w) ?? 0) + r.n);
        }
      }
    }
    const weightOf = (w: string) => { const n = frequency.get(w) ?? 0; return Math.log(1 + (Math.max(size.n, ENOUGH, n) - n + 0.5) / (n + 0.5)); };
    const known = asked.filter((w) => frequency.get(w)).sort((a, b) => frequency.get(a)! - frequency.get(b)!).slice(0, MAX_WORDS);
    const weight = new Map(known.map((w) => [w, weightOf(w)]));
    /** What a record scores that is full of everything asked, words nobody ever used included. */
    const full = (K1 + 1) * asked.reduce((sum, w) => sum + weightOf(w), 0) || 1;
    return load(choose(await candidates()));

    async function candidates(): Promise<Candidate[]> {
      const quote = (w: string) => `'${prefix}:${w}'`;
      const picking: string[] = [];
      let reach = 0;
      for (const w of known) {
        reach += frequency.get(w)!;
        if (picking.length && reach > CANDIDATES) break;
        picking.push(w);
      }
      // Every word is common: read the rows that hold all of the rarest few, and the newest that hold any.
      const common = picking.length === 1 && frequency.get(picking[0]!)! >= COMMON;
      const terms = (common ? known.slice(0, 4) : picking).map(quote);

      const args: unknown[] = [userId, view.spaces, view.muted, q.session ?? null, known.map((w) => `${prefix}:${w}`)];
      const arg = (x: unknown) => `$${args.push(x)}`;
      const holding = terms.length ? arg(terms.join(common ? ' & ' : ' | ')) : null;
      const recent = common ? arg(terms.join(' | ')) : null;
      const near = vector && { to: arg(`[${vector.join(',')}]`), model: arg(embedder.name) };
      const span = when && { from: arg(when.from), to: arg(when.to) };
      const { rows } = await sql.query<Candidate>(['events', 'facts'].map((table) => {
        const [kind, time, rest] = table === 'events' ? ['event', 'at', '($4::text is null or t.session <> $4)'] : ['fact', 'since', `t.status = 'active'`];
        const mine = `t.user_id = $1 and ${visible('t', 2, 3)} and ${rest}`;
        const found = [
          holding && `select ${table}_matching(${holding}::tsquery, ${CANDIDATES * 2}, $2::text[], $3::text[])`,
          recent && `select ${table}_recent(${recent}::tsquery, ${CANDIDATES}, $2::text[], $3::text[])`,
          near && `(select t.id from ${table} t where ${mine} and t.embedding_model = ${near.model} and t.embedding is not null order by t.embedding <=> ${near.to}::vector limit ${NEAREST})`,
          span && `(select t.id from ${table} t where ${mine} and t.${time} >= ${span.from}::timestamptz and t.${time} < ${span.to}::timestamptz order by t.${time} desc limit ${NEAREST})`,
        ].filter(Boolean);
        return `
          select t.id, '${kind}' as kind, t.${time} as at, t.project, t.trust, t.length, hit.words, hit.counts,
                 ${near ? `case when t.embedding_model = ${near.model} then 1 - (t.embedding <=> ${near.to}::vector) end` : 'null::float'} as similarity
            from ${table} t cross join lateral (
              select array_agg(lexeme) as words, array_agg(cardinality(positions)) as counts from unnest(t.terms) where lexeme = any($5::text[])) hit
           where ${mine} and t.id in (${found.join(' union ') || 'null'})`;
      }).join(' union all '), args);
      return rows;
    }

    function choose(rows: Candidate[]): { c: Candidate; score: number }[] {
      const excluded = new Set(q.exclude);
      const ranked = rows.filter((c) => !excluded.has(c.id)).map((c) => {
        const average = c.kind === 'event' ? size.events : size.facts;
        const byWords = (c.words ?? []).reduce((sum, w, i) => {
          const tf = c.counts![i]!;
          return sum + weight.get(w.slice(prefix.length + 1))! * (tf * (K1 + 1)) / (tf + K1 * (1 - B + B * (c.length / average)));
        }, 0) / full;
        const match = byWords + MEANING * Math.max(0, ((c.similarity ?? 0) - floor) / (1 - floor));
        const age = Math.max(0, Date.now() - c.at.getTime()) / 86_400_000;
        const score = (match + (when && c.at >= when.from && c.at < when.to ? ON_THE_DAY : 0))
          * (0.85 + 0.15 * Math.exp(-age / 180)) * (q.project && c.project === q.project ? 1.15 : 1) * (c.kind === 'fact' ? 1.1 : 1);
        return { c, match, score };
      }).filter(({ match, score }) => (q.mode === 'search' ? score > 0 : match >= (vector ? CLEAR : CLEAR_BY_WORDS))).sort((a, b) => b.score - a.score);

      if (q.mode === 'auto' && ranked.length > ROUTINE) return [];

      const best = ranked[0]?.score ?? 0;
      const chosen: typeof ranked = [];
      let external = 0;
      for (const r of ranked) {
        if (chosen.length >= q.limit || r.score < best * (q.mode === 'auto' ? 0.5 : 0.1)) break;
        if (r.c.trust === TRUST.external && ++external > Math.max(1, Math.floor(q.limit * EXTERNAL_SHARE))) continue;
        chosen.push(r);
      }
      return chosen;
    }

    async function load(chosen: { c: Candidate; score: number }[]): Promise<RecallItem[]> {
      const ids = chosen.map((x) => x.c.id);
      if (!ids.length) return [];
      const events = new Map((await sql.query<EventRow>(`select ${EVENT_COLUMNS} from events e where e.user_id = $1 and e.id = any($2::text[])`, [userId, ids])).rows.map((r) => [r.id, r]));
      const facts = new Map((await sql.query<{ id: string; text: string; space: string; platform: string; was: string | null; was_until: Date | null }>(
        `select f.id, f.text, f.space, f.platform, o.text as was, o.until as was_until from facts f
           left join lateral (select text, until from facts p where p.user_id = f.user_id and p.replaced_by = f.id and ${visible('p', 3, 4)} order by p.until desc limit 1) o on true
          where f.user_id = $1 and f.id = any($2::text[])`, [userId, ids, view.spaces, view.muted])).rows.map((r) => [r.id, r]));
      const out: RecallItem[] = [];
      let left = q.budget;
      for (const { c, score } of chosen) {
        const e = events.get(c.id);
        const f = facts.get(c.id);
        const room = Math.min(out.length < 2 ? FIRST_CHARS : REST_CHARS, left * 4 - 80);
        if (room < 120 && out.length) break;
        const shown = e ? shownTurn(e, weight, Math.max(120, room)) : f!.text + (f!.was ? ` (until ${day(f!.was_until!)}: ${oneLine(f!.was, 200)})` : '');
        left -= estimateTokens(shown) + 20;
        out.push({ id: c.id, type: c.kind, text: shown, at: c.at.toISOString(), platform: (e ?? f)!.platform, project: c.project, space: (e ?? f)!.space, trust: trustName(c.trust), score: Math.round(score * 1e4) / 1e4 });
        if (left <= 0) break;
      }
      return out;
    }
  });
}

interface Size { n: number; events: number; facts: number }
const counted = new Map<string, { size: Size; until: number }>();
/** How much there is only weighs words, so for a long history a count a minute old will do. */
async function sizes(userId: string, view: Args['view'], count: () => Promise<Size>): Promise<Size> {
  const key = JSON.stringify([userId, view.spaces, view.muted]);
  const kept = counted.get(key);
  if (kept && kept.until > Date.now()) return kept.size;
  const size = await count();
  if (counted.size > 5000) counted.clear();
  if (size.n > 5000) counted.set(key, { size, until: Date.now() + 60_000 });
  return size;
}

/** The user's own words come first and nearly whole, because that is where they say what is true of them. */
function shownTurn(e: EventRow, weight: Map<string, number>, room: number): string {
  const user = oneLine(e.user_text);
  const agent = oneLine(e.assistant_text);
  const said = snippet(user, weight, Math.floor(room - Math.min(agent.length, room * AGENT_SHARE)));
  const rest = room - said.length;
  return [said && `User: ${said}`, agent && rest > 60 && `Agent: ${snippet(agent, weight, rest)}`].filter(Boolean).join(' ');
}
