import { api, factPages } from '../api.js';
import { h, fill } from '../dom.js';
import {
  KINDS, MAX_FACT_CHARS, OWNER_PLATFORM, PLATFORMS, buildRoute, formatDate, formatNumber, groupByKind, platformName, plural, spacesOf, trustLabel,
} from '../logic.js';
import { busy, eraseDialog, pageHead, platformTag, problem, radio, field, select, toast, turn } from '../ui.js';

const PAGE = 50;
const SHOW = [
  ['active', 'Remembered'],
  ['archived', 'Forgotten'],
  ['superseded', 'Replaced'],
];
const HEADINGS = {
  active: (n) => `Your agents remember ${plural(n, 'thing')}`,
  archived: (n) => (n ? `${plural(n, 'forgotten thing')}` : 'Nothing forgotten'),
  superseded: (n) => (n ? `${plural(n, 'thing')} replaced by something newer` : 'Nothing replaced yet'),
};

export async function memory(page, route) {
  const filter = {
    q: route.params.q ?? '',
    space: route.params.space ?? '',
    status: SHOW.some(([s]) => s === route.params.show) ? route.params.show : 'active',
  };
  const wanted = Object.fromEntries(KINDS.map((k) => [k.kind, PAGE]));
  let openId = route.args[0] ?? null;
  let loads = 0;

  const { clients } = await api.clients();
  const spaces = spacesOf(clients);
  const connectionName = (fact) => (fact.platform === OWNER_PLATFORM ? 'You' : clients.find((c) => c.id === fact.client)?.name);

  const heading = h('h1', { tabindex: '-1' });
  const needs = h('div');
  const list = h('div', { class: 'ledger' });
  const count = h('p', { class: 'sr', role: 'status' });

  const saveAddress = () => history.replaceState(null, '', buildRoute('memory', openId ? [openId] : [], {
    q: filter.q, space: filter.space, show: filter.status === 'active' ? '' : filter.status,
  }));
  const changeFilter = (change) => {
    Object.assign(filter, change);
    openId = null;
    saveAddress();
    void load();
  };

  let typing;
  const search = h('input', {
    type: 'search', placeholder: 'Search memories', 'aria-label': 'Search memories', value: filter.q,
    oninput: () => { clearTimeout(typing); typing = setTimeout(() => changeFilter({ q: search.value.trim() }), 200); },
  });
  const show = select('show', SHOW, filter.status, { 'aria-label': 'Which memories to show', onchange: () => changeFilter({ status: show.value }) });
  const space = spaces.length > 1 && select('space', [['', 'All spaces'], ...spaces.map((s) => [s, s])], filter.space,
    { 'aria-label': 'Space', onchange: () => changeFilter({ space: space.value }) });
  const filters = h('div', { class: 'filters', role: 'search' }, search, space, show);

  /** Fetches and draws. The old list stays up until the new one is ready, so nothing jumps. */
  async function load(focusId) {
    const mine = ++loads;
    const query = { status: filter.status, q: filter.q, space: filter.space };
    let groups;
    let disputed;
    try {
      [disputed, ...groups] = await Promise.all([
        filter.status === 'active' && !filter.q ? loadDisputes(filter.space) : [],
        ...KINDS.map(async ({ kind }) => ({ kind, ...await factPages({ ...query, kind }, wanted[kind]) })),
      ]);
    } catch (error) {
      if (mine === loads) fill(list, problem(error, () => load()));
      return;
    }
    if (mine !== loads) return;
    const totals = Object.fromEntries(groups.map((g) => [g.kind, g.total]));
    const total = groups.reduce((sum, g) => sum + g.total, 0);
    const facts = groups.flatMap((g) => g.facts);
    const filtered = filter.q || filter.space;

    if (total === 0 && !filtered && filter.status === 'active' && disputed.length === 0) {
      const stats = await api.stats();
      if (mine !== loads) return;
      const nothingAtAll = Object.values(stats.facts).every((n) => n === 0);
      if (nothingAtAll) return fill(page, firstRun(clients, stats));
    }

    heading.textContent = filtered
      ? `${plural(total, 'match', 'matches')}${filter.q ? ` for “${filter.q}”` : ''}${filter.space ? ` in ${filter.space}` : ''}`
      : HEADINGS[filter.status](total);
    count.textContent = heading.textContent;
    fill(needs, disputed.length > 0 && needsYou(disputed));

    const linked = openId && !facts.some((f) => f.id === openId) ? await loadLinked(openId) : null;
    if (mine !== loads) return;
    fill(list,
      linked && h('section', null, h('h2', null, 'Opened from a link'), h('ul', { class: 'facts' }, row(linked))),
      groupByKind(facts).map((group) => h('section', { 'aria-labelledby': `kind-${group.kind}` },
        h('h2', { id: `kind-${group.kind}`, title: group.hint }, group.title, ' ', h('span', { class: 'count' }, formatNumber(totals[group.kind]))),
        h('ul', { class: 'facts' }, group.facts.map(row)),
        totals[group.kind] > group.facts.length && h('button', {
          type: 'button', class: 'link more',
          onclick: () => { wanted[group.kind] += PAGE; void load(); },
        }, `Show ${Math.min(PAGE, totals[group.kind] - group.facts.length)} more`))),
      total === 0 && !linked && emptyList(filter, () => { search.value = ''; if (space) space.value = ''; changeFilter({ q: '', space: '' }); }));
    if (focusId !== undefined) (list.querySelector(`[data-fact="${CSS.escape(focusId)}"] .fact-text`) ?? heading).focus();
  }

  async function loadLinked(factId) {
    try {
      const item = await api.item(factId);
      return item.type === 'fact' ? item.fact : null;
    } catch {
      toast('That memory no longer exists.', { tone: 'bad' });
      openId = null;
      saveAddress();
      return null;
    }
  }

  // One row ---------------------------------------------------------------

  function row(fact) {
    const panel = h('div', { class: 'panel', id: `panel-${fact.id}`, hidden: true });
    const text = h('button', {
      type: 'button', class: 'fact-text', 'aria-expanded': 'false', 'aria-controls': panel.id, onclick: () => toggle(),
    }, fact.text);
    const head = h('div', { class: 'fact-head' },
      h('div', null, text, fact.project && h('span', { class: 'project' }, fact.project)),
      platformTag(fact.platform),
      h('span', { class: `trust ${fact.trust}`, title: trustLabel(fact.trust).long }, trustLabel(fact.trust).short),
      h('time', { datetime: fact.since }, formatDate(fact.since)));
    const item = h('li', { 'data-fact': fact.id }, head, panel);

    function toggle(open = panel.hidden) {
      panel.hidden = !open;
      item.classList.toggle('open', open);
      text.setAttribute('aria-expanded', String(open));
      if (open) {
        for (const other of list.querySelectorAll('li.open')) if (other !== item) other.querySelector('.fact-text').click();
        openId = fact.id;
        void details();
      } else if (openId === fact.id) openId = null;
      saveAddress();
    }

    async function details() {
      fill(panel, h('p', { class: 'quiet' }, 'Loading where it came from'));
      try {
        const { sources } = await api.item(fact.id);
        fill(panel, actions(sources), about(), origin(sources));
      } catch (error) {
        fill(panel, problem(error, details));
      }
    }

    const act = (label, run, props) => h('button', { type: 'button', class: 'button', onclick: (e) => run(e.currentTarget), ...props }, label);

    function actions(sources) {
      const erase = act('Erase…', async () => { if (await eraseFact(fact, sources)) { openId = null; saveAddress(); void load(neighbour()); } });
      if (fact.status === 'archived') {
        return h('div', { class: 'actions' }, act('Restore', (b) => change(b, () => api.updateFact(fact.id, { status: 'active' }), 'Restored.')), erase);
      }
      if (fact.status !== 'active') return h('div', { class: 'actions' }, erase);
      return h('div', { class: 'actions' },
        fact.trust !== 'confirmed' && act('Confirm', (b) => change(b, () => api.updateFact(fact.id, { status: 'active' }), 'Confirmed.')),
        act('Edit', edit),
        act('Forget', (b) => change(b, () => api.forgetFact(fact.id), 'Forgotten. No agent will see it.', {
          label: 'Undo',
          run: async () => {
            try { await api.updateFact(fact.id, { status: 'active' }); toast('Restored.'); } catch (e) { toast(e.message, { tone: 'bad' }); }
            if (page.isConnected) void load(fact.id);
          },
        })),
        erase);
    }

    /** Where to go when this row disappears: the next one down, so the reader keeps their place. */
    const neighbour = () => (item.nextElementSibling ?? item.previousElementSibling)?.dataset.fact ?? '';

    async function change(button, call, message, action) {
      const done = await busy(button, call);
      if (!done) return;
      toast(message, { action });
      const stays = done.fact.status === filter.status;
      openId = stays ? done.fact.id : null;
      saveAddress();
      void load(stays ? done.fact.id : neighbour());
    }

    function about() {
      const line = (term, value) => value && h('div', null, h('dt', null, term), h('dd', null, value));
      return h('dl', { class: 'about' },
        line('Trust', trustLabel(fact.trust).long),
        line('Space', fact.space),
        line('Saved by', connectionName(fact)),
        line(fact.until ? 'True' : 'True since', fact.until ? `${formatDate(fact.since)} to ${formatDate(fact.until)}` : formatDate(fact.since)),
        line('Replaced by', fact.replacedBy && h('a', { href: buildRoute('memory', [fact.replacedBy]) }, 'a newer memory')));
    }

    function origin(sources) {
      return h('section', { class: 'origin' },
        h('h3', null, sources.length ? `Where it came from` : 'No conversation behind it'),
        sources.length
          ? sources.map((event) => turn(event, { link: true }))
          : h('p', { class: 'quiet' }, `${platformName(fact.platform)} saved this directly${fact.sources.length ? ', and the turns it pointed to have been erased' : ''}.`));
    }

    function edit() {
      const input = h('textarea', { name: 'text', rows: '3', maxlength: MAX_FACT_CHARS, required: true, value: fact.text });
      const kind = select('kind', KINDS.map((k) => [k.kind, k.one]), fact.kind);
      const project = h('input', { name: 'project', value: fact.project ?? '', maxlength: '200' });
      const cancel = () => { form.replaceWith(head); text.focus(); };
      const save = h('button', { type: 'submit', class: 'button primary' }, 'Save');
      const form = h('form', {
        class: 'edit',
        onkeydown: (e) => { if (e.key === 'Escape') cancel(); },
        onsubmit: (e) => {
          e.preventDefault();
          const body = {};
          if (input.value.trim() !== fact.text) body.text = input.value.trim();
          if (kind.value !== fact.kind) body.kind = kind.value;
          if ((project.value.trim() || null) !== fact.project) body.project = project.value.trim() || null;
          if (Object.keys(body).length === 0) return cancel();
          void change(save, () => api.updateFact(fact.id, body), 'Saved. Agents will use the new version.');
        },
      },
      field('Memory', input),
      h('div', { class: 'pair' }, field('Kind', kind), field('Project', project, 'Optional')),
      h('div', { class: 'actions' }, save, h('button', { type: 'button', class: 'button', onclick: cancel }, 'Cancel')));
      head.replaceWith(form);
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }

    if (fact.id === openId) toggleQuietly();
    function toggleQuietly() {
      panel.hidden = false;
      item.classList.add('open');
      text.setAttribute('aria-expanded', 'true');
      void details();
    }
    return item;
  }

  // Disputes --------------------------------------------------------------

  function needsYou(pairs) {
    return h('section', { class: 'needs', 'aria-labelledby': 'needs-title' },
      h('h2', { id: 'needs-title' }, 'Needs you'),
      pairs.map(({ disputed, current }) => {
        const settle = async (button, run, message) => {
          if (await busy(button, run)) { toast(message); await load(''); }
        };
        const side = (label, fact, action, run, message) => h('div', { class: 'side' },
          h('h3', null, label),
          h('p', { class: 'claim' }, fact.text),
          h('p', { class: 'meta' }, platformTag(fact.platform), h('span', null, trustLabel(fact.trust).short), h('time', { datetime: fact.since }, formatDate(fact.since))),
          h('button', { type: 'button', class: 'button', 'aria-label': `${action}: ${fact.text}`, onclick: (e) => settle(e.currentTarget, run, message) }, action));
        return h('div', { class: 'dispute' },
          current && side('Agents use this now', current, 'Keep this',
            () => api.forgetFact(disputed.id), 'Kept. The newer claim is forgotten.'),
          side(current ? 'This disagrees' : 'Not used until you decide', disputed, current ? 'Use this instead' : 'Use this',
            () => api.updateFact(disputed.id, { status: 'active' }), 'Changed. The old one is kept as history.'),
          !current && h('button', { type: 'button', class: 'button', onclick: (e) => settle(e.currentTarget, () => api.forgetFact(disputed.id), 'Forgotten.') }, 'Forget it'));
      }));
  }

  await load();
  if (page.querySelector('.first-run')) return;
  fill(page, h('header', { class: 'page-head' }, heading, count), needs, filters, list);
}

