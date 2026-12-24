import { describe, expect, it } from 'vitest';
// @ts-expect-error The dashboard is plain browser JavaScript and ships without type declarations.
import * as logic from '../../web/js/logic.js';
import { HOST_IDS } from '../../src/adapters/hosts/types.js';
import { FactKind, SpaceName, MAX_FACT_CHARS, TRUST } from '../../src/types.js';

const now = new Date(2026, 11, 24, 15, 0);
const at = (day: number, hour = 12, month = 11, year = 2026) => new Date(year, month, day, hour).toISOString();

describe('grouping memories', () => {
  it('knows every kind the server has, and the same length limit', () => {
    expect(logic.KINDS.map((k: { kind: string }) => k.kind).sort()).toEqual([...FactKind.options].sort());
    expect(logic.MAX_FACT_CHARS).toBe(MAX_FACT_CHARS);
  });
  it('offers every platform that has hooks a key that may send conversations', () => {
    expect(logic.PLATFORMS.filter((p: { channel: string }) => p.channel === 'hook').map((p: { id: string }) => p.id).sort()).toEqual([...HOST_IDS].sort());
  });
  it('orders groups preferences first, keeps the order inside, and drops empty groups', () => {
    const facts = [{ id: 1, kind: 'note' }, { id: 2, kind: 'preference' }, { id: 3, kind: 'note' }];
    const groups = logic.groupByKind(facts);
    expect(groups.map((g: { title: string }) => g.title)).toEqual(['Preferences', 'Notes']);
    expect(groups[1].facts.map((f: { id: number }) => f.id)).toEqual([1, 3]);
  });
  it('has words for every trust level and treats an unknown one as the least trusted', () => {
    const words = Object.keys(TRUST).map((t) => logic.trustLabel(t).short);
    expect(new Set(words).size).toBe(4);
    expect(logic.trustLabel('something-new')).toEqual(logic.trustLabel('external'));
  });
});

describe('routes', () => {
  it('reads views, arguments and filters', () => {
    expect(logic.parseRoute('#/timeline/codex/a%2Fb%20c?space=work')).toEqual({ view: 'timeline', args: ['codex', 'a/b c'], params: { space: 'work' } });
  });
  it.each(['', '#', '#/', '#/nope/x?y=1', null])('goes home for %j', (hash) => {
    expect(logic.parseRoute(hash)).toEqual({ view: 'memory', args: [], params: {} });
  });
  it('survives a broken escape', () => {
    expect(logic.parseRoute('#/memory/%E0%A4%A').args).toEqual(['%E0%A4%A']);
  });
  it('reads back what it builds, and leaves out empty filters', () => {
    const hash = logic.buildRoute('timeline', ['claude-code', 'x?y=#1/2'], { q: 'a & b', space: '' });
    expect(hash).not.toContain('space');
    expect(logic.parseRoute(hash)).toEqual({ view: 'timeline', args: ['claude-code', 'x?y=#1/2'], params: { q: 'a & b' } });
  });
});

describe('dates and words', () => {
  it('names recent days and dates the rest', () => {
    expect(logic.formatDate(at(24, 1), now)).toBe('Today');
    expect(logic.formatDate(at(23, 23), now)).toBe('Yesterday');
    expect(logic.formatDate(at(3), now)).toBe('3 Dec');
    expect(logic.formatDate(at(3, 12, 2, 2025), now)).toBe('3 Mar 2025');
    expect(logic.formatDate('nonsense', now)).toBe('');
  });
  it('fits days into headings and sentences', () => {
    expect(logic.formatDay(at(17), now)).toBe('Thursday 17 Dec');
    expect(logic.formatDay(at(24), now)).toBe('Today');
    expect(logic.formatWhen(at(24), now)).toBe('today');
    expect(logic.formatWhen(at(17), now)).toBe('on 17 Dec');
  });
  it('says how long ago', () => {
    const before = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();
    expect(logic.formatAgo(null, now)).toBe('never');
    expect(logic.formatAgo(before(0.5), now)).toBe('just now');
    expect(logic.formatAgo(before(1), now)).toBe('1 minute ago');
    expect(logic.formatAgo(before(125), now)).toBe('2 hours ago');
    expect(logic.formatAgo(before(3 * 1440), now)).toBe('3 days ago');
    expect(logic.formatAgo(before(21 * 1440), now)).toBe('on 3 Dec');
  });
  it('counts, joins and shortens', () => {
    expect(logic.plural(1, 'memory', 'memories')).toBe('1 memory');
    expect(logic.plural(1200, 'turn')).toBe('1,200 turns');
    expect(logic.joinWords([])).toBe('');
    expect(logic.joinWords(['a', 'b', 'c'])).toBe('a, b and c');
    expect(logic.shorten('one two\nthree four', 15)).toBe('one two three…');
    expect(logic.shorten('short', 12)).toBe('short');
  });
  it('names platforms it has never met', () => {
    expect(logic.platformName('grok-bot')).toBe('Grok Bot');
    expect(logic.platformName('my_new-agent')).toBe('My new agent');
    expect(logic.platformName('agent-memory')).toBe('You');
    expect(logic.platformSlot('my_new-agent')).toBe(0);
  });
});

