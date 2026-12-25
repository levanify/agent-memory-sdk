import { api } from '../api.js';
import { h, fill } from '../dom.js';
import { PLATFORMS, describeSpaces, formatAgo, formatWhen, platformSlot, plural, reachableFromInternet, spacesOf, toSpaceName } from '../logic.js';
import { busy, copyable, dialogActions, field, openDialog, pageHead, platformTag, radio, toast } from '../ui.js';

export function connections(page, route) {
  return route.args[0] === 'new' ? add(page, route.params.platform) : list(page);
}

async function list(page) {
  const [{ clients }, { page: access }] = await Promise.all([api.clients(), api.connecting()]);
  const reload = () => list(page);
  fill(page,
    pageHead(clients.length ? plural(clients.length, 'connection') : 'No agents connected',
      h('p', { class: 'lede' }, clients.length ? 'Each one saves to one space and reads only the spaces you allow.' : 'Connect one and it starts sharing what it learns with the rest.'),
      h('a', { class: 'button primary', href: '#/connections/new' }, 'Connect an agent')),
    clients.length > 0 && h('ul', { class: 'clients' }, clients.map((c) => clientRow(c, spacesOf(clients), reload))),
    clients.length > 0 && access && h('p', { class: 'elsewhere' }, 'To take an agent\u2019s access away, open ', h('a', { href: access }, 'your agents in Agent Access'), '. What it saved stays here until you erase it.'));
}

function clientRow(client, spaces, reload) {
  const act = (label, run) => h('button', { type: 'button', class: 'button', 'aria-label': `${label} ${client.name}`, onclick: (e) => run(e.currentTarget) }, label);
  const setMuted = async (button) => {
    const muted = !client.mutedAt;
    if (!await busy(button, () => api.updateClient(client.id, { muted }))) return;
    toast(muted ? `${client.name} muted. Nothing it saved is used in answers.` : `${client.name} is back in answers.`);
    await reload();
  };
  return h('li', { class: client.mutedAt && 'muted' },
    h('div', { class: 'client-main' },
      h('h2', null, client.name),
      h('p', { class: 'meta' }, platformTag(client.platform), h('span', null, describeSpaces(client)),
        h('span', null, client.lastSeenAt ? `Last used ${formatAgo(client.lastSeenAt)}` : 'Not used yet')),
      client.mutedAt && h('p', { class: 'muted-note' }, `Muted ${formatWhen(client.mutedAt)}. What it saved is kept, but left out of every answer and hidden here.`)),
    h('div', { class: 'actions' },
      act('Edit', () => edit(client, spaces, reload)),
      act(client.mutedAt ? 'Unmute' : 'Mute', setMuted)));
}

function edit(client, spaces, reload) {
  return openDialog('Edit connection', (_show, close) => {
    const name = h('input', { name: 'name', required: true, maxlength: '80', value: client.name });
    const picker = spacePicker(spaces, client);
    const save = h('button', { type: 'submit', class: 'button primary' }, 'Save');
    return h('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        if (!await busy(save, () => api.updateClient(client.id, { name: name.value.trim(), ...picker.value() }))) return;
        close();
        toast('Saved.');
        await reload();
      },
    }, field('Name', name), picker.node, dialogActions(save, h('button', { type: 'button', class: 'button', onclick: close }, 'Cancel')));
  });
}

/** A small table: one row per space, one column to save to, one to read. */
function spacePicker(known, { writeSpace, readSpaces }) {
  const spaces = [...new Set([...known, writeSpace, ...readSpaces])];
  const rows = h('tbody');
  let write = writeSpace;
  const reads = new Set(readSpaces);
  const draw = () => fill(rows, spaces.map((s) => h('tr', null,
    h('th', { scope: 'row' }, s),
    h('td', null, h('input', { type: 'radio', name: 'write', value: s, checked: s === write, 'aria-label': `Save to ${s}`,
      onchange: () => { write = s; reads.add(s); draw(); rows.querySelector('input[type=radio]:checked').focus(); } })),
    h('td', null, h('input', { type: 'checkbox', checked: reads.has(s), 'aria-label': `Read ${s}`,
      onchange: (e) => {
        if (e.target.checked) reads.add(s); else reads.delete(s);
        if (reads.size === 0) { reads.add(s); e.target.checked = true; toast('It has to read at least one space.'); }
      } })))));
  draw();

  const input = h('input', { 'aria-label': 'New space', placeholder: 'New space, for example travel', autocapitalize: 'off' });
  const addSpace = () => {
    const name = toSpaceName(input.value);
    if (!name) return toast('Use letters, numbers, - or _, up to 40 characters.', { tone: 'bad' });
    if (!spaces.includes(name)) spaces.push(name);
    reads.add(name);
    input.value = '';
    draw();
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addSpace(); } });
  return {
    node: h('fieldset', { class: 'spaces' }, h('legend', null, 'Spaces'),
      h('table', null, h('thead', null, h('tr', null, h('td'), h('th', { scope: 'col' }, 'Saves to'), h('th', { scope: 'col' }, 'Can read'))), rows),
      h('div', { class: 'add-space' }, input, h('button', { type: 'button', class: 'button', onclick: addSpace }, 'Add'))),
    value: () => ({ writeSpace: write, readSpaces: spaces.filter((s) => reads.has(s)) }),
  };
}

