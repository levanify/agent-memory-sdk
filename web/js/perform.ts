/** Carries out what `update` asks of the server, and gives back what came of it. */
import type { FactKind } from '../../src/types.js';
import { apiFor, failure, type Api } from './api.js';
import { KINDS } from './logic.js';
import type { Answer, CommandTo, Dispute, Found, FromServer, Group, Loaded, Route } from './model.js';

const SESSIONS = 50;

const page = async (api: Api, { view, args: [first, second], params }: Route): Promise<Loaded> => {
  switch (view) {
    case 'memory': return { is: 'memory', clients: await api.clients() };
    case 'ask': return { is: 'ask' };
    case 'timeline': {
      if (first && second) return { is: 'conversation', platform: first, session: second, events: await api.sessionEvents(first, second) };
      const [platform, space] = [params['platform'], params['space']];
      const [{ sessions, total }, stats, clients] = await Promise.all([api.sessions({ platform, space, limit: SESSIONS, offset: 0 }), api.stats(), api.clients()]);
      return { is: 'timeline', platform, space, sessions, total, stats, clients };
    }
    case 'connections': {
      if (first === 'new') { const [me, how] = await Promise.all([api.me(), api.connecting()]); return { is: 'connect', me, how }; }
      const [clients, { page: access }] = await Promise.all([api.clients(), api.connecting()]);
      return { is: 'connections', clients, access };
    }
    case 'settings': { const [stats, me] = await Promise.all([api.stats(), api.me()]); return { is: 'settings', stats, me }; }
  }
};

// Memories --------------------------------------------------------------

/** All facts of one kind, up to `count`, a page at a time. */
const group = async (api: Api, query: Readonly<Record<string, string>>, kind: FactKind, count: number): Promise<Group> => {
  const facts: Group['facts'][number][] = [];
  for (;;) {
    const page = await api.facts({ ...query, kind, limit: Math.min(100, count - facts.length), offset: facts.length });
    facts.push(...page.facts);
    if (page.facts.length === 0 || facts.length >= Math.min(count, page.total)) return { kind, facts, total: page.total };
  }
};
const factOf = async (api: Api, id: string) => { const item = await api.item(id); return item.type === 'fact' ? item.fact : null; };
const disputes = async (api: Api, space: string): Promise<Dispute[]> => {
  const { facts } = await api.facts({ status: 'disputed', space, limit: 20 });
  return Promise.all(facts.map(async (disputed) => ({ disputed, current: disputed.disputes === null ? null : await factOf(api, disputed.disputes).catch(() => null) })));
};
const find = async (api: Api, { filter, wanted, open }: CommandTo<'find'>): Promise<Found> => {
  const query = { status: filter.status, q: filter.q, space: filter.space };
  const [disputed, groups] = await Promise.all([
    filter.status === 'active' && !filter.q ? disputes(api, filter.space) : [],
    Promise.all(KINDS.map(({ kind }) => group(api, query, kind, wanted[kind]))),
  ]);
  const found: Found = { filter, groups, disputed, linked: null, isGone: false, empty: null };
  if (groups.every(({ total }) => total === 0) && !filter.q && !filter.space && filter.status === 'active' && disputed.length === 0) {
    const stats = await api.stats();
    if (Object.values(stats.facts).every((n) => n === 0)) return { ...found, empty: stats };
  }
  if (open === null || groups.some(({ facts }) => facts.some(({ id }) => id === open))) return found;
  return factOf(api, open).then((linked) => ({ ...found, linked }), () => ({ ...found, isGone: true }));
};

const erase = (api: Api, { erasing }: CommandTo<'erase'>) => {
  switch (erasing.what) {
    case 'fact': return api.eraseFact(erasing.fact.id, erasing.alsoSources);
    case 'conversation': return api.eraseSession(erasing.platform, erasing.session);
    case 'turn': return api.eraseEvent(erasing.event.id);
  }
};

// An export put back ----------------------------------------------------

const recordOf = (line: string): object => {
  let record: unknown;
  try { record = JSON.parse(line); } catch { /* It is said below. */ }
  if (typeof record !== 'object' || record === null) throw failure('invalid', 'This is not a JSONL export of a memory.');
  return record;
};
/** Sent a part at a time. In the order of the file: a memory points to turns that come before it. */
const putBack = async (api: Api, file: File) => {
  const total = { stored: 0, facts: 0 };
  let part: object[] = [];
  let size = 0;
  const send = async () => {
    if (!part.length) return;
    const done = await api.putBack(part);
    total.stored += done.stored;
    total.facts += done.facts;
    part = [];
    size = 0;
  };
  for (const line of (await file.text()).split('\n')) {
    if (!line.trim()) continue;
    const record = recordOf(line);
    if ('type' in record && record.type === 'agent-memory') continue;
    if (part.length >= 200 || (part.length && size + line.length > 1_500_000)) await send();
    part.push(record);
    size += line.length;
  }
  await send();
  return total;
};

const answer = async (api: Api, to: FromServer): Promise<Answer> => {
  switch (to.do) {
    case 'start': return { is: 'signed in', to, me: await api.me() };
    case 'load': return { is: 'loaded', to, page: await page(api, to.route) };
    case 'find': return { is: 'found', to, found: await find(api, to) };
    case 'sources': { const item = await api.item(to.id); return { is: 'sources', to, sources: item.type === 'fact' ? item.sources : [] }; }
    case 'change fact': return { is: 'fact changed', to, fact: (await (to.change === 'forget' ? api.forgetFact(to.id) : api.updateFact(to.id, to.change))).fact };
    case 'erase': {
      const receipt = await erase(api, to);
      // The receipt names connections by id. If the names cannot be had, the erase still happened: say so.
      return { is: 'erased', to, erased: { receipt, clients: await api.clients().catch(() => []) } };
    }
    case 'change client': await api.updateClient(to.id, to.change); return { is: 'client changed', to };
    case 'more': return { is: 'more', to, sessions: (await api.sessions({ platform: to.platform, space: to.space, limit: SESSIONS, offset: to.offset })).sessions };
    case 'recall': return { is: 'recalled', to, result: await api.recall({ query: to.query, mode: to.mode, project: to.project || undefined }) };
    case 'around': { const item = await api.item(to.id); return { is: 'around', to, events: item.type === 'event' ? [...item.before, item.event, ...item.after] : [] }; }
    case 'brief': return { is: 'brief', to, brief: await api.brief(to.project) };
    case 'distil': { const { events, facts } = await api.consolidate(); return { is: 'distilled', to, events, facts }; }
    case 'put back': return { is: 'put back', to, ...await putBack(api, to.file) };
    case 'sign out': await api.signOut(); return { is: 'signed out', to };
  }
};
export const ask = (to: FromServer, organization: string | null): Promise<Answer> => answer(apiFor(organization), to).catch((error: unknown) => ({
  is: 'failed', to, problem: { code: error instanceof Error && typeof error.cause === 'string' ? error.cause : 'page', message: error instanceof Error ? error.message : 'Something went wrong. Reload the page.' },
}));