describe('timeline lanes', () => {
  const session = (platform: string, day: number) => ({ platform, session: `${platform}-${day}`, lastAt: at(day) });
  const draw = (cells: { stop: boolean; up: boolean; down: boolean }[]) => cells.map((c) => (c.stop ? 'o' : c.up && c.down ? '|' : ' ')).join('');

  it('runs a line from the newest to the oldest stop of each platform, through other rows and day headings', () => {
    const { lanes, days } = logic.layoutTimeline([session('codex', 24), session('claude-code', 24), session('zeta', 23), session('codex', 20)], now);
    expect(lanes).toEqual(['claude-code', 'codex', 'zeta']);
    expect(days.map((d: { label: string }) => d.label)).toEqual(['Today', 'Yesterday', 'Sunday 20 Dec']);
    expect(days.map((d: { rows: { cells: never[] }[] }) => d.rows.map((r) => draw(r.cells)))).toEqual([[' o ', 'o| '], [' |o'], [' o ']]);
    expect(days.map((d: { cells: never[] }) => draw(d.cells))).toEqual(['   ', ' | ', ' | ']);
  });
  it('ends the line at the first and last stop', () => {
    const { days } = logic.layoutTimeline([session('codex', 24), session('codex', 23)], now);
    expect(days[0].rows[0].cells[0]).toMatchObject({ stop: true, up: false, down: true });
    expect(days[1].rows[0].cells[0]).toMatchObject({ stop: true, up: true, down: false });
  });
  it('has nothing to draw for nothing', () => {
    expect(logic.layoutTimeline([], now)).toEqual({ lanes: [], days: [] });
  });
});

describe('erasure receipts', () => {
  const clients = [{ id: 'c1', name: 'Codex' }, { id: 'c2', name: 'ChatGPT' }];
  it('says what went and who may have read it, by name', () => {
    const words = logic.describeReceipt({ events: 2, facts: 1, requeued: 0, readBy: ['c1', 'c2'] }, clients);
    expect(words.removed).toBe('1 memory and 2 turns erased from this server.');
    expect(words.requeued).toBe('');
    expect(words.readBy).toBe('Codex and ChatGPT may already have read this. Erasing it here does not remove it from those apps.');
  });
  it('mentions turns that will be distilled again, and readers it cannot name', () => {
    const words = logic.describeReceipt({ events: 1, facts: 2, requeued: 1, readBy: ['gone'] }, clients);
    expect(words.requeued).toBe('1 other turn had a part in them and will be distilled again.');
    expect(words.readBy).toContain('a removed connection may already');
  });
  it('is plain when nobody read it', () => {
    expect(logic.describeReceipt({ events: 0, facts: 1, requeued: 0, readBy: [] }).readBy).toBe('No connection has read it.');
  });
});

describe('connections', () => {
  it.each(['work', ' Side Project ', 'a_b-1', 'x'.repeat(40)])('accepts the space %j the way the server does', (text) => {
    expect(SpaceName.safeParse(logic.toSpaceName(text)).success).toBe(true);
  });
  it.each(['', '-work', 'café', 'x'.repeat(41), 'a/b'])('refuses the space %j', (text) => {
    expect(logic.toSpaceName(text)).toBeNull();
  });
  it('lists the spaces in use, personal first, without disconnected ones', () => {
    expect(logic.spacesOf([
      { writeSpace: 'work', readSpaces: ['work', 'art'], revokedAt: null },
      { writeSpace: 'personal', readSpaces: ['personal'], revokedAt: null },
      { writeSpace: 'old', readSpaces: ['old'], revokedAt: at(1) },
    ])).toEqual(['personal', 'art', 'work']);
  });
  it('describes what a connection may do', () => {
    expect(logic.describeSpaces({ writeSpace: 'work', readSpaces: ['work'] })).toBe('Reads and saves to work');
    expect(logic.describeSpaces({ writeSpace: 'work', readSpaces: ['work', 'personal'] })).toBe('Saves to work, reads work and personal');
    expect(logic.describeSpaces({ writeSpace: 'work', readSpaces: ['personal'] })).toBe('Saves to work, reads personal');
  });
  it.each([
    ['https://memory.example.com', true], ['http://memory.example.com', false], ['https://localhost:8443', false],
    ['https://192.168.1.4', false], ['https://172.20.0.2', false], ['https://172.40.0.2', true], ['https://nas.local', false], ['https://[::1]:7497', false],
  ])('knows whether a chat app can reach %s', (origin, reachable) => {
    expect(logic.reachableFromInternet(origin)).toBe(reachable);
  });
  it('adds up usage, with and without a limit', () => {
    expect(logic.usageAgainstLimit({ monthInputTokens: 30, monthOutputTokens: 20, monthTokenLimit: 200 })).toEqual({ used: 50, limit: 200, share: 0.25 });
    expect(logic.usageAgainstLimit({ monthInputTokens: 300, monthOutputTokens: 0, monthTokenLimit: 200 }).share).toBe(1);
    expect(logic.usageAgainstLimit({ monthInputTokens: 30, monthOutputTokens: 20, monthTokenLimit: null }).share).toBeNull();
  });
});
