import { api } from '../api.js';
import { h, fill } from '../dom.js';
import { buildRoute, formatDate, formatNumber, plural, trustLabel } from '../logic.js';
import { busy, field, pageHead, platformTag, problem, radio, turn } from '../ui.js';

export async function ask(page, route) {
  const results = h('div', { class: 'results', 'aria-live': 'polite' });
  const query = h('input', { type: 'search', name: 'q', required: true, value: route.params.q ?? '', placeholder: 'What did we decide about the kiln schedule?', 'aria-label': 'Question or words to look for' });
  const project = h('input', { name: 'project', value: route.params.project ?? '', autocapitalize: 'off' });
  const go = h('button', { type: 'submit', class: 'button primary' }, 'Look up');
  const form = h('form', { class: 'ask-form', onsubmit: (e) => { e.preventDefault(); void lookUp(); } },
    h('div', { class: 'ask-line' }, query, go),
    h('div', { class: 'ask-options' },
      h('fieldset', null, h('legend', null, 'Look it up as if'),
        radio('mode', 'search', 'the agent searched', 'Returns the best matches there are', route.params.mode !== 'auto', () => query.value.trim() && lookUp()),
        radio('mode', 'auto', 'you typed it as a prompt', 'Returns only strong matches, often nothing', route.params.mode === 'auto', () => query.value.trim() && lookUp())),
      field('Working in project', project, 'Optional. Ranks its memories higher')));

  async function lookUp() {
    const mode = new FormData(form).get('mode');
    history.replaceState(null, '', buildRoute('ask', [], { q: query.value.trim(), project: project.value.trim(), mode: mode === 'auto' ? mode : '' }));
    const found = await busy(go, () => api.recall({ query: query.value.trim(), mode, project: project.value.trim() || undefined }));
    if (!found) return;
    fill(results, found.items.length === 0
      ? h('p', { class: 'empty' }, mode === 'auto' ? 'Nothing strong enough. The agent would be told nothing extra.' : 'Nothing matches.')
      : [
        h('h2', null, `The agent would get ${plural(found.items.length, 'item')}`),
        h('ul', { class: 'found' }, found.items.map(foundItem)),
        h('details', null, h('summary', null, 'Exact text sent to the agent'), h('pre', { tabindex: '0' }, found.text)),
      ]);
  }

  const brief = h('div');
  const briefProject = h('input', { name: 'project', autocapitalize: 'off' });
  const showBrief = h('button', { type: 'submit', class: 'button' }, 'Show');
  async function loadBrief() {
    try {
      const { text, ids } = await api.brief({ project: briefProject.value.trim() });
      fill(brief, text.trim()
        ? [h('pre', { tabindex: '0', 'aria-label': 'Brief' }, text), h('p', { class: 'quiet' }, `About ${formatNumber(Math.ceil(text.length / 4))} tokens, ${plural(ids.length, 'memory', 'memories')}`)]
        : h('p', { class: 'empty' }, 'Empty for now. It fills in as your agents learn things.'));
    } catch (error) {
      fill(brief, problem(error, loadBrief));
    }
  }

  fill(page,
    pageHead('Ask', h('p', { class: 'lede' }, 'Try a question and see what an agent would be given. You see every space here. An agent gets only the spaces it can read.')),
    form, results,
    h('section', { class: 'brief', 'aria-labelledby': 'brief-title' },
      h('h2', { id: 'brief-title' }, 'What every agent is told first'),
      h('p', { class: 'quiet' }, 'This brief goes in at the start of each session, before you type anything.'),
      h('form', { class: 'brief-form', onsubmit: (e) => { e.preventDefault(); void busy(showBrief, loadBrief); } }, field('For project', briefProject), showBrief),
      brief));
  await Promise.all([loadBrief(), query.value && lookUp()]);
}

function foundItem(item) {
  const full = h('div', { class: 'full', hidden: true });
  const open = h('button', { type: 'button', class: 'link', 'aria-expanded': 'false', onclick: async () => {
    if (full.hidden && !full.hasChildNodes()) {
      const got = await busy(open, () => api.item(item.id));
      if (!got) return;
      fill(full, [...got.before, got.event, ...got.after].map((event) => {
        const node = turn(event, { link: event.id === item.id });
        if (event.id !== item.id) node.classList.add('around');
        return node;
      }));
    }
    full.hidden = !full.hidden;
    open.setAttribute('aria-expanded', String(!full.hidden));
    open.textContent = full.hidden ? 'Show the conversation around it' : 'Hide';
  } }, 'Show the conversation around it');
  return h('li', null,
    h('p', { class: 'found-text' }, item.text),
    h('p', { class: 'meta' },
      h('span', null, item.type === 'fact' ? 'Memory' : 'From a conversation'),
      platformTag(item.platform), h('span', null, trustLabel(item.trust).short), h('time', { datetime: item.at }, formatDate(item.at)),
      item.project && h('span', { class: 'project' }, item.project), h('span', null, item.space),
      item.type === 'fact' ? h('a', { href: buildRoute('memory', [item.id]) }, 'Open memory') : open),
    full);
}
