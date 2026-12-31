/** The dashboard without a browser: what happens, what it then knows, and what it asks for. */
import { describe, expect, it } from 'vitest';
import type { Client, EventRecord, Fact, Me, Stats } from '../../src/types.js';
import type { Child, Markup } from '../../web/js/markup.js';
import type { Answer, Command, CommandTo, Found, Message, Model, Page, PageOf } from '../../web/js/model.js';
import { begin, update } from '../../web/js/update.js';
import { look } from '../../web/js/view.js';

const fact = (id: string, more: Partial<Fact> = {}): Fact => ({ id, text: `Text of ${id}`, kind: 'note', status: 'active', space: 'personal', project: null, trust: 'user', platform: 'codex', client: 'c1', since: '2026-12-01T10:00:00Z', until: null, replacedBy: null, disputes: null, createdAt: '2026-12-01T10:00:00Z', sources: [], ...more });
const event = (id: string): EventRecord => ({ id, space: 'personal', project: null, platform: 'codex', client: 'c1', session: 's1', at: '2026-12-01T10:00:00Z', trust: 'user', user: `Asked ${id}`, assistant: 'Answered' });
const client = (id: string, more: Partial<Client> = {}): Client => ({ id, name: `App ${id}`, platform: 'codex', writeSpace: 'personal', readSpaces: ['personal'], createdAt: '2026-12-01T10:00:00Z', lastSeenAt: null, mutedAt: null, ...more });
const me: Me = { name: 'Sam', role: 'owner', channel: 'owner', scopes: ['read', 'write'], clientId: 'c0', platform: 'agent-memory', organization: null, organizations: null };
const stats: Stats = { events: 1, facts: { active: 3, superseded: 0, disputed: 0, archived: 0 }, sessions: 1, platforms: [], pending: 1, llm: { model: 'm', monthCalls: 0, monthInputTokens: 0, monthOutputTokens: 0, monthTokenLimit: null, lastError: null }, embeddings: { model: 'builtin/x' }, reranker: null };

/** The dashboard as somebody uses it. `asked` is what it wants from the browser and the server since the last look. */
class Dashboard {
  model: Model;
  private wanted: Command[];
  constructor(hash = '', organization: string | null = null) { const [model, commands] = begin('https://memory.example', hash, organization); this.model = model; this.wanted = [...commands]; }
  tell(message: Message): this { const [model, commands] = update(this.model, message); this.model = model; this.wanted.push(...commands); return this; }
  /** The last command of this kind, taken off the list. */
  take<Do extends Command['do']>(what: Do): CommandTo<Do> {
    const isIt = (command: Command): command is CommandTo<Do> => command.do === what;
    const found = this.wanted.filter(isIt).at(-1);
    if (!found) throw new Error(`Nobody asked for "${what}", only for ${this.wanted.map((c) => c.do).join(', ')}.`);
    this.wanted = [];
    return found;
  }
  /** What is wanted now, and nothing of before. */
  asked(): string[] { const all = this.wanted.map((c) => c.do); this.wanted = []; return all; }
  signIn(): this { return this.tell({ is: 'signed in', to: this.take('start'), me }); }
  page<Is extends Page['is']>(is: Is): PageOf<Is> {
    const { page } = this.model;
    const isIt = (one: Model['page']): one is PageOf<Is> => one !== null && 'is' in one && one.is === is;
    if (!isIt(page)) throw new Error(`Not on ${is}, but ${JSON.stringify(page)}`);
    return page;
  }
  text(): string { const { app, dialog, toast } = look(this.model, () => {}); return words([app, dialog, toast]); }
}
const words = (child: Child): string => {
  if (typeof child === 'string') return child;
  if (typeof child !== 'object' || child === null) return '';
  return 'tag' in child ? words(child.children) : child.map(words).join(' ');
};
const all = (child: readonly (Markup | string)[]): Markup[] => child.flatMap((one) => (typeof one === 'string' ? [] : [one, ...all(one.children)]));
const failed = (to: Extract<Answer, { is: 'failed' }>['to'], code: string, message = `It is ${code}.`): Message => ({ is: 'failed', to, problem: { code, message } });

