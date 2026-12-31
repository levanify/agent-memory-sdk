/**
 * The records a search looks at, read from the database with everything needed to score them.
 *
 * There is no vector index on purpose. One user has thousands of rows, not billions, and an exact
 * scan of those takes milliseconds; a shared approximate index quietly loses results for small users.
 */
import { visible, wordPrefix, type View } from './access.js';
import { Clock, Effect } from 'effect';
import { query, type Value } from './db.js';
import type { Span } from './when.js';

/** A word in more rows than this says little; it scores, but never selects. */
const COMMON = 4000;
const MAX_WORDS = 48;
const CANDIDATES = 2000;
/** How many rows are considered for their meaning alone, or for their date alone. */
const NEAREST = 100;
/** With only a few records nothing looks rare, so rarity is judged as if there were at least this many. */
const ENOUGH = 1000;

export interface Asked {
  words: string[];
  vector: { values: number[]; model: string } | null;
  when: Span | null;
  /** The calling session, never recalled back to itself. */
  session: string | null;
}
export interface Candidate {
  id: string; kind: 'fact' | 'event'; at: Date; project: string | null; trust: number; length: number;
  /** For a turn, the conversation it is from. */
  conversation: string | null;
  /** The asked words it holds, and how often each. */
  words: string[]; counts: number[];
  similarity: number | null;
}
export interface Found {
  rows: Candidate[];
  /** What each word asked counts for: the rarer, the more. Only words that occur somewhere are in here. */
  weight: Map<string, number>;
  /** The weight of all words asked, those that nobody ever used included. */
  asked: number;
  averageLength: Record<Candidate['kind'], number>;
}

export const findCandidates = Effect.fnUntraced(function* (userId: string, view: View, asked: Asked) {
  const prefix = wordPrefix(userId);
  const size = yield* sizes(userId, view);
  const averageLength = { event: size.events, fact: size.facts };
  if (!size.n) return { rows: [], weight: new Map(), asked: 0, averageLength };

  const frequency = yield* frequencies(asked.words.map((w) => `${prefix}:${w}`), view);
  const often = (w: string) => frequency.get(`${prefix}:${w}`) ?? 0;
  const weightOf = (w: string) => Math.log(1 + (Math.max(size.n, ENOUGH, often(w)) - often(w) + 0.5) / (often(w) + 0.5));
  const known = asked.words.filter((w) => often(w)).sort((a, b) => often(a) - often(b)).slice(0, MAX_WORDS);

  const picking: string[] = [];
  let reach = 0;
  for (const w of known) {
    reach += often(w);
    if (picking.length && reach > CANDIDATES) break;
    picking.push(w);
  }
  // Every word is common: read the rows that hold all of the rarest few, and the newest that hold any.
  const common = picking.length === 1 && often(picking[0]!) >= COMMON;
  const terms = (common ? known.slice(0, 4) : picking).map((w) => `'${prefix}:${w}'`);

  const args: Value[] = [userId, view.spaces, view.muted, asked.session, known.map((w) => `${prefix}:${w}`)];
  const arg = (x: Value) => `$${args.push(x)}`;
  const holding = terms.length ? arg(terms.join(common ? ' & ' : ' | ')) : null;
  const recent = common ? arg(terms.join(' | ')) : null;
  // The server behind a model's name can change, and vectors of another size cannot be compared: that is an error, not a low score.
  const near = asked.vector && { distance: `case when vector_dims(t.embedding) = ${asked.vector.values.length} then t.embedding <=> ${arg(`[${asked.vector.values.join(',')}]`)}::vector end`, model: arg(asked.vector.model) };
  const span = asked.when && { from: arg(asked.when.from), to: arg(asked.when.to) };
  const part = (table: 'events' | 'facts') => {
    const [kind, time, conversation, rest] = table === 'events'
      ? ['event', 'at', `t.platform || ':' || t.session`, '($4::text is null or t.session <> $4)']
      : ['fact', 'since', 'null', `t.status = 'active'`];
    const mine = `t.user_id = $1 and ${visible('t', 2, 3)} and ${rest}`;
    const found = [
      holding && `select ${table}_matching(${holding}::tsquery, ${CANDIDATES * 2}, $2::text[], $3::text[])`,
      recent && `select ${table}_recent(${recent}::tsquery, ${CANDIDATES}, $2::text[], $3::text[])`,
      near && `(select t.id from ${table} t where ${mine} and t.embedding_model = ${near.model} and t.embedding is not null order by ${near.distance} limit ${NEAREST})`,
      span && `(select t.id from ${table} t where ${mine} and t.${time} >= ${span.from}::timestamptz and t.${time} < ${span.to}::timestamptz order by t.${time} desc limit ${NEAREST})`,
    ].filter(Boolean);
    return `
      select t.id, '${kind}' as kind, t.${time} as at, t.project, t.trust, t.length, ${conversation} as conversation,
             coalesce(hit.words, '{}') as words, coalesce(hit.counts, '{}') as counts,
             ${near ? `case when t.embedding_model = ${near.model} then 1 - (${near.distance}) end` : 'null::float'} as similarity
        from ${table} t cross join lateral (
          select array_agg(substr(lexeme, ${prefix.length + 2})) as words, array_agg(cardinality(positions)) as counts from unnest(t.terms) where lexeme = any($5::text[])) hit
       where ${mine} and t.id in (${found.join(' union ') || 'null'})`;
  };
  const { rows } = yield* query<Candidate>(`${part('events')} union all ${part('facts')}`, args);
  return { rows, weight: new Map(known.map((w) => [w, weightOf(w)])), asked: asked.words.reduce((sum, w) => sum + weightOf(w), 0), averageLength };
});

/** How many rows hold each word. Rare words carry the meaning; "the usual words" select nothing. */
const frequencies = Effect.fnUntraced(function* (keys: string[], view: View) {
  const out = new Map<string, number>();
  if (!keys.length) return out;
  for (const table of ['events', 'facts']) {
    const { rows } = yield* query<{ word: string; n: number }>(`select word, n from ${table}_frequency($1::text[], ${COMMON}, $2::text[], $3::text[])`, [keys, view.spaces, view.muted]);
    for (const r of rows) out.set(r.word, (out.get(r.word) ?? 0) + r.n);
  }
  return out;
});

interface Size { n: number; events: number; facts: number }
const KEEP_SIZES_FROM = 5000;
const KEPT_SIZES = 5000;
const counted = new Map<string, { size: Size; until: number }>();
/** How much there is only weighs words, so for a long history a count a minute old will do. */
const sizes = Effect.fnUntraced(function* (userId: string, view: View) {
  const key = JSON.stringify([userId, view.spaces, view.muted]);
  const now = yield* Clock.currentTimeMillis;
  const kept = counted.get(key);
  if (kept && kept.until > now) return kept.size;
  const size = (yield* query<Size>(
    `select e.n + f.n as n, e.len as events, f.len as facts from
      (select count(*)::int as n, coalesce(avg(length), 1)::float as len from events t where user_id = $1 and ${visible('t', 2, 3)}) e,
      (select count(*)::int as n, coalesce(avg(length), 1)::float as len from facts t where user_id = $1 and status = 'active' and ${visible('t', 2, 3)}) f`, [userId, view.spaces, view.muted])).rows[0]!;
  if (counted.size > KEPT_SIZES) counted.clear();
  if (size.n > KEEP_SIZES_FROM) counted.set(key, { size, until: now + 60_000 });
  return size;
});
