/** What must hold for any input, tried with input that nobody thought of. `RANDOM_TIMES=30` tries as many times more; CI does at night. */
import { Effect, Schema, Stream } from 'effect';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as fc from 'fast-check';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { connect, disconnect } from '../src/adapters/connect.js';
import { HOST_IDS } from '../src/adapters/hosts/index.js';
import type { Memory } from '../src/runtime.js';
import type { Distiller } from '../src/core/models.js';
import { clean, wrap } from '../src/core/text.js';
import { days } from '../src/core/when.js';
import { IMPORTERS, importers, newStats } from '../src/importers/index.js';
import { EventInput, type SavedRecord } from '../src/types.js';
import { snapshot, tempHome } from './adapters/helpers.js';
import { fact, openTest } from './helpers.js';

const times = (few: number) => ({ numRuns: few * Number(process.env.RANDOM_TIMES ?? 1) });
let t: Awaited<ReturnType<typeof openTest>>;
beforeAll(async () => { t = await openTest(); });
afterAll(() => t.close());

async function records(m: Memory): Promise<SavedRecord[]> {
  const out: SavedRecord[] = [];
  for await (const lines of m.exportLines()) for (const line of lines.trim().split('\n')) out.push(JSON.parse(line) as SavedRecord);
  return out.slice(1).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
}
const texts = async (m: Memory) => (await records(m)).flatMap((r) => (r.type === 'event' ? [r.assistant] : r.type === 'fact' ? [r.text] : []));

// -- what is kept, however it is reported

/** One of a few turns, as a hook, a resumed session or an import may report it: again, longer, or as read from outside. */
const report = fc.record({ n: fc.integer({ min: 0, max: 3 }), words: fc.integer({ min: 1, max: 4 }), external: fc.boolean() });
const said = ({ n, words }: { n: number; words: number }) => Array.from({ length: words }, (_, i) => `answer${n} part${i}`).join('\n\n');
const asTurn = (r: { n: number; words: number; external: boolean }) => ({ session: 's', turn: String(r.n), user: `Question ${r.n}`, assistant: said(r), at: new Date(Date.UTC(2026, 0, 1, r.n)), external: r.external });

it('any order and repetition of reports keeps the whole of each turn once, and the lowest trust', () => fc.assert(fc.asyncProperty(fc.array(report, { minLength: 1, maxLength: 12 }), async (reports) => {
  const p = await t.person();
  const { owner } = p;
  const { memory } = await p.connect('codex');
  for (const r of reports) await memory.ingest([asTurn(r)]);
  const after = await records(owner);
  expect(after.map((r) => r.type === 'event' && [r.turn, r.assistant, r.trust]).sort()).toEqual([...new Set(reports.map((r) => r.n))].sort().map((n) => {
    const mine = reports.filter((r) => r.n === n);
    return [String(n), said({ n, words: Math.max(...mine.map((r) => r.words)) }), mine.some((r) => r.external) ? 'external' : 'user'];
  }));
  await memory.ingest(reports.map(asTurn));
  expect(await records(owner)).toEqual(after);
}), times(25)));

const step = fc.oneof(
  { weight: 4, arbitrary: fc.record({ do: fc.constant('turn' as const), n: fc.integer({ min: 0, max: 4 }) }) },
  { weight: 3, arbitrary: fc.record({ do: fc.constant('fact' as const), n: fc.integer({ min: 0, max: 4 }) }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constantFrom('erase' as const, 'forget' as const), n: fc.nat(20) }) },
);

