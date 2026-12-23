import { describe, expect, it } from 'vitest';
import { detectImporter, importers } from '../../src/importers/index.js';
import { folder, jsonl, run, zip } from './helpers.js';

describe('markdown', () => {
  it('reads Claude Code auto memory: one fact per file, kinds from the frontmatter, no index', async () => {
    const { facts, stats } = await run('markdown', folder({
      'MEMORY.md': '# Memory index\n- [Testing](feedback_testing.md) - real database\n',
      'feedback_testing.md': '---\nname: testing\ndescription: "x"\ntype: feedback\nmodified: 2026-02-01T00:00:00Z\n---\n\nUse a real database in tests.\n\n**Why:** mocks hid a bug.\n',
      'project_atlas.md': '---\nname: atlas\nmetadata:\n  type: project\n---\nAtlas ships on 3 March 2027.',
      'reference_board.md': '---\ntype: reference\n---\nBugs are tracked on the Atlas board.',
      'user_role.md': '---\ntype: user\n---\nData engineer in Singapore.',
    }), { project: 'atlas' });
    expect(facts.map((f) => [f.kind, f.text])).toEqual([
      ['preference', 'Use a real database in tests. **Why:** mocks hid a bug.'], ['project', 'Atlas ships on 3 March 2027.'],
      ['note', 'Bugs are tracked on the Atlas board.'], ['profile', 'Data engineer in Singapore.']]);
    expect(facts[0]).toMatchObject({ since: new Date('2026-02-01T00:00:00Z'), project: 'atlas' });
    expect(stats.skipped).toEqual({ 'index file': 1 });
  });

  it('reads Codex memories without its working files', async () => {
    const { facts, stats } = await run('markdown', folder({
      'memory_summary.md': "v1\n\n## User Profile\n\nAnn builds data tools.\n\n## User preferences\n\n- Always run the linter before finishing\n\n## What's in Memory\n\n### /work/atlas\n\n- atlas: ci, lint\n",
      'MEMORY.md': '# Task Group: atlas CI\nscope: CI fixes\napplies_to: cwd=/work/atlas; reuse_rule=safe\n\n## Task 1: fix lint\n\n### rollout_summary_files\n\n- rollout_summaries/a.md (cwd=/work/atlas)\n\n### keywords\n\n- lint, ci\n\n## Reusable knowledge\n\n- The lint job runs on Node 22 only [Task 1][Task 2]\n',
      'raw_memories.md': 'raw', 'rollout_summaries/a.md': 'raw', 'skills/x/SKILL.md': 'raw',
      'extensions/ad_hoc/notes/2026-01-01T00-00-00-tea.md': 'Ann drinks sencha.',
    }));
    expect(facts.map((f) => [f.kind, f.text, f.project])).toEqual([
      ['note', 'The lint job runs on Node 22 only', 'atlas'], ['note', 'Ann drinks sencha.', undefined],
      ['profile', 'Ann builds data tools.', undefined], ['preference', 'Always run the linter before finishing', undefined]]);
    expect(stats.skipped).toEqual({ 'Codex working file': 3 });
  });

  it('reads a pasted list of dated facts', async () => {
    const { facts } = await run('markdown', `${folder({ 'pasted.txt': [
      '```', '[2025-03-14] - Prefers British spelling in reports', '[March 3rd, 2025] - Lives in Singapore since 2019', '[date unknown] - Has a cat called Miso',
      '2024-11: Moved the blog to Astro and Cloudflare', '- [2025 report](https://x.test) is the baseline', '```'].join('\n') })}/pasted.txt`);
    expect(facts.map((f) => f.text)).toEqual(['Prefers British spelling in reports', 'Lives in Singapore since 2019', 'Has a cat called Miso', 'Moved the blog to Astro and Cloudflare', '[2025 report](https://x.test) is the baseline']);
    expect(facts.map((f) => (f.since as Date).toISOString().slice(0, 10)).filter((_, i) => i !== 2 && i !== 4)).toEqual(['2025-03-14', '2025-03-03', '2024-11-01']);
  });

  it('keeps nested bullets together, gives short ones their heading, and drops repeats', async () => {
    const { facts, stats } = await run('markdown', folder({ 'a.md': '# Notes\n\n## Test runner\n- vitest\n\n## How I like answers\n- Keep replies short:\n  - no preamble\n  - no emoji\n* Use metric units everywhere\ncontinued here\n\nA closing paragraph of plain prose.\n- VITEST\n', 'b.md': '## Test runner\n- vitest\n' }));
    expect(facts.map((f) => [f.kind, f.text])).toEqual([
      ['note', 'Test runner: vitest'], ['preference', 'Keep replies short: no preamble; no emoji'], ['preference', 'Use metric units everywhere continued here'],
      ['preference', 'A closing paragraph of plain prose.'], ['preference', 'How I like answers: VITEST']]);
    expect(stats.skipped).toEqual({ 'repeated fact': 1 });
  });

  it('splits long text into pieces of at most 500 characters and loses nothing', async () => {
    const sentences = Array.from({ length: 30 }, (_, i) => `Sentence number ${i} says something useful.`);
    const { facts } = await run('markdown', folder({ 'a.md': `---\nname: long one\ntype: project\n---\n${sentences.join(' ')}`, 'b.md': `- ${Array.from({ length: 900 }, (_, i) => (i % 7 ? '🍜' : String(i))).join('')}` }));
    expect(facts.every((f) => f.text.length <= 500 && f.text.isWellFormed())).toBe(true);
    const joined = facts.map((f) => f.text.replace('long one (continued): ', '')).join(' ');
    for (const s of sentences) expect(joined).toContain(s);
    expect(joined.match(/🍜/gu)).toHaveLength(771);
  });
});

describe('agent-memory', () => {
  const event = { type: 'event', id: 'e_1', space: 'work', project: null, platform: 'codex', client: null, session: 's', at: '2026-01-02T03:04:05.000Z', trust: 'user', user: 'q', assistant: 'a', turn: 't1' };
  const fact = { type: 'fact', id: 'f_1', text: 'Likes tea', kind: 'preference', status: 'active', space: 'personal', project: 'atlas', trust: 'user', platform: 'codex', since: '2026-01-01T00:00:00.000Z' };
  it('carries turns and current facts over, each space apart', async () => {
    const { batches, stats } = await run('agent-memory', folder({ 'x.jsonl': jsonl(
      { type: 'agent-memory', version: 1 }, fact, event, { ...fact, status: 'superseded', text: 'Likes coffee' }, { ...fact, status: 'archived' },
      { ...event, id: 'e_2', space: 'personal', turn: undefined, trust: 'external' }, { type: 'new-thing' }, { ...event, session: '' }, { ...fact, text: 'x'.repeat(501) }, { ...fact, kind: 'odd' }) }));
    const at = new Date(event.at);
    expect(batches).toEqual([
      { space: 'personal', facts: [{ text: 'Likes tea', kind: 'preference', project: 'atlas', since: new Date(fact.since) }], events: [{ session: 's', turn: 'e_2', user: 'q', assistant: 'a', at, platform: 'codex', external: true }] },
      { space: 'work', events: [{ session: 's', turn: 't1', user: 'q', assistant: 'a', at, platform: 'codex', external: false }] }]);
    expect(stats).toEqual({ files: 1, events: 2, facts: 1, skipped: { 'superseded fact': 1, 'archived fact': 1, 'unknown record': 1, 'invalid turn': 1, 'invalid fact': 2 } });
  });
});

describe('detectImporter', () => {
  it.each<[string | undefined, Record<string, string | Buffer>, string?]>([
    ['claude-code', { 'projects/p/s.jsonl': jsonl({ type: 'user', sessionId: 's', parentUuid: null, message: { content: 'x' } }), 'history.jsonl': jsonl({ display: 'x' }) }],
    ['codex', { 'sessions/2026/01/01/rollout-x.jsonl': jsonl({ timestamp: 'x', type: 'session_meta', payload: { id: 'x' } }) }],
    ['chatgpt', { 'conversations.json': '[{"id":"a","mapping":{}}]' }],
    ['chatgpt', { 'x.zip': zip({ 'conversations-000.json': '[{},{"id":"a","mapping":{}}]' }) }, 'x.zip'],
    ['claude', { 'x.zip': zip({ 'conversations.json': '[{"uuid":"a","chat_messages":[]}]' }) }, 'x.zip'],
    ['claude', { 'x.zip': zip({ 'memory/a.md': '- x' }) }, 'x.zip'],
    ['markdown', { 'a.md': '- x' }], ['markdown', { 'a.txt': 'x' }, 'a.txt'],
    ['agent-memory', { 'x.jsonl': jsonl({ type: 'agent-memory', version: 1 }) }, 'x.jsonl'],
    [undefined, { 'photo.jpg': 'x' }], [undefined, { 'x.zip': 'broken' }, 'x.zip'],
  ])('%s', async (name, files, inside = '') => {
    expect(await detectImporter(`${folder(files)}/${inside}`)).toBe(name);
  });

  it('describes every importer, and says when a path does not exist', async () => {
    expect(Object.values(importers).every((i) => i.describe.length > 5)).toBe(true);
    await expect(detectImporter('/no/such/place')).rejects.toThrow('ENOENT');
  });
});
