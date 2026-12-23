import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { meaning } from '../src/core/meaning.js';
import { days } from '../src/core/when.js';
import { openTest } from './helpers.js';

const alike = (a: string, b: string) => meaning(a)!.reduce((sum, x, i) => sum + x * meaning(b)![i]!, 0);
let t: Awaited<ReturnType<typeof openTest>>;
beforeAll(async () => { t = await openTest(); });
afterAll(() => t.close());

describe('the built-in search by meaning', () => {
  it('puts related sentences close together and others apart', () => {
    expect(alike('my puppy is sick', 'the dog needs a vet')).toBeGreaterThan(0.4);
    expect(alike('my puppy is sick', 'deploy the billing service')).toBeLessThan(0.2);
  });

  it('gives no opinion on languages it does not know, or on no words at all', () => {
    for (const text of ['Tháng trước tôi chuyển đến căn hộ mới gần sông', '上个月我搬到了河边的新公寓', 'Letzten Monat bin ich in eine neue Wohnung am Fluss gezogen', '???', '']) expect(meaning(text)).toBeNull();
  });

  it('finds what was said in other words, as soon as it is saved', async () => {
    const a = await (await t.person()).connect('codex');
    await a.memory.ingest([
      { session: 's1', turn: '1', user: 'Biscuit the labrador turned three', assistant: 'Happy birthday, Biscuit!' },
      { session: 's2', turn: '1', user: 'the invoice export times out', assistant: 'Raised the limit.' },
    ]);
    await a.memory.remember({ text: 'Allergic to shellfish', kind: 'profile' });
    expect((await a.memory.recall({ query: 'which dog breed do I own' })).items[0]!.text).toContain('Biscuit');
    expect((await a.memory.recall({ query: 'can I eat seafood' })).items[0]!.text).toBe('Allergic to shellfish');
  });

  it('stays quiet when a long prompt has nothing to do with what it knows', async () => {
    const a = await (await t.person()).connect('codex');
    await a.memory.ingest(['plan the garden beds for spring', 'compare two savings accounts', 'the kitchen tap drips again', 'book a table for my sister\'s birthday'].map((user, i) => ({ session: `s${i}`, turn: '1', user, assistant: 'Done, and I wrote down the steps for the next time you ask about it.' })));
    const prompt = 'Refactor the payment webhook handler so that every event is verified, stored once and processed in a queue. '.concat(
      'The handler lives in the api folder. Today it does the work inside the request, which times out when the bank is slow, and the bank then sends the event again. ',
      'Write tests for duplicate events, for events that arrive in the wrong order and for a queue that is down. Keep the public interface as it is, and tell me which steps you took.');
    expect((await a.memory.recall({ query: prompt, mode: 'auto' })).items).toHaveLength(0);
    expect((await a.memory.recall({ query: 'did we fix the kitchen tap?', mode: 'auto' })).items).toHaveLength(1);
  });
});

describe('days in a question', () => {
  const now = new Date(2026, 5, 17, 15, 30); // A Wednesday.
  const of = (text: string) => { const d = days(text, now); return d && [d.from, d.to].map((x) => `${x.getMonth() + 1}/${x.getDate()}/${x.getFullYear()}`).join(' '); };

  it('understands relative days, weekdays, months and dates', () => {
    expect(of('what did we fix yesterday?')).toBe('6/16/2026 6/17/2026');
    expect(of('who did I meet last Tuesday')).toBe('6/16/2026 6/17/2026');
    expect(of('what broke on Wednesday')).toBe('6/10/2026 6/11/2026');
    expect(of('the book I finished 5 days ago')).toBe('6/11/2026 6/14/2026');
    expect(of('appointments in March')).toBe('3/1/2026 4/1/2026');
    expect(of('trips in November')).toBe('11/1/2025 12/1/2025');
    expect(of('what happened on 3 May 2024')).toBe('5/2/2024 5/5/2024');
    const [from, to] = [days('what did I buy two weeks ago', now)!.from, days('what did I buy two weeks ago', now)!.to];
    expect(from.getTime()).toBeLessThan(new Date(2026, 5, 3).getTime());
    expect(to.getTime()).toBeGreaterThan(new Date(2026, 5, 4).getTime());
  });

  it('is not fooled by words that only look like dates', () => {
    for (const text of ['may I ask something', 'march on', 'the last day of school', 'everything since March', 'how long ago was that', 'version 12']) expect(days(text, now)).toBeNull();
  });

  it('brings back the work of a day even when no word matches', async () => {
    const a = await (await t.person()).connect('codex');
    const ago = (n: number) => new Date(Date.now() - n * 86_400_000);
    await a.memory.ingest([
      { session: 's1', turn: '1', user: 'rename the billing tables', assistant: 'Renamed.', at: ago(9) },
      { session: 's2', turn: '1', user: 'tidy the release notes', assistant: 'Tidied.', at: ago(3) },
    ]);
    const { items } = await a.memory.recall({ query: 'what were we up to 3 days ago?' });
    expect(items[0]!.text).toContain('release notes');
  });
});
