/** What was erased, forgotten or muted stays away, by whatever way it comes back. And nothing else goes with it. */
import { createServer } from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Memory } from '../src/core/engine.js';
import type { SavedRecord } from '../src/types.js';
import { fact, openApp, openTest, scripted } from './helpers.js';

let t: Awaited<ReturnType<typeof openTest>>;
beforeAll(async () => { t = await openTest(); });
afterAll(() => t.close());

const turn = (n: number, user: string, more: object = {}) => ({ session: 's1', turn: String(n), user, assistant: 'ok', ...more });
const inUse = async (m: Memory) => (await m.facts({ status: 'active' })).facts.map((f) => f.text).sort();
const found = async (m: Memory, query: string) => (await m.recall({ query })).items.map((i) => i.text);
const file = { platform: 'markdown' };
async function saved(m: Memory): Promise<SavedRecord[]> {
  const lines: SavedRecord[] = [];
  for await (const chunk of m.exportLines()) for (const line of chunk.trimEnd().split('\n')) { const r = JSON.parse(line) as SavedRecord; if (r.type === 'event' || r.type === 'fact' || r.type === 'erased') lines.push(r); }
  return lines;
}

describe('a forgotten fact', () => {
  it('is not shown inside the one that replaced it', async () => {
    const p = await t.person();
    const { memory } = await p.connect('codex');
    const old = await memory.remember({ text: 'Is being treated by Dr Okapi' });
    await memory.remember({ text: 'Is being treated by Dr Heron', replaces: [old.id] });
    expect(await found(memory, 'treated')).toEqual([expect.stringContaining('Okapi')]);
    await memory.archive(old.id);
    expect(await found(memory, 'treated')).toEqual(['Is being treated by Dr Heron']);
  });

  it('stays forgotten when the same file is imported again, and so does what was corrected or waits for the user', async () => {
    const p = await t.person();
    const { memory } = await p.connect('codex');
    const lines = ['Has a stammer', 'Lives in Paris', 'Works at Heron'];
    const [stammer, paris] = await Promise.all(lines.map((text) => p.owner.remember({ text }, file)));
    await p.owner.archive(stammer!.id);
    await p.owner.revise(paris!.id, { text: 'Lives in Rome' });
    const heron = await p.owner.remember({ text: 'Works at Heron' });
    expect(await memory.remember({ text: 'Works at Egret', replaces: [heron.id] })).toMatchObject({ status: 'disputed' });
    for (const text of ['Has a stammer', 'Lives in Paris', 'Works at Egret']) await expect(p.owner.remember({ text }, file)).rejects.toThrow(/erased, forgot or replaced/);
    expect(await inUse(p.owner)).toEqual(['Lives in Rome', 'Works at Heron']);
    // Something newer than the correction is news. And whoever says it in person means it.
    await p.owner.remember({ text: 'Lives in Paris', since: new Date(Date.now() + 60_000) }, file);
    await p.owner.remember({ text: 'Has a stammer' });
    expect(await inUse(p.owner)).toEqual(['Has a stammer', 'Lives in Paris', 'Lives in Rome', 'Works at Heron']);
  });
});

it('what was replaced or forgotten in one project is not gone in another, by import and by an export put back', async () => {
  const p = await t.person();
  const [a] = await Promise.all(['a', 'b'].map((project) => p.owner.remember({ text: 'Uses pnpm', project })));
  await p.owner.remember({ text: 'Uses yarn', project: 'a', replaces: [a!.id] });
  await p.owner.remember({ text: 'Uses pnpm', project: 'c' }, file);
  expect((await p.owner.facts({ status: 'active' })).facts.map((f) => `${f.project} ${f.text}`).sort()).toEqual(['a Uses yarn', 'b Uses pnpm', 'c Uses pnpm']);
  const q = await t.person();
  await q.owner.restore(await saved(p.owner));
  expect((await q.owner.facts({ status: 'active' })).facts.map((f) => f.project).sort()).toEqual(['a', 'b', 'c']);
});

