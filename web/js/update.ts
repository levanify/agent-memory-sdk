/** What the dashboard does when something happens: the next model, and what is asked of the browser and the server. */
import { PLATFORMS, buildRoute, parseRoute, plural } from './logic.js';
import type { AskPage, FromServer, Loaded, Message, Model, Next, Page } from './model.js';
import { again, address, done, focus, on, open, say, stay, chain, work } from './next.js';
import * as dialog from './update-dialog.js';
import * as memory from './update-memory.js';

type Of<Is extends Message['is']> = Extract<Message, { is: Is }>;

export const begin = (origin: string, hash: string, organization: string | null): Next => [{
  door: 'starting', organization, me: null, origin, hash, route: parseRoute(hash), visit: 0, page: null,
  dialog: null, toast: null, busy: new Set(['start']), whole: new Set(), last: 0,
}, [{ do: 'start', visit: 0, busy: 'start', organization }]];

/** Waits for a click, so that signing out is not followed by signing in. */
const closeDoor = (model: Model): Next => (model.door === 'closed' ? stay(model)
  : stay({ ...model, door: 'closed', me: null, visit: model.visit + 1, page: null, dialog: null, busy: new Set() }, focus('.alone a')));

// Ask -------------------------------------------------------------------

/** Also while an earlier one is under way, after a change of the mode. The last one counts. */
const lookUp = (model: Model, page: AskPage): Next => {
  const n = model.last + 1;
  const [query, project] = [page.query.trim(), page.project.trim()];
  const asked: Model = { ...model, last: n, page: { ...page, asked: n } };
  return chain(address(buildRoute('ask', [], { q: query, project, mode: page.mode === 'auto' ? 'auto' : '' }))(asked),
    (m) => stay({ ...m, busy: new Set([...m.busy, 'look up']) }, { do: 'recall', visit: m.visit, busy: 'look up', n, query, project, mode: page.mode }));
};
const brief = (model: Model, busy: { busy?: string } = {}): Next => on(model, 'ask', (page) => work(model, { do: 'brief', visit: model.visit, project: page.briefProject.trim(), ...busy }));
const asked = (model: Model, { change }: Of<'asked'>): Next => on(model, 'ask', (page) => {
  const now: AskPage = { ...page, ...change };
  return change.mode !== undefined && now.query.trim() ? lookUp(model, now) : stay({ ...model, page: now });
});
const lookAround = (model: Model, { id }: Of<'look around'>): Next => on(model, 'ask', (page) => {
  const around = page.around.get(id);
  if (!around) return work(model, { do: 'around', visit: model.visit, busy: `around ${id}`, id });
  return stay({ ...model, page: { ...page, around: new Map(page.around).set(id, { ...around, isOpen: !around.isOpen }) } });
});

// Answers ---------------------------------------------------------------

const drawn = (model: Model, page: Page, isFocused: boolean): Next => stay({ ...model, page }, ...(isFocused ? [focus('h1', false)] : []));
const begun = (model: Model, page: Loaded, isFocused: boolean): Next => {
  const { route } = model;
  switch (page.is) {
    case 'memory': return memory.arrive(model, page.clients, route, isFocused);
    case 'connect': return drawn(model, { ...page, platform: (PLATFORMS.find((p) => p.id === route.params['platform']) ?? PLATFORMS[0]).id }, isFocused);
    case 'ask': {
      const query = route.params['q'] ?? '';
      const ask: AskPage = { is: 'ask', query, project: route.params['project'] ?? '', mode: route.params['mode'] === 'auto' ? 'auto' : 'search', asked: 0, found: null, around: new Map(), briefProject: '', brief: null };
      return chain(drawn(model, ask, isFocused), brief, (m) => (query ? lookUp(m, ask) : stay(m)));
    }
    case 'timeline': case 'conversation': case 'connections': case 'settings': return drawn(model, page, isFocused);
  }
};

const isLate = (model: Model, { visit }: FromServer) => visit !== model.visit;
const failed = (model: Model, { to, problem }: Of<'failed'>): Next => {
  if (to.do === 'start') {
    // They left that organization, or somebody else uses this browser now.
    if (problem.code === 'not_found' && to.organization !== null) return chain(stay({ ...model, organization: null }, { do: 'choose', organization: null }), startAgain);
    return problem.code === 'unauthorized' ? closeDoor(model) : stay({ ...model, door: problem });
  }
  if (problem.code === 'unauthorized') return closeDoor(model);
  const toast = say(problem.message, { isBad: true });
  switch (to.do) {
    case 'load': return isLate(model, to) ? stay(model) : to.isAgain ? toast(model) : stay({ ...model, page: problem });
    case 'find': return on(model, 'memory', (page) => stay(to.n === page.asked ? { ...model, page: { ...page, problem } } : model));
    case 'sources': return memory.sources(model, to.id, problem);
    case 'brief': return on(model, 'ask', (page) => stay({ ...model, page: { ...page, brief: problem } }));
    case 'change fact': return to.from === 'undo' ? chain(toast(model), memory.findAgain) : toast(model);
    case 'erase': case 'change client': case 'more': case 'recall': case 'around': case 'distil': case 'put back': case 'sign out': return toast(model);
  }
};
const startAgain = (model: Model): Next => work(model, { do: 'start', visit: model.visit, busy: 'start', organization: model.organization });

/** An answer for a page that the reader has left still says how it went, and changes nothing on the page that is there now. */
const refreshed = (to: FromServer) => (model: Model): Next => (isLate(model, to) ? stay(model) : again(model));
const distilled = (model: Model, { to, events, facts }: Of<'distilled'>): Next =>
  chain(say(`${plural(events, 'turn')} distilled. ${facts ? `${plural(facts, 'new memory', 'new memories')}.` : 'Nothing new worth keeping.'}`)(model), refreshed(to));