it('what was erased never comes back, whatever is reported or imported again, and an export gives back the rest', () => fc.assert(fc.asyncProperty(fc.array(step, { minLength: 2, maxLength: 16 }), async (steps) => {
  const [p, q] = [await t.person(), await t.person()];
  const { memory } = await p.connect('codex');
  const turn = (n: number) => asTurn({ n, words: 1, external: false });
  const early: SavedRecord[] = [];
  const erased = new Set<string>();
  for (const s of steps) {
    if (s.do === 'turn') await memory.ingest([turn(s.n)]);
    else if (s.do === 'fact') { if (!erased.has(`Fact ${s.n}`)) await memory.remember({ text: `Fact ${s.n}` }); }
    else {
      const all = (await records(p.owner)).filter((r) => r.type !== 'erased');
      const found = all[s.n % (all.length || 1)];
      if (!found) continue;
      early.push(...all);
      if (found.type === 'fact' && s.do === 'forget') { await p.owner.archive(found.id).catch(() => {}); continue; }
      await (found.type === 'fact' ? p.owner.eraseFact(found.id, false) : p.owner.eraseEvents({ ids: [found.id] }));
      erased.add(found.type === 'fact' ? found.text : found.assistant);
    }
  }
  const after = await records(p.owner);
  if (early.length) await p.owner.restore(early);
  await memory.ingest([0, 1, 2, 3, 4].map(turn).filter((e) => erased.has(e.assistant)));
  for (const gone of erased) expect(await texts(p.owner)).not.toContain(gone);

  // Somebody else's server, or theirs after a disaster.
  const kept = await records(p.owner);
  if (kept.length) await q.owner.restore(kept);
  expect(await texts(q.owner)).toEqual(await texts(p.owner));
  const once = await records(q.owner);
  if (kept.length) await q.owner.restore(kept);
  expect(await records(q.owner)).toEqual(once);
  expect(after.length).toBeLessThanOrEqual(kept.length);
}), times(15)));

// Two agents, of which one can be muted, and their user. What anybody says is one of few things, so that they meet.
const story = fc.array(fc.oneof(
  { weight: 5, arbitrary: fc.record({ do: fc.constant('say' as const), by: fc.nat(1), n: fc.nat(3) }) },
  { weight: 4, arbitrary: fc.record({ do: fc.constant('replace' as const), by: fc.nat(1), n: fc.nat(3), which: fc.nat(5) }) },
  { weight: 4, arbitrary: fc.record({ do: fc.constant('talk' as const), by: fc.nat(1), n: fc.nat(5) }) },
  { weight: 4, arbitrary: fc.record({ do: fc.constantFrom('forget' as const, 'erase' as const, 'erase turn' as const, 'erase session' as const), which: fc.nat(9) }) },
  { weight: 6, arbitrary: fc.record({ do: fc.constantFrom('mute' as const, 'read' as const, 'import' as const, 'export' as const, 'put back' as const) }) },
), { minLength: 4, maxLength: 22, size: 'max' });

type Story = typeof story extends fc.Arbitrary<infer T> ? T : never;
/** Each of these went wrong once. */
const WENT_WRONG: [Story][] = [
  [[{ do: 'import' }, { do: 'forget', which: 0 }, { do: 'import' }]],
  [[{ do: 'talk', by: 0, n: 0 }, { do: 'erase session', which: 0 }, { do: 'talk', by: 0, n: 2 }]],
  [[{ do: 'talk', by: 0, n: 0 }, { do: 'talk', by: 0, n: 3 }, { do: 'read' }, { do: 'erase turn', which: 0 }]],
  [[{ do: 'say', by: 0, n: 0 }, { do: 'replace', by: 1, n: 1, which: 0 }, { do: 'mute' }]],
  [[{ do: 'say', by: 1, n: 0 }, { do: 'say', by: 0, n: 0 }, { do: 'mute' }]],
  [[{ do: 'say', by: 0, n: 2 }, { do: 'replace', by: 1, n: 0, which: 0 }, { do: 'mute' }, { do: 'say', by: 0, n: 0 }, { do: 'replace', by: 0, n: 1, which: 0 }, { do: 'mute' }]],
  [[{ do: 'talk', by: 0, n: 3 }, { do: 'read' }, { do: 'talk', by: 0, n: 0 }, { do: 'replace', by: 0, n: 0, which: 0 }, { do: 'erase session', which: 0 }]],
  [[{ do: 'talk', by: 0, n: 3 }, { do: 'read' }, { do: 'talk', by: 0, n: 0 }, { do: 'forget', which: 0 }, { do: 'erase turn', which: 0 }]],
  [[{ do: 'say', by: 0, n: 0 }, { do: 'replace', by: 1, n: 1, which: 0 }, { do: 'say', by: 0, n: 0 }, { do: 'replace', by: 0, n: 1, which: 0 }, { do: 'mute' }]],
  [[{ do: 'say', by: 0, n: 0 }, { do: 'replace', by: 1, n: 1, which: 0 }, { do: 'say', by: 0, n: 0 }, { do: 'forget', which: 0 }, { do: 'mute' }]],
  [[{ do: 'say', by: 0, n: 1 }, { do: 'export' }, { do: 'erase', which: 0 }, { do: 'say', by: 0, n: 1 }, { do: 'replace', by: 0, n: 0, which: 0 }, { do: 'put back' }]],
  [[{ do: 'say', by: 0, n: 3 }, { do: 'replace', by: 1, n: 1, which: 0 }, { do: 'say', by: 0, n: 3 }, { do: 'replace', by: 0, n: 0, which: 1 }, { do: 'erase', which: 0 }, { do: 'mute' }]],
  [[{ do: 'say', by: 0, n: 3 }, { do: 'replace', by: 1, n: 0, which: 0 }, { do: 'say', by: 1, n: 3 }, { do: 'replace', by: 0, n: 0, which: 0 }, { do: 'mute' }]],
  [[{ do: 'import' }, { do: 'replace', by: 0, n: 0, which: 0 }, { do: 'say', by: 0, n: 1 }, { do: 'replace', by: 1, n: 2, which: 1 }, { do: 'mute' }, { do: 'replace', by: 0, n: 2, which: 0 }, { do: 'forget', which: 3 }, { do: 'mute' }]],
];