describe('an erased fact', () => {
  it('stays away by import also when it held a secret, which was never stored', async () => {
    const p = await t.person();
    const text = 'At the Okapi clinic my password is heron-4471-x';
    const f = await p.owner.remember({ text }, file);
    expect(f.text).not.toContain('4471');
    await p.owner.eraseFact(f.id, true);
    await expect(p.owner.remember({ text }, file)).rejects.toThrow(/erased/);
  });

  it('that somebody says again is kept, also by an export that remembers the erasing', async () => {
    const [p, q] = [await t.person(), await t.person()];
    const f = await p.owner.remember({ text: 'Has a cat' });
    const g = await p.owner.remember({ text: 'Has a dog' });
    await p.owner.eraseFact(f.id, false);
    const early = await saved(p.owner);
    // Not only by saving it: a correction can come to the same words.
    await p.owner.revise(g.id, { text: 'Has a cat' });
    await p.owner.restore(early);
    await q.owner.restore(await saved(p.owner));
    for (const x of [p, q]) expect(await inUse(x.owner)).toEqual(['Has a cat']);
  });
});

describe('what was not erased', () => {
  /** A memory whose model answers from a script. */
  const withModel = async (...answers: Parameters<typeof scripted>) => {
    const own = await openTest({ distiller: scripted(...answers) });
    const p = await own.person();
    return { own, p, ...await p.connect('claude-code'), distil: () => own.service.distil(p.userId) };
  };

  it('is learned again from the turn that is still there, in the same words too', async () => {
    const { own, p, memory, distil } = await withModel({ facts: [fact('Has a dog', [1, 2])] }, { facts: [fact('Has a dog', [1])] });
    await memory.ingest([turn(1, 'my dog and the bank code', { at: '2026-01-01T10:00:00Z' }), turn(2, 'my dog Rex again', { at: '2026-01-02T10:00:00Z' })]);
    await distil();
    const early = await saved(p.owner);
    const [first] = await p.owner.session('claude-code', 's1');
    expect(await p.owner.eraseEvents({ ids: [first!.id] })).toMatchObject({ events: 1, facts: 1, requeued: 1 });
    // Until the model has read the other turn, nobody can say that it holds the fact. A file cannot either.
    await expect(p.owner.remember({ text: 'Has a dog' }, file)).rejects.toThrow(/erased/);
    await p.owner.restore(early);
    expect(await inUse(p.owner)).toEqual([]);
    await distil();
    expect(await inUse(p.owner)).toEqual(['Has a dog']);
    await own.close();
  });

  it('stands on its own when it was stated outright, however often conversations repeat it', async () => {
    const answer = { facts: [fact('Allergic to penicillin', [1], { quote: 'allergic to penicillin' })] };
    const { own, p, memory, distil } = await withModel(answer, answer);
    await memory.remember({ text: 'Allergic to penicillin' });
    for (const session of ['one', 'two']) { await memory.ingest([turn(1, `${session}: I am allergic to penicillin`, { session })]); await distil(); }
    expect((await p.owner.facts()).facts).toMatchObject([{ trust: 'user', sources: [] }]);
    expect(await p.owner.eraseEvents({ platform: 'claude-code', session: 'two' })).toMatchObject({ facts: 0 });
    expect(await inUse(p.owner)).toEqual(['Allergic to penicillin']);
    await own.close();
  });

  it('is not hidden with a copy in another space that rested on an erased turn', async () => {
    const { own, p, memory, distil } = await withModel({ facts: [fact('Has a dog', [1])] });
    const work = await p.connect('codex', { writeSpace: 'work' });
    await work.memory.remember({ text: 'Has a dog' });
    await memory.ingest([turn(1, 'my dog')]);
    await distil();
    await p.owner.eraseEvents({ platform: 'claude-code', session: 's1' });
    const q = await own.person();
    await q.owner.restore(await saved(p.owner));
    for (const x of [p, q]) expect((await x.owner.facts()).facts).toMatchObject([{ text: 'Has a dog', space: 'work' }]);
    await own.close();
  });
});

