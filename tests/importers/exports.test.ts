import { describe, expect, it } from 'vitest';
import { folder, run, zip } from './helpers.js';

const node = (id: string, parent: string | null, role: string, text: string, more: { meta?: object; content?: object; message?: object } = {}) => [id, {
  id, parent, message: { id, author: { role }, create_time: 1_750_000_000 + Number(id.replace(/\D/g, '')), content: more.content ?? { content_type: 'text', parts: [text] }, metadata: more.meta ?? {}, ...more.message },
}] as const;
const chat = (id: string, nodes: (readonly [string, unknown])[], more: object = {}) => ({ id, conversation_id: id, title: 't', create_time: 1_750_000_000, mapping: Object.fromEntries([['root', { id: 'root', parent: null, message: null }], ...nodes]), ...more });

const tree = chat('c1', [
  node('n1', 'root', 'user', '', { content: { content_type: 'user_editable_context', user_profile: 'x' } }),
  node('n2', 'n1', 'user', 'Best soup, first wording'), node('n3', 'n2', 'assistant', 'Old answer'),
  node('n4', 'n1', 'user', 'Best "soup" in Kyoto, [really]?'),
  node('n5', 'n4', 'assistant', '{"q":1}', { message: { recipient: 'web.run' } }),
  node('n6', 'n5', 'tool', 'results'),
  node('n7', 'n6', 'assistant', 'Let me think.'), node('n8', 'n7', 'assistant', '', { content: { content_type: 'thoughts', thoughts: [] } }),
  node('n9', 'n8', 'assistant', 'Try \uE200entity\uE202["place","Gion Ramen","x"]\uE201.\uE200cite\uE202turn0search1\uE201'),
  node('n10', 'n9', 'user', 'pic', { content: { content_type: 'multimodal_text', parts: [{ content_type: 'image_asset_pointer', asset_pointer: 'sediment://f' }, 'What is this?'] } }),
  node('n11', 'n10', 'assistant', 'A bowl.'), node('n12', 'n10', 'assistant', 'A better answer.'),
], { current_node: 'n12' });
const soup = [
  { session: 'c1', turn: 'n4', user: 'Best "soup" in Kyoto, [really]?', assistant: 'Try Gion Ramen.', at: new Date(1_750_000_004_000) },
  { session: 'c1', turn: 'n10', user: 'What is this?', assistant: 'A better answer.', at: new Date(1_750_000_010_000) }];

describe('chatgpt', () => {
  it('follows the current branch and leaves out the machinery', async () => {
    const { events } = await run('chatgpt', folder({ 'conversations.json': JSON.stringify([tree]) }));
    expect(events).toEqual(soup);
  });

  it('reads sharded zips, inside a folder of downloads too', async () => {
    const shards = { 'export/conversations-000.json': JSON.stringify([tree]), 'export/conversations-001.json': JSON.stringify([{}, chat('c2', [node('n1', null, 'user', 'Hi')])]), 'export/chat.html': 'x' };
    const path = folder({ 'export-part-0001.zip': zip(shards) });
    for (const p of [path, `${path}/export-part-0001.zip`]) {
      const { events, stats } = await run('chatgpt', p);
      expect(events.map((e) => e.session)).toEqual(['c1', 'c1', 'c2']);
      expect(stats).toMatchObject({ files: 2, skipped: { 'conversation without an id or messages': 1 } });
    }
  });

  it('takes the latest branch when none is marked, and links that run only downwards', async () => {
    const nodes = Object.fromEntries(Object.entries(tree.mapping).map(([id, n]) => [id, { ...(n as object), parent: undefined, children: Object.entries(tree.mapping).filter(([, c]) => (c as { parent: string }).parent === id).map(([k]) => k) }]));
    const { events } = await run('chatgpt', folder({ 'conversations.json': JSON.stringify([{ ...tree, current_node: 'gone', mapping: nodes }]) }));
    expect(events).toEqual(soup);
  });

  it('loses only the damaged part of a file, and never loops', async () => {
    const loop = chat('c3', [node('n1', 'n2', 'user', 'a'), node('n2', 'n1', 'assistant', 'b')], { current_node: 'n2' });
    const good = JSON.stringify(tree);
    const { events, stats } = await run('chatgpt', folder({ 'conversations.json': `[${good}, {"id": oops}, null, ${JSON.stringify(loop)}, ${good.slice(0, 300)}` }));
    expect(events.map((e) => e.session)).toEqual(['c1', 'c1', 'c3']);
    expect(stats.skipped).toEqual({ 'malformed record': 3 });
  });

  it('says so when there is nothing to read', async () => {
    await expect(run('chatgpt', folder({ 'notes.md': 'x' }))).rejects.toThrow('No conversations.json');
    await expect(run('chatgpt', '/no/such/place')).rejects.toThrow('ENOENT');
  });

  it('caps batches at 100 events', async () => {
    const many = Array.from({ length: 250 }, (_, i) => chat(`c${i}`, [node('n1', 'root', 'user', `Q${i}`)]));
    const { batches } = await run('chatgpt', folder({ 'conversations.json': JSON.stringify(many) }));
    expect(batches.map((b) => b.events!.length)).toEqual([100, 100, 50]);
  });
});

