import { api } from '../api.js';
import { h, fill } from '../dom.js';
import { PLATFORMS, describeSpaces, formatAgo, formatWhen, platformName, platformSlot, plural, reachableFromInternet, spacesOf, toSpaceName } from '../logic.js';
import { busy, copyable, dialogActions, field, openDialog, pageHead, platformTag, radio, toast } from '../ui.js';

export function connections(page, route) {
  return route.args[0] === 'new' ? add(page, route.params.platform) : list(page);
}

async function list(page) {
  const { clients } = await api.clients();
  const agents = clients.filter((c) => c.role === 'agent');
  const live = agents.filter((c) => !c.revokedAt);
  const gone = agents.filter((c) => c.revokedAt);
  const reload = () => list(page);
  fill(page,
    pageHead(live.length ? plural(live.length, 'connection') : 'No agents connected',
      h('p', { class: 'lede' }, live.length ? 'Each one saves to one space and reads only the spaces you allow.' : 'Connect one and it starts sharing what it learns with the rest.'),
      h('a', { class: 'button primary', href: '#/connections/new' }, 'Connect an agent')),
    live.length > 0 && h('ul', { class: 'clients' }, live.map((c) => clientRow(c, spacesOf(clients), reload))),
    gone.length > 0 && h('details', { class: 'gone' },
      h('summary', null, `${gone.length} disconnected`),
      h('p', { class: 'quiet' }, 'Their keys no longer work. What they saved is still here.'),
      h('ul', { class: 'clients' }, gone.map((c) => h('li', null, h('div', { class: 'client-main' },
        h('h2', null, c.name), h('p', { class: 'meta' }, platformTag(c.platform), h('span', null, `Disconnected ${formatWhen(c.revokedAt)}`))))))));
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
      act(client.mutedAt ? 'Unmute' : 'Mute', setMuted),
      act('Disconnect', () => disconnect(client, reload))));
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

function disconnect(client, reload) {
  return openDialog(`Disconnect ${client.name}?`, (_show, close) => {
    const go = h('button', { type: 'button', class: 'button danger', onclick: async () => {
      if (!await busy(go, () => api.revokeClient(client.id))) return;
      close();
      toast(`${client.name} disconnected.`);
      await reload();
    } }, 'Disconnect');
    return [
      h('p', null, 'Its key stops working now, for good. To use it again you would connect it as new.'),
      h('p', null, client.mutedAt ? 'What it saved stays muted.' : 'What it saved stays, and other agents keep using it. If you no longer trust what it saved, mute it first.'),
      dialogActions(go, h('button', { type: 'button', class: 'button', onclick: close }, 'Cancel')),
    ];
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

/** An agent on your computer needs a key made here. A chat app signs in by itself, and you choose its spaces then. */
async function add(page, preselected) {
  const { clients } = await api.clients();
  const setup = h('div', { class: 'setup' });
  const pick = (id) => {
    const platform = PLATFORMS.find((p) => p.id === id);
    fill(setup, platform?.channel === 'hook' ? keyForm(page, clients, platform) : signInSteps(page, clients, platform));
  };
  const first = PLATFORMS.find((p) => p.id === preselected) ?? PLATFORMS[0];
  const choice = (id, label, hint) => radio('platform', id, h('span', { class: `platform p${platformSlot(id)}` }, label), hint, id === first.id, () => pick(id));
  pick(first.id);
  fill(page,
    h('a', { class: 'back', href: '#/connections' }, 'Back to connections'),
    pageHead('Connect an agent'),
    h('fieldset', { class: 'platforms' }, h('legend', { class: 'sr' }, 'Agent'),
      PLATFORMS.map((p) => choice(p.id, p.name, p.channel === 'hook' ? 'On your computer' : 'Chat app')),
      choice(OTHER, 'Something else', 'Any app that supports MCP')),
    setup);
}

function keyForm(page, clients, platform) {
  const known = spacesOf(clients);
  const space = known[0] ?? 'personal';
  const name = h('input', { name: 'name', required: true, maxlength: '80', autocomplete: 'off', value: platform?.name ?? '' });
  const picker = spacePicker(known, { writeSpace: space, readSpaces: [space] });
  const submit = h('button', { type: 'submit', class: 'button primary' }, 'Create key');
  return h('form', {
    class: 'connect',
    onsubmit: async (e) => {
      e.preventDefault();
      const id = platform?.id ?? (name.value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'app');
      const made = await busy(submit, () => api.addClient({ name: name.value.trim(), platform: id, channel: platform?.channel ?? 'mcp', ...picker.value() }));
      if (made) created(page, made);
    },
  },
  field('Name', name, platform ? 'Change it if you use the same agent in two places' : 'What you call this app'),
  picker.node,
  h('div', { class: 'actions' }, submit));
}

const step = (title, ...body) => h('li', null, h('h2', null, title), body);
/** Hooks report whole conversations. An MCP app only saves what it is asked to remember. */
const tryIt = (app, channel) => step('Try it', channel === 'hook'
  ? h('p', null, `Have a short conversation with ${app}, then look for it in your `, h('a', { href: '#/timeline' }, 'timeline'), '.')
  : h('p', null, `Ask ${app} to remember something, then look for it in `, h('a', { href: '#/memory' }, 'Memory'), '. Only what it is asked to remember is saved, not whole conversations.'));
const mcpAddress = (app) => [
  copyable('Server address', `${location.origin}/mcp`),
  !reachableFromInternet(location.origin) && h('p', { class: 'notice' }, `${app} usually runs on the internet, where ${location.origin} does not exist. Put this server behind a public https address first, then open this page from there.`),
];

function signInSteps(page, clients, platform) {
  const app = platform?.name ?? 'the app';
  return [
    h('ol', { class: 'steps' },
      step('Copy this address', mcpAddress(platform?.name ?? 'A chat app')),
      step(`Add it in ${app}`, h('p', null, 'Open its settings, find connectors (some apps call them MCP servers), and add a custom one with this address.')),
      step('Sign in when it asks', h('p', null, `A page from this server opens. Use your owner key, then choose which spaces ${app} may use.`)),
      tryIt(app, 'mcp')),
    h('details', null, h('summary', null, 'It asks for a key or token instead'), keyForm(page, clients, platform)),
  ];
}

function created(page, { client, token }) {
  const app = platformName(client.platform);
  const key = step('Copy this key now', h('p', null, 'It is shown once. If you lose it, disconnect and connect again.'), copyable('Key', token));
  fill(page, pageHead(`${client.name} is ready to connect`, h('p', { class: 'lede' }, `${describeSpaces(client)}.`)),
    h('ol', { class: 'steps' }, client.channel === 'hook'
      ? [key, step(`Run this where you use ${app}`,
        h('p', null, 'In a terminal on that computer. It needs the key above and this server’s address.'),
        copyable('Command', `agent-memory connect ${client.platform}`),
        copyable('Server address', location.origin))]
      : [key, step(`Add the server in ${app}`,
        h('p', null, 'In its settings for connectors or MCP servers, add this address and give the key as the bearer token.'),
        mcpAddress(app))],
    tryIt(app, client.channel)),
    h('p', null, h('a', { class: 'button', href: '#/connections' }, 'Done')));
  scrollTo(0, 0);
  page.querySelector('h1').focus();
}
