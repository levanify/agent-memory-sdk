/** What happens on the page of memories. */
import type { FactChange } from '../../src/types.js';
import { KINDS, buildRoute } from './logic.js';
import type { CommandTo, Edit, Filter, Found, MemoryPage, Message, Model, Next, Route, Shown } from './model.js';
import { address, focus, on, say, stay, chain, work } from './next.js';

export const PAGE = 50;
export const SHOW: readonly (readonly [Shown, string])[] = [['active', 'Remembered'], ['archived', 'Forgotten'], ['superseded', 'Replaced']];
type Of<Is extends Message['is']> = Extract<Message, { is: Is }>;

const rowOf = (id: string) => `[data-fact="${id.replace(/["\\]/g, '\\$&')}"] .fact-text`;
const addressOf = ({ open, filter }: MemoryPage) => address(buildRoute('memory', open === null ? [] : [open], { q: filter.q, space: filter.space, show: filter.status === 'active' ? '' : filter.status }));

type Where = Pick<CommandTo<'find'>, 'focus' | 'isArrival'>;
const find = (page: MemoryPage, where: Where = {}) => (model: Model): Next => {
  const n = model.last + 1;
  return [{ ...model, last: n, page: { ...page, asked: n } }, [{ do: 'find', visit: model.visit, n, filter: page.filter, wanted: page.wanted, open: page.open, ...where }]];
};
const findAt = (page: MemoryPage, where?: Where) => (model: Model) => chain(addressOf(page)(model), find(page, where));

export const arrive = (model: Model, clients: MemoryPage['clients'], { args, params }: Route, isArrival: boolean): Next => find({
  is: 'memory', clients, typed: params['q'] ?? '', typing: 0,
  filter: { q: params['q'] ?? '', space: params['space'] ?? '', status: SHOW.find(([shown]) => shown === params['show'])?.[0] ?? 'active' },
  wanted: { preference: PAGE, profile: PAGE, project: PAGE, note: PAGE },
  found: null, problem: null, open: args[0] ?? null, sources: null, edit: null, asked: 0,
}, { isArrival })(model);

export const found = (model: Model, { to, found }: Of<'found'>): Next => on(model, 'memory', (page) => {
  if (to.n !== page.asked) return stay(model);
  const open = found.isGone ? null : page.open;
  const now: MemoryPage = { ...page, found, problem: null, open, sources: null };
  const isListed = found.linked?.id === to.focus || found.groups.some(({ facts }) => facts.some(({ id }) => id === to.focus));
  return chain(stay({ ...model, page: now }),
    (m) => (found.isGone ? chain(addressOf(now)(m), say('That memory no longer exists.', { isBad: true })) : stay(m)),
    (m) => (open === null ? stay(m) : stay(m, { do: 'sources', visit: m.visit, id: open })),
    (m) => {
      if (to.isArrival) return stay(m, focus('h1', false));
      return to.focus === undefined ? stay(m) : stay(m, focus(isListed ? rowOf(to.focus) : 'h1'));
    });
});

const filtered = (model: Model, page: MemoryPage, change: Partial<Filter>): Next =>
  findAt({ ...page, filter: { ...page.filter, ...change }, open: null, edit: null })(model);
export const filter = (model: Model, { change }: Of<'filtered'>): Next => on(model, 'memory', (page) => filtered(model, page, change));
export const typed = (model: Model, { q }: Of<'search typed'>): Next => on(model, 'memory', (page) => {
  const typing = model.last + 1;
  return stay({ ...model, last: typing, page: { ...page, typed: q, typing } }, { do: 'wait', ms: 200, then: { is: 'search rested', n: typing } });
});
export const rested = (model: Model, { n }: Of<'search rested'>): Next => on(model, 'memory', (page) => (n === page.typing ? filtered(model, page, { q: page.typed.trim() }) : stay(model)));
export const clear = (model: Model): Next => on(model, 'memory', (page) => filtered(model, { ...page, typed: '', typing: 0 }, { q: '', space: '' }));
export const more = (model: Model, { kind }: Of<'more of a kind'>): Next => on(model, 'memory', (page) => find({ ...page, wanted: { ...page.wanted, [kind]: page.wanted[kind] + PAGE } })(model));
export const findAgain = (model: Model): Next => on(model, 'memory', (page) => find(page)(model));