const ZERO = '00000000-0000-4000-8000-000000000000';
const msg = (uuid: string, parent: string | undefined, sender: string, content: unknown, second: number, more: object = {}) =>
  ({ uuid, ...(parent && { parent_message_uuid: parent }), sender, created_at: `2026-05-01T10:00:0${second}.000000+00:00`, text: '', content, ...more });
const t = (text: string) => ({ type: 'text', text });
const chats = [
  { uuid: 'k1', name: '', created_at: '2026-05-01T10:00:00Z', chat_messages: [
    msg('a', ZERO, 'human', [{ type: 'injected_prompt_block', prompt: 'date' }, t('Plan a trip')], 1),
    msg('b', 'a', 'assistant', [t('Old plan')], 2),
    msg('c', 'a', 'assistant', [{ type: 'thinking', thinking: 'hm' }, t('Searching.'), { type: 'tool_use', name: 'web_search', input: {} }, { type: 'tool_result', content: [] }, t('Go to Nara.')], 3),
    msg('d', 'c', 'human', [], 4, { attachments: [{ file_name: 'a.txt', extracted_content: 'pasted' }] }),
    msg('e', 'd', 'assistant', [t('Read it.')], 5),
  ] },
  { uuid: 'k2', chat_messages: [msg('y', undefined, 'assistant', undefined, 2, { text: 'Hello' }), msg('x', undefined, 'human', undefined, 1, { text: 'Hi' })] },
  { uuid: 'k3', chat_messages: [] },
];

describe('claude', () => {
  it('reads conversations, old and new', async () => {
    const { events, stats } = await run('claude', folder({ 'data.zip': '', 'conversations.json': JSON.stringify(chats) }));
    expect(events).toEqual([
      { session: 'k1', turn: 'a', user: 'Plan a trip', assistant: 'Go to Nara.', at: new Date('2026-05-01T10:00:01Z') },
      { session: 'k2', turn: 'x', user: 'Hi', assistant: 'Hello', at: new Date('2026-05-01T10:00:01Z') }]);
    expect(stats.skipped).toEqual({ 'prompt without text': 1, 'conversation without prompts': 1 });
  });

  it('reads memory from the data export, and leaves other Markdown alone', async () => {
    const memory = { conversations_memory: '**Work context**\n\nAnn is a data engineer.', memory_files: [
      { path: 'topics/tea.md', content: '---\nname: tea\n---\n- Drinks sencha every morning\n- Dislikes black tea a lot', updated_at: '2026-04-01T00:00:00Z' }] };
    const { facts } = await run('claude', folder({
      'conversations-000.zip': zip({ 'conversations.json': JSON.stringify(chats), 'artifacts/1/report.md': 'A report' }),
      'memories-000.zip': zip({ 'memories/acc.json': JSON.stringify(memory) }) }));
    expect(facts.map((f) => f.text)).toEqual(['**Work context** Ann is a data engineer.', 'Drinks sencha every morning', 'Dislikes black tea a lot']);
    expect(facts[1]!.since).toEqual(new Date('2026-04-01T00:00:00Z'));
  });

  it('reads the memory export', async () => {
    const { facts, events } = await run('claude', `${folder({ 'm.zip': zip({ 'memory/work.md': '---\nname: work\n---\n- Works at a museum in Osaka' }) })}/m.zip`);
    expect([facts.map((f) => f.text), events]).toEqual([['Works at a museum in Osaka'], []]);
  });

  it('reports a damaged download and reads the rest', async () => {
    const { events, stats } = await run('claude', folder({ 'conversations-000.zip': 'cut short', 'conversations.json': JSON.stringify(chats) }));
    expect(events).toHaveLength(2);
    expect(stats.skipped).toMatchObject({ 'unreadable file (not a complete zip file)': 1 });
  });
});
