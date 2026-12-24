import { afterEach, describe, expect, it } from 'vitest';
import type { Reranker } from '../src/core/models.js';
import { openTest } from './helpers.js';

let close = async () => {};
afterEach(() => close());

/** Likes passages that hold `word`, and keeps what it was given to read. */
function likes(word: string, more: Partial<Reranker> = {}): Reranker & { read: string[][] } {
  const read: string[][] = [];
  return { name: 'test', ready: true, read, score: async (_, passages) => { read.push(passages); return passages.map((p) => (p.includes(word) ? 8 : -8)); }, ...more };
}

async function withTurns(reranker: Reranker | undefined, turns: { session: string; user: string; assistant?: string }[]) {
  const t = await openTest({ reranker });
  close = t.close;
  const { memory } = await (await t.person()).connect('claude-code', { channel: 'hook' });
  await memory.ingest(turns.map((x, i) => ({ turn: `${i}`, at: new Date(Date.UTC(2026, 0, 5, 9, i)), assistant: 'Noted.', ...x })));
  return { memory, service: t.service };
}
const BIKES = [
  { session: 'a', user: 'My bicycle is a red bicycle, best bicycle ever' },
  { session: 'b', user: 'The bicycle needs a new chain from Tandem Works' },
];

describe('reranking', () => {
  it('is not needed', async () => {
    const { memory } = await withTurns(undefined, BIKES);
    expect((await memory.recall({ query: 'bicycle' })).items[0]!.text).toContain('red bicycle');
  });

  it('puts first what the reranker finds the better answer', async () => {
    const { memory } = await withTurns(likes('Tandem'), BIKES);
    const { items } = await memory.recall({ query: 'bicycle' });
    expect(items[0]!.text).toContain('Tandem Works');
    expect(items.map((x) => x.score)).toEqual(items.map((x) => x.score).toSorted((a, b) => b - a));
  });

  it('gives it the date and what the user said just before', async () => {
    const reranker = likes('x');
    const { memory } = await withTurns(reranker, [{ session: 'a', user: 'Which hotel in Lisbon?' }, { session: 'a', user: 'The second bicycle one' }, { session: 'b', user: 'Another bicycle' }]);
    await memory.recall({ query: 'bicycle' });
    expect(reranker.read[0]).toContain('Conversation on Monday 05 January 2026\nBefore: Which hotel in Lisbon?\nUser: The second bicycle one\nAssistant: Noted.');
    expect(reranker.read[0]).toContain('Conversation on Monday 05 January 2026\nUser: Another bicycle\nAssistant: Noted.');
  });

  it('reads at most three turns of one conversation', async () => {
    const reranker = likes('x');
    const { memory } = await withTurns(reranker, [...Array.from({ length: 6 }, (_, i) => ({ session: 'a', user: `bicycle number ${i}` })), { session: 'b', user: 'one more bicycle' }]);
    await memory.recall({ query: 'bicycle' });
    expect(reranker.read[0]).toHaveLength(4);
  });

  it('still returns the other turns of that conversation when there is room, after what was read', async () => {
    const { memory } = await withTurns(likes('bicycle'), [...Array.from({ length: 8 }, (_, i) => ({ session: 'a', user: `bicycle number ${i}` })), { session: 'b', user: 'one more bicycle in a much longer sentence about other things' }]);
    const { items } = await memory.recall({ query: 'bicycle', budget: 8000 });
    expect(items).toHaveLength(9);
    expect(items.slice(0, 4).some((i) => i.text.includes('one more bicycle'))).toBe(true);
    expect((await memory.recall({ query: 'bicycle', limit: 4 })).items.some((i) => i.text.includes('one more bicycle'))).toBe(true);
  });

  it('never shows it, or lets it show, what a connection may not see', async () => {
    const reranker = likes('secret');
    const t = await openTest({ reranker });
    close = t.close;
    const person = await t.person();
    const work = await person.connect('claude-code', { channel: 'hook', writeSpace: 'work' });
    const home = await person.connect('codex', { channel: 'hook', writeSpace: 'personal' });
    await work.memory.ingest([{ session: 'w', turn: '1', user: 'the secret bicycle' }]);
    await home.memory.ingest([{ session: 'h', turn: '1', user: 'my bicycle' }, { session: 'h2', turn: '1', user: 'your bicycle' }]);
    const { text } = await home.memory.recall({ query: 'bicycle' });
    expect(text).not.toContain('secret');
    expect(reranker.read.flat().join()).not.toContain('secret');
  });

  it.each([
    ['is not ready', likes('Tandem', { ready: false })],
    ['has no opinion', likes('Tandem', { score: async () => null })],
  ])('keeps the normal order when it %s', async (_, reranker) => {
    const { memory } = await withTurns(reranker, BIKES);
    expect((await memory.recall({ query: 'bicycle' })).items[0]!.text).toContain('red bicycle');
  });

  it('is left out of what hooks ask before every prompt', async () => {
    const reranker = likes('Tandem');
    const { memory } = await withTurns(reranker, BIKES);
    await memory.recall({ query: 'bicycle chain from Tandem Works', mode: 'auto' });
    expect(reranker.read).toEqual([]);
  });

  it('is reported with the other settings', async () => {
    const t = await openTest({ reranker: likes('x') });
    close = t.close;
    expect((await t.service.stats((await t.person()).userId)).reranker).toEqual({ model: 'test', ready: true });
  });
});