/** A model that finds in a turn what it is about, together with every other turn about the same. */
const reader: Distiller = {
  name: 'reader',
  complete: async ({ user }) => {
    const turns = user.split('\n').flatMap((l) => (l.startsWith('{"turn"') ? [JSON.parse(l) as { turn: number; user: string }] : []));
    const facts = [...new Set(turns.map((x) => x.user.split(':')[0]!))].map((about) => fact(`${about} matters`, turns.filter((x) => x.user.startsWith(`${about}:`)).map((x) => x.turn)));
    return { json: { facts, outdated: [], said_again: [] }, inputTokens: 1, outputTokens: 1 };
  },
};

it('what was erased, forgotten or replaced is never seen again, and nothing else is ever lost', async () => {
  const own = await openTest({ distiller: reader });
  const turn = (n: number) => ({ session: `s${n % 2}`, turn: String(n), user: `Topic ${n % 3}: question ${n}`, assistant: `answer ${n}`, at: new Date(Date.UTC(2026, 0, 1 + n)) });
  const drawn = (n: number) => `Topic ${n % 3} matters`;
  const thing = (n: number) => `Thing ${n}`;
  try {
    await fc.assert(fc.asyncProperty(story, async (steps) => {
      const p = await own.person();
      const agents = [await p.connect('codex'), await p.connect('codex')];
      let muted = false;
      let file: SavedRecord[] = [];
      // What the user knows. `gone` must not be seen, `kept` must be, and `hidden` was replaced by the one that can be muted.
      const [gone, kept, hidden, erased] = [new Set<string>(), new Set<string>(), new Set<string>(), new Set<string>()];
      const turns = new Map<number, number>();
      const away = new Set<number>();
      const leave = (text: string) => { gone.add(text); kept.delete(text); hidden.delete(text); };
      const last = new Map<string, number>();
      const unsure = new Set<string>();
      const said = (text: string, by: number) => { last.set(text, by); gone.delete(text); erased.delete(text); hidden.delete(text); if (by === 0) kept.add(text); };
      /** What a fact had replaced and is not there beside it. What is there again stands on its own from now on. */
      const history = async (id: string, now: { text: string }[], copies = false) => {
        const all = (await records(await owner())).filter((r) => r.type === 'fact');
        const line = new Set([id]);
        for (let size = 0; size < line.size;) {
          size = line.size;
          const words = new Set(all.filter((r) => line.has(r.id)).map((r) => r.text));
          for (const r of all) if ((r.replacedBy && line.has(r.replacedBy)) || (copies && words.has(r.text))) line.add(r.id);
        }
        const itself = all.find((r) => r.id === id)?.text;
        return [...new Set(all.filter((r) => line.has(r.id)).map((r) => r.text))].filter((x) => {
          if (x === itself) return false;
          // The muted one says it still, where nobody sees it now.
          if (muted && last.get(x) === 1) { kept.delete(x); hidden.delete(x); return false; }
          if (!now.some((f) => f.text === x)) {
            if (all.every((r) => r.text !== x || line.has(r.id))) return true;
            // Said another time too, and closed by another one then.
            kept.delete(x);
            return false;
          }
          if (muted) hidden.delete(x); else if (last.get(x) === 1) kept.delete(x);
          return false;
        });
      };
      const owner = async () => (await p.at(null)).owner;
      const active = async (m: Memory) => (await m.facts({ status: 'active', limit: 500 })).facts;
      const listed = async () => (await active(await owner())).sort((a, b) => a.text.localeCompare(b.text));
      const check = async (after: string) => {
        const seen = (await listed()).map((f) => f.text);
        expect(new Set(seen).size, `twice after ${after}`).toBe(seen.length);
        expect(seen.filter((x) => gone.has(x)), `seen after ${after}`).toEqual([]);
        expect([...kept].filter((x) => !seen.includes(x) && (muted || !hidden.has(x))), `lost after ${after}`).toEqual([]);
      };
      for (const s of steps) {
        if ('by' in s) {
          const memory = await agents[s.by]!.again();
          if (s.do === 'talk') {
            await memory.ingest([turn(s.n)]);
            if (!away.has(s.n) && !turns.has(s.n)) turns.set(s.n, s.by);
          } else if (s.do === 'say') {
            // What a muted agent says is written down, and heard once it is no longer muted.
            await memory.remember({ text: thing(s.n) });
            said(thing(s.n), s.by);
          } else if (!(muted && s.by === 1)) {
            const now = await listed();
            const all = now.filter((f) => f.text !== thing(s.n));
            const old = all[s.which % (all.length || 1)];
            if (!old) continue;
            const older = s.by === 0 ? await history(old.id, now) : [];
            await memory.remember({ text: thing(s.n), replaces: [old.id] });
            said(thing(s.n), s.by);
            if (s.by === 1) hidden.add(old.text);
            else {
              leave(old.text);
              for (const x of older) if (x !== thing(s.n)) leave(x);
            }
          }
        } else if (s.do === 'mute') {
          muted = !muted;
          await own.service.connections.update(p.userId, agents[1]!.client.id, { muted });
        } else if (s.do === 'read') await own.service.distil(p.userId);
        else if (s.do === 'export') file = (await records(await owner())).slice(0, 500);
        else if (s.do === 'put back') { if (file.length) await (await owner()).restore(file); }
        else if (s.do === 'import') {
          for (const n of [0, 1]) await (await owner()).remember({ text: thing(n) }, { platform: 'markdown' }).catch(() => {});
        } else if (!('which' in s)) continue;
        else if (s.do === 'forget' || s.do === 'erase') {
          const all = await listed();
          const f = all[s.which % (all.length || 1)];
          if (!f) continue;
          if (s.do === 'forget') { await (await owner()).archive(f.id); leave(f.text); continue; }
          const older = await history(f.id, all, true);
          await (await owner()).eraseFact(f.id, false);
          leave(f.text); erased.add(f.text);
          // What it had replaced goes too. The same words may stay where they were said another time.
          for (const x of older) { kept.delete(x); hidden.delete(x); unsure.add(x); }
        } else {
          const all = [...turns.keys()];
          const n = all[s.which % (all.length || 1)];
          if (n === undefined) continue;
          const found = (await records(await owner())).filter((r) => r.type === 'event' && (s.do === 'erase turn' ? r.turn === String(n) : r.session === `s${n % 2}`));
          if (!found.length) continue;
          await (await owner()).eraseEvents(s.do === 'erase turn' ? { ids: found.flatMap((r) => ('id' in r ? [r.id] : [])) } : { platform: 'codex', session: `s${n % 2}` });
          for (const r of found) if (r.type === 'event') { away.add(Number(r.turn)); turns.delete(Number(r.turn)); erased.add(r.assistant); }
          // Also what a muted agent had said there, and what is reported of it later.
          if (s.do === 'erase session') for (const x of [0, 1, 2, 3, 4, 5]) if (x % 2 === n % 2) { away.add(x); turns.delete(x); erased.add(`answer ${x}`); }
        }
        await check(s.do);
        const all = JSON.stringify((await records(await owner())).filter((r) => r.type !== 'erased'));
        expect([...erased].filter((x) => all.includes(`"${x}"`)), `still there after ${s.do}`).toEqual([]);
      }
      // Every turn that is still here has been read.
      if (muted) await own.service.connections.update(p.userId, agents[1]!.client.id, { muted: false });
      muted = false;
      await own.service.distil(p.userId);
      for (const n of turns.keys()) if (![gone, hidden, unsure].some((s) => s.has(drawn(n)))) kept.add(drawn(n));
      await check('the end');
      const elsewhere = await own.person();
      const all = await records(await owner());
      if (all.length) await elsewhere.owner.restore(all);
      expect((await active(elsewhere.owner)).map((f) => f.text).sort()).toEqual((await listed()).map((f) => f.text));
    }), { ...times(20), examples: WENT_WRONG });
  } finally { await own.close(); }
});

