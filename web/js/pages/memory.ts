/** The page of memories. */
import type { Client, EventRecord, Fact, Stats } from '../../../src/types.js';
import { KINDS, MAX_FACT_CHARS, OWNER_PLATFORM, PLATFORMS, buildRoute, formatDate, formatNumber, platformName, plural, spacesOf, trustLabel } from '../logic.js';
import { h, type Markup } from '../markup.js';
import type { Dispute, Edit, Filter, Group, MemoryPage, Model, Shown, Tell } from '../model.js';
import { PAGE, SHOW } from '../update-memory.js';
import { button, field, form, orProblem, pageHead, platformTag, problem, select, skeleton, spaceFilter, turn, waiting } from '../ui.js';

const HEADINGS: Record<Shown, (n: number) => string> = {
  active: (n) => `Your agents remember ${plural(n, 'thing')}`,
  archived: (n) => (n ? plural(n, 'forgotten thing') : 'Nothing forgotten'),
  superseded: (n) => (n ? `${plural(n, 'thing')} replaced by something newer` : 'Nothing replaced yet'),
};
const EMPTY: Record<Shown, string> = {
  active: 'Everything has been forgotten or replaced, or came from a connection you muted.',
  archived: 'When you or an agent forgets something, it waits here until you restore or erase it.',
  superseded: 'When a memory goes out of date, the old version is kept here.',
};
const headingOf = ({ q, space, status }: Filter, total: number) => (q || space
  ? `${plural(total, 'match', 'matches')}${q ? ` for “${q}”` : ''}${space ? ` in ${space}` : ''}`
  : HEADINGS[status](total));

export function memory(model: Model, page: MemoryPage, tell: Tell) {
  const { found, filter } = page;
  if (!found && !page.problem) return skeleton();
  if (found?.empty) return firstRun(page.clients, found.empty);
  const total = found?.groups.reduce((sum, group) => sum + group.total, 0) ?? 0;
  const heading = found ? headingOf(found.filter, total) : '';
  const facts = (all: readonly Fact[]) => h('ul', { class: 'facts' }, all.map((fact) => row(model, page, fact, tell)));
  const groupOf = ({ kind, facts: listed, total: all }: Group) => {
    const words = KINDS.find((each) => each.kind === kind);
    return listed.length > 0 && h('section', { key: kind, 'aria-labelledby': `kind-${kind}` },
      h('h2', { id: `kind-${kind}`, title: words?.hint }, words?.title, ' ', h('span', { class: 'count' }, formatNumber(all))),
      facts(listed),
      all > listed.length && h('button', { type: 'button', class: 'link more', onclick: () => tell({ is: 'more of a kind', kind }) }, `Show ${Math.min(PAGE, all - listed.length)} more`));
  };
  return [
    h('header', { class: 'page-head' }, h('h1', { tabindex: '-1' }, heading), h('p', { class: 'sr', role: 'status' }, heading)),
    h('div', { key: 'needs' }, found && found.disputed.length > 0 && needsYou(model, found.disputed, tell)),
    h('div', { class: 'filters', role: 'search' },
      h('input', { type: 'search', placeholder: 'Search memories', 'aria-label': 'Search memories', value: page.typed, oninput: (e) => tell({ is: 'search typed', q: e.value }) }),
      spaceFilter(spacesOf(page.clients), filter.space, (e) => tell({ is: 'filtered', change: { space: e.value } })),
      select('show', SHOW, filter.status, (e) => tell({ is: 'filtered', change: { status: SHOW.find(([shown]) => shown === e.value)?.[0] ?? 'active' } }), { 'aria-label': 'Which memories to show' })),
    h('div', { class: 'ledger' }, page.problem ? problem(page.problem, () => tell({ is: 'find again' })) : found && [
      found.linked && h('section', { key: 'linked' }, h('h2', null, 'Opened from a link'), facts([found.linked])),
      found.groups.map(groupOf),
      total === 0 && !found.linked && emptyList(found.filter, tell),
    ]),
  ];
}

// One row ---------------------------------------------------------------

