/** What is stored, what it cost, and the way out. */
import { exportUrl, formatDate, formatNumber, plural, usageAgainstLimit } from '../logic.js';
import { h } from '../markup.js';
import type { Model, SettingsPage, Tell } from '../model.js';
import { button, pageHead, platformTag, waiting } from '../ui.js';

const row = (term: string, value: string, href?: string) => h('div', null, h('dt', null, term), h('dd', null, href ? h('a', { href }, value) : value));

export function settings(model: Model, { stats, me }: SettingsPage, tell: Tell) {
  const { llm } = stats;
  const { used, limit, share } = usageAgainstLimit(llm);
  return [
    pageHead('Settings'),
    h('section', null, h('h2', null, 'Waiting to be distilled'),
      h('p', null, stats.pending
        ? `${plural(stats.pending, 'turn')} ${stats.pending === 1 ? 'has' : 'have'} not been distilled into memories yet. Agents can already search ${stats.pending === 1 ? 'it' : 'them'}.`
        : 'Every turn has been distilled into memories.'),
      llm.lastError && h('p', { class: 'notice' }, `The last try failed: ${llm.lastError}`),
      llm.model ? stats.pending > 0 && button('Distil now', { ...waiting(model, 'distil'), onclick: () => tell({ is: 'distil' }) }, 'primary')
        : h('p', { class: 'notice' }, 'No model is set up, so conversations are not turned into memories by themselves. They can still be searched, and agents can still save memories directly.')),
    h('section', null, h('h2', null, 'This month'),
      share !== null && limit !== null && [
        h('p', { id: 'usage' }, `${formatNumber(used)} of ${formatNumber(limit)} tokens used`),
        h('progress', { max: '1', value: share, 'aria-labelledby': 'usage', class: share >= 0.9 && 'high' }),
        share >= 1 && h('p', { class: 'notice' }, 'The limit is reached, so distilling waits until next month. Search still works.'),
      ],
      h('dl', { class: 'figures' },
        row('Model calls', formatNumber(llm.monthCalls)),
        row('Tokens in', formatNumber(llm.monthInputTokens)),
        row('Tokens out', formatNumber(llm.monthOutputTokens)),
        limit === null && row('Limit', 'None set'),
        row('Model', llm.model ?? 'None'),
        row('Search by meaning', stats.embeddings.model.startsWith('builtin/') ? 'Built in' : stats.embeddings.model),
        row('Reranking', stats.reranker ? (stats.reranker.ready ? 'On' : 'On, not ready yet (see the server log)') : 'Off'))),
    h('section', null, h('h2', null, 'What is stored'),
      h('dl', { class: 'figures' },
        row('Remembered', formatNumber(stats.facts.active), '#/memory'),
        row('Waiting for you', formatNumber(stats.facts.disputed), '#/memory'),
        row('Forgotten', formatNumber(stats.facts.archived), '#/memory?show=archived'),
        row('Replaced', formatNumber(stats.facts.superseded), '#/memory?show=superseded'),
        row('Conversations', formatNumber(stats.sessions), '#/timeline'),
        row('Turns', formatNumber(stats.events)))),
    stats.platforms.length > 0 && h('section', { key: 'by agent' }, h('h2', null, 'By agent'),
      h('table', { class: 'by-agent' },
        h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Agent'), h('th', { scope: 'col' }, 'Turns'), h('th', { scope: 'col' }, 'Latest'))),
        h('tbody', null, stats.platforms.map((p) => h('tr', null,
          h('th', { scope: 'row' }, platformTag(p.platform)), h('td', null, formatNumber(p.events)), h('td', null, formatDate(p.lastAt))))))),
    h('section', null, h('h2', null, 'Take it with you'),
      h('p', null, 'Everything in this memory, in a file you can read, or put back here or in another memory. JSONL holds all of it.'),
      h('div', { class: 'actions' },
        h('a', { class: 'button', href: exportUrl('jsonl', model.organization), download: 'agent-memory.jsonl' }, 'Export as JSONL'),
        h('a', { class: 'button', href: exportUrl('markdown', model.organization), download: 'agent-memory.md' }, 'Export as Markdown'),
        button('Put an export back', { ...waiting(model, 'put back'), onclick: () => tell({ is: 'browser', command: { do: 'choose a file' } }) }),
        h('input', { type: 'file', accept: '.jsonl', hidden: true, onchange: (e) => tell({ is: 'file chosen', file: e.file }) }))),
    h('section', null, h('h2', null, 'This browser'),
      h('p', null, me.organizations ? `You are signed in as ${me.name}.` : 'You are signed in with the owner key.'),
      button('Sign out', { ...waiting(model, 'sign out'), onclick: () => tell({ is: 'sign out' }) })),
  ];
}
