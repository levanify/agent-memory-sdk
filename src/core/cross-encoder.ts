/**
 * The reranker that runs on this machine: a small neural model that reads the question and a passage
 * together and says how well the one answers the other. Free, needs no key, and nothing leaves the machine.
 * The reading itself is done by cross-encoder-process.ts, because it would hold up everything else here.
 *
 * It is not in the package, because the model and the runtime are fifty times its size. They are fetched
 * once into a folder: the model by commit and checksum, the runtime from npm by exact version.
 */
import { fork, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Answer, Setup, Task } from './cross-encoder-process.js';
import type { Reranker } from './models.js';

const MODEL = 'cross-encoder/ettin-reranker-68m-v1';
const COMMIT = 'd166fa88ddde3c42bc3ee92f7df476d941c8204a';
const RUNTIME = 'onnxruntime-node';
const RUNTIME_VERSION = '1.31.1';
const DOWNLOAD_MS = 15 * 60_000;

interface ModelFile { from: string; sha256: string; megabytes?: number }
/** One way to run the network. */
interface Engine { provider: Setup['provider']; network: ModelFile }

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

/** Leave the machine some room: it is somebody's laptop. */
const THREADS = Math.max(1, Math.min(4, Math.floor(availableParallelism() / 2)));
/** Searches that may wait their turn. One more is answered without rereading, so a burst gets plainer answers and not slower ones. */
const MAX_WAITING = 3;
/** From asking to answer, the wait for others included. Clients give up after ten seconds, and a plain answer in time beats a better one too late. */
const PATIENCE_MS = 6000;
/** Loading takes seconds, and half a minute on a very busy machine. */
const LOAD_MS = 5 * 60_000;
/** A task this long overdue means that the process hangs. */
const STUCK_MS = 2 * 60_000;
const RESTART_MS = 60_000;

/** Usable at once: until the model has been fetched and loaded, and whenever it cannot keep up, it has no opinion. */
export function crossEncoder(folder: string, log: (message: string) => void, patienceMs = PATIENCE_MS): Reranker {
  let reader: Reader | undefined;
  const bring = async (): Promise<void> => {
    reader = await load(resolve(folder), log);
    log(`reranking with ${MODEL}`);
    void reader.ended.then((why) => {
      reader = undefined;
      // A graphics chip can be lost when a laptop sleeps, for example.
      log(`the reranker stopped (${why}) and starts again in a minute`);
      setTimeout(() => void bringOrSay(), RESTART_MS).unref();
    });
  };
  const bringOrSay = () => bring().catch((e: Error) => log(`no reranking until the next start: ${e.message}`));
  void bringOrSay();
  return {
    name: MODEL,
    get ready() { return reader !== undefined; },
    score: async (question, passages) => reader?.score(question, passages, patienceMs) ?? null,
  };
}

async function load(folder: string, log: (message: string) => void): Promise<Reader> {
  await mkdir(folder, { recursive: true, mode: 0o700 });
  await sweep(folder);
  const path = async (file: ModelFile) => fetched(folder, file, log);
  const [tokenizer, tokenizerConfig, dense, norm, out] = await Promise.all([path(FILES.tokenizer), path(FILES.tokenizerConfig), path(FILES.dense), path(FILES.norm), path(FILES.out)]);
  const installed = await runtime(folder, log);
  let problem: unknown;
  // A virtual machine may have no graphics chip, which shows only when one is used.
  for (const { provider, network } of ENGINES) {
    const setup: Setup = { runtime: installed, provider, threads: THREADS, network: await path(network), tokenizer, tokenizerConfig, dense, norm, out };
    try { return await startReader(SCRIPT, setup); } catch (e) { problem = e; log(`the reranker does not run with ${provider}: ${(e as Error).message}`); }
  }
  throw problem;
}

/** Beside this file, compiled or not. */
const SCRIPT = fileURLToPath(new URL(`./cross-encoder-process${import.meta.url.endsWith('.ts') ? '.ts' : '.js'}`, import.meta.url));

export interface Reader {
  /** Null when there is no answer in time, or too many wait already. */
  score(question: string, passages: string[], patienceMs: number): Promise<number[] | null>;
  /** Why the process ended. */
  ended: Promise<string>;
}