function row(model: Model, page: MemoryPage, fact: Fact, tell: Tell) {
  const isOpen = page.open === fact.id;
  const head = () => h('div', { class: 'fact-head' },
    h('div', null,
      h('button', { type: 'button', class: 'fact-text', 'aria-expanded': String(isOpen), 'aria-controls': `panel-${fact.id}`, onclick: () => tell({ is: 'row', id: fact.id }) }, fact.text),
      fact.project && h('span', { class: 'project' }, fact.project)),
    platformTag(fact.platform),
    h('span', { class: `trust ${fact.trust}`, title: trustLabel(fact.trust).long }, trustLabel(fact.trust).short),
    h('time', { datetime: fact.since }, formatDate(fact.since)));
  return h('li', { key: fact.id, 'data-fact': fact.id, class: isOpen && 'open' },
    page.edit?.fact.id === fact.id ? editForm(model, page.edit, tell) : head(),
    h('div', { class: 'panel', id: `panel-${fact.id}`, hidden: !isOpen }, isOpen && (page.sources === null
      ? h('p', { class: 'quiet' }, 'Loading where it came from')
      : orProblem(page.sources, () => tell({ is: 'sources again' }), (sources) => [actions(model, fact, sources.length, tell), about(fact, page.clients), origin(model, fact, sources, tell)]))));
}

function actions(model: Model, fact: Fact, sources: number, tell: Tell) {
  const change = (label: string, to: 'active' | 'forget', say: string) => {
    const busy = `${label} ${fact.id}`;
    return button(label, { ...waiting(model, busy), onclick: () => tell({ is: 'change fact', busy, id: fact.id, change: to === 'forget' ? to : { status: to }, say, from: 'row' }) });
  };
  return h('div', { class: 'actions' },
    fact.status === 'archived' && change('Restore', 'active', 'Restored.'),
    fact.status === 'active' && [
      fact.trust !== 'confirmed' && change('Confirm', 'active', 'Confirmed.'),
      button('Edit', { onclick: () => tell({ is: 'edit', fact }) }),
      change('Forget', 'forget', 'Forgotten. No agent will see it.'),
    ],
    button('Erase…', { onclick: () => tell({ is: 'ask to erase', erasing: { what: 'fact', fact, sources, alsoSources: false } }) }));
}

function about(fact: Fact, clients: readonly Client[]) {
  const line = (term: string, value: Markup | string | null | undefined) => value && h('div', null, h('dt', null, term), h('dd', null, value));
  return h('dl', { class: 'about' },
    line('Trust', trustLabel(fact.trust).long),
    line('Space', fact.space),
    line('Saved by', fact.platform === OWNER_PLATFORM ? 'You' : clients.find((c) => c.id === fact.client)?.name),
    line(fact.until ? 'True' : 'True since', fact.until ? `${formatDate(fact.since)} to ${formatDate(fact.until)}` : formatDate(fact.since)),
    line('Replaced by', fact.replacedBy && h('a', { href: buildRoute('memory', [fact.replacedBy]) }, 'a newer memory')));
}
const origin = (model: Model, fact: Fact, sources: readonly EventRecord[], tell: Tell) => h('section', { class: 'origin' },
  h('h3', null, sources.length ? 'Where it came from' : 'No conversation behind it'),
  sources.length
    ? sources.map((event) => turn(model, tell, event, { link: true }))
    : h('p', { class: 'quiet' }, `${platformName(fact.platform)} saved this directly${fact.sources.length ? ', and the turns it pointed to have been erased' : ''}.`));

function editForm(model: Model, { text, kind, project }: Edit, tell: Tell) {
  const cancel = () => tell({ is: 'edit closed' });
  return form({ class: 'edit', onkeydown: (e) => { if (e.key === 'Escape') cancel(); } }, () => tell({ is: 'edit sent' }),
    field('Memory', h('textarea', { name: 'text', rows: '3', maxlength: MAX_FACT_CHARS, required: true, value: text, oninput: (e) => tell({ is: 'edited', change: { text: e.value } }) })),
    h('div', { class: 'pair' },
      field('Kind', select('kind', KINDS.map((k) => [k.kind, k.one]), kind, (e) => tell({ is: 'edited', change: { kind: e.value } }))),
      field('Project', h('input', { name: 'project', value: project, maxlength: '200', oninput: (e) => tell({ is: 'edited', change: { project: e.value } }) }), 'Optional')),
    h('div', { class: 'actions' }, button('Save', { type: 'submit', ...waiting(model, 'save') }, 'primary'), button('Cancel', { onclick: cancel })));
}