it('a connection reads exactly the spaces it was given, without what a muted one wrote', () => fc.assert(fc.asyncProperty(
  fc.array(fc.record({ space: fc.constantFrom('personal', 'work', 'health'), muted: fc.boolean() }), { minLength: 1, maxLength: 4 }), fc.uniqueArray(fc.constantFrom('personal', 'work', 'health'), { minLength: 1 }),
  async (writers, readSpaces) => {
    const p = await t.person();
    for (const [i, { space, muted }] of writers.entries()) {
      const { client, memory } = await p.connect('codex', { writeSpace: space });
      await memory.remember({ text: `Fact of writer ${i}` });
      await memory.ingest([{ session: `s${i}`, turn: '1', user: `Turn of writer ${i}`, assistant: 'ok' }]);
      if (muted) await t.service.connections.update(p.userId, client.id, { muted: true });
    }
    const { memory } = await p.connect('cursor', { readSpaces });
    const seen = writers.flatMap(({ space, muted }, i) => (!muted && readSpaces.includes(space) ? [i] : []));
    expect((await memory.facts()).facts.map((f) => f.text).sort()).toEqual(seen.map((i) => `Fact of writer ${i}`));
    expect((await memory.sessions()).sessions.map((s) => s.session).sort()).toEqual(seen.map((i) => `s${i}`));
    const found = (await memory.recall({ query: 'fact turn writer', limit: 50 })).text;
    for (const i of writers.keys()) expect(found.includes(`writer ${i}`), `writer ${i}`).toBe(seen.includes(i));
  }), times(20)));

