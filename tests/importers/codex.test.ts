import * as zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { folder, jsonl, run } from './helpers.js';

const T = '0199aaaa-1111-7222-8333-444444444444';
const T2 = '0199bbbb-1111-7222-8333-444444444444';
const at = '2026-02-03T04:05:06.000Z';
const line = (type: string, payload: object) => ({ timestamp: at, type, payload });
const meta = (more: object = {}) => line('session_meta', { id: T, session_id: T, timestamp: at, cwd: '/work/atlas', originator: 'codex_cli', cli_version: '1', source: 'cli', ...more });
const ev = (type: string, more: object = {}) => line('event_msg', { type, ...more });
const file = (id = T, day = '03') => `2026/02/${day}/rollout-2026-02-${day}T04-05-06-${id}.jsonl`;

const legacy = [
  meta(), ev('task_started', { turn_id: 't1' }),
  line('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>...</environment_context>' }] }),
  line('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Why is CI red?' }] }),
  ev('user_message', { message: '# Context from my IDE setup:\n\n## Open tabs:\n- a.ts\n\n## My request for Codex:\nWhy is CI red?', images: [] }),
  ev('agent_reasoning', { text: 'thinking' }),
  ev('agent_message', { message: 'Checking the logs.', phase: 'commentary' }),
  line('response_item', { type: 'function_call', name: 'shell', arguments: '{}', call_id: 'c' }),
  ev('user_message', { message: 'look at the lint job' }),
  ev('agent_message', { message: 'Lint fails on a.ts.', phase: 'final_answer' }),
  ev('task_complete', { turn_id: 't1', last_agent_message: 'Lint fails on a.ts.' }),
];
const wanted = { session: T, turn: 't1', user: 'Why is CI red?\n\nlook at the lint job', assistant: 'Lint fails on a.ts.', at: new Date(at), project: 'atlas' };

describe('codex', () => {
  it('reads a legacy rollout, steering included', async () => {
    const { events } = await run('codex', folder({ [file()]: jsonl(...legacy) }));
    expect(events).toEqual([wanted]);
  });

  it('reads a paginated rollout', async () => {
    const item = (i: object) => ev('item_completed', { thread_id: T, turn_id: 't1', item: i });
    const { events } = await run('codex', folder({ [file()]: jsonl(
      meta({ history_mode: 'paginated' }), ev('task_started', { turn_id: 't1' }),
      item({ type: 'UserMessage', id: 'i1', content: [{ type: 'text', text: 'Why is CI red?' }, { type: 'image', image_url: 'data:' }] }),
      item({ type: 'CommandExecution', id: 'i2', command: 'ls' }),
      item({ type: 'AgentMessage', id: 'i3', content: [{ type: 'Text', text: 'Lint fails.' }], phase: 'final_answer' }),
    ) }));
    expect(events).toMatchObject([{ turn: 't1', user: 'Why is CI red?', assistant: 'Lint fails.' }]);
  });

  it('reads the bare lines of 2025', async () => {
    const msg = (role: string, text: string) => ({ type: 'message', role, content: [{ type: role === 'user' ? 'input_text' : 'output_text', text }] });
    const { events, stats } = await run('codex', folder({ [file()]: jsonl(
      { id: T, timestamp: at, instructions: null }, msg('user', '<user_instructions>x</user_instructions>'), msg('user', 'Hi'), { type: 'reasoning', summary: [] },
      { record_type: 'state' }, msg('assistant', 'Hello'), msg('user', 'Bye'),
    ) }));
    expect(events).toEqual([
      { session: T, turn: 'n1', user: 'Hi', assistant: 'Hello', at: new Date(at) },
      { session: T, turn: 'n2', user: 'Bye', assistant: '', at: new Date(at) }]);
    expect(stats.skipped).toEqual({ 'injected message': 1 });
  });

  it('skips subagents and turns copied into a fork', async () => {
    const { events, stats } = await run('codex', folder({
      [file()]: jsonl(...legacy),
      [file(T2, '04')]: jsonl(meta({ id: T2, forked_from_id: T }), ...legacy, ev('task_started', { turn_id: 't2' }), ev('user_message', { message: 'And now?' }), ev('turn_aborted', { turn_id: 't2' })),
      [file('0199cccc-1111-7222-8333-444444444444', '05')]: jsonl(meta({ source: { subagent: { thread_spawn: { parent_thread_id: T, depth: 1 } } } }), ...legacy.slice(1)),
      [file('0199dddd-1111-7222-8333-444444444444', '06')]: jsonl(meta({ source: { subagent: 'review' } }), ...legacy.slice(1)),
    }));
    expect(events).toEqual([wanted, { session: T2, turn: 't2', user: 'And now?', assistant: '', at: new Date(at), project: 'atlas' }]);
    expect(stats.skipped).toEqual({ 'subagent transcript': 2, 'turn copied into a fork': 1 });
  });

  it.runIf('zstdCompressSync' in zlib)('reads compressed rollouts, once', async () => {
    const packed = zlib.zstdCompressSync(Buffer.from(jsonl(...legacy)));
    expect((await run('codex', folder({ [`${file()}.zst`]: packed }))).events).toEqual([wanted]);
    expect((await run('codex', folder({ [`${file()}.zst`]: packed, [file()]: jsonl(...legacy) }))).stats.files).toBe(1);
    const cut = await run('codex', folder({ [`${file()}.zst`]: packed.subarray(0, packed.length - 20) }));
    expect(cut.stats.skipped).toEqual({ 'empty file': 1 });
    const junk = await run('codex', folder({ [`${file()}.zst`]: 'not zstd at all' }));
    expect(Object.keys(junk.stats.skipped)[0]).toMatch(/^unreadable file/);
  });
});
