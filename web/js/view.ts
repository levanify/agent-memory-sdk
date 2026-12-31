/** What the whole page looks like for a model. */
import type { Me } from '../../src/types.js';
import { dialogOf } from './dialogs.js';
import { VIEWS, buildRoute, isProblem } from './logic.js';
import { h, type Child, type Markup } from './markup.js';
import type { Model, Tell } from './model.js';
import { ask } from './pages/ask.js';
import { connect, connections } from './pages/connections.js';
import { memory } from './pages/memory.js';
import { settings } from './pages/settings.js';
import { conversation, timeline } from './pages/timeline.js';
import { problem, select, skeleton } from './ui.js';

const pageOf = (model: Model, tell: Tell): Child => {
  const { page } = model;
  if (page === null) return skeleton();
  if (isProblem(page)) return problem(page, () => tell({ is: 'open again' }));
  switch (page.is) {
    case 'memory': return memory(model, page, tell);
    case 'timeline': return timeline(model, page, tell);
    case 'conversation': return conversation(model, page, tell);
    case 'ask': return ask(model, page, tell);
    case 'connections': return connections(model, page, tell);
    case 'connect': return connect(model, page, tell);
    case 'settings': return settings(model, page, tell);
  }
};

/** Somebody has a memory of their own and one in each organization. Agents reach only the one they were allowed in. */
const memoryChoice = ({ organization, organizations }: Me, tell: Tell) => organizations !== null && organizations.length > 0
  && h('label', { class: 'whose' }, h('span', { class: 'sr' }, 'Whose memory'),
    select('whose', [['', 'Only me'], ...organizations.map((o) => [o.id, o.name] as const)], organization ?? '', (e) => tell({ is: 'whose', organization: e.value || null })));

const frame = (model: Model, tell: Tell) => [
  h('a', { class: 'skip', href: '#main', onclick: (e) => { e.stop(); tell({ is: 'browser', command: { do: 'focus', on: '#main', scroll: true } }); } }, 'Skip to content'),
  h('header', { class: 'top' },
    h('a', { class: 'brand', href: '#/memory' }, 'Agent memory'),
    h('nav', { 'aria-label': 'Main' }, VIEWS.map(({ view, title }) => h('a', { href: buildRoute(view), 'data-view': view, 'aria-current': model.route.view === view && 'page' }, title))),
    model.me && memoryChoice(model.me, tell)),
  h('main', { id: 'main', tabindex: '-1', key: 'main' }, h('div', { class: `page ${model.route.view}`, key: model.visit }, pageOf(model, tell))),
];
const alone = (...children: Child[]) => h('main', { class: 'alone', key: 'alone' }, h('h1', null, 'Agent memory'), children);

export interface Look { readonly title: string; readonly app: readonly (Markup | string)[]; readonly dialog: Markup | null; readonly toast: Markup | null }
export function look(model: Model, tell: Tell): Look {
  const { door, toast } = model;
  const whole = (title: string, ...app: Child[]): Look => ({
    title, app: h('div', null, app).children, dialog: dialogOf(model, tell),
    toast: toast && h('div', { key: toast.n, class: `toast${toast.isBad ? ' bad' : ''}` }, h('span', null, toast.message),
      toast.undo !== undefined && h('button', { type: 'button', class: 'link', onclick: () => tell({ is: 'undo' }) }, 'Undo')),
  });
  if (door === 'open') return whole(`${VIEWS.find(({ view }) => view === model.route.view)?.title ?? 'Memory'}, Agent memory`, frame(model, tell));
  if (door === 'starting') return whole('Agent memory');
  if (door !== 'closed') return whole('Agent memory', alone(problem(door, () => tell({ is: 'start again' }))));
  return whole('Sign in, Agent memory', alone(
    h('p', { class: 'lede' }, 'See what your AI agents remember about you. Correct it, or erase it.'),
    // The way back keeps the page they were on.
    h('p', null, h('a', { class: 'button primary', href: `/access/signin?return=${encodeURIComponent(`/${model.hash}`)}` }, 'Sign in'))));
}
