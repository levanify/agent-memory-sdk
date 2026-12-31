/** Who reaches which memory: one's own, one's own in an organization, and what an agent was allowed. */
import { fileURLToPath } from 'node:url';
import { AccessError, justMe, type People } from '@agent-access/client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { MemoryClient, signIn } from '../src/client/index.js';
import { UnusableAnswer } from '../src/core/problem.js';
import { SCOPES } from '../src/server/callers.js';
import { createApp } from '../src/runtime.js';
import { fact, openTest, origin, scripted } from './helpers.js';

type Taken = { organization: string; person: string | null; credits: number; settled?: number };
const taken: Taken[] = [];
let refuse: Error | undefined;
/** What goes wrong each time that credits are taken. */
let lost: Error[] = [];
const credits: People['credits'] = {
  reserve: async ({ organization, person, credits: most }) => {
    if (refuse) throw refuse;
    return { id: String(taken.push({ organization, person, credits: most }) - 1), available: null };
  },
  settle: async ({ id, credits: came }) => {
    const wrong = lost.shift();
    if (wrong) throw wrong;
    taken[Number(id)]!.settled = came;
    return { available: null };
  },
};

let model = scripted();
let t: Awaited<ReturnType<typeof openTest>>;
let app: Awaited<ReturnType<typeof createApp>>;
const webDir = fileURLToPath(new URL('../web', import.meta.url));
beforeAll(async () => {
  t = await openTest({ credits, distiller: { name: 'small-model', complete: (x) => model.complete(x) } });
  app = await createApp({ service: t.service, people: t.people, origin, webDir });
});
afterEach(() => { t.pretend.away = false; refuse = undefined; lost = []; taken.length = 0; });
afterAll(() => t.close());

const via = (to: typeof app) => ((url: string, init?: RequestInit) => Promise.resolve(to.request(url, init))) as typeof fetch;
const agent = (token: string, platform?: string) => new MemoryClient({ url: origin, token, platform, fetch: via(app) });
const as = ({ cookie }: { cookie: string }, organization?: string) => new MemoryClient({ url: origin, session: cookie, organization, fetch: via(app) });
const turn = (n: number, user: string) => ({ session: 's', turn: String(n), user, assistant: 'ok' });

describe('memories', () => {
  it('are one for the person and one for each organization, and never meet', async () => {
    const [studio, side] = [t.pretend.organization('Studio'), t.pretend.organization('Side')];
    const p = await t.person('Olive', studio, side);
    const other = await t.person('Mia', studio);
    const tokens = await Promise.all([null, studio, side].map(async (o) => (await (await p.at(o)).connect('codex')).token));
    for (const [i, word] of ['private', 'studio', 'side'].entries()) {
      await agent(tokens[i]!).ingest(turn(1, `the ${word} ocelot`));
      await agent(tokens[i]!).remember(`The ${word} plan`);
    }
    for (const [i, word] of ['private', 'studio', 'side'].entries()) {
      const { text } = await agent(tokens[i]!).recall('ocelot plan');
      expect(text).toContain(`${word} ocelot`);
      expect((await agent(tokens[i]!).listFacts()).facts.map((f) => f.text)).toEqual([`The ${word} plan`]);
      expect(text.match(/private|studio|side/g)!.every((w) => w === word)).toBe(true);
      expect((await agent(tokens[i]!).brief()).text).toContain(`The ${word} plan`);
    }
    expect((await as(p).listFacts()).facts.map((f) => f.text)).toEqual(['The private plan']);
    expect((await as(p, studio).listFacts()).facts.map((f) => f.text)).toEqual(['The studio plan']);
    expect(await as(p, studio).me()).toMatchObject({ organization: studio, organizations: [{ id: studio, name: 'Studio' }, { id: side, name: 'Side' }] });
    // An id from another memory is as good as one that never was.
    const [secret] = (await as(p).listFacts()).facts;
    for (const token of tokens.slice(1)) await expect(agent(token).get(secret!.id)).rejects.toMatchObject({ status: 404 });
    // In the same organization, and still nobody else's.
    expect((await as(other, studio).listFacts()).total).toBe(0);
    expect(await as(other, side).listFacts().catch((e: Error) => e.message)).toBe(await as(other, 'org_none').listFacts().catch((e: Error) => e.message));
    await expect(as(other, side).listFacts()).rejects.toMatchObject({ status: 404 });
  });

  it('do not follow what an agent asks for, only what its person allowed', async () => {
    const studio = t.pretend.organization('Studio');
    const p = await t.person('Olive', studio);
    await as(p).remember('Only mine');
    const { token } = await (await p.at(studio)).connect('codex');
    const curious = new MemoryClient({ url: origin, token, organization: '', fetch: via(app) });
    expect((await curious.listFacts()).total).toBe(0);
    const { token: own } = await p.connect('codex');
    expect((await new MemoryClient({ url: origin, token: own, organization: studio, fetch: via(app) }).listFacts()).total).toBe(1);
  });

  it('of an organization are out of reach once its person left, and back when they return', async () => {
    const studio = t.pretend.organization('Studio');
    const p = await t.person('Olive', studio);
    const { token } = await (await p.at(studio)).connect('codex');
    await agent(token).ingest(turn(1, 'the lynx deal'));
    t.pretend.leave(p.id, studio);
    await expect(agent(token).recall('lynx')).rejects.toMatchObject({ status: 401 });
    await expect(as(p, studio).stats()).rejects.toMatchObject({ status: 404 });
    // Nobody asks here, so the work itself has to notice.
    const { userId } = (await t.service.db.admin.query<{ userId: string }>('select id as "userId" from users where person = $1 and organization = $2', [p.id, studio])).rows[0]!;
    model = scripted({ facts: [fact('A deal', [1])] });
    await expect(t.service.distil(userId)).rejects.toThrow(/no longer in the organization/);
    expect(model.prompts).toEqual([]);
    t.pretend.join(p.id, studio);
    expect(await as(p, studio).consolidate()).toEqual({ events: 1, facts: 1 });
  });

  it('answer with a reason while nobody can say who somebody is', async () => {
    const p = await t.person();
    t.pretend.away = true;
    await expect(as(p).listFacts()).rejects.toMatchObject({ status: 502 });
  });
});

