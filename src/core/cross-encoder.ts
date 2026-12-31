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
import { Clock, Deferred, Effect, Option, type Scope } from 'effect';
import type { Rereads } from './models.js';
import { Problem } from './problem.js';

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

/** What goes wrong here is about files and programs, before there is a memory to read. So its own words may go to the log. */
const problem = (e: unknown) => new Problem({ ours: e instanceof Error ? e.message : String(e) });
const attempt = <A>(work: () => Promise<A>) => Effect.tryPromise({ try: work, catch: problem });

export interface CrossEncoderOptions { readonly folder: string; readonly environment: NodeJS.ProcessEnv; readonly patienceMs?: number }

/** Usable at once: until the model has been fetched and loaded, and whenever it cannot keep up, it has no opinion. */
export const crossEncoder = Effect.fnUntraced(function* ({ folder, environment, patienceMs = PATIENCE_MS }: CrossEncoderOptions) {
  let reader: Reader | undefined;
  const untilItEnds = Effect.gen(function* () {
    const loaded = yield* load(resolve(folder), environment);
    reader = loaded;
    yield* Effect.logInfo(`reranking with ${MODEL}`);
    const why = yield* loaded.ended;
    // A graphics chip can be lost when a laptop sleeps, for example.
    yield* Effect.logWarning(`the reranker stopped (${why}) and starts again in a minute`);
  }).pipe(Effect.ensuring(Effect.sync(() => { reader = undefined; })), Effect.scoped);
  yield* untilItEnds.pipe(Effect.andThen(Effect.sleep(RESTART_MS)), Effect.forever, Effect.catchTag('Problem', (e) => Effect.logWarning(`no reranking until the next start: ${e.ours}`)), Effect.forkScoped);
  const reranker: Rereads = { name: MODEL, isReady: () => reader !== undefined, score: (question, passages) => reader?.score(question, passages, patienceMs) ?? Effect.succeed(null) };
  return reranker;
});

const load = Effect.fnUntraced(function* (folder: string, environment: NodeJS.ProcessEnv) {
  yield* attempt(() => mkdir(folder, { recursive: true, mode: 0o700 }));
  yield* sweep(folder);
  const { tokenizer, tokenizerConfig, dense, norm, out } = yield* Effect.all({
    tokenizer: fetched(folder, FILES.tokenizer), tokenizerConfig: fetched(folder, FILES.tokenizerConfig), dense: fetched(folder, FILES.dense), norm: fetched(folder, FILES.norm), out: fetched(folder, FILES.out),
  }, { concurrency: 'unbounded' });
  const installed = yield* runtime(folder);
  // A virtual machine may have no graphics chip, which shows only when one is used.
  return yield* Effect.firstSuccessOf(ENGINES.map(({ provider, network }) => Effect.gen(function* () {
    const setup: Setup = { runtime: installed, provider, threads: THREADS, network: yield* fetched(folder, network), tokenizer, tokenizerConfig, dense, norm, out };
    return yield* Effect.tapError(startReader({ script: SCRIPT, setup, environment }), (e) => Effect.logWarning(`the reranker does not run with ${provider}: ${e.ours}`));
  })));
});

/** Beside this file, compiled or not. */
const SCRIPT = fileURLToPath(new URL(`./cross-encoder-process${import.meta.url.endsWith('.ts') ? '.ts' : '.js'}`, import.meta.url));

export interface Reader {
  /** Null when there is no answer in time, or too many wait already. */
  readonly score: (question: string, passages: string[], patienceMs: number) => Effect.Effect<number[] | null>;
  /** Why the process ended. */
  readonly ended: Effect.Effect<string>;
}

/** It runs the code of others, which has no business with the keys of this server. */
const NEEDED = ['PATH', 'HOME', 'TMPDIR', 'TEMP', 'SystemRoot', 'LD_LIBRARY_PATH'];

