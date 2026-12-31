/**
 * Does search find the conversation that holds the answer? LongMemEval-S (cleaned): 500 questions, each
 * with its own history of about 50 conversations, of which one to six matter.
 *
 *   npx tsx evals/longmemeval.ts <longmemeval_s_cleaned.json> [--every 5] [--at 8] [--db postgres://...] [--rerank <folder for the model>] [--save <results.jsonl>] [--part 1/4]
 *
 * With --save, each finished question adds a line to that file and is skipped the next time, so a run can be
 * stopped and resumed. Several processes with a --part each may share the file; the last one to end sums it up.
 *
 * Every question gets a user of its own, so this also exercises many users in one database. It calls no
 * model and measures retrieval only: the share of questions where the right conversations are among the
 * first k. The baseline is what Postgres does on its own, with the same data and the same question.
 */
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { Effect, Exit, Scope } from 'effect';
import { crossEncoder } from '../src/core/cross-encoder.js';
import { logTo } from '../src/core/problem.js';
import { Service } from '../src/runtime.js';
import { heldOut, load, nobody, turnsOf, type Question } from './data.js';

const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  every: { type: 'string', default: '1' }, at: { type: 'string', default: '8' }, db: { type: 'string', default: 'memory:' }, rerank: { type: 'string' },
  save: { type: 'string' }, part: { type: 'string', default: '1/1' },
} });
const questions = load(positionals[0]!).filter((_, i) => i % Number(values.every) === 0);
const KS = [1, 3, 5, 10];

/** What one question showed. */
interface Result {
  id: string; turns: number;
  /** Conversations, best first: as we find them, and as plain Postgres does. */
  ours: string[]; plain: string[];
  latency: number; tokens: number;
  /** What the hooks do before every prompt: `own` asks about this history; `other` and `long` are from someone else's. */
  own: boolean; other: number | null; long: boolean;
}
const saved = (): Result[] => (values.save && existsSync(values.save) ? readFileSync(values.save, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as Result) : []);
const results = new Map(saved().map((r) => [r.id, r]));

const untilTheEnd = Scope.makeUnsafe();
const reranker = values.rerank ? await Effect.runPromise(crossEncoder({ folder: values.rerank, environment: process.env, patienceMs: 600_000 }).pipe(Scope.provide(untilTheEnd), Effect.provide(logTo((m) => console.error(m))))) : undefined;
for (let i = 0; reranker && !reranker.isReady(); i++) { if (i > 1800) throw new Error('The reranker did not get ready.'); await new Promise((r) => setTimeout(r, 500)); }
const service = await Service.open({ database: values.db, people: nobody, reranker: reranker && {
  name: reranker.name, ready: true,
  score: async (q, p) => {
    const s = await Effect.runPromise(reranker.score(q, p));
    if (!s) throw new Error('The reranker did not answer. Going on without it would quietly lower the score.');
    return s;
  },
} });

async function one(q: Question): Promise<Result> {
  const who = await service.connections.forPerson({ person: q.question_id, organization: null });
  const { userId } = who;
  const memory = service.memory(who);
  const turns = turnsOf(q);
  for (let i = 0; i < turns.length; i += 100) await memory.ingest(turns.slice(i, i + 100), { platform: 'longmemeval' });

  const started = performance.now();
  const found = await memory.recall({ query: q.question, limit: 20, budget: 8000 });
  const latency = performance.now() - started;
  const sessionOf = new Map((await service.db.admin.query<{ id: string; session: string }>('select id, session from events where user_id = $1', [userId])).rows.map((r) => [r.id, r.session]));

  const unasked = (query: string) => memory.recall({ query, mode: 'auto', budget: 500 });
  const own = await unasked(q.question);
  const stranger = questions[(questions.indexOf(q) + 1) % questions.length]!;
  const other = await unasked(stranger.question);
  const long = turnsOf(stranger).map((t) => t.user).find((text) => { const n = text.split(/\s+/).length; return n >= 80 && n <= 500; });

  const base = await service.db.admin.query<{ session: string }>(
    `select session from events, to_tsquery('english', (select string_agg(quote_literal(w), ' | ') from unnest(tsvector_to_array(to_tsvector('english', $2))) w)) query
      where user_id = $1 and to_tsvector('english', user_text || ' ' || assistant_text) @@ query order by ts_rank_cd(to_tsvector('english', user_text || ' ' || assistant_text), query) desc limit 20`, [userId, q.question]);
  return {
    id: q.question_id, turns: turns.length, latency, tokens: found.text.length / 4,
    ours: [...new Set(found.items.map((i) => sessionOf.get(i.id)!))], plain: [...new Set(base.rows.map((r) => r.session))],
    own: own.items.some((i) => q.answer_session_ids.includes(sessionOf.get(i.id)!)),
    other: other.items.length ? other.text.length / 4 : null,
    long: long !== undefined && (await unasked(long)).items.length > 0,
  };
}