// One row ---------------------------------------------------------------

export const row = (model: Model, { id }: Of<'row'>): Next => on(model, 'memory', (page) => {
  const now: MemoryPage = { ...page, open: page.open === id ? null : id, sources: null };
  return chain(addressOf(now)({ ...model, page: now }), (m) => (now.open === null ? stay(m) : stay(m, { do: 'sources', visit: m.visit, id })));
});
export const sources = (model: Model, id: string, what: MemoryPage['sources']): Next =>
  on(model, 'memory', (page) => stay(page.open === id ? { ...model, page: { ...page, sources: what } } : model));
export const sourcesAgain = (model: Model): Next => on(model, 'memory', (page) =>
  (page.open === null ? stay(model) : stay({ ...model, page: { ...page, sources: null } }, { do: 'sources', visit: model.visit, id: page.open })));

export const edit = (model: Model, { fact }: Of<'edit'>): Next => on(model, 'memory', (page) =>
  stay({ ...model, page: { ...page, edit: { fact, text: fact.text, kind: fact.kind, project: fact.project ?? '' } } }, focus('form.edit textarea')));
export const edited = (model: Model, { change }: Of<'edited'>): Next => on(model, 'memory', (page) =>
  stay(page.edit ? { ...model, page: { ...page, edit: { ...page.edit, ...change } } } : model));
export const editClosed = (model: Model): Next => on(model, 'memory', (page) =>
  (page.edit ? stay({ ...model, page: { ...page, edit: null } }, focus(rowOf(page.edit.fact.id))) : stay(model)));

const changeOf = ({ fact, text, kind, project }: Edit): FactChange => {
  const other = KINDS.find((each) => each.kind === kind)?.kind ?? fact.kind;
  return {
    ...(text.trim() !== fact.text && { text: text.trim() }),
    ...(other !== fact.kind && { kind: other }),
    ...((project.trim() || null) !== fact.project && { project: project.trim() || null }),
  };
};
export const editSent = (model: Model): Next => on(model, 'memory', ({ edit }) => {
  if (!edit) return stay(model);
  const change = changeOf(edit);
  if (Object.keys(change).length === 0) return editClosed(model);
  return work(model, { do: 'change fact', visit: model.visit, busy: 'save', id: edit.fact.id, change, say: 'Saved. Agents will use the new version.', from: 'row' });
});

/** Where to go when this row disappears: the next one down, so the reader keeps their place. */
const neighbour = (all: Found | null, id: string): string => {
  const facts = all?.groups.find((group) => group.facts.some((fact) => fact.id === id))?.facts ?? [];
  const at = facts.findIndex((fact) => fact.id === id);
  return (facts[at + 1] ?? facts[at - 1])?.id ?? '';
};
export const erased = (model: Model, id: string): Next => on(model, 'memory', (page) => findAt({ ...page, open: null, edit: null }, { focus: neighbour(page.found, id) })(model));

export const changed = (model: Model, { to, fact }: Of<'fact changed'>): Next => chain(
  say(to.say, { undo: to.change === 'forget' && to.from === 'row' ? to.id : undefined })(model),
  (m) => on(m, 'memory', (page) => {
    if (to.from === 'undo') return find(page, { focus: fact.id })(m);
    if (to.visit !== m.visit) return stay(m);
    if (to.from === 'dispute') return find(page, { focus: '' })(m);
    const stays = fact.status === page.filter.status;
    return findAt({ ...page, open: stays ? fact.id : null, edit: null }, { focus: stays ? fact.id : neighbour(page.found, to.id) })(m);
  }));
