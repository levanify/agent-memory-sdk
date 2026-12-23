/**
 * Does search find the conversation that holds the answer? LongMemEval-S (cleaned): 500 questions, each
 * with its own history of about 50 conversations, of which one to six matter.
 *
 *   npx tsx evals/longmemeval.ts <longmemeval_s_cleaned.json> [--every 5] [--at 8] [--db postgres://...]
 *
 * Every question gets a user of its own, so this also exercises many users in one database. It calls no
 * model and measures retrieval only: the share of questions where the right conversations are among the
 * first k. The baseline is what Postgres does on its own, with the same data and the same question.
 */
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { Service } from '../src/core/service.js';

interface Question {
  question_id: string; question_type: string; question: string; answer: string; question_date: string;
  answer_session_ids: string[]; haystack_session_ids: string[]; haystack_dates: string[];
  haystack_sessions: { role: 'user' | 'assistant'; content: string }[][];
}

const { values, positionals } = parseArgs({ allowPositionals: true, options: { every: { type: 'string', default: '1' }, at: { type: 'string', default: '8' }, db: { type: 'string', default: 'memory:' } } });
const all = (JSON.parse(readFileSync(positionals[0]!, 'utf8')) as Question[]).filter((q) => !q.question_id.endsWith('_abs'));
const questions = all.filter((_, i) => i % Number(values.every) === 0);
const KS = [1, 3, 5, 10];

const service = await Service.open({ database: values.db });
type Tally = { n: number; any: number[]; all: number[] };
const tally = (): Tally => ({ n: 0, any: KS.map(() => 0), all: KS.map(() => 0) });
const ours = new Map<string, Tally>();
const plain = new Map<string, Tally>();
/** What the hooks do before every prompt: `own` asks about this history, `other` is a question about someone else's. */
const unasked = { n: 0, spoke: 0, right: 0, falseAlarms: 0, tokens: 0 };
const latency: number[] = [];
const tokens: number[] = [];
let events = 0;

const time = (s: string) => new Date(`${s.replace(/ \(\w+\)/, '').replaceAll('/', '-').replace(' ', 'T')}:00Z`).getTime();

async function one(q: Question): Promise<void> {
  const { userId, ownerKey } = await service.accounts.createUser({ name: q.question_id });
  const memory = service.memory((await service.accounts.principal(ownerKey))!);
  const turns = q.haystack_sessions.flatMap((session, i) => {
    const out: { session: string; turn: string; user: string; assistant: string; at: string }[] = [];
    session.forEach((m) => {
      const last = out.at(-1);
      if (m.role === 'user' || !last) out.push({ session: q.haystack_session_ids[i]!, turn: String(out.length), user: m.role === 'user' ? m.content : '', assistant: m.role === 'user' ? '' : m.content, at: new Date(time(q.haystack_dates[i]!) + out.length * 60_000).toISOString() });
      else last.assistant += (last.assistant ? '\n' : '') + m.content;
    });
    return out;
  }).filter((t) => t.user || t.assistant);
  for (let i = 0; i < turns.length; i += 100) await memory.ingest(turns.slice(i, i + 100) as never, { platform: 'longmemeval' });
  events += turns.length;

  const started = performance.now();
  const found = await memory.recall({ query: q.question, limit: 20, budget: 8000 } as never);
  latency.push(performance.now() - started);
  tokens.push(found.text.length / 4);
  const sessionOf = new Map((await service.db.admin.query<{ id: string; session: string }>('select id, session from events where user_id = $1', [userId])).rows.map((r) => [r.id, r.session]));
  score(ours, q, found.items.map((i) => sessionOf.get(i.id)!));

  const own = await memory.recall({ query: q.question, mode: 'auto', budget: 500 } as never);
  const other = await memory.recall({ query: questions[(questions.indexOf(q) + 1) % questions.length]!.question, mode: 'auto', budget: 500 } as never);
  unasked.n++;
  if (own.items.length) unasked.spoke++;
  if (own.items.some((i) => q.answer_session_ids.includes(sessionOf.get(i.id)!))) unasked.right++;
  if (other.items.length) { unasked.falseAlarms++; unasked.tokens += other.text.length / 4; }

  const base = await service.db.admin.query<{ session: string }>(
    `select session from events, to_tsquery('english', (select string_agg(quote_literal(w), ' | ') from unnest(tsvector_to_array(to_tsvector('english', $2))) w)) query
      where user_id = $1 and to_tsvector('english', user_text || ' ' || assistant_text) @@ query order by ts_rank_cd(to_tsvector('english', user_text || ' ' || assistant_text), query) desc limit 20`, [userId, q.question]);
  score(plain, q, base.rows.map((r) => r.session));
}

function score(into: Map<string, Tally>, q: Question, sessions: string[]): void {
  const ranked = [...new Set(sessions)];
  for (const group of ['all questions', q.question_type]) {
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
  question about this history: spoke up ${pct(unasked.spoke, unasked.n)} %, with the right conversation ${pct(unasked.right, unasked.n)} %
  question about someone else's: spoke up ${pct(unasked.falseAlarms, unasked.n)} %, ${Math.round(unasked.tokens / Math.max(1, unasked.falseAlarms))} tokens on average`);
console.log(`\nrecall latency ms: p50 ${quantile(latency, 0.5).toFixed(0)}, p95 ${quantile(latency, 0.95).toFixed(0)}; text returned: median ${Math.round(quantile(tokens, 0.5))} tokens`);
await service.close();
