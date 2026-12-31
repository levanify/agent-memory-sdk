import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Effect, Exit, Scope } from 'effect';
import { crossEncoder, startReader } from '../src/core/cross-encoder.js';
import { logTo } from '../src/core/problem.js';

let scope: Scope.Closeable;
beforeEach(async () => { scope = await Effect.runPromise(Scope.make()); });
afterEach(() => Effect.runPromise(Scope.close(scope, Exit.void)));
/** Lives until the end of the test, and says what it does to `log`. */
const reranker = async (log: (line: string) => void, patienceMs?: number) => {
  const made = await Effect.runPromise(crossEncoder({ folder, environment: process.env, ...(patienceMs !== undefined && { patienceMs }) }).pipe(Scope.provide(scope), Effect.provide(logTo(log))));
  return { isReady: made.isReady, score: (question: string, passages: string[]) => Effect.runPromise(made.score(question, passages)) };
};

let folder = '';
beforeEach(async () => { folder = await mkdtemp(join(tmpdir(), 'agent-memory-models-')); });
afterEach(async () => { vi.unstubAllGlobals(); await rm(folder, { recursive: true, force: true }); });

describe('fetching the reranker', () => {
  const started = async (answer: () => Promise<Response>) => {
    vi.stubGlobal('fetch', answer);
    const said: string[] = [];
    const made = await reranker((m) => said.push(m));
    await vi.waitFor(() => expect(said.join('\n')).toContain('no reranking until the next start'));
    return { made, said: said.join('\n') };
  };

  it('does not use or keep a file that is not the one expected', async () => {
    const { made, said } = await started(async () => new Response('something else'));
    expect(said).toContain('is not the file it should be');
    expect(made.isReady()).toBe(false);
    expect(await made.score('q', ['p'])).toBeNull();
    expect(await readdir(folder)).toEqual([]);
  });

  it.each([
    ['the network is down', async () => { throw new TypeError('fetch failed'); }],
    ['the publisher refuses', async () => new Response('', { status: 503 })],
  ])('leaves search working when %s', async (_, answer) => {
    const { made } = await started(answer);
    expect(made.isReady()).toBe(false);
    expect(await made.score('q', ['p'])).toBeNull();
  });
});

describe('the process that reads', () => {
  const script = new URL('./fixtures/reader.mjs', import.meta.url).pathname;
  const start = async (stuckMs?: number, setup = {}) => {
    const { score, ended } = await Effect.runPromise(startReader({ script, setup, environment: process.env, ...(stuckMs !== undefined && { stuckMs }) }).pipe(Scope.provide(scope)));
    return { ended: Effect.runPromise(ended), score: (question: string, passages: string[], patienceMs: number) => Effect.runPromise(score(question, passages, patienceMs)) };
  };

  it('answers each question with its own scores', async () => {
    const reader = await start();
    expect(await Promise.all([reader.score('slow', ['a', 'bb'], 10_000), reader.score('fast', ['ccc'], 10_000)])).toEqual([[1, 2], [3]]);
  });

  it('keeps nobody waiting, and takes no more than it can do', async () => {
    const reader = await start();
    const from = Date.now();
    const four = [1, 2, 3, 4].map(() => reader.score('slow', ['a'], 200));
    expect(await four[3]).toBeNull();
    expect(Date.now() - from).toBeLessThan(150);
    expect(await Promise.all(four)).toEqual([null, null, null, null]);
    expect(Date.now() - from).toBeLessThan(1400);
    // What came too late does not become the answer to another question.
    await vi.waitFor(async () => expect(await reader.score('fast', ['ccc'], 1000)).toEqual([3]), { timeout: 5000 });
  });

  it('may crash or hang without anyone else noticing', async () => {
    const crashed = await start();
    expect(await Promise.all([crashed.score('crash', ['a'], 10_000), crashed.score('fast', ['a'], 10_000)])).toEqual([null, null]);
    expect(await crashed.ended).toBe('code 7');
    expect(await crashed.score('fast', ['a'], 10_000)).toBeNull();

    const hung = await start(0);
    expect(await hung.score('hang', ['a'], 100)).toBeNull();
    await new Promise((r) => setTimeout(r, 20));
    expect(await hung.score('fast', ['a'], 100)).toBeNull();
    expect(await hung.ended).toBe('SIGKILL');
  });

  it('says so when it cannot start, and gets no keys', async () => {
    await expect(start(undefined, { broken: true })).rejects.toMatchObject({ ours: expect.stringContaining('ended with code 3') });
    vi.stubEnv('OPENAI_API_KEY', 'sk-test');
    expect(await (await start()).score('secrets', [], 10_000)).toEqual([]);
    vi.unstubAllEnvs();
  });
});