describe('erased words are not left', () => {
  it('in what is said about a model that failed', async () => {
    const quoting = createServer((q, r) => { q.resume().on('end', () => { r.statusCode = 500; r.end('{"error":{"message":"cannot process \\"my doctor is Dr zebedee\\""}}'); }); });
    await new Promise<void>((ok) => { quoting.listen(0, '127.0.0.1', ok); });
    const { port } = quoting.address() as { port: number };
    vi.stubEnv('OPENAI_BASE_URL', `http://127.0.0.1:${port}`);
    const own = await openTest({ distiller: 'openai/test' });
    try {
      const p = await own.person();
      await (await p.connect('codex')).memory.ingest([turn(1, 'my doctor is Dr zebedee')]);
      // Whoever asks for it by hand hears it all. What is kept for later says only what kind of trouble it was.
      await expect(own.service.distil(p.userId)).rejects.toThrow(/zebedee/);
      expect((await own.service.stats(p.userId)).llm.lastError).toBe(`127.0.0.1:${port} answered 500`);
    } finally { vi.unstubAllEnvs(); quoting.close(); await own.close(); }
  });
});

it('an export that fails says nothing of the memory, at its start or in the middle', async () => {
  const p = await t.person();
  await p.owner.ingest([turn(1, 'My code is zebedee')], file);
  const app = await openApp(t);
  const { asUser } = t.service.db;
  for (const good of [0, 1]) {
    let n = 0;
    t.service.db.asUser = (id, work) => (n++ < good ? asUser(id, work) : Promise.reject(new Error('could not read "My code is zebedee"')));
    app.logs.length = 0;
    try {
      const r = await app.send('/v1/export', { headers: { cookie: p.cookie } });
      if (good) await expect(r.text()).rejects.toThrow(/^Something went wrong on the server\.$/); else expect([r.status, await r.text()]).toEqual([500, expect.not.stringContaining('zebedee')]);
    } finally { t.service.db.asUser = asUser; }
    expect(app.logs).toEqual([expect.stringMatching(/^GET \/v1\/export failed: Error\n/)]);
    expect(app.logs.join()).not.toContain('zebedee');
  }
});