const foundOf = (to: CommandTo<'find'>, facts: Fact[], more: Partial<Found> = {}): Message => ({
  is: 'found', to, found: { filter: to.filter, groups: [{ kind: 'note', facts, total: facts.length }], disputed: [], linked: null, isGone: false, empty: null, ...more },
});
const onMemory = (facts: Fact[], hash = '#/memory'): Dashboard => {
  const d = new Dashboard(hash).signIn();
  d.tell({ is: 'loaded', to: d.take('load'), page: { is: 'memory', clients: [client('c1')] } });
  return d.tell(foundOf(d.take('find'), facts));
};
const three = () => onMemory([fact('f_1'), fact('f_2'), fact('f_3')]);
const changeRow = (id: string, change: 'forget' | { status: 'active' } = 'forget'): Message => ({ is: 'change fact', busy: `b ${id}`, id, change, say: 'Done.', from: 'row' });

it('puts memories under their kind in the order they came, and shows no kind that is empty', () => {
  const d = onMemory([fact('f_1')]).tell({ is: 'filtered', change: { q: 'x' } });
  const group = (kind: Fact['kind'], ...facts: Fact[]) => ({ kind, facts, total: facts.length });
  d.tell(foundOf(d.take('find'), [], { groups: [group('preference', fact('f_2', { kind: 'preference' })), group('profile'), group('project', fact('f_3', { kind: 'project' }))] }));
  expect(all([look(d.model, () => {}).app].flat().filter((one) => typeof one === 'object')).filter(({ tag }) => tag === 'h2').map(({ children }) => words(children))).toEqual([expect.stringContaining('Preferences'), expect.stringContaining('Projects')]);
});

describe('the door', () => {
  it('asks to sign in, and takes everything of the memory away when the session ends', () => {
    const d = three();
    expect(d.text()).toContain('Text of f_1');
    d.tell({ is: 'ask to erase', erasing: { what: 'fact', fact: fact('f_1'), sources: 0, alsoSources: false } }).tell({ is: 'row', id: 'f_1' });
    d.tell(failed(d.take('sources'), 'unauthorized'));
    expect(d.model).toMatchObject({ door: 'closed', page: null, dialog: null, me: null });
    expect(d.text()).not.toContain('f_1');
    expect(d.text()).toContain('Sign in');
  });
  it('shows nothing of an answer that comes after it closed', () => {
    const d = three().tell({ is: 'filtered', change: { q: 'x' } });
    const find = d.take('find');
    d.tell({ is: 'row', id: 'f_1' }).tell(failed(d.take('sources'), 'unauthorized')).tell(foundOf(find, [fact('f_9')]));
    expect(d.model.page).toBeNull();
    expect(d.tell({ is: 'moved', hash: '#/settings' }).asked()).not.toContain('load');
  });
  it('goes back to their own memory when they are no longer in that organization', () => {
    const d = new Dashboard('', 'org_1');
    d.tell(failed(d.take('start'), 'not_found'));
    expect(d.model.organization).toBeNull();
    expect(d.asked()).toEqual(['choose', 'start']);
  });
  it('says what went wrong, and tries again', () => {
    const d = new Dashboard();
    d.tell(failed(d.take('start'), 'offline'));
    expect(d.text()).toContain('It is offline.');
    expect(d.tell({ is: 'start again' }).asked()).toEqual(['start']);
    expect(d.tell({ is: 'start again' }).asked()).toEqual([]);
  });
  it('keeps the page they were on for the way back', () => {
    const d = new Dashboard('#/timeline?space=a&platform=b');
    d.tell(failed(d.take('start'), 'unauthorized'));
    const link = all(look(d.model, () => {}).app).find(({ tag }) => tag === 'a');
    expect(link?.props['href']).toBe('/access/signin?return=%2F%23%2Ftimeline%3Fspace%3Da%26platform%3Db');
  });
});

