/** One conversation of Claude Code comes in twice: turn by turn from its hooks, and later from its transcript. Both have to agree on what a turn is. */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { connect } from '../src/adapters/connect.js';
import { runHook } from '../src/adapters/hook.js';
import { Stream } from 'effect';
import { importers } from '../src/importers/index.js';
import { openApp, openTest, origin } from './helpers.js';

let t: Awaited<ReturnType<typeof openTest>>;
beforeAll(async () => { t = await openTest(); vi.stubGlobal('fetch', (await openApp(t)).fetch); });
afterAll(async () => { vi.unstubAllGlobals(); await t.close(); });

const SESSION = '11111111-2222-4333-8444-555555555555';
/** Without an answer, the user pressed Esc, after `partly` was said. `later` is the answer to a background task that reported back. */
interface Said { prompt: string; answer?: string; partly?: string; later?: string }
const STORIES: Record<string, Said[]> = {
  'every prompt was answered': [{ prompt: 'my doctor is Dr Okapi', answer: 'Noted.' }, { prompt: 'draft the letter', answer: 'Dear Dr Okapi' }],
  'Esc was pressed': [{ prompt: 'my doctor is Dr Okapi' }, { prompt: 'and draft the letter', answer: 'Dear Dr Okapi' }],
  'Esc was pressed in the middle of an answer': [{ prompt: 'my doctor is Dr Okapi', partly: 'Let me' }, { prompt: 'and draft the letter', answer: 'Dear Dr Okapi' }],
  'the same words were sent again after Esc': [{ prompt: 'write to Dr Okapi' }, { prompt: 'write to Dr Okapi', answer: 'Dear Dr Okapi' }],
  'a background task reported back': [{ prompt: 'my doctor is Dr Okapi, look her up', answer: 'Looking.', later: 'Dr Okapi is at the Heron clinic.' }],
  'the same words were typed twice': [{ prompt: 'continue', answer: 'Dr Okapi, part one' }, { prompt: 'continue', answer: 'Dr Okapi, part two' }],
};

/** Plays a story as Claude Code would, and returns what the hooks had saved and a way to import the transcript. */
async function play(story: Said[], named: boolean) {
  const p = await t.person();
  const home = mkdtempSync(join(tmpdir(), 'am-claude-'));
  connect('claude-code', { url: origin, token: (await p.connect('claude-code')).token, home });
  const lines: object[] = [];
  let now = '';
  const hook = (event: string, more: object) => runHook('claude-code', event, JSON.stringify({ session_id: SESSION, cwd: home, ...(named && { prompt_id: now }), ...more }), { HOME: home });
  const line = (more: object) => lines.push({ sessionId: SESSION, uuid: `u${lines.length}`, timestamp: new Date().toISOString(), cwd: home, ...more });
  const prompt = async (content: string, more: object = {}) => {
    now = `p${lines.length}`;
    line({ type: 'user', promptId: now, message: { role: 'user', content }, ...more });
    await hook('prompt', { prompt: content });
  };
  const answer = async (text: string, ended = true) => {
    line({ type: 'assistant', message: { id: `m${lines.length}`, content: [{ type: 'text', text }] } });
    if (ended) await hook('stop', { last_assistant_message: text });
  };
  for (const s of story) {
    await prompt(s.prompt);
    if (s.partly) await answer(s.partly, false);
    if (s.answer) await answer(s.answer); else line({ type: 'user', promptId: now, message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] } });
    if (s.later) {
      await prompt('<task-notification>done</task-notification>', { origin: { kind: 'task-notification' } });
      await answer(s.later);
    }
  }
  const projects = join(home, '.claude/projects');
  mkdirSync(join(projects, 'x'), { recursive: true });
  writeFileSync(join(projects, 'x', `${SESSION}.jsonl`), lines.map((l) => JSON.stringify(l)).join('\n'));
  const there = async () => (await p.owner.session('claude-code', SESSION)).map((e) => [e.user, e.assistant]);
  const bring = async () => {
    for await (const { events } of Stream.toAsyncIterable(importers['claude-code'].read(projects, {}))) await p.owner.ingest(events ?? [], { platform: 'claude-code' });
    return there();
  };
  return { owner: p.owner, captured: await there(), bring };
}

it.each(Object.entries(STORIES).flatMap(([name, story]) => [[name, true, story], [name, false, story]] as const))('when %s, an import adds nothing that the hooks have saved (named: %s)', async (_name, named, story) => {
  const { captured, bring } = await play(story, named);
  expect(captured.length).toBeGreaterThan(0);
  expect(await bring()).toEqual(captured);
});

it('a conversation that was erased stays erased, also the part that no hook had seen', async () => {
  for (const story of [...Object.values(STORIES), [...STORIES['every prompt was answered']!, { prompt: 'call Dr Okapi' }]]) {
    const { owner, bring } = await play(story, false);
    await owner.eraseEvents({ platform: 'claude-code', session: SESSION });
    expect(await bring()).toEqual([]);
  }
});

it('a conversation goes on after it was erased', async () => {
  const p = await t.person();
  const { memory } = await p.connect('claude-code');
  const turn = (n: number, at?: Date) => ({ session: 's', turn: String(n), user: `Question ${n}`, assistant: 'ok', at });
  await memory.ingest([turn(1)]);
  await p.owner.eraseEvents({ platform: 'claude-code', session: 's' });
  expect(await memory.ingest([turn(2, new Date(Date.now() - 60_000)), turn(3, new Date(Date.now() + 1000))])).toEqual({ stored: 1, duplicates: 0, erased: 1 });
});