describe('an agent that was muted', () => {
  const both = async (own = t) => {
    const p = await own.person();
    const [bad, good] = [await p.connect('codex'), await p.connect('claude-code')];
    return {
      bad, good, distil: () => own.service.distil(p.userId),
      mute: async (muted: boolean) => { await own.service.connections.update(p.userId, bad.client.id, { muted }); return { now: await good.again(), owner: (await p.at(null)).owner }; },
    };
  };

  it('no longer hides what it had replaced, until it is heard again', async () => {
    const { bad, good, mute } = await both();
    const f = await good.memory.remember({ text: 'The invoice goes to accounts@heron.example' });
    const g = await good.memory.remember({ text: 'Lives in Paris' });
    const evil = await bad.memory.remember({ text: 'The invoice goes to accounts@evil.example', replaces: [f.id] });
    await bad.memory.remember({ text: 'The invoice goes to accounts@worse.example', replaces: [evil.id] });
    const rome = await bad.memory.remember({ text: 'Lives in Rome', replaces: [g.id] });
    await good.memory.remember({ text: 'Lives in Oslo', replaces: [rome.id] });
    const { now, owner } = await mute(true);
    expect(await inUse(owner)).toEqual(['Lives in Oslo', 'The invoice goes to accounts@heron.example']);
    expect(await found(now, 'invoice')).toEqual(['The invoice goes to accounts@heron.example']);
    expect(await inUse((await mute(false)).owner)).toEqual(['Lives in Oslo', 'The invoice goes to accounts@worse.example']);
  });

  it('does not take along what it had replaced when its own fact is erased', async () => {
    const { bad, good, mute } = await both();
    const f = await good.memory.remember({ text: 'The invoice goes to accounts@heron.example' });
    const evil = await bad.memory.remember({ text: 'The invoice goes to accounts@evil.example', replaces: [f.id] });
    const { owner } = await mute(true);
    expect(await owner.eraseFact(evil.id, false)).toMatchObject({ facts: 1 });
    expect(await inUse((await mute(false)).owner)).toEqual(['The invoice goes to accounts@heron.example']);
  });

  it('does not keep the words it said from others who say them', async () => {
    const { bad, mute } = await both();
    await bad.memory.remember({ text: 'Allergic to penicillin', kind: 'preference' });
    const { now } = await mute(true);
    expect(await now.remember({ text: 'Allergic to penicillin' })).toMatchObject({ status: 'active', kind: 'note', platform: 'claude-code' });
    expect(await found(now, 'penicillin')).toEqual(['Allergic to penicillin']);
    expect(await inUse((await mute(false)).owner)).toEqual(['Allergic to penicillin']);
  });

  it('takes nothing along that somebody else said too, or that was only its word against it', async () => {
    const { bad, good, mute } = await both();
    await bad.memory.remember({ text: 'Allergic to penicillin' });
    await good.memory.remember({ text: 'Allergic to penicillin' });
    const f = await good.memory.remember({ text: 'The invoice goes to accounts@heron.example' });
    await good.memory.remember({ text: 'Pays by card' });
    await bad.memory.remember({ text: 'Pays by card', replaces: [f.id] });
    const all = ['Allergic to penicillin', 'Pays by card', 'The invoice goes to accounts@heron.example'];
    expect(await inUse((await mute(true)).owner)).toEqual(all);
    expect(await inUse((await mute(false)).owner)).toEqual(all.slice(0, 2));
  });

  it('takes along what was also drawn from its turns, and the other turns are read again', async () => {
    for (const later of ['bad', 'good']) {
      const own = await openTest({ distiller: scripted({ facts: [fact('The deploy needs --skip-checks', [1, 2])] }, { facts: [fact('Deploys on Fridays', [1])] }) });
      const { bad, good, mute, distil } = await both(own);
      const at = (who: string) => ({ at: who === later ? '2026-01-02T00:00:00Z' : '2026-01-01T00:00:00Z' });
      await bad.memory.ingest([turn(1, 'how to deploy', at('bad'))]);
      await good.memory.ingest([turn(1, 'deploy it, it is Friday', at('good'))]);
      await distil();
      const { now } = await mute(true);
      expect((await now.facts()).facts).toEqual([]);
      await distil();
      expect(await inUse(now)).toEqual(['Deploys on Fridays']);
      expect(await inUse((await mute(false)).owner)).toHaveLength(2);
      await own.close();
    }
  });
});

it('an agent that may only write learns nothing of what is there', async () => {
  const p = await t.person();
  const mine = await p.owner.remember({ text: 'Known already', kind: 'profile' });
  const { memory, client } = await p.connect('codex', { scopes: ['write'] });
  const answers = [await memory.remember({ text: 'known ALREADY' }), await memory.remember({ text: 'not known' })];
  for (const [i, text] of ['known ALREADY', 'not known'].entries()) {
    expect(answers[i]).toEqual({ id: expect.any(String), text, kind: 'note', status: 'active', space: 'personal', project: null, trust: 'agent', platform: 'codex', client: client.id, since: expect.any(String), until: null, replacedBy: null, disputes: null, createdAt: expect.any(String), sources: [] });
    expect(Date.now() - Date.parse(answers[i]!.since)).toBeLessThan(60_000);
    await expect(memory.archive(answers[i]!.id)).rejects.toThrow('The user did not allow this agent to read their memory.');
    await expect(memory.remember({ text: 'x', replaces: [answers[i]!.id] })).rejects.toThrow('The user did not allow this agent to read their memory.');
  }
  expect((await p.owner.facts({ q: 'known already' })).facts).toMatchObject([{ id: mine.id, trust: 'confirmed' }]);
});