describe('pages', () => {
  it('leaves out an answer for a page that the reader has left', () => {
    const d = new Dashboard('#/settings').signIn();
    const late = d.take('load');
    d.tell({ is: 'moved', hash: '#/connections' }).tell({ is: 'loaded', to: late, page: { is: 'settings', stats, me } });
    expect(d.model.page).toBeNull();
    d.tell(failed(late, 'server'));
    expect(d.model.page).toBeNull();
  });
  it('keeps the page up when only its newest state cannot be had', () => {
    const d = new Dashboard('#/settings').signIn();
    d.tell({ is: 'loaded', to: d.take('load'), page: { is: 'settings', stats, me } }).tell({ is: 'distil' });
    d.tell({ is: 'distilled', to: d.take('distil'), events: 1, facts: 0 });
    expect(d.model.toast?.message).toBe('1 turn distilled. Nothing new worth keeping.');
    d.tell(failed(d.take('load'), 'offline'));
    expect(d.page('settings').stats).toBe(stats);
    expect(d.model.toast).toMatchObject({ message: 'It is offline.', isBad: true });
  });
  it('does the work of a button once, however often it is clicked', () => {
    const d = new Dashboard('#/settings').signIn();
    d.tell({ is: 'loaded', to: d.take('load'), page: { is: 'settings', stats, me } });
    d.asked();
    expect(d.tell({ is: 'distil' }).tell({ is: 'distil' }).asked()).toEqual(['distil']);
  });
});

describe('memories', () => {
  it('waits until somebody stops typing, and shows only what was asked last', () => {
    const d = three().tell({ is: 'search typed', q: 'a' });
    const first = d.take('wait').then;
    d.tell({ is: 'search typed', q: 'ab ' });
    const second = d.take('wait').then;
    expect(d.tell(first).asked()).toEqual([]);
    const early = d.tell(second).take('find');
    expect(early.filter.q).toBe('ab');
    d.tell({ is: 'filtered', change: { status: 'archived' } });
    const last = d.take('find');
    d.tell(foundOf(last, [fact('f_new')])).tell(foundOf(early, [fact('f_old')]));
    expect(d.text()).toContain('f_new');
    expect(d.text()).not.toContain('f_old');
  });
  it('has one row open, with where it came from', () => {
    const d = three().tell({ is: 'row', id: 'f_1' });
    const late = d.take('sources');
    d.tell({ is: 'row', id: 'f_2' }).tell({ is: 'sources', to: late, sources: [event('e_1')] });
    expect(d.page('memory')).toMatchObject({ open: 'f_2', sources: null });
    expect(d.model.hash).toBe('#/memory/f_2');
    expect(d.tell({ is: 'row', id: 'f_2' }).page('memory').open).toBeNull();
    expect(d.model.hash).toBe('#/memory');
  });
  it.each([['f_1', 'f_2'], ['f_3', 'f_2']])('goes on beside %s when it is forgotten', (gone, beside) => {
    const d = three().tell({ is: 'row', id: gone }).tell(changeRow(gone));
    d.tell({ is: 'fact changed', to: d.take('change fact'), fact: fact(gone, { status: 'archived' }) });
    expect(d.page('memory').open).toBeNull();
    expect(d.take('find').focus).toBe(beside);
  });
  it('brings back what was forgotten, also from another page', () => {
    const d = three().tell(changeRow('f_1'));
    d.tell({ is: 'fact changed', to: d.take('change fact'), fact: fact('f_1', { status: 'archived' }) }).tell({ is: 'moved', hash: '#/settings' });
    expect(d.model.toast?.undo).toBe('f_1');
    d.tell({ is: 'undo' });
    expect(d.take('change fact')).toMatchObject({ id: 'f_1', change: { status: 'active' } });
    expect(d.model.toast).toBeNull();
  });
  it('leaves the address of the next page alone when a change comes back late', () => {
    const d = three().tell(changeRow('f_1'));
    const change = d.take('change fact');
    d.tell({ is: 'moved', hash: '#/settings' });
    d.asked();
    d.tell({ is: 'fact changed', to: change, fact: fact('f_1', { status: 'archived' }) });
    expect(d.model.hash).toBe('#/settings');
    expect(d.asked()).toEqual(['wait']);
  });
  it('sends only what was edited, and keeps what was typed when that fails', () => {
    const d = three().tell({ is: 'row', id: 'f_1' }).tell({ is: 'edit', fact: fact('f_1') });
    expect(d.tell({ is: 'edit sent' }).page('memory').edit).toBeNull();
    d.tell({ is: 'edit', fact: fact('f_1') }).tell({ is: 'edited', change: { text: ' New words ', project: 'atlas' } }).tell({ is: 'edit sent' });
    const change = d.take('change fact');
    expect(change.change).toEqual({ text: 'New words', project: 'atlas' });
    d.tell(failed(change, 'invalid'));
    expect(d.page('memory').edit).toMatchObject({ text: ' New words ', project: 'atlas' });
    expect(d.model.toast).toMatchObject({ isBad: true });
    expect(d.model.busy.size).toBe(0);
  });
  it('says so when a link leads to a memory that is gone', () => {
    const d = new Dashboard('#/memory/f_7?q=tea').signIn();
    d.tell({ is: 'loaded', to: d.take('load'), page: { is: 'memory', clients: [] } });
    const find = d.take('find');
    expect(find).toMatchObject({ open: 'f_7', filter: { q: 'tea', status: 'active' } });
    d.tell(foundOf(find, [fact('f_1')], { isGone: true }));
    expect(d.model).toMatchObject({ hash: '#/memory?q=tea', toast: { message: 'That memory no longer exists.' } });
  });
  it('shows markup in a memory as the text that it is', () => {
    const d = onMemory([fact('f_1', { text: '<img src=x onerror=alert(1)>' })]);
    const { app } = look(d.model, () => {});
    expect(all(app).some(({ tag }) => tag === 'img')).toBe(false);
    expect(d.text()).toContain('<img src=x onerror=alert(1)>');
  });
});