/** Starts `script` in a process of its own that ends with the scope, and gives it when that is ready for work. */
export const startReader = Effect.fnUntraced(function* ({ script, setup, environment, stuckMs = STUCK_MS }: { script: string; setup: object; environment: NodeJS.ProcessEnv; stuckMs?: number }): Effect.fn.Return<Reader, Problem, Scope.Scope> {
  const ended = yield* Deferred.make<string>();
  const ready = yield* Deferred.make<void>();
  /** What it has not answered yet, oldest first. What nobody waits for any more is still work for it. */
  const open = new Map<number, { readonly until: number; readonly scores: Deferred.Deferred<number[] | null> }>();
  let last = 0;
  const settle = (id: number, scores: number[] | null) => {
    const task = open.get(id);
    open.delete(id);
    if (task) Deferred.doneUnsafe(task.scores, Effect.succeed(scores));
  };

  const child = yield* Effect.acquireRelease(Effect.sync(() => {
    const child = fork(script, [JSON.stringify(setup)], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'], env: Object.fromEntries(Object.entries(environment).filter(([name]) => NEEDED.includes(name))) });
    const kill = () => { child.kill('SIGKILL'); };
    process.once('exit', kill);
    const over = (why: string) => {
      process.off('exit', kill);
      Deferred.doneUnsafe(ended, Effect.succeed(why));
      for (const id of [...open.keys()]) settle(id, null);
    };
    child.once('error', (e) => over(e.message));
    child.once('exit', (code, signal) => over(signal ?? `code ${code ?? 'unknown'}`));
    child.once('message', () => {
      Deferred.doneUnsafe(ready, Effect.void);
      child.on('message', ({ id, scores }: Answer) => settle(id, scores));
    });
    return child;
  }), (child) => Effect.sync(() => { child.kill('SIGKILL'); }));

  const failed = Effect.flatMap(Deferred.await(ended), (why) => Effect.fail(new Problem({ ours: `its process ended with ${why}` })));
  const late = Effect.andThen(Effect.sync(() => { child.kill('SIGKILL'); }), failed);
  yield* Effect.raceFirst(Deferred.await(ready), failed).pipe(Effect.timeoutOrElse({ duration: LOAD_MS, orElse: () => late }));
  // It does not keep this process from ending.
  child.unref();
  child.channel?.unref();

  return {
    ended: Deferred.await(ended),
    score: Effect.fnUntraced(function* (question, passages, patienceMs) {
      const now = yield* Clock.currentTimeMillis;
      const [oldest] = open.values();
      if (oldest && now > oldest.until + stuckMs) child.kill('SIGKILL');
      if (Deferred.isDoneUnsafe(ended) || open.size >= MAX_WAITING) return null;
      const task: Task = { id: ++last, question, passages, until: now + patienceMs };
      const scores = yield* Deferred.make<number[] | null>();
      open.set(task.id, { until: task.until, scores });
      // If it cannot be sent, the process is ending, which settles this.
      child.send(task, () => {});
      return yield* Deferred.await(scores).pipe(Effect.timeoutOption(patienceMs), Effect.map(Option.getOrNull));
    }),
  };
});

/** Removes what a stop during a download left behind. */
const sweep = Effect.fnUntraced(function* (folder: string) {
  const old = (yield* Clock.currentTimeMillis) - 2 * DOWNLOAD_MS;
  for (const name of yield* attempt(() => readdir(folder))) {
    const path = join(folder, name);
    if (/\.\d+\.part$/.test(name) && (yield* attempt(() => stat(path))).mtimeMs < old) yield* attempt(() => rm(path, { recursive: true, force: true }));
  }
});

/** Where one file of the model is, after fetching it from its publisher if need be. What does not match the checksum is never used. */
const fetched = Effect.fnUntraced(function* (folder: string, { from, sha256, megabytes }: ModelFile) {
  const path = join(folder, `${sha256.slice(0, 16)}-${from.replaceAll('/', '-')}`);
  const isRight = (data: Buffer) => createHash('sha256').update(data).digest('hex') === sha256;
  const kept = yield* attempt(() => readFile(path)).pipe(Effect.catchTag('Problem', () => Effect.succeed(null)));
  if (kept && isRight(kept)) return path;
  if (megabytes) yield* Effect.logInfo(`fetching the reranker, ${megabytes} MB, into ${folder}`);
  const { ok, status, data } = yield* Effect.tryPromise({ catch: problem, try: (signal) => fetch(`https://huggingface.co/${MODEL}/resolve/${COMMIT}/${from}`, { signal: AbortSignal.any([signal, AbortSignal.timeout(DOWNLOAD_MS)]) })
    .then((response) => response.arrayBuffer().then((data) => ({ ok: response.ok, status: response.status, data: Buffer.from(data) }))) });
  if (!ok) return yield* new Problem({ ours: `huggingface.co answered ${status} for ${from}` });
  if (!isRight(data)) return yield* new Problem({ ours: `${from} is not the file it should be` });
  // Written aside first, so that a stop halfway leaves no broken file under the real name.
  const aside = `${path}.${process.pid}.part`;
  yield* attempt(() => writeFile(aside, data, { mode: 0o600 }));
  yield* attempt(() => rename(aside, path));
  return path;
});

/** The package.json of the installed runtime, from which it can be loaded. */
const runtime = Effect.fnUntraced(function* (folder: string) {
  const home = join(folder, `${RUNTIME}-${RUNTIME_VERSION}`);
  const installed = join(home, 'node_modules', RUNTIME, 'package.json');
  if (existsSync(installed)) return installed;
  yield* Effect.logInfo(`installing ${RUNTIME} ${RUNTIME_VERSION}, about 300 MB, into ${home}`);
  const aside = `${home}.${process.pid}.part`;
  yield* Effect.gen(function* () {
    yield* attempt(() => mkdir(aside, { recursive: true }));
    yield* attempt(() => writeFile(join(aside, 'package.json'), '{"private":true}'));
    // Its install script only adds support for graphics cards, which is not used.
    yield* npm(['install', `${RUNTIME}@${RUNTIME_VERSION}`, '--ignore-scripts', '--no-audit', '--no-fund', '--omit=dev'], aside);
    // Another process may have been faster.
    yield* attempt(() => rename(aside, home)).pipe(Effect.catchIf(() => existsSync(installed), () => Effect.void));
  }).pipe(Effect.ensuring(attempt(() => rm(aside, { recursive: true, force: true })).pipe(Effect.catchTag('Problem', (e) => Effect.logWarning(`could not remove what is left of it: ${e.ours}`)))));
  return installed;
});

const npm = (args: string[], cwd: string) => Effect.callback<void, Problem>((resume) => {
  // On Windows npm is a script, which only a shell can start. The arguments are fixed, so there is nothing to escape.
  const child = spawn('npm', args, { cwd, stdio: ['ignore', 'ignore', 'pipe'], shell: process.platform === 'win32', timeout: DOWNLOAD_MS });
  let err = '';
  child.stderr.setEncoding('utf8').on('data', (d) => { err += d; });
  child.on('error', (e) => resume(new Problem({ ours: `npm could not be started: ${e.message}` })));
  child.on('close', (code) => resume(code === 0 ? Effect.void : new Problem({ ours: `npm ended with code ${code}: ${err.trim().slice(-300)}` })));
  return Effect.sync(() => { child.kill(); });
});
