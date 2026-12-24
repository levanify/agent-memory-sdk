import { api } from '../api.js';
import { h, fill } from '../dom.js';
import { formatDate, formatNumber, plural, usageAgainstLimit } from '../logic.js';
import { busy, pageHead, platformTag, toast } from '../ui.js';

export async function settings(page) {
  const stats = await api.stats();
  const { llm } = stats;
  const usage = usageAgainstLimit(llm);
  const row = (term, value, href) => h('div', null, h('dt', null, term), h('dd', null, href ? h('a', { href }, value) : value));

  const distil = h('button', { type: 'button', class: 'button primary', onclick: async () => {
    const done = await busy(distil, () => api.consolidate());
    if (!done) return;
    toast(`${plural(done.events, 'turn')} distilled. ${done.facts ? `${plural(done.facts, 'new memory', 'new memories')}.` : 'Nothing new worth keeping.'}`);
    await settings(page);
  } }, 'Distil now');

  fill(page,
    pageHead('Settings'),
    h('section', null, h('h2', null, 'Waiting to be distilled'),
      h('p', null, stats.pending
        ? `${plural(stats.pending, 'turn')} ${stats.pending === 1 ? 'has' : 'have'} not been distilled into memories yet. Agents can already search ${stats.pending === 1 ? 'it' : 'them'}.`
        : 'Every turn has been distilled into memories.'),
      llm.lastError && h('p', { class: 'notice' }, `The last try failed: ${llm.lastError}`),
      llm.model ? stats.pending > 0 && distil : h('p', { class: 'notice' }, 'No model is set up, so conversations are not turned into memories by themselves. They can still be searched, and agents can still save memories directly.')),
    h('section', null, h('h2', null, 'This month'),
      usage.share !== null && [
        h('p', { id: 'usage' }, `${formatNumber(usage.used)} of ${formatNumber(usage.limit)} tokens used`),
        h('progress', { max: '1', value: usage.share, 'aria-labelledby': 'usage', class: usage.share >= 0.9 && 'high' }),
        usage.share >= 1 && h('p', { class: 'notice' }, 'The limit is reached, so distilling waits until next month. Search still works.'),
      ],
      h('dl', { class: 'figures' },
        row('Model calls', formatNumber(llm.monthCalls)),
        row('Tokens in', formatNumber(llm.monthInputTokens)),
        row('Tokens out', formatNumber(llm.monthOutputTokens)),
        usage.limit === null && row('Limit', 'None set'),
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
    stats.platforms.length > 0 && h('section', null, h('h2', null, 'By agent'),
      h('table', { class: 'by-agent' },
        h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Agent'), h('th', { scope: 'col' }, 'Turns'), h('th', { scope: 'col' }, 'Latest'))),
        h('tbody', null, stats.platforms.map((p) => h('tr', null,
          h('th', { scope: 'row' }, platformTag(p.platform)), h('td', null, formatNumber(p.events)), h('td', null, formatDate(p.lastAt))))))),
    h('section', null, h('h2', null, 'Take it with you'),
      h('p', null, 'Everything on this server, in a file you can read or import elsewhere.'),
      h('div', { class: 'actions' },
        h('a', { class: 'button', href: api.exportUrl('jsonl'), download: 'agent-memory.jsonl' }, 'Export as JSONL'),
        h('a', { class: 'button', href: api.exportUrl('markdown'), download: 'agent-memory.md' }, 'Export as Markdown'))),
    h('section', null, h('h2', null, 'This browser'),
      h('p', null, 'You are signed in with the owner key.'),
      h('button', { type: 'button', class: 'button', onclick: async (e) => { if (await busy(e.currentTarget, () => api.logout())) location.assign('./'); } }, 'Sign out')));
}