async function loadDisputes(space) {
  const { facts } = await api.facts({ status: 'disputed', space, limit: 20 });
  return Promise.all(facts.map(async (disputed) => ({
    disputed,
    // The other side may have been erased since; then there is only one claim to decide on.
    current: disputed.disputes ? await api.item(disputed.disputes).then((i) => i.fact, () => null) : null,
  })));
}

function eraseFact(fact, sources) {
  const n = sources.length;
  const turns = n === 1 ? 'the turn' : `the ${n} turns`;
  return eraseDialog({
    title: 'Erase this memory?',
    body: [
      h('blockquote', null, fact.text),
      n > 0 && h('fieldset', null, h('legend', { class: 'sr' }, 'What to erase'),
        radio('what', 'fact', 'Only this memory', `${n === 1 ? 'The turn' : 'The turns'} it came from ${n === 1 ? 'stays' : 'stay'} in your timeline, where agents can still find ${n === 1 ? 'it' : 'them'}.`, true),
        radio('what', 'sources', `This memory and ${turns} it came from`, `Other memories drawn from ${n === 1 ? 'that turn' : 'those turns'} are erased too, so nothing is left here to learn it from again.`)),
      h('p', { class: 'quiet' }, 'This cannot be undone, and every copy and earlier wording of it is erased too. To hide it and be able to restore it, use Forget.'),
    ],
    erase: (data) => api.eraseFact(fact.id, data.get('what') === 'sources'),
  });
}

