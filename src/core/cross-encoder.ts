/**
 * The reranker that runs on this machine: a small neural model that reads the question and a passage
 * together and says how well the one answers the other. Free, needs no key, and nothing leaves the machine.
 *
 * It is not in the package, because the model and the runtime are fifty times its size. They are fetched
 * once into a folder: the model by commit and checksum, the runtime from npm by exact version.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { Tokenizer } from '@huggingface/tokenizers';
import type { Reranker } from './models.js';

const MODEL = 'cross-encoder/ettin-reranker-68m-v1';
const COMMIT = 'd166fa88ddde3c42bc3ee92f7df476d941c8204a';
const RUNTIME = 'onnxruntime-node';
const RUNTIME_VERSION = '1.31.1';
const DOWNLOAD_MS = 15 * 60_000;

interface ModelFile { from: string; sha256: string; megabytes?: number }
/** One way to run the network. */
interface Engine { provider: 'webgpu' | 'cpu'; network: ModelFile }

/** In half precision, for a graphics chip. Its scores are the original's to within 0.03. */
const ON_GRAPHICS: Engine = { provider: 'webgpu', network: { from: 'onnx/model_O4.onnx', sha256: 'cf9ae639cae1cf111ea60e1d35b9932bff24b484856a55da5af5dd1ad2e86ae7', megabytes: 137 } };
/** Rounded to 8 bits, for a processor. Scores agree with the original's: correlation 0.99 on Arm, 0.96 with the x64 file. */
const ON_PROCESSOR: Engine = {
  provider: 'cpu',
  network: process.arch === 'arm64'
    ? { from: 'onnx/model_qint8_arm64.onnx', sha256: '9bb96642058588a4bd85204ff0eadc9b673e2a0efa77ac503838ac97e76f7c8d', megabytes: 69 }
    : { from: 'onnx/model_quint8_avx2.onnx', sha256: '32972293b8c229a906129aee4feb08fee3df993f9e5ed247179c94bcbbaae06a', megabytes: 69 },
};
/** The first that works is used. A Mac's graphics chip needs a twentieth of the processor time; other machines have not been measured. */
const ENGINES: Engine[] = process.platform === 'darwin' && process.arch === 'arm64' ? [ON_GRAPHICS, ON_PROCESSOR] : [ON_PROCESSOR];

const FILES = {
  tokenizer: { from: 'tokenizer.json', sha256: '28c5e078e4c52aa37cf0e6de1a212878f3dbd58dd1c70466298efe0b6b86db35' },
  tokenizerConfig: { from: 'tokenizer_config.json', sha256: '2b85302525d8c528a9e1fbaea2733472bd00d4755eae881441c8c52b90e2d600' },
  dense: { from: '2_Dense/model.safetensors', sha256: 'ee9b8a9186fffb05cea0cd73e2ccfc8a4bf641c075d8f304e5c4e4f5fe0716d0' },
  norm: { from: '3_LayerNorm/model.safetensors', sha256: '3906f4be69408f4f370c7bfdc2de6ef825d4d1f4da4f01221d831336c0e3a91a' },
  out: { from: '4_Dense/model.safetensors', sha256: '1a391820f020c8fc3efb1da894e1719cfdfb8a6c73d214f34f5b1802bac8b9dd' },
} satisfies Record<string, ModelFile>;

/** Question and passage together; what is longer is cut. */
const MAX_TOKENS = 512;
const MAX_QUESTION_TOKENS = 128;
/** Reading passages of like length together wastes little on padding. */
const BATCH = 8;
/** Leave the machine some room: it is somebody's laptop. */
const THREADS = Math.max(1, Math.min(4, Math.floor(availableParallelism() / 2)));
/** Searches that may wait their turn. One more is answered without rereading, so a burst gets plainer answers and not slower ones. */
const MAX_WAITING = 3;
/** From asking to answer, the wait for others included. Clients give up after ten seconds, and a plain answer in time beats a better one too late. */
const PATIENCE_MS = 6000;

/** Usable at once: until the model has been fetched and loaded, and whenever it cannot keep up, it has no opinion. */
export function crossEncoder(folder: string, log: (message: string) => void, patienceMs = PATIENCE_MS): Reranker {
  let model: Scorer | undefined;
  let waiting = 0;
  let turn: Promise<unknown> = Promise.resolve();
  load(folder, log).then((m) => { model = m; log(`reranking with ${MODEL}`); }, (e: Error) => log(`no reranking until the next start: ${e.message}`));
  return {
    name: MODEL,
    get ready() { return model !== undefined; },
    score: async (question, passages) => {
      if (!model || waiting >= MAX_WAITING) return null;
      const { score } = model;
      const until = Date.now() + patienceMs;
      waiting++;
      const mine = turn.then(() => score(question, passages, until));
      turn = mine.catch(() => {});
      try { return await mine; } catch (e) { log(`reranking failed: ${(e as Error).message}`); return null; } finally { waiting--; }
    },
  };
}

/** Null when it is not done by `until`. */
interface Scorer { score(question: string, passages: string[], until: number): Promise<number[] | null> }