/** Starts `script` in a process of its own, and settles when that is ready for work. */
export async function startReader(script: string, setup: object, stuckMs = STUCK_MS): Promise<Reader> {
  const child = fork(script, [JSON.stringify(setup)], {
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    // It runs the code of others, which has no business with the keys of this server.
    env: Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'TEMP', 'SystemRoot', 'LD_LIBRARY_PATH'].flatMap((n) => { const v = process.env[n]; return v === undefined ? [] : [[n, v]]; })),
  });
  /** What it has not answered yet, oldest first. */
  const open = new Map<number, { until: number; settle: (scores: number[] | null) => void }>();
  let last = 0;
  let gone = false;
  const kill = () => { child.kill('SIGKILL'); };
  process.once('exit', kill);
  const ended = new Promise<string>((done) => {
    child.once('error', (e) => done(e.message));
    child.once('exit', (code, signal) => done(signal ?? `code ${code ?? 'unknown'}`));
  }).then((why) => {
    gone = true;
    process.off('exit', kill);
    for (const { settle } of open.values()) settle(null);
    open.clear();
    return why;
  });

  const late = setTimeout(kill, LOAD_MS);
  try {
    await Promise.race([new Promise((ready) => { child.once('message', ready); }), ended.then((why) => { throw new Error(`its process ended with ${why}`); })]);
  } finally { clearTimeout(late); }
  child.on('message', ({ id, scores }: Answer) => { open.get(id)?.settle(scores); open.delete(id); });
  // It does not keep this process from ending.
  child.unref();
  child.channel?.unref();

  return {
    ended,
    score: (question, passages, patienceMs) => {
      const now = Date.now();
      const [oldest] = open.values();
      if (oldest && now > oldest.until + stuckMs) kill();
      if (gone || open.size >= MAX_WAITING) return Promise.resolve(null);
      const task: Task = { id: ++last, question, passages, until: now + patienceMs };
      return new Promise((done) => {
        const timer = setTimeout(done, patienceMs, null);
        open.set(task.id, { until: task.until, settle: (scores) => { clearTimeout(timer); done(scores); } });
        // If it cannot be sent, the process is ending, which settles this.
        child.send(task, () => {});
      });
    },
  };
}

/** Removes what a stop during a download left behind. */
async function sweep(folder: string): Promise<void> {
  for (const name of await readdir(folder)) {
    const path = join(folder, name);
    if (/\.\d+\.part$/.test(name) && (await stat(path)).mtimeMs < Date.now() - 2 * DOWNLOAD_MS) await rm(path, { recursive: true, force: true });
  }
}

/** Where one file of the model is, after fetching it from its publisher if need be. What does not match the checksum is never used. */
async function fetched(folder: string, { from, sha256, megabytes }: ModelFile, log: (message: string) => void): Promise<string> {
  const path = join(folder, `${sha256.slice(0, 16)}-${from.replaceAll('/', '-')}`);
  const right = (data: Buffer) => createHash('sha256').update(data).digest('hex') === sha256;
  const kept = await readFile(path).catch(() => null);
  if (kept && right(kept)) return path;
  if (megabytes) log(`fetching the reranker, ${megabytes} MB, into ${folder}`);
  const response = await fetch(`https://huggingface.co/${MODEL}/resolve/${COMMIT}/${from}`, { signal: AbortSignal.timeout(DOWNLOAD_MS) });
  if (!response.ok) throw new Error(`huggingface.co answered ${response.status} for ${from}`);
  const data = Buffer.from(await response.arrayBuffer());
  if (!right(data)) throw new Error(`${from} is not the file it should be`);
  // Written aside first, so that a stop halfway leaves no broken file under the real name.
  const aside = `${path}.${process.pid}.part`;
  await writeFile(aside, data, { mode: 0o600 });
  await rename(aside, path);
  return path;
}

/** The package.json of the installed runtime, from which it can be loaded. */
async function runtime(folder: string, log: (message: string) => void): Promise<string> {
  const home = join(folder, `${RUNTIME}-${RUNTIME_VERSION}`);
  const installed = join(home, 'node_modules', RUNTIME, 'package.json');
  if (!existsSync(installed)) {
    log(`installing ${RUNTIME} ${RUNTIME_VERSION}, about 300 MB, into ${home}`);
    const aside = `${home}.${process.pid}.part`;
    await mkdir(aside, { recursive: true });
    await writeFile(join(aside, 'package.json'), '{"private":true}');
    try {
      // Its install script only adds support for graphics cards, which is not used.
      await npm(['install', `${RUNTIME}@${RUNTIME_VERSION}`, '--ignore-scripts', '--no-audit', '--no-fund', '--omit=dev'], aside);
      await rename(aside, home).catch((e: Error) => { if (!existsSync(installed)) throw e; });
    } finally { await rm(aside, { recursive: true, force: true }); }
  }
  return installed;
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