describe('an agent', () => {
  it('that may only read changes nothing, and is offered nothing that would', async () => {
    const p = await t.person();
    const saved = await as(p).remember('Likes tea');
    const { token } = await p.connect('codex', { scopes: ['read'] });
    const reader = agent(token);
    expect((await reader.brief()).text).toContain('Likes tea');
    for (const change of [() => reader.remember('x'), () => reader.archive(saved.id), () => reader.ingest(turn(1, 'x'))]) {
      await expect(change()).rejects.toMatchObject({ status: 403, message: expect.stringContaining('not to change') });
    }
  });

  it('that may only write reads nothing', async () => {
    const p = await t.person();
    const { id } = await as(p).remember('Likes tea');
    const writer = agent((await p.connect('codex', { scopes: ['write'] })).token);
    await writer.remember('Likes cake');
    for (const read of [() => writer.recall('tea'), () => writer.brief(), () => writer.listFacts(), () => writer.get(id), () => writer.sessions(), () => writer.sessionEvents('codex', 's')]) {
      await expect(read()).rejects.toMatchObject({ status: 403 });
    }
  });

  it('keeps the spaces and the silence its person gave it, whatever it says it is', async () => {
    const p = await t.person();
    const { token, client } = await p.connect('codex');
    await as(p).updateClient(client.id, { writeSpace: 'work', readSpaces: ['work'], muted: true });
    expect(await agent(token, 'cursor').me()).toMatchObject({ clientId: client.id, platform: 'codex' });
    expect((await agent(token, 'cursor').remember('Quiet')).space).toBe('work');
    expect((await as(p).listFacts()).total).toBe(0);
    expect(await as(p).clients()).toHaveLength(1);
  });
});