// Disputes --------------------------------------------------------------

const needsYou = (model: Model, pairs: readonly Dispute[], tell: Tell) => h('section', { class: 'needs', 'aria-labelledby': 'needs-title' },
  h('h2', { id: 'needs-title' }, 'Needs you'),
  pairs.map(({ disputed, current }) => {
    const settle = (label: string, change: 'active' | 'forget', say: string, claim?: string) => {
      const busy = `${label} ${disputed.id}`;
      return button(label, {
        ...waiting(model, busy), 'aria-label': claim === undefined ? undefined : `${label}: ${claim}`,
        onclick: () => tell({ is: 'change fact', busy, id: disputed.id, change: change === 'forget' ? change : { status: change }, say, from: 'dispute' }),
      });
    };
    const side = (label: string, fact: Fact, choose: Markup) => h('div', { class: 'side' },
      h('h3', null, label),
      h('p', { class: 'claim' }, fact.text),
      h('p', { class: 'meta' }, platformTag(fact.platform), h('span', null, trustLabel(fact.trust).short), h('time', { datetime: fact.since }, formatDate(fact.since))),
      choose);
    return h('div', { class: 'dispute', key: disputed.id },
      current && side('Agents use this now', current, settle('Keep this', 'forget', 'Kept. The newer claim is forgotten.', current.text)),
      side(current ? 'This disagrees' : 'Not used until you decide', disputed, settle(current ? 'Use this instead' : 'Use this', 'active', 'Changed. The old one is kept as history.', disputed.text)),
      !current && settle('Forget it', 'forget', 'Forgotten.'));
  }));

// Nothing to show -------------------------------------------------------

const emptyList = ({ q, space, status }: Filter, tell: Tell) => (q || space
  ? h('div', { class: 'empty' },
    h('p', null, 'Try fewer or different words. ', h('a', { href: buildRoute('ask', [], { q }) }, 'Ask'), ' also searches whole conversations.'),
    button('Clear search', { onclick: () => tell({ is: 'clear search' }) }))
  : h('p', { class: 'empty' }, EMPTY[status]));

/** Nothing remembered yet: either no agent is connected, or none has said anything worth keeping. */
function firstRun(clients: readonly Client[], stats: Stats) {
  const [first] = clients;
  if (!first) {
    return h('div', { class: 'first-run' },
      pageHead('Nothing remembered yet', h('p', { class: 'lede' }, 'Connect an agent. What you tell it, every other agent you connect can know too.')),
      h('h2', null, 'Which one do you use most?'),
      h('ul', { class: 'pick' }, PLATFORMS.map((p) => h('li', null,
        h('a', { href: buildRoute('connections', ['new'], { platform: p.id }) }, platformTag(p.id),
          h('small', null, p.channel === 'hook' ? 'One command on your computer' : 'Paste an address in the app'))))));
  }
  return h('div', { class: 'first-run' },
    pageHead('Connected, and listening', h('p', { class: 'lede' }, stats.events === 0
      ? `${clients.length === 1 ? first.name : plural(clients.length, 'agent')} can save here. Have a conversation, then come back.`
      : `${plural(stats.events, 'turn')} saved so far, ${formatNumber(stats.pending)} still to be distilled into memories.`)),
    h('p', { class: 'actions' },
      stats.events > 0 && [h('a', { class: 'button primary', href: '#/settings' }, 'Go to distilling'), h('a', { class: 'button', href: '#/timeline' }, 'See the timeline')],
      h('a', { class: 'button', href: '#/connections/new' }, 'Connect another agent')));
}
