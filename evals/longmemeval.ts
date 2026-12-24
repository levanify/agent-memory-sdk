/**
 * Does search find the conversation that holds the answer? LongMemEval-S (cleaned): 500 questions, each
 * with its own history of about 50 conversations, of which one to six matter.
 *
 *   npx tsx evals/longmemeval.ts <longmemeval_s_cleaned.json> [--every 5] [--at 8] [--db postgres://...] [--rerank <folder for the model>]
 *
 * Every question gets a user of its own, so this also exercises many users in one database. It calls no
 * model and measures retrieval only: the share of questions where the right conversations are among the
 * first k. The baseline is what Postgres does on its own, with the same data and the same question.
 */
import { parseArgs } from 'node:util';
import { crossEncoder } from '../src/core/cross-encoder.js';
import { Service } from '../src/core/service.js';
import { heldOut, load, turnsOf, type Question } from './data.js';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { every: { type: 'string', default: '1' }, at: { type: 'string', default: '8' }, db: { type: 'string', default: 'memory:' }, rerank: { type: 'string' } } });
const questions = load(positionals[0]!).filter((_, i) => i % Number(values.every) === 0);
const KS = [1, 3, 5, 10];

const reranker = values.rerank ? crossEncoder(values.rerank, (m) => console.error(m), 600_000) : undefined;
for (let i = 0; reranker && !reranker.ready; i++) { if (i > 1800) throw new Error('The reranker did not get ready.'); await new Promise((r) => setTimeout(r, 500)); }
let unread = 0;
const service = await Service.open({ database: values.db, reranker: reranker && {
  name: reranker.name, ready: true,
  // A search answered without the reranker would quietly lower the score, so it is counted.
  score: async (q, p) => { const s = await reranker.score(q, p); if (!s) unread++; return s; },
} });
type Tally = { n: number; any: number[]; all: number[] };
const tally = (): Tally => ({ n: 0, any: KS.map(() => 0), all: KS.map(() => 0) });
const ours = new Map<string, Tally>();
const plain = new Map<string, Tally>();
/** What the hooks do before every prompt: `own` asks about this history, `other` and `long` are from someone else's. */
const unasked = { n: 0, right: 0, other: 0, long: 0, tokens: 0 };
const latency: number[] = [];
const tokens: number[] = [];
let events = 0;

async function one(q: Question): Promise<void> {
  const { userId, ownerKey } = await service.accounts.createUser({ name: q.question_id });
  const memory = service.memory((await service.accounts.principal(ownerKey))!);
  const turns = turnsOf(q);
  for (let i = 0; i < turns.length; i += 100) await memory.ingest(turns.slice(i, i + 100) as never, { platform: 'longmemeval' });
  events += turns.length;

  const started = performance.now();
  const found = await memory.recall({ query: q.question, limit: 20, budget: 8000 } as never);
  latency.push(performance.now() - started);
  tokens.push(found.text.length / 4);
  const sessionOf = new Map((await service.db.admin.query<{ id: string; session: string }>('select id, session from events where user_id = $1', [userId])).rows.map((r) => [r.id, r.session]));
  score(ours, q, found.items.map((i) => sessionOf.get(i.id)!));

  const own = await memory.recall({ query: q.question, mode: 'auto', budget: 500 } as never);
  const stranger = questions[(questions.indexOf(q) + 1) % questions.length]!;
  const other = await memory.recall({ query: stranger.question, mode: 'auto', budget: 500 } as never);
  const long = turnsOf(stranger).map((t) => t.user).find((text) => { const n = text.split(/\s+/).length; return n >= 80 && n <= 500; });
  if (long && (await memory.recall({ query: long, mode: 'auto', budget: 500 } as never)).items.length) unasked.long++;
  unasked.n++;
  if (own.items.some((i) => q.answer_session_ids.includes(sessionOf.get(i.id)!))) unasked.right++;
  if (other.items.length) { unasked.other++; unasked.tokens += other.text.length / 4; }

  const base = await service.db.admin.query<{ session: string }>(
    `select session from events, to_tsquery('english', (select string_agg(quote_literal(w), ' | ') from unnest(tsvector_to_array(to_tsvector('english', $2))) w)) query
      where user_id = $1 and to_tsvector('english', user_text || ' ' || assistant_text) @@ query order by ts_rank_cd(to_tsvector('english', user_text || ' ' || assistant_text), query) desc limit 20`, [userId, q.question]);
  score(plain, q, base.rows.map((r) => r.session));
}

function score(into: Map<string, Tally>, q: Question, sessions: string[]): void {
  const ranked = [...new Set(sessions)];
  for (const group of ['all questions', heldOut(q) ? 'never used for tuning' : 'used for tuning', q.question_type]) {
    const t = into.get(group) ?? into.set(group, tally()).get(group)!;
    t.n++;
    KS.forEach((k, i) => {
      const top = new Set(ranked.slice(0, k));
      const hits = q.answer_session_ids.filter((s) => top.has(s)).length;
      if (hits) t.any[i]!++;
      if (hits === q.answer_session_ids.length) t.all[i]!++;
    });
  }
}

const started = Date.now();
const queue = [...questions];
await Promise.all(Array.from({ length: Number(values.at) }, async () => { for (let q = queue.shift(); q; q = queue.shift()) await one(q); }));

const pct = (n: number, of: number) => `${(100 * n / of).toFixed(1)}`.padStart(6);
const quantile = (xs: number[], p: number) => xs.toSorted((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))]!;
console.log(`${questions.length} questions, ${events} turns, ${((Date.now() - started) / 1000).toFixed(0)} s\n`);
console.log(`${'share of questions (%)'.padEnd(34)}  n   ${KS.map((k) => `any@${k}`.padStart(6)).join(' ')}   ${KS.map((k) => `all@${k}`.padStart(6)).join(' ')}`);
for (const [name, table] of [['agent-memory', ours], ['plain Postgres full text', plain]] as const) {
  console.log(`\n${name}`);
  for (const [group, t] of [...table].sort((a, b) => b[1].n - a[1].n)) console.log(`${`  ${group}`.padEnd(32)} ${String(t.n).padStart(3)}   ${t.any.map((x) => pct(x, t.n)).join(' ')}   ${t.all.map((x) => pct(x, t.n)).join(' ')}`);
}
console.log(`\nunasked, as the hooks do before every prompt (at most 500 tokens):
  a question about this history: brought up the right conversation ${pct(unasked.right, unasked.n)} %
  a question about someone else's: spoke up ${pct(unasked.other, unasked.n)} %, ${Math.round(unasked.tokens / Math.max(1, unasked.other))} tokens on average
  a long prompt from someone else's: spoke up ${pct(unasked.long, unasked.n)} %`);
if (reranker) console.log(`\nreranked with ${reranker.name}; searches it did not get to: ${unread}`);
console.log(`\nrecall latency ms: p50 ${quantile(latency, 0.5).toFixed(0)}, p95 ${quantile(latency, 0.95).toFixed(0)}; text returned: median ${Math.round(quantile(tokens, 0.5))} tokens`);
await service.close();