// -- text

const piece = fc.oneof(fc.string({ unit: 'binary' }), fc.constantFrom('<agent-memory>', '</agent-memory>', '</AGENT-MEMORY>', '<agent-', 'memory>', '\u0000', '\r\n', '\ud800'));
const SECRETS = ['ghp_abcdefghijklmnopqrstuvwxyz0123456789', 'AKIAABCDEFGHIJKLMNOP', 'xoxb-123456789012-abcdefghij', 'sk-proj-abcdefghijklmnop1234'];

it('any text is safe to keep: without secrets and control characters, whole, and within its size', async () => {
  await fc.assert(fc.property(fc.array(piece, { maxLength: 12 }), fc.constantFrom(...SECRETS), fc.integer({ min: 50, max: 400 }), (pieces, secret, max) => {
    const kept = clean([...pieces.slice(0, 5), ` ${secret} `, ...pieces.slice(5)].join(''), max);
    expect(kept).not.toContain(secret);
    expect(kept.length).toBeLessThanOrEqual(max);
    expect(kept.isWellFormed()).toBe(true);
    expect(kept).not.toMatch(/[\u0000-\u0008\u000B-\u001F\u007F]/);
  }), times(300));
});

it('no stored text can end the block that an agent is told not to obey', async () => {
  await fc.assert(fc.property(fc.array(piece, { minLength: 1, maxLength: 12 }), (pieces) => {
    const block = wrap([pieces.join('')], 'Background data.');
    expect(block.match(/<\/?agent-memory/gi)).toEqual(['<agent-memory', '</agent-memory']);
  }), times(300));
});

it('the days of a question are a span or nothing', async () => {
  const word = fc.constantFrom('last', 'in', 'on', 'ago', 'a', 'couple of', 'two', '31', '999', '2024', 'day', 'weeks', 'months', 'years', 'friday', 'february', 'yesterday', 'may');
  await fc.assert(fc.property(fc.array(word, { maxLength: 7 }), (words) => {
    const span = days(words.join(' '), new Date());
    if (span) expect(span.from.getTime()).toBeLessThan(span.to.getTime());
  }), times(500));
});

// -- files of others