const OTHER = 'other';

async function add(page, preselected) {
  const [me, how] = await Promise.all([api.me(), api.connecting()]);
  const setup = h('div', { class: 'setup' });
  const pick = (id) => {
    const platform = PLATFORMS.find((p) => p.id === id) ?? { id: 'app', name: 'the app', channel: 'mcp' };
    const steps = platform.channel === 'hook' ? onComputer : how.key ? withKey : signingIn;
    fill(setup, h('ol', { class: 'steps' }, steps(platform, how, me), tryIt(platform)));
  };
  const first = PLATFORMS.find((p) => p.id === preselected) ?? PLATFORMS[0];
  const choice = (id, label, hint) => radio('platform', id, h('span', { class: `platform p${platformSlot(id)}` }, label), hint, id === first.id, () => pick(id));
  pick(first.id);
  fill(page,
    h('a', { class: 'back', href: '#/connections' }, 'Back to connections'),
    pageHead('Connect an agent', h('p', { class: 'lede' }, 'It starts in the space \u201cpersonal\u201d. Once it has connected, you can choose its spaces here.')),
    h('fieldset', { class: 'platforms' }, h('legend', { class: 'sr' }, 'Agent'),
      PLATFORMS.map((p) => choice(p.id, p.name, p.channel === 'hook' ? 'On your computer' : 'Chat app')),
      choice(OTHER, 'Something else', 'Any app that supports MCP')),
    setup);
}

const step = (title, ...body) => h('li', null, h('h2', null, title), body);
/** Hooks report whole conversations. An MCP app only saves what it is asked to remember. */
const tryIt = ({ name, channel }) => step('Try it', channel === 'hook'
  ? h('p', null, `Have a short conversation with ${name}, then look for it in your `, h('a', { href: '#/timeline' }, 'timeline'), '.')
  : h('p', null, `Ask ${name} to remember something, then look for it in `, h('a', { href: '#/memory' }, 'Memory'), '. Only what it is asked to remember is saved, not whole conversations.'));
const mcpAddress = (address, app) => [
  copyable('Server address', address),
  !reachableFromInternet(address) && h('p', { class: 'notice' }, `${app[0].toUpperCase()}${app.slice(1)} usually runs on the internet, where ${location.origin} does not exist. Put this server behind a public https address first, then open this page from there.`),
];
/** The agent reaches one memory: the one of where its person allowed it. */
const where = ({ organization, organizations }) =>
  `Let it work for \u201c${organizations?.find((o) => o.id === organization)?.name ?? 'Only me'}\u201d, so that it uses the memory you see here.`;

function onComputer({ id, name }, { key, page }, me) {
  const command = `agent-memory connect ${id}`;
  if (!key) {
    return [
      step('Make a key', h('p', null, 'On your page of agents in Agent Access. ', where(me)), h('p', null, h('a', { class: 'button', href: page, target: '_blank', rel: 'noopener' }, 'Open Agent Access'))),
      step(`Run this where you use ${name}`, h('p', null, 'In a terminal on that computer. It asks for the key.'), copyable('Command', `${command} --url ${location.origin}`)),
    ];
  }
  return [
    step(`Run this where you use ${name}`, h('p', null, 'In a terminal on the computer that runs this server.'), copyable('Command', command)),
    step('Or on another computer', h('p', null, 'It asks for the key below. Everyone who has it can use this memory as your agent.'), copyable('Command', `${command} --url ${location.origin}`), copyable('Key', key)),
  ];
}

const inSettings = (app) => h('p', null, `Open the settings of ${app}, find connectors (some apps call them MCP servers), and add a custom one with this address.`);

const signingIn = ({ name }, { address }, me) => [
  step(`Add this address in ${name}`, inSettings(name), mcpAddress(address, name)),
  step('Sign in when it asks', h('p', null, 'A page of Agent Access opens, where you allow it. ', where(me))),
];

const withKey = ({ name }, { address, key }) => [
  step(`Add this address in ${name}`, inSettings(name), mcpAddress(address, name)),
  step('Give it this key', h('p', null, 'As the bearer token, sometimes called an API key.'), copyable('Key', key),
    h('p', { class: 'notice' }, 'Some apps, such as ChatGPT and Claude, take no key and want you to sign in. For those, this server has to use Agent Access. The guide to self-hosting says how.')),
];