const started = Date.now();
const [part, parts] = values.part.split('/').map(Number) as [number, number];
const queue = questions.filter((q, i) => i % parts === part - 1 && !results.has(q.question_id));
await Promise.all(Array.from({ length: Number(values.at) }, async () => {
  for (let q = queue.shift(); q; q = queue.shift()) {
    const r = await one(q);
    results.set(r.id, r);
    if (values.save) appendFileSync(values.save, `${JSON.stringify(r)}\n`);
  }
}));
await service.close();
await Effect.runPromise(Scope.close(untilTheEnd, Exit.void));

for (const r of saved()) results.set(r.id, r);
const done = questions.flatMap((q) => { const r = results.get(q.question_id); return r ? [{ q, r }] : []; });
type Tally = { n: number; any: number[]; all: number[] };
function score(sessions: (r: Result) => string[]): Map<string, Tally> {
  const into = new Map<string, Tally>();
  for (const { q, r } of done) for (const group of ['all questions', heldOut(q) ? 'never used for tuning' : 'used for tuning', q.question_type]) {
    const t = into.get(group) ?? into.set(group, { n: 0, any: KS.map(() => 0), all: KS.map(() => 0) }).get(group)!;
    t.n++;
    KS.forEach((k, i) => {
      const top = new Set(sessions(r).slice(0, k));
      const hits = q.answer_session_ids.filter((s) => top.has(s)).length;
      if (hits) t.any[i]!++;
      if (hits === q.answer_session_ids.length) t.all[i]!++;
    });
  }
  return into;
}

const pct = (n: number, of = done.length) => `${(100 * n / of).toFixed(1)}`.padStart(6);
const quantile = (xs: number[], p: number) => xs.toSorted((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))]!;
console.log(`${done.length} of ${questions.length} questions, ${done.reduce((n, { r }) => n + r.turns, 0)} turns, ${((Date.now() - started) / 1000).toFixed(0)} s in this process${reranker ? `, reranked with ${reranker.name}` : ''}\n`);
console.log(`${'share of questions (%)'.padEnd(34)}  n   ${KS.map((k) => `any@${k}`.padStart(6)).join(' ')}   ${KS.map((k) => `all@${k}`.padStart(6)).join(' ')}`);
for (const [name, table] of [['agent-memory', score((r) => r.ours)], ['plain Postgres full text', score((r) => r.plain)]] as const) {
  console.log(`\n${name}`);
  for (const [group, t] of [...table].sort((a, b) => b[1].n - a[1].n)) console.log(`${`  ${group}`.padEnd(32)} ${String(t.n).padStart(3)}   ${t.any.map((x) => pct(x, t.n)).join(' ')}   ${t.all.map((x) => pct(x, t.n)).join(' ')}`);
}
const spoke = done.flatMap(({ r }) => r.other ?? []);
console.log(`\nunasked, as the hooks do before every prompt (at most 500 tokens):
  a question about this history: brought up the right conversation ${pct(done.filter(({ r }) => r.own).length)} %
  a question about someone else's: spoke up ${pct(spoke.length)} %, ${Math.round(spoke.reduce((a, b) => a + b, 0) / Math.max(1, spoke.length))} tokens on average
  a long prompt from someone else's: spoke up ${pct(done.filter(({ r }) => r.long).length)} %`);
const latency = done.map(({ r }) => r.latency);
console.log(`\nrecall latency ms: p50 ${quantile(latency, 0.5).toFixed(0)}, p95 ${quantile(latency, 0.95).toFixed(0)}; text returned: median ${Math.round(quantile(done.map(({ r }) => r.tokens), 0.5))} tokens`);