/** A runtime and a model that are small enough to work out by hand, so that all of the real process runs here. */
describe('what the process makes of a question', () => {
  const tensors = (values: Record<string, number[]>): Buffer => {
    let at = 0;
    const header = JSON.stringify(Object.fromEntries(Object.entries(values).map(([name, v]) => [name, { dtype: 'F32', shape: [v.length], data_offsets: [at, at += v.length * 4] }])));
    const length = Buffer.alloc(8);
    length.writeBigUInt64LE(BigInt(header.length));
    return Buffer.concat([length, Buffer.from(header), Buffer.from(new Float32Array(Object.values(values).flat()).buffer)]);
  };
  const written = async () => {
    await mkdir(join(folder, 'node_modules/onnxruntime-node'), { recursive: true });
    // Its output is two numbers for each token: the sum of the row where it counts, and how much of it is padding.
    await writeFile(join(folder, 'node_modules/onnxruntime-node/index.js'), `
      exports.Tensor = class { constructor(type, data, shape) { Object.assign(this, { type, data, shape }); } };
      exports.InferenceSession = { create: async (model, options) => ({ run: async ({ input_ids, attention_mask }) => {
        const [rows, width] = input_ids.shape;
        if (input_ids.data.includes(6n)) throw new TypeError('spy');
        const data = new Float32Array(rows * width * 2);
        for (let r = 0; r < rows; r++) for (let c = 0; c < width; c++) { data[r * width * 2] += Number(input_ids.data[r * width + c]) / 10; data[r * width * 2 + 1] += Number(attention_mask.data[r * width + c]) / 10; }
        return input_ids.data.includes(7n) ? {} : { last_hidden_state: { data } };
      } }) };`);
    const file = async (name: string, content: string | Buffer) => { await writeFile(join(folder, name), content); return join(folder, name); };
    return {
      runtime: await file('package.json', '{}'), provider: 'cpu', threads: 1, network: 'model',
      tokenizer: await file('tokenizer.json', JSON.stringify({
        version: '1.0', truncation: null, padding: null, added_tokens: [], normalizer: null, pre_tokenizer: { type: 'Whitespace' }, post_processor: null, decoder: null,
        model: { type: 'WordPiece', unk_token: '?', continuing_subword_prefix: '##', max_input_chars_per_word: 100, vocab: { '?': 0, one: 1, two: 2, three: 3, end: 4, word: 5, spy: 6, nothing: 7 } },
      })),
      tokenizerConfig: await file('config.json', '{}'),
      dense: await file('dense', tensors({ 'linear.weight': [0.5, -0.25, 0.125, 1] })),
      norm: await file('norm', tensors({ 'norm.weight': [1.5, 0.5], 'norm.bias': [0.25, -0.75] })),
      out: await file('out', tensors({ 'linear.weight': [2, -1], 'linear.bias': [0.5] })),
    };
  };
  const script = new URL('../src/core/cross-encoder-process.ts', import.meta.url).pathname;
  const start = async () => {
    const { score, ended } = await Effect.runPromise(startReader({ script, setup: await written(), environment: process.env }).pipe(Scope.provide(scope)));
    return { ended: Effect.runPromise(ended), score: (question: string, passages: string[], patienceMs = 60_000) => Effect.runPromise(score(question, passages, patienceMs)) };
  };

  it('scores each passage, in the order they came and whatever is read beside it', { timeout: 60_000 }, async () => {
    const { score } = await start();
    const passages = ['one', 'three three three', 'two two', ...Array.from({ length: 9 }, (_, i) => 'word '.repeat(i + 1)), 'word '.repeat(600), ''];
    const scores = await score('one two end', passages);
    expect(scores?.map((x) => Number(x.toFixed(4)))).toMatchInlineSnapshot(`
      [
        -1.7472,
        -1.746,
        -1.7479,
        -1.6369,
        5.2056,
        5.2442,
        5.2479,
        5.2489,
        5.2493,
        5.2495,
        5.2496,
        5.2497,
        5.25,
        -1.7378,
      ]
    `);
    expect(await score('end', ['three'])).toHaveLength(1);
    expect(await score('one two end', passages, -1)).toBeNull();
  });

  it('ends when the model fails, and says nothing of what it was reading', { timeout: 60_000 }, async () => {
    const { score, ended } = await start();
    expect(await score('one end', ['nothing'])).toBeNull();
    expect(await ended).toBe('code 1');
  });
});

// Fetches 70 to 140 MB and the runtime, so only where asked for. CI does, on Linux.
describe.runIf(process.env.TEST_RERANKER === '1')('the real reranker', () => {
  it('finds the passage that answers, and gives up when it runs out of time', { timeout: 600_000 }, async () => {
    const said: string[] = [];
    const log = (m: string) => { said.push(m); };
    const made = await reranker(log, 60_000);
    await vi.waitFor(() => { if (!made.isReady()) throw new Error(said.join('\n')); }, { timeout: 540_000, interval: 500 });
    const scores = await made.score('Which hotel did I pick in Lisbon?', ['User: The weather was nice today', 'User: I booked the Alfama guesthouse for our Lisbon stay', 'User: Fix the failing test in parser.ts']);
    expect(scores).toHaveLength(3);
    expect(scores![1]).toBeGreaterThan(Math.max(scores![0]!, scores![2]!) + 5);

    // Everything else goes on meanwhile.
    let longest = 0;
    let last = performance.now();
    const beat = setInterval(() => { longest = Math.max(longest, performance.now() - last); last = performance.now(); }, 10);
    expect(await made.score('Which hotel?', Array.from({ length: 24 }, () => 'a longer passage about hotels '.repeat(60)))).toHaveLength(24);
    clearInterval(beat);
    expect(longest).toBeLessThan(500);

    const hurried = await reranker(log, -1);
    await vi.waitFor(() => { if (!hurried.isReady()) throw new Error(said.join('\n')); }, { timeout: 60_000, interval: 200 });
    expect(await hurried.score('q', ['p'])).toBeNull();
  });
});
