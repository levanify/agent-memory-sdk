import { describe, expect, it } from 'vitest';
import { folder, jsonl, run } from './helpers.js';

const S = '11111111-1111-4111-8111-111111111111';
let n = 0;
const base = (more: object) => ({ uuid: `u${++n}`, parentUuid: null, sessionId: S, isSidechain: false, cwd: '/Users/ann/code/atlas', timestamp: '2026-03-01T10:00:00.000Z', version: '2.1.0', ...more });
const user = (content: unknown, more: object = {}) => base({ type: 'user', message: { role: 'user', content }, ...more });
const says = (text: string, more: object = {}, id = `m${++n}`) => base({ type: 'assistant', message: { id, role: 'assistant', model: 'claude-opus-4-6', content: [{ type: 'text', text }] }, ...more });
const block = (content: object, id = `m${++n}`) => base({ type: 'assistant', message: { id, role: 'assistant', model: 'claude-opus-4-6', content: [content] } });
const session = (...records: unknown[]) => folder({ [`-Users-ann-code-atlas/${S}.jsonl`]: jsonl(...records) });

describe('claude-code', () => {
  it('makes one event of a prompt and the final answer', async () => {
    const { events, stats } = await run('claude-code', session(
      { type: 'permission-mode', permissionMode: 'default', sessionId: S },
      user('Which region is staging in?', { uuid: 'a', promptId: 'p1' }),
      block({ type: 'thinking', thinking: 'secret thoughts' }),
      says('Let me look.'),
      block({ type: 'tool_use', id: 't', name: 'Bash', input: { command: 'ls' } }),
      user([{ type: 'tool_result', tool_use_id: 't', content: 'raw output' }], { toolUseResult: { stdout: 'raw output' }, promptId: 'p1' }),
      says('Staging is in Singapore.', {}, 'final'), says('Production is in Tokyo.', {}, 'final'),
    ));
    expect(events).toEqual([{ session: S, turn: 'p1', user: 'Which region is staging in?', assistant: 'Staging is in Singapore.\n\nProduction is in Tokyo.', at: new Date('2026-03-01T10:00:00Z'), project: 'atlas' }]);
    expect(stats).toEqual({ files: 1, events: 1, facts: 0, skipped: {} });
  });

  it('skips what the user did not type', async () => {
    const { events } = await run('claude-code', session(
      user('<local-command-caveat>Caveat: ...</local-command-caveat>', { isMeta: true }),
      user('<command-name>/model</command-name>\n<command-message>model</command-message>\n<command-args>opus</command-args>'),
      user('<local-command-stdout>Set model to opus</local-command-stdout>'),
      user('This session is being continued from a previous conversation that ran out of context.', { isCompactSummary: true, isVisibleInTranscriptOnly: true }),
      user('subagent task', { isSidechain: true }), says('subagent answer', { isSidechain: true }),
      user('Real question <system-reminder>be nice</system-reminder>', { uuid: 'real' }),
      user('Base directory for this skill: /x', { isMeta: true }),
      says('Real answer'),
      user('nightly job', { isMeta: true, promptSource: 'system', turnOrigin: 'scheduled' }), says('Job done'),
      user('<bash-input>ls</bash-input>'), user('<bash-stdout>x</bash-stdout>'),
      user('Another Claude session sent a message: hi', { origin: { kind: 'peer', from: 'x' } }), says('Hello peer'),
      user('[Request interrupted by user]'),
      base({ type: 'assistant', isApiErrorMessage: true, message: { model: '<synthetic>', content: [{ type: 'text', text: 'API Error' }] } }),
    ));
    expect(events.map((e) => [e.turn, e.user, e.assistant])).toEqual([['real', 'Real question', 'Real answer']]);
  });

  it('keeps a slash command that carries a request, once somebody answered it', async () => {
    const { events, stats } = await run('claude-code', session(
      user('<command-message>fix</command-message>\n<command-name>/fix</command-name>\n<command-args>the login page</command-args>'), says('Fixed.'),
      user('<command-name>/clear</command-name>\n<command-args></command-args>'),
    ));
    expect(events.map((e) => [e.user, e.assistant])).toEqual([['/fix the login page', 'Fixed.']]);
    expect(stats.skipped).toEqual({ 'slash command': 1 });
  });

  it('adds words typed while the agent was working, and keeps what follows a background task as a turn of its own, as the hooks do', async () => {
    const { events } = await run('claude-code', session(
      user('Run the tests'), says('Started.'),
      base({ type: 'attachment', attachment: { type: 'queued_command', prompt: 'only the fast ones', commandMode: 'prompt' } }),
      base({ type: 'attachment', attachment: { type: 'queued_command', prompt: '<task-notification>x</task-notification>', commandMode: 'task-notification' } }),
      user('<task-notification><status>completed</status></task-notification>', { origin: { kind: 'task-notification' } }), says('All 40 pass.'),
    ));
    expect(events).toMatchObject([{ user: 'Run the tests\n\nonly the fast ones', assistant: 'Started.' }, { user: '', assistant: 'All 40 pass.' }]);
  });

  it('gives a forked turn the name it has in the parent session', async () => {
    const { events } = await run('claude-code', folder({ 'p/fork.jsonl': jsonl(
      user('Old question', { sessionId: 'fork', uuid: 'new-uuid', forkedFrom: { sessionId: S, messageUuid: 'old-uuid' } }), says('Old answer', { sessionId: 'fork' }),
      user('New question', { sessionId: 'fork', uuid: 'q2' }),
    ) }));
    expect(events.map((e) => [e.session, e.turn])).toEqual([[S, 'old-uuid'], ['fork', 'q2']]);
  });

  it('survives bad lines, missing fields and subagent files, and names turns the same every time', async () => {
    const path = folder({
      'p/s1.jsonl': jsonl('{"type":"user","mess', '[]', '', { type: 'user' }, { type: 'user', message: { content: 'No ids or dates' } }, { type: 'assistant', message: { content: 'Ok' } }, { type: 'brand-new-type', x: 1 }, { type: 'user', message: { content: 'Second' } }),
      'p/s1/subagents/agent-abc.jsonl': jsonl(user('from the parent agent')),
      'p/agent-old.jsonl': jsonl(user('from the parent agent')),
    });
    const first = await run('claude-code', path);
    expect(first.events.map((e) => [e.session, e.user, e.at])).toEqual([['s1', 'No ids or dates', undefined], ['s1', 'Second', undefined]]);
    expect(first.stats.skipped).toEqual({ 'malformed line': 2, 'prompt without text': 1, 'subagent transcript': 2 });
    expect((await run('claude-code', path)).events).toEqual(first.events);
    expect(new Set(first.events.map((e) => e.turn)).size).toBe(2);
  });

  it('does not take a home folder for a project, or a worktree for its own', async () => {
    const { events } = await run('claude-code', session(
      user('one', { cwd: '/Users/ann' }), says('ok'), user('two', { cwd: '/Users/ann/code/atlas/.claude/worktrees/fix-1' }), says('ok'), user('three', { cwd: 'C:\\work\\atlas' })));
    expect(events.map((e) => e.project)).toEqual([undefined, 'atlas', 'atlas']);
  });
});
