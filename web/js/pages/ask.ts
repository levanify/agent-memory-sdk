/** What an agent would be given for a question, and what every agent is told first. */
import type { BriefResult, RecallItem } from '../../../src/types.js';
import { buildRoute, formatDate, formatNumber, plural, trustLabel } from '../logic.js';
import { h } from '../markup.js';
import type { AskPage, Mode, Model, Tell } from '../model.js';
import { button, field, form, orProblem, pageHead, platformTag, radio, turn, waiting } from '../ui.js';

export function ask(model: Model, page: AskPage, tell: Tell) {
  const mode = (value: Mode, label: string, hint: string) => radio('mode', value, label, hint, page.mode === value, () => tell({ is: 'asked', change: { mode: value } }));
  return [
    pageHead('Ask', h('p', { class: 'lede' }, 'Try a question and see what an agent would be given. You see every space here. An agent gets only the spaces it can read.')),
    form({ class: 'ask-form' }, () => tell({ is: 'look up' }),
      h('div', { class: 'ask-line' },
        h('input', { type: 'search', name: 'q', required: true, value: page.query, placeholder: 'What did we decide about the kiln schedule?', 'aria-label': 'Question or words to look for', oninput: (e) => tell({ is: 'asked', change: { query: e.value } }) }),
        button('Look up', { type: 'submit', ...waiting(model, 'look up') }, 'primary')),
      h('div', { class: 'ask-options' },
        h('fieldset', null, h('legend', null, 'Look it up as if'),
          mode('search', 'the agent searched', 'Returns the best matches there are'),
          mode('auto', 'you typed it as a prompt', 'Returns only strong matches, often nothing')),
        field('Working in project', h('input', { name: 'project', value: page.project, autocapitalize: 'off', oninput: (e) => tell({ is: 'asked', change: { project: e.value } }) }), 'Optional. Ranks its memories higher'))),
    h('div', { class: 'results', 'aria-live': 'polite' }, page.found && results(model, page, page.found, tell)),
    h('section', { class: 'brief', 'aria-labelledby': 'brief-title' },
      h('h2', { id: 'brief-title' }, 'What every agent is told first'),
      h('p', { class: 'quiet' }, 'This brief goes in at the start of each session, before you type anything.'),
      form({ class: 'brief-form' }, () => tell({ is: 'show brief' }),
        field('For project', h('input', { name: 'project', autocapitalize: 'off', value: page.briefProject, oninput: (e) => tell({ is: 'asked', change: { briefProject: e.value } }) })),
        button('Show', { type: 'submit', ...waiting(model, 'brief') })),
      h('div', null, page.brief && orProblem(page.brief, () => tell({ is: 'brief again' }), brief))),
  ];
}
const brief = ({ text, ids }: BriefResult) => (text.trim()
  ? [h('pre', { tabindex: '0', 'aria-label': 'Brief' }, text), h('p', { class: 'quiet' }, `About ${formatNumber(Math.ceil(text.length / 4))} tokens, ${plural(ids.length, 'memory', 'memories')}`)]
  : h('p', { class: 'empty' }, 'Empty for now. It fills in as your agents learn things.'));

function results(model: Model, page: AskPage, { mode, result: { items, text } }: NonNullable<AskPage['found']>, tell: Tell) {
  if (items.length === 0) return h('p', { class: 'empty' }, mode === 'auto' ? 'Nothing strong enough. The agent would be told nothing extra.' : 'Nothing matches.');
  return [
    h('h2', null, `The agent would get ${plural(items.length, 'item')}`),
    h('ul', { class: 'found' }, items.map((item) => foundItem(model, page, item, tell))),
    h('details', null, h('summary', null, 'Exact text sent to the agent'), h('pre', { tabindex: '0' }, text)),
  ];
}

function foundItem(model: Model, page: AskPage, item: RecallItem, tell: Tell) {
  const around = page.around.get(item.id);
  const isOpen = around?.isOpen ?? false;
  return h('li', { key: item.id },
    h('p', { class: 'found-text' }, item.text),
    h('p', { class: 'meta' },
      h('span', null, item.type === 'fact' ? 'Memory' : 'From a conversation'),
      platformTag(item.platform), h('span', null, trustLabel(item.trust).short), h('time', { datetime: item.at }, formatDate(item.at)),
      item.project && h('span', { class: 'project' }, item.project), h('span', null, item.space),
      item.type === 'fact'
        ? h('a', { href: buildRoute('memory', [item.id]) }, 'Open memory')
        : h('button', { type: 'button', class: 'link', 'aria-expanded': String(isOpen), ...waiting(model, `around ${item.id}`), onclick: () => tell({ is: 'look around', id: item.id }) }, isOpen ? 'Hide' : 'Show the conversation around it')),
    h('div', { class: 'full', hidden: !isOpen }, around?.events.map((event) => turn(model, tell, event, event.id === item.id ? { link: true } : { isAround: true }))));
}
