/**
 * The process that does the reading for cross-encoder.ts. The runtime works in long stretches during which
 * its process can do nothing else, and may hang or crash; here neither touches the server.
 *
 * It imports nothing else of ours, so that Node can also run it before it is compiled.
 */
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { Tokenizer } from '@huggingface/tokenizers';

/** Where everything is, and how to run it. The files have been checked. */
export interface Setup {
  /** The package.json of the installed onnxruntime-node. */
  runtime: string;
  provider: 'webgpu' | 'cpu'; threads: number;
  network: string; tokenizer: string; tokenizerConfig: string; dense: string; norm: string; out: string;
}
/** `until` is a time as Date.now() gives it. */
export interface Task { id: number; question: string; passages: string[]; until: number }
/** Null when it was not done by then. */
export interface Answer { id: number; scores: number[] | null }

/** Question and passage together; what is longer is cut. */
const MAX_TOKENS = 512;
const MAX_QUESTION_TOKENS = 128;
/** Reading passages of like length together wastes little on padding. */
const BATCH = 8;

/** The part of onnxruntime-node that is used here. */
interface Session { run(inputs: Record<string, object>): Promise<Record<string, { data: Float32Array }>> }
interface Runtime {
  InferenceSession: { create(model: string, options: { executionProviders: string[]; intraOpNumThreads: number; logSeverityLevel: number }): Promise<Session> };
  Tensor: new (type: 'int64', data: BigInt64Array, shape: number[]) => object;
}

process.on('disconnect', () => process.exit());
// Ctrl-C reaches both. This one ends with the server.
process.on('SIGINT', () => {});
// The server starts another one. A graphics chip that was lost, for example, does not come back in this process.
// Once it reads, what went wrong may quote what it was reading, and this goes to the log.
let reading = false;
process.on('uncaughtException', (e) => { console.error(`reranker: ${reading ? e.name : e.message}`); process.exit(1); });

const score = await load(JSON.parse(process.argv[2]!) as Setup);
// The first full batch is slow, as a graphics chip has to be prepared for it. Better now than when someone waits.
await score({ id: 0, question: 'ready?', passages: Array.from({ length: BATCH }, () => 'word '.repeat(MAX_TOKENS)), until: Infinity });
let turn: Promise<void> = Promise.resolve();
process.on('message', (task: Task) => {
  reading = true;
  turn = turn.then(async () => { process.send!({ id: task.id, scores: await score(task) } satisfies Answer); });
});
process.send!('ready');

async function load(at: Setup): Promise<(task: Task) => Promise<number[] | null>> {
  const ort = createRequire(at.runtime)('onnxruntime-node') as Runtime;
  const session = await ort.InferenceSession.create(at.network, { executionProviders: [at.provider], intraOpNumThreads: at.threads, logSeverityLevel: 3 });
  const encoder = new Tokenizer(JSON.parse(await readFile(at.tokenizer, 'utf8')), JSON.parse(await readFile(at.tokenizerConfig, 'utf8')));
  const head = headOf({ ...tensors(await readFile(at.dense), 'dense.'), ...tensors(await readFile(at.norm), 'norm.'), ...tensors(await readFile(at.out), 'out.') });

  return async ({ question, passages, until }) => {
    const asked = encoder.encode(question).ids;
    const end = asked.at(-1)!;
    const start = asked.length > MAX_QUESTION_TOKENS ? [...asked.slice(0, MAX_QUESTION_TOKENS - 1), end] : asked;
    const inputs = passages.map((p, index) => ({ index, ids: [...start, ...encoder.encode(p, { add_special_tokens: false }).ids.slice(0, MAX_TOKENS - start.length - 1), end] }))
      .sort((a, b) => a.ids.length - b.ids.length);
    const scores = new Array<number>(passages.length);
    for (let i = 0; i < inputs.length; i += BATCH) {
      if (Date.now() > until) return null;
      const batch = inputs.slice(i, i + BATCH);
      const width = batch.at(-1)!.ids.length;
      const ids = new BigInt64Array(batch.length * width);
      const mask = new BigInt64Array(batch.length * width);
      batch.forEach((x, row) => x.ids.forEach((id, column) => { ids[row * width + column] = BigInt(id); mask[row * width + column] = 1n; }));
      const shape = [batch.length, width];
      const { last_hidden_state: hidden } = await session.run({ input_ids: new ort.Tensor('int64', ids, shape), attention_mask: new ort.Tensor('int64', mask, shape) });
      if (!hidden) throw new Error('the model gave no output');
      // The first token of each passage stands for the whole of it.
      batch.forEach((x, row) => { scores[x.index] = head(hidden.data.subarray(row * width * head.size, (row * width + 1) * head.size)); });
    }
    return scores;
  };
}

/** The last layers, which the exported network leaves out: dense, GELU, normalise, and down to one number. */
function headOf(weights: Record<string, Float32Array>): { (first: Float32Array): number; size: number } {
  const w = (name: string): Float32Array => { const found = weights[name]; if (!found) throw new Error(`the model has no ${name}`); return found; };
  const [dense, scale, shift, out, bias] = [w('dense.linear.weight'), w('norm.norm.weight'), w('norm.norm.bias'), w('out.linear.weight'), w('out.linear.bias')];
  const size = scale.length;
  const score = (first: Float32Array): number => {
    const x = Array.from({ length: size }, (_, row) => {
      let sum = 0;
      for (let i = 0; i < size; i++) sum += dense[row * size + i]! * first[i]!;
      return sum * 0.5 * (1 + erf(sum / Math.SQRT2));
    });
    const mean = x.reduce((a, b) => a + b, 0) / size;
    const deviation = Math.sqrt(x.reduce((a, b) => a + (b - mean) ** 2, 0) / size + 1e-5);
    return x.reduce((sum, v, i) => sum + out[i]! * ((v - mean) / deviation * scale[i]! + shift[i]!), bias[0]!);
  };
  return Object.assign(score, { size });
}

/** Abramowitz and Stegun 7.1.26, right to seven digits. */
function erf(x: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return x < 0 ? -y : y;
}

/** A safetensors file: the length of a JSON header, the header, then the numbers. */
function tensors(file: Buffer, prefix: string): Record<string, Float32Array> {
  const start = 8 + Number(file.readBigUInt64LE(0));
  const header = JSON.parse(file.toString('utf8', 8, start)) as Record<string, { data_offsets?: [number, number] }>;
  return Object.fromEntries(Object.entries(header).flatMap(([name, { data_offsets: at }]) => (
    at ? [[`${prefix}${name}`, new Float32Array(new Uint8Array(file.subarray(start + at[0], start + at[1])).buffer)]] : [])));
}