describe('erasing', () => {
  const receipt = { events: 0, facts: 1, requeued: 0, readBy: [] };
  const asking = () => three().tell({ is: 'ask to erase', erasing: { what: 'fact', fact: fact('f_2'), sources: 1, alsoSources: false } });
  it('erases nothing before it is said twice, and then only what was chosen', () => {
    const d = asking();
    expect(d.asked()).not.toContain('erase');
    expect(d.tell({ is: 'dialog closed' }).asked()).toEqual([]);
    d.tell({ is: 'ask to erase', erasing: { what: 'fact', fact: fact('f_2'), sources: 1, alsoSources: false } }).tell({ is: 'erase too', alsoSources: true }).tell({ is: 'erase' }).tell({ is: 'erase' });
    expect(d.model.busy.has('dialog')).toBe(true);
    expect(d.take('erase').erasing).toMatchObject({ what: 'fact', alsoSources: true });
  });
  it('shows the receipt, then the page without it', () => {
    const d = asking().tell({ is: 'erase' });
    d.tell({ is: 'erased', to: d.take('erase'), erased: { receipt, clients: [] } });
    expect(d.text()).toContain('1 memory erased from this server.');
    expect(d.tell({ is: 'dialog closed' }).take('find').focus).toBe('f_3');
  });
  it('shows the page without it also when the dialog was closed before the answer', () => {
    const d = asking().tell({ is: 'erase' });
    const erase = d.take('erase');
    d.tell({ is: 'dialog closed' }).tell({ is: 'erased', to: erase, erased: { receipt, clients: [] } });
    expect(d.asked()).toContain('find');
  });
  it('leaves a conversation that is erased, and stays in one that lost a turn', () => {
    const open = () => { const d = new Dashboard('#/timeline/codex/s1').signIn(); return d.tell({ is: 'loaded', to: d.take('load'), page: { is: 'conversation', platform: 'codex', session: 's1', events: [event('e_1'), event('e_2')] } }); };
    const erased = (d: Dashboard) => { d.tell({ is: 'erase' }); d.tell({ is: 'erased', to: d.take('erase'), erased: { receipt, clients: [] } }).tell({ is: 'dialog closed' }); return d; };
    expect(erased(open().tell({ is: 'ask to erase', erasing: { what: 'conversation', platform: 'codex', session: 's1', events: [event('e_1')] } })).take('go').hash).toBe('#/timeline');
    expect(erased(open().tell({ is: 'ask to erase', erasing: { what: 'turn', event: event('e_1') } })).take('load').isAgain).toBe(true);
  });
});