const putBack = (model: Model, { to, stored, facts }: Of<'put back'>): Next =>
  chain(say(`${plural(stored, 'turn')} and ${plural(facts, 'memory', 'memories')} put back. What was here already, or was erased here, stays as it is.`)(model), refreshed(to));

/** Answers that only fill the page they were asked for. */
const ON_ITS_PAGE: ReadonlySet<Message['is']> = new Set(['loaded', 'found', 'sources', 'more', 'recalled', 'around', 'brief']);

export function update(before: Model, message: Message): Next {
  const model = 'to' in message ? done(before, message.to) : before;
  if ('to' in message && ON_ITS_PAGE.has(message.is) && isLate(model, message.to)) return stay(model);
  switch (message.is) {
    case 'signed in': return open({ ...model, door: 'open', me: message.me }, false);
    case 'failed': return failed(model, message);
    case 'loaded': return begun(model, message.page, message.to.focus === true);
    case 'found': return memory.found(model, message);
    case 'sources': return memory.sources(model, message.to.id, message.sources);
    case 'fact changed': return memory.changed(model, message);
    case 'erased': return dialog.erased(model, message);
    case 'client changed': return dialog.clientChanged(model, message);
    case 'more': return on(model, 'timeline', (page) => stay({ ...model, page: { ...page, sessions: [...page.sessions, ...message.sessions] } }));
    case 'recalled': return on(model, 'ask', (page) => stay(message.to.n === page.asked ? { ...model, page: { ...page, found: { mode: message.to.mode, result: message.result }, around: new Map() } } : model));
    case 'around': return on(model, 'ask', (page) => stay({ ...model, page: { ...page, around: new Map(page.around).set(message.to.id, { isOpen: true, events: message.events }) } }));
    case 'brief': return on(model, 'ask', (page) => stay({ ...model, page: { ...page, brief: message.brief } }));
    case 'distilled': return distilled(model, message);
    case 'put back': return putBack(model, message);
    case 'signed out': return stay(model, { do: 'leave' });

    case 'moved': {
      const moved: Model = { ...model, hash: message.hash, route: parseRoute(message.hash) };
      return model.door === 'open' ? open(moved, true) : stay(moved);
    }
    case 'start again': return startAgain(model);
    case 'open again': return open(model, true);
    case 'whose': return stay(model, { do: 'choose', organization: message.organization }, { do: 'begin anew' });
    case 'show whole': return stay({ ...model, whole: new Set([...model.whole, message.key]) });
    case 'said': return say(message.message)(model);
    case 'toast over': return stay(model.toast?.n === message.n ? { ...model, toast: null } : model);
    case 'browser': return stay(model, message.command);
    case 'undo': {
      const id = model.toast?.undo;
      return id === undefined ? stay(model) : work({ ...model, toast: null }, { do: 'change fact', visit: model.visit, id, change: { status: 'active' }, say: 'Restored.', from: 'undo' });
    }

    case 'search typed': return memory.typed(model, message);
    case 'search rested': return memory.rested(model, message);
    case 'filtered': return memory.filter(model, message);
    case 'clear search': return memory.clear(model);
    case 'more of a kind': return memory.more(model, message);
    case 'find again': return memory.findAgain(model);
    case 'row': return memory.row(model, message);
    case 'sources again': return memory.sourcesAgain(model);
    case 'edit': return memory.edit(model, message);
    case 'edited': return memory.edited(model, message);
    case 'edit closed': return memory.editClosed(model);
    case 'edit sent': return memory.editSent(model);
    case 'change fact': return work(model, { do: 'change fact', visit: model.visit, busy: message.busy, id: message.id, change: message.change, say: message.say, from: message.from });

    case 'asked': return asked(model, message);
    case 'look up': return on(model, 'ask', (page) => (model.busy.has('look up') ? stay(model) : lookUp(model, page)));
    case 'show brief': return brief(model, { busy: 'brief' });
    case 'brief again': return brief(model);
    case 'look around': return lookAround(model, message);

    case 'show earlier': return on(model, 'timeline', ({ platform, space, sessions }) => work(model, { do: 'more', visit: model.visit, busy: 'more', platform, space, offset: sessions.length }));
    case 'platform': return on(model, 'connect', (page) => stay({ ...model, page: { ...page, platform: message.id } }));
    case 'mute': {
      const { id, name, mutedAt } = message.client;
      return work(model, { do: 'change client', visit: model.visit, busy: `mute ${id}`, id, change: { muted: !mutedAt }, say: mutedAt ? `${name} is back in answers.` : `${name} muted. Nothing it saved is used in answers.` });
    }
    case 'distil': return work(model, { do: 'distil', visit: model.visit, busy: 'distil' });
    case 'file chosen': return message.file ? work(model, { do: 'put back', visit: model.visit, busy: 'put back', file: message.file }) : stay(model);
    case 'sign out': return work(model, { do: 'sign out', visit: model.visit, busy: 'sign out' });

    case 'ask to erase': return dialog.askToErase(model, message);
    case 'erase too': return dialog.eraseToo(model, message);
    case 'erase': return dialog.erase(model);
    case 'dialog closed': return dialog.closed(model);
    case 'edit client': return dialog.editClient(model, message);
    case 'client edited': return dialog.clientEdited(model, message);
    case 'client saves to': return dialog.savesTo(model, message);
    case 'client reads': return dialog.reads(model, message);
    case 'add space': return dialog.addSpace(model);
    case 'save client': return dialog.saveClient(model);
  }
}
