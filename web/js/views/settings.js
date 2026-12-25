import { api } from '../api.js';
import { h, fill } from '../dom.js';
import { formatDate, formatNumber, plural, usageAgainstLimit } from '../logic.js';
import { busy, pageHead, platformTag, toast } from '../ui.js';

export async function settings(page) {
  const [stats, me] = await Promise.all([api.stats(), api.me()]);
  const { llm } = stats;
  const usage = usageAgainstLimit(llm);
  const row = (term, value, href) => h('div', null, h('dt', null, term), h('dd', null, href ? h('a', { href }, value) : value));

  const distil = h('button', { type: 'button', class: 'button primary', onclick: async () => {
    const done = await busy(distil, () => api.consolidate());
    if (!done) return;
    toast(`${plural(done.events, 'turn')} distilled. ${done.facts ? `${plural(done.facts, 'new memory', 'new memories')}.` : 'Nothing new worth keeping.'}`);
    await settings(page);
  } }, 'Distil now');

  const file = h('input', { type: 'file', accept: '.jsonl', hidden: true, onchange: async () => {
    const [chosenFile] = file.files;
    if (!chosenFile) return;
    const done = await busy(back, () => putBack(chosenFile));
    file.value = '';
    if (!done) return;
    toast(`${plural(done.stored, 'turn')} and ${plural(done.facts, 'memory', 'memories')} put back. What was here already, or was erased here, stays as it is.`);
    await settings(page);
  } });
  const back = h('button', { type: 'button', class: 'button', onclick: () => file.click() }, 'Put an export back');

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
      h('p', null, 'Everything in this memory, in a file you can read, or put back here or in another memory. JSONL holds all of it.'),
      h('div', { class: 'actions' },
        h('a', { class: 'button', href: api.exportUrl('jsonl'), download: 'agent-memory.jsonl' }, 'Export as JSONL'),
        h('a', { class: 'button', href: api.exportUrl('markdown'), download: 'agent-memory.md' }, 'Export as Markdown'),
        back, file)),
    h('section', null, h('h2', null, 'This browser'),
      h('p', null, me.organizations ? `You are signed in as ${me.name}.` : 'You are signed in with the owner key.'),
      h('button', { type: 'button', class: 'button', onclick: async (e) => { if (await busy(e.currentTarget, async () => { await api.signOut(); return true; })) location.replace('./'); } }, 'Sign out')));
}

/** An export, sent a part at a time. In the order of the file: a memory points to turns that come before it. */
async function putBack(file) {
  const total = { stored: 0, facts: 0 };
  let part = [];
  let size = 0;
  const send = async () => {
    if (!part.length) return;
    const done = await api.putBack(part);
    total.stored += done.stored;
    total.facts += done.facts;
    part = [];
    size = 0;
  };
  for (const line of (await file.text()).split('\n')) {
    if (!line.trim()) continue;
    let record;
    try { record = JSON.parse(line); } catch { throw new Error('This is not a JSONL export of a memory.'); }
    if (record.type === 'agent-memory') continue;
    if (part.length >= 200 || (part.length && size + line.length > 1_500_000)) await send();
    part.push(record);
    size += line.length;
  }
  await send();
  return total;
}