function emptyList(filter, clear) {
  if (filter.q || filter.space) {
    return h('div', { class: 'empty' },
      h('p', null, 'Try fewer or different words. ', h('a', { href: buildRoute('ask', [], { q: filter.q }) }, 'Ask'), ' also searches whole conversations.'),
      h('button', { type: 'button', class: 'button', onclick: clear }, 'Clear search'));
  }
  return h('p', { class: 'empty' }, {
    active: 'Everything has been forgotten or replaced, or came from a connection you muted.',
    archived: 'When you or an agent forgets something, it waits here until you restore or erase it.',
    superseded: 'When a memory goes out of date, the old version is kept here.',
  }[filter.status]);
}

/** Nothing remembered yet: either no agent is connected, or none has said anything worth keeping. */
function firstRun(clients, stats) {
  const connected = clients;
  if (connected.length === 0) {
    return h('div', { class: 'first-run' },
      pageHead('Nothing remembered yet', h('p', { class: 'lede' }, 'Connect an agent. What you tell it, every other agent you connect can know too.')),
      h('h2', null, 'Which one do you use most?'),
      h('ul', { class: 'pick' }, PLATFORMS.map((p) => h('li', null,
        h('a', { href: buildRoute('connections', ['new'], { platform: p.id }) }, platformTag(p.id),
          h('small', null, p.channel === 'hook' ? 'One command on your computer' : 'Paste an address in the app'))))));
  }
  return h('div', { class: 'first-run' },
    pageHead('Connected, and listening', h('p', { class: 'lede' },
      stats.events === 0
        ? `${connected.length === 1 ? connected[0].name : plural(connected.length, 'agent')} can save here. Have a conversation, then come back.`
        : `${plural(stats.events, 'turn')} saved so far, ${formatNumber(stats.pending)} still to be distilled into memories.`)),
    h('p', { class: 'actions' },
      stats.events > 0 && h('a', { class: 'button primary', href: '#/settings' }, 'Go to distilling'),
      stats.events > 0 && h('a', { class: 'button', href: '#/timeline' }, 'See the timeline'),
      h('a', { class: 'button', href: '#/connections/new' }, 'Connect another agent')));
}
