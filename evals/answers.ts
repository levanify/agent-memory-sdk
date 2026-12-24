/**
 * Does a model answer better with what memory gives it? LongMemEval-S again, but now a small model reads
 * what recall returns, as an agent would see it (4,000 tokens at most), and another call grades the answer.
 *
 *   npx tsx evals/answers.ts <longmemeval_s_cleaned.json> --recall found.jsonl [--n 120] [--db postgres://...]
 *   npx tsx evals/answers.ts <longmemeval_s_cleaned.json> --answer found.jsonl [--model haiku]
 *   npx tsx evals/answers.ts <longmemeval_s_cleaned.json> --grade found.jsonl [--judge sonnet]
 *
 * The first step calls no model, and also says how often all the evidence is in the text that comes back.
 * Each step saves its result, so several versions can be answered and graded alike. The last two run
 * `claude -p`. The names `none` and `all` stand for no memory, and for the right conversations in full.
 * Questions come from the half that was never used for tuning, unless --tuning asks for the other.
 */
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { Service } from '../src/core/service.js';
import { heldOn, heldOut, holdsEvidence, load, order, turnsOf, type Question } from './data.js';

interface Answer { id: string; answer: string }
const { values: o, positionals } = parseArgs({ allowPositionals: true, options: { recall: { type: 'string' }, answer: { type: 'string' }, grade: { type: 'string' }, n: { type: 'string', default: '120' }, db: { type: 'string', default: 'memory:' }, model: { type: 'string', default: 'haiku' }, judge: { type: 'string', default: 'sonnet' }, at: { type: 'string', default: '6' }, tuning: { type: 'boolean', default: false }, budget: { type: 'string', default: '4000' } } });
const questions = load(positionals[0]!).filter((q) => heldOut(q) !== o.tuning).sort((a, b) => (order(a) < order(b) ? -1 : 1)).slice(0, Number(o.n));
const eachOf = async <T>(items: T[], at: number, work: (x: T) => Promise<void>) => {
  const queue = [...items];
  await Promise.all(Array.from({ length: at }, async () => { for (let x = queue.shift(); x; x = queue.shift()) await work(x); }));
};

if (o.recall) {
  const service = await Service.open({ database: o.db });
  const lines: string[] = [];
  let complete = 0;
  await eachOf(questions, o.db === 'memory:' ? 1 : Number(o.at), async (q) => {
    const { userId, ownerKey } = await service.accounts.createUser({ name: q.question_id });
    const memory = service.memory((await service.accounts.principal(ownerKey))!);
    const turns = turnsOf(q);
    for (let i = 0; i < turns.length; i += 100) await memory.ingest(turns.slice(i, i + 100), { platform: 'chat' });
    const { text } = await memory.recall({ query: q.question, budget: Number(o.budget) });
    lines.push(JSON.stringify({ id: q.question_id, text }));
    if (holdsEvidence(q, text)) complete++;
    await service.accounts.deleteUser(userId);
  });
  writeFileSync(o.recall, lines.join('\n'));
  console.log(`${lines.length} questions, ${Math.round(lines.reduce((sum, l) => sum + JSON.parse(l).text.length / 4, 0) / lines.length)} tokens on average, all the evidence in view for ${(100 * complete / lines.length).toFixed(1)} %`);
  await service.close();
}

if (o.answer) {
  const found = new Map<string, string>(['none', 'all'].includes(o.answer) ? [] : readFileSync(o.answer, 'utf8').split('\n').map((l) => JSON.parse(l)).map((x) => [x.id, x.text]));
  const memoryOf = (q: Question): string => {
    if (o.answer === 'none') return '';
    if (o.answer !== 'all') return found.get(q.question_id)!;
    return q.answer_session_ids.map((id) => q.haystack_session_ids.indexOf(id)).map((i) => `Conversation on ${heldOn(q, i).toDateString()}:\n${q.haystack_sessions[i]!.map((m) => `${m.role}: ${m.content}`).join('\n')}`).join('\n\n');
  };
  const answers: Answer[] = [];
  await eachOf(questions, Number(o.at), async (q) => {
    const memory = memoryOf(q);
    const answer = await ask(o.model, `Today is ${new Date().toDateString()}. You are a personal assistant talking to one user.${memory ? ` This is what you know from earlier conversations with them:\n\n${memory}\n\n` : ' '}Answer the user's question from what you know. Work out dates and sums step by step if needed, then end with a short answer. If what you know does not hold the answer, say so.\n\nQuestion: ${q.question}`);
    answers.push({ id: q.question_id, answer });
  });
  writeFileSync(`${o.answer}.answers.json`, JSON.stringify(answers, null, 1));
}

if (o.grade) {
  const byId = new Map(questions.map((q) => [q.question_id, q]));
  const right = new Map<string, boolean[]>();
  const graded: object[] = [];
  await eachOf(JSON.parse(readFileSync(`${o.grade}.answers.json`, 'utf8')) as Answer[], Number(o.at), async ({ id, answer }) => {
    const q = byId.get(id)!;
    // Asked for one word only, a small model gives a different verdict on the same answer each time.
    const verdict = await ask(o.judge, `${q.question_type === 'single-session-preference'
      ? 'You get a question, a description of what a good personal answer takes into account, and an answer. The answer is right if it uses the personal information about the user that the description is about. It need not cover every point.'
      : `You get a question, the correct answer and an answer to grade. The answer is right if what it settles on means the same as the correct answer. Other wording, extra detail and caution are fine. An answer with only part of what was asked is wrong, and so is one that does not commit.${q.question_type === 'temporal-reasoning' ? ' Being off by one in a number of days, weeks or months is fine.' : ''}${q.question_type === 'knowledge-update' ? ' Naming an older value too is fine if the current one is given as the current one.' : ''}`}\n\nQuestion: ${q.question}\n\nCorrect: ${q.answer}\n\nTo grade: ${answer}\n\nExplain in one sentence. Then end with a line that says only RIGHT or WRONG.`);
    const ok = /\bRIGHT\W*$/.test(verdict);
    if (!ok && !/\bWRONG\W*$/.test(verdict)) throw new Error(`No verdict in: ${verdict}`);
    for (const g of ['all questions', q.question_type]) (right.get(g) ?? right.set(g, []).get(g)!).push(ok);
    graded.push({ id, type: q.question_type, ok, question: q.question, correct: q.answer, answer, verdict });
  });
  writeFileSync(`${o.grade}.graded.json`, JSON.stringify(graded, null, 1));
  for (const [g, xs] of [...right].sort((a, b) => b[1].length - a[1].length)) console.log(`${g.padEnd(28)} ${String(xs.length).padStart(4)}  ${(100 * xs.filter(Boolean).length / xs.length).toFixed(1).padStart(5)} %`);
}

function ask(model: string, prompt: string, tries = 3): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const child = spawn('claude', ['-p', '--model', model, '--no-session-persistence', '--strict-mcp-config', '--setting-sources', '', '--tools', ''], { env: { ...process.env, AGENT_MEMORY_DISABLE: '1' }, stdio: ['pipe', 'pipe', 'pipe'], timeout: 180_000 });
    let out = '';
    child.stdout.setEncoding('utf8').on('data', (d) => { out += d; });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 && out.trim() ? resolve(out.trim()) : reject(new Error(`claude ended with ${code}: ${out.slice(0, 200)}`))));
    child.stdin.end(prompt);
  }).catch((e) => { if (tries > 1) return ask(model, prompt, tries - 1); throw e; });
}
