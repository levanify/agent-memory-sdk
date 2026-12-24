import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { crossEncoder, startReader } from '../src/core/cross-encoder.js';

let folder = '';
beforeEach(async () => { folder = await mkdtemp(join(tmpdir(), 'agent-memory-models-')); });
afterEach(async () => { vi.unstubAllGlobals(); await rm(folder, { recursive: true, force: true }); });

describe('fetching the reranker', () => {
  const started = async (answer: () => Promise<Response>) => {
    vi.stubGlobal('fetch', answer);
    const said: string[] = [];
    const reranker = crossEncoder(folder, (m) => said.push(m));
    await vi.waitFor(() => expect(said.join('\n')).toContain('no reranking until the next start'));
    return { reranker, said: said.join('\n') };
  };

  it('does not use or keep a file that is not the one expected', async () => {
    const { reranker, said } = await started(async () => new Response('something else'));
    expect(said).toContain('is not the file it should be');
    expect(reranker.ready).toBe(false);
    expect(await reranker.score('q', ['p'])).toBeNull();
    expect(await readdir(folder)).toEqual([]);
  });

  it.each([
    ['the network is down', async () => { throw new TypeError('fetch failed'); }],
    ['the publisher refuses', async () => new Response('', { status: 503 })],
  ])('leaves search working when %s', async (_, answer) => {
    const { reranker } = await started(answer);
    expect(reranker.ready).toBe(false);
    expect(await reranker.score('q', ['p'])).toBeNull();
  });
});

describe('the process that reads', () => {
  const script = new URL('./fixtures/reader.mjs', import.meta.url).pathname;
  const start = (stuckMs?: number) => startReader(script, {}, stuckMs);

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
    await expect(startReader(script, { broken: true })).rejects.toThrow('ended with code 3');
    vi.stubEnv('OPENAI_API_KEY', 'sk-test');
    expect(await (await start()).score('secrets', [], 10_000)).toEqual([]);
    vi.unstubAllEnvs();
  });
});

// Fetches 70 to 140 MB and the runtime, so only where asked for. CI does, on Linux.
describe.runIf(process.env.TEST_RERANKER === '1')('the real reranker', () => {
  it('finds the passage that answers, and gives up when it runs out of time', { timeout: 600_000 }, async () => {
    const said: string[] = [];
    const log = (m: string) => { said.push(m); };
    const reranker = crossEncoder(folder, log, 60_000);
    await vi.waitFor(() => { if (!reranker.ready) throw new Error(said.join('\n')); }, { timeout: 540_000, interval: 500 });
    const scores = await reranker.score('Which hotel did I pick in Lisbon?', ['User: The weather was nice today', 'User: I booked the Alfama guesthouse for our Lisbon stay', 'User: Fix the failing test in parser.ts']);
    expect(scores).toHaveLength(3);
    expect(scores![1]).toBeGreaterThan(Math.max(scores![0]!, scores![2]!) + 5);

    // Everything else goes on meanwhile.
    let longest = 0;
    let last = performance.now();
    const beat = setInterval(() => { longest = Math.max(longest, performance.now() - last); last = performance.now(); }, 10);
    expect(await reranker.score('Which hotel?', Array.from({ length: 24 }, () => 'a longer passage about hotels '.repeat(60)))).toHaveLength(24);
    clearInterval(beat);
    expect(longest).toBeLessThan(500);

    const hurried = crossEncoder(folder, log, -1);
    await vi.waitFor(() => { if (!hurried.ready) throw new Error(said.join('\n')); }, { timeout: 60_000, interval: 200 });
    expect(await hurried.score('q', ['p'])).toBeNull();
  });
});