describe('the spaces of a connection', () => {
  const editing = () => {
    const d = new Dashboard('#/connections').signIn();
    const one = client('c1', { readSpaces: ['personal', 'work'] });
    return d.tell({ is: 'loaded', to: d.take('load'), page: { is: 'connections', clients: [one], access: null } }).tell({ is: 'edit client', client: one });
  };
  it('always reads one, and the one it saves to when that is chosen', () => {
    const d = editing().tell({ is: 'client reads', space: 'personal', reads: false }).tell({ is: 'client reads', space: 'work', reads: false });
    expect(d.model).toMatchObject({ dialog: { reads: ['work'] }, toast: { message: 'It has to read at least one space.' } });
    d.tell({ is: 'client saves to', space: 'personal' }).tell({ is: 'client edited', change: { typed: 'Far Away' } }).tell({ is: 'add space' }).tell({ is: 'client edited', change: { name: ' New ' } }).tell({ is: 'save client' });
    expect(d.take('change client').change).toEqual({ name: 'New', writeSpace: 'personal', readSpaces: ['personal', 'work', 'far-away'] });
  });
  it('refuses a name that the server would refuse', () => {
    const d = editing().tell({ is: 'client edited', change: { typed: '!!' } }).tell({ is: 'add space' });
    expect(d.model).toMatchObject({ dialog: { typed: '!!', spaces: ['personal', 'work'] }, toast: { isBad: true } });
  });
  it('closes only once it is saved', () => {
    const d = editing().tell({ is: 'save client' });
    const change = d.take('change client');
    expect(d.tell(failed(change, 'offline')).model.dialog).not.toBeNull();
    d.tell({ is: 'save client' });
    expect(d.tell({ is: 'client changed', to: d.take('change client') }).model.dialog).toBeNull();
    expect(d.take('load').isAgain).toBe(true);
  });
});

describe('asking', () => {
  const asking = (hash = '#/ask') => { const d = new Dashboard(hash).signIn(); return d.tell({ is: 'loaded', to: d.take('load'), page: { is: 'ask' } }); };
  it('looks up what the address says', () => {
    expect(asking().asked()).not.toContain('recall');
    expect(asking('#/ask?q=kiln&mode=auto&project=atlas').take('recall')).toMatchObject({ query: 'kiln', mode: 'auto', project: 'atlas' });
  });
  it('shows the answer to the last question', () => {
    const d = asking('#/ask?q=kiln');
    const first = d.take('recall');
    const last = d.tell({ is: 'asked', change: { mode: 'auto' } }).take('recall');
    d.tell({ is: 'recalled', to: last, result: { items: [], text: '' } }).tell({ is: 'recalled', to: first, result: { items: [], text: 'late' } });
    expect(d.page('ask').found).toMatchObject({ mode: 'auto', result: { text: '' } });
  });
  it('shows a brief that failed in its place, and the rest stays', () => {
    const d = asking('#/ask?q=kiln').tell({ is: 'show brief' });
    d.tell(failed(d.take('brief'), 'server'));
    expect(d.page('ask').brief).toMatchObject({ code: 'server' });
    expect(d.model.toast).toBeNull();
  });
});
