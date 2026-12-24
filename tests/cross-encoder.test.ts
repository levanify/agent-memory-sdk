import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { crossEncoder } from '../src/core/cross-encoder.js';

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

    const hurried = crossEncoder(folder, log, -1);
    await vi.waitFor(() => { if (!hurried.ready) throw new Error(said.join('\n')); }, { timeout: 60_000, interval: 200 });
    expect(await hurried.score('q', ['p'])).toBeNull();
  });
});