async function load(folder: string, log: (message: string) => void): Promise<Scorer> {
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const read = async (file: ModelFile) => fetched(folder, file, log);
  const [tokenizer, tokenizerConfig, dense, norm, out] = await Promise.all([FILES.tokenizer, FILES.tokenizerConfig, FILES.dense, FILES.norm, FILES.out].map(read));
  const ort = await runtime(folder, log);
  const session = await firstThatRuns(ort, async (engine) => read(engine.network), log);
  const encoder = new Tokenizer(JSON.parse(tokenizer!.toString('utf8')), JSON.parse(tokenizerConfig!.toString('utf8')));
  const head = headOf({ ...tensors(dense!, 'dense.'), ...tensors(norm!, 'norm.'), ...tensors(out!, 'out.') });

  return {
    score: async (question, passages, until) => {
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
    },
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

/** One file of the model, from the folder or else from its publisher. What does not match the checksum is never used. */
async function fetched(folder: string, { from, sha256, megabytes }: ModelFile, log: (message: string) => void): Promise<Buffer> {
  const path = join(folder, `${sha256.slice(0, 16)}-${from.replaceAll('/', '-')}`);
  const right = (data: Buffer) => createHash('sha256').update(data).digest('hex') === sha256;
  const kept = await readFile(path).catch(() => null);
  if (kept && right(kept)) return kept;
  if (megabytes) log(`fetching the reranker, ${megabytes} MB, into ${folder}`);
  const response = await fetch(`https://huggingface.co/${MODEL}/resolve/${COMMIT}/${from}`, { signal: AbortSignal.timeout(DOWNLOAD_MS) });
  if (!response.ok) throw new Error(`huggingface.co answered ${response.status} for ${from}`);
  const data = Buffer.from(await response.arrayBuffer());
  if (!right(data)) throw new Error(`${from} is not the file it should be`);
  // Written aside first, so that a stop halfway leaves no broken file under the real name.
  const aside = `${path}.${process.pid}`;
  await writeFile(aside, data, { mode: 0o600 });
  await rename(aside, path);
  return data;
}

/** The part of onnxruntime-node that is used here. */
interface Session { run(inputs: Record<string, object>): Promise<Record<string, { data: Float32Array }>> }
interface Runtime {
  InferenceSession: { create(model: Uint8Array, options: { executionProviders: string[]; intraOpNumThreads: number; logSeverityLevel: number }): Promise<Session> };
  Tensor: new (type: 'int64', data: BigInt64Array, shape: number[]) => object;
}

/** A virtual machine may have no graphics chip, which shows only when one is used, so each engine has to run once. */
async function firstThatRuns(ort: Runtime, read: (engine: Engine) => Promise<Buffer>, log: (message: string) => void): Promise<Session> {
  let problem: unknown;
  for (const engine of ENGINES) {
    try {
      const session = await ort.InferenceSession.create(await read(engine), { executionProviders: [engine.provider], intraOpNumThreads: THREADS, logSeverityLevel: 3 });
      const one = () => new ort.Tensor('int64', BigInt64Array.of(1n), [1, 1]);
      await session.run({ input_ids: one(), attention_mask: one() });
      return session;
    } catch (e) { problem = e; log(`the reranker does not run with ${engine.provider}: ${(e as Error).message}`); }
  }
  throw problem;
}

async function runtime(folder: string, log: (message: string) => void): Promise<Runtime> {
  const home = join(folder, `${RUNTIME}-${RUNTIME_VERSION}`);
  const installed = join(home, 'node_modules', RUNTIME, 'package.json');
  if (!existsSync(installed)) {
    log(`installing ${RUNTIME} ${RUNTIME_VERSION}, about 300 MB, into ${home}`);
    const aside = `${home}.${process.pid}`;
    await mkdir(aside, { recursive: true });
    await writeFile(join(aside, 'package.json'), '{"private":true}');
    try {
      // Its install script only adds support for graphics cards, which is not used.
      await npm(['install', `${RUNTIME}@${RUNTIME_VERSION}`, '--ignore-scripts', '--no-audit', '--no-fund', '--omit=dev'], aside);
      await rename(aside, home).catch((e: Error) => { if (!existsSync(installed)) throw e; });
    } finally { await rm(aside, { recursive: true, force: true }); }
  }
  return createRequire(installed)(RUNTIME) as Runtime;
}

function npm(args: string[], cwd: string): Promise<void> {
  return new Promise((resolve, reject) => {
    // On Windows npm is a script, which only a shell can start. The arguments are fixed, so there is nothing to escape.
    const child = spawn('npm', args, { cwd, stdio: ['ignore', 'ignore', 'pipe'], shell: process.platform === 'win32', timeout: DOWNLOAD_MS });
    let err = '';
    child.stderr.setEncoding('utf8').on('data', (d) => { err += d; });
    child.on('error', (e) => reject(new Error(`npm could not be started: ${e.message}`)));
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`npm ended with code ${code}: ${err.trim().slice(-300)}`))));
  });
}