describe('credits', () => {
  it('are held for the person before the model runs, and taken by what it used', async () => {
    const studio = t.pretend.organization('Studio');
    const p = await t.person('Olive', studio);
    const { memory } = await (await p.at(studio)).connect('codex');
    await memory.ingest([turn(1, 'the lynx deal')]);
    model = scripted(new UnusableAnswer({ ours: 'cut off', inputTokens: 200, outputTokens: 0 }), { facts: [] });
    await memory.ingest([turn(2, 'the other deal')]);
    await as(p, studio).consolidate();
    // The scripted model says 1000 tokens in and 100 out for an answer: 100 and 500 credits for a million.
    expect(taken.map((x) => [x.organization, x.person, x.settled])).toEqual([[studio, p.id, 0.02], [studio, p.id, 0.15], [studio, p.id, 0.15]]);
    expect(taken.every((x) => x.credits > 2)).toBe(true);
  });

  it('that are used up leave the turns waiting, and the person reads why', async () => {
    const studio = t.pretend.organization('Studio');
    const p = await t.person('Olive', studio);
    await (await (await p.at(studio)).connect('codex')).memory.ingest([turn(1, 'the lynx deal')]);
    model = scripted();
    refuse = new AccessError('no_credits', 'Your organization has 0 credits left. An admin can add more.');
    await expect(as(p, studio).consolidate()).rejects.toMatchObject({ status: 409, message: expect.stringContaining('0 credits left') });
    expect(model.prompts).toEqual([]);
    expect(await as(p, studio).stats()).toMatchObject({ pending: 1, llm: { lastError: expect.stringContaining('0 credits left') } });
  });

  it.each([
    ['Agent Access is away', () => new AccessError('upstream', 'Agent Access does not answer.')],
    ['a program with credits of its own fails in its own way', () => new TypeError('fetch failed')],
  ])('that cannot be taken cost nobody the answer: %s', async (_, wrong) => {
    const studio = t.pretend.organization('Studio');
    const p = await t.person('Olive', studio);
    const { memory } = await (await p.at(studio)).connect('codex');
    for (const [n, times] of [1, 2].entries()) {
      await memory.ingest([turn(n, `the lynx deal ${n}`)]);
      model = scripted({ facts: [] });
      lost = Array.from({ length: times }, wrong);
      expect(await as(p, studio).consolidate()).toEqual({ events: 1, facts: 0 });
      expect(model.prompts).toHaveLength(1);
      expect(lost).toEqual([]);
    }
    // Asked twice: the first time it came in the end, the second time never.
    expect(taken.map((x) => x.settled)).toEqual([0.15, undefined]);
    expect(await as(p, studio).stats()).toMatchObject({ pending: 0, llm: { monthInputTokens: 2000, lastError: null } });
  });

  it('are not asked for in what belongs to no organization', async () => {
    const p = await t.person();
    await (await p.connect('codex')).memory.ingest([turn(1, 'the lynx deal')]);
    model = scripted();
    expect(await as(p).consolidate()).toEqual({ events: 1, facts: 0 });
    expect(taken).toEqual([]);
  });
});

describe('a server that one person has to themselves', () => {
  const ownerKey = 'a key that is long enough';
  const people = justMe({ ownerKey, project: 'memory', origin, resource: `${origin}/mcp`, scopes: SCOPES });
  const alone = async () => {
    const s = await openTest({ people });
    const web = await createApp({ service: s.service, people, origin, webDir });
    const me = await signIn({ url: origin, ownerKey, fetch: via(web) });
    const { key, page } = await me.connecting();
    expect(page).toBeNull();
    return { s, web, me, by: (platform?: string) => new MemoryClient({ url: origin, token: key!, platform, fetch: via(web) }) };
  };

  it('has one memory for its owner and their agents, who are told apart by what they are', async () => {
    const { s, web, me, by } = await alone();
    try {
      expect(await me.me()).toMatchObject({ name: 'Me', role: 'owner', organizations: null });
      expect(await by('codex').ingest(turn(1, 'the heron release'))).toMatchObject({ stored: 1 });
      expect((await by('cursor').recall('heron')).items[0]).toMatchObject({ platform: 'codex' });
      expect((await me.recall('heron')).items).toHaveLength(1);
      expect((await me.clients()).map((c) => c.platform)).toEqual(['codex', 'cursor']);
      // The agents' key does not make anyone the owner, and the wrong key makes nobody anything.
      await expect(by('codex').stats()).rejects.toMatchObject({ status: 403 });
      await expect(signIn({ url: origin, ownerKey: 'a key that is not the one', fetch: via(web) })).rejects.toMatchObject({ status: 403, code: 'unauthorized' });
    } finally { await s.close(); }
  });

  it('serves the page for signing in with the policy that page asks for', async () => {
    const { s, web } = await alone();
    try {
      const page = await web.request(`${origin}/access/signin?return=%2F%23%2Ftimeline`);
      expect(page.status).toBe(200);
      expect(page.headers.get('referrer-policy')).toBe('same-origin');
      expect(page.headers.get('content-security-policy')).toContain("default-src 'none'");
      expect(await page.text()).toContain('timeline');
    } finally { await s.close(); }
  });
});

it('sends somebody without an owner key to where people sign in', async () => {
  await expect(signIn({ url: origin, ownerKey: 'whatever it may be', fetch: via(app) })).rejects.toMatchObject({ status: 404, message: expect.stringContaining('Agent Access') });
});