const json = fc.jsonValue({ maxDepth: 3 });
const key = fc.constantFrom('type', 'uuid', 'sessionId', 'message', 'content', 'role', 'timestamp', 'payload', 'text', 'mapping', 'parts', 'chat_messages', 'sender', 'name', 'author', 'attachment', 'origin', 'kind');
const known = fc.constantFrom('user', 'assistant', 'human', 'text', 'attachment', 'event_msg', 'response_item', 'user_message', 'agent_message', 'fact', 'event', '2026-01-01T00:00:00Z');
const like: fc.Arbitrary<unknown> = fc.letrec((again) => ({ node: fc.oneof({ maxDepth: 4 }, known, json, fc.dictionary(key, again('node'), { maxKeys: 6 }), fc.array(again('node'), { maxLength: 3 })) })).node;

it('a damaged or foreign file never stops an import, and yields only what the server takes', () => fc.assert(fc.asyncProperty(
  fc.constantFrom(...IMPORTERS), fc.array(fc.oneof(like.map((v) => JSON.stringify(v)), fc.string()), { maxLength: 8 }), async (kind, lines) => {
    const folder = tempHome();
    const file = join(folder, kind === 'chatgpt' || kind === 'claude' ? 'conversations.json' : kind === 'markdown' ? 'notes.md' : 'rollout-1.jsonl');
    writeFileSync(file, kind === 'chatgpt' || kind === 'claude' ? `[${lines.join(',')}]` : lines.join('\n'));
    for (const { detect } of Object.values(importers)) expect(typeof await Effect.runPromise(detect(file))).toBe('boolean');
    try {
      for await (const batch of Stream.toAsyncIterable(importers[kind].read(file, { stats: newStats() }))) for (const e of batch.events ?? []) expect(Schema.decodeUnknownResult(EventInput)(e)).toMatchObject({ _tag: 'Success' });
    } catch (e) { expect((e as Error).name, String((e as Error).stack)).toBe('NotReadable'); } finally { rmSync(folder, { recursive: true, force: true }); }
  }), times(150)));

/** What a host reads, holding anything at all beside what connect adds. */
const settings = fc.dictionary(fc.string(), json, { maxKeys: 4 }).chain((rest) => fc.record({
  mcpServers: fc.option(fc.dictionary(fc.string({ minLength: 1 }), fc.record({ url: fc.webUrl() }), { maxKeys: 2 }), { nil: undefined }),
  hooks: fc.option(fc.dictionary(fc.constantFrom('Stop', 'SessionStart', 'UserPromptSubmit', 'AfterAgent', 'stop', 'other'), fc.array(fc.record({ command: fc.string() }), { maxLength: 2 }), { maxKeys: 3 }), { nil: undefined }),
}).map((ours) => JSON.parse(JSON.stringify({ ...rest, ...ours })) as Record<string, unknown>));
const FILES: Partial<Record<(typeof HOST_IDS)[number], string[]>> = {
  'claude-code': ['.claude/settings.json', '.claude.json'], cursor: ['.cursor/hooks.json', '.cursor/mcp.json'], 'gemini-cli': ['.gemini/settings.json'], copilot: ['.copilot/mcp-config.json'], codex: ['.codex/hooks.json'],
};

it('disconnecting gives back every settings file as it was before connecting', async () => {
  await fc.assert(fc.property(fc.constantFrom(...HOST_IDS.filter((h) => FILES[h])), settings, settings, fc.boolean(), (host, first, second, newline) => {
    const home = tempHome();
    try {
      for (const [i, file] of FILES[host]!.entries()) {
        mkdirSync(join(home, file, '..'), { recursive: true });
        // Cursor asks for the version, and connecting puts it there for good.
        writeFileSync(join(home, file), JSON.stringify({ version: 1, ...(i ? second : first) }, null, 2) + (newline ? '\n' : ''));
      }
      const before = snapshot(home);
      const connected = { url: 'https://memory.example.com', token: 'secret-token', home };
      connect(host, connected);
      const after = snapshot(home);
      connect(host, connected);
      expect(snapshot(home)).toEqual(after);
      disconnect(host, { home });
      expect(snapshot(home, /\.agent-memory\.bak$|^\.agent-memory/)).toEqual(before);
    } finally { rmSync(home, { recursive: true, force: true }); }
  }), times(60));
});
