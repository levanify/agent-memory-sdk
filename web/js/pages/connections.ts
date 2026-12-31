/** The agents that are connected, and how to connect one. */
import type { Client, Connecting, Me } from '../../../src/types.js';
import { PLATFORMS, describeSpaces, formatAgo, formatWhen, platformSlot, plural, reachableFromInternet, type Platform } from '../logic.js';
import { h, type Child } from '../markup.js';
import type { ConnectPage, ConnectionsPage, Model, Tell } from '../model.js';
import { button, copyable, pageHead, platformTag, radio, waiting } from '../ui.js';

export const connections = (model: Model, { clients, access }: ConnectionsPage, tell: Tell) => [
  pageHead(clients.length ? plural(clients.length, 'connection') : 'No agents connected',
    h('p', { class: 'lede' }, clients.length ? 'Each one saves to one space and reads only the spaces you allow.' : 'Connect one and it starts sharing what it learns with the rest.'),
    h('a', { class: 'button primary', href: '#/connections/new' }, 'Connect an agent')),
  clients.length > 0 && h('ul', { class: 'clients' }, clients.map((c) => clientRow(model, c, tell))),
  clients.length > 0 && access && h('p', { class: 'elsewhere' }, 'To take an agent\u2019s access away, open ', h('a', { href: access }, 'your agents in Agent Access'), '. What it saved stays here until you erase it.'),
];

function clientRow(model: Model, client: Client, tell: Tell) {
  const mute = client.mutedAt ? 'Unmute' : 'Mute';
  return h('li', { key: client.id, class: client.mutedAt && 'muted' },
    h('div', { class: 'client-main' },
      h('h2', null, client.name),
      h('p', { class: 'meta' }, platformTag(client.platform), h('span', null, describeSpaces(client)),
        h('span', null, client.lastSeenAt ? `Last used ${formatAgo(client.lastSeenAt)}` : 'Not used yet')),
      client.mutedAt && h('p', { class: 'muted-note' }, `Muted ${formatWhen(client.mutedAt)}. What it saved is kept, but left out of every answer and hidden here.`)),
    h('div', { class: 'actions' },
      button('Edit', { 'aria-label': `Edit ${client.name}`, onclick: () => tell({ is: 'edit client', client }) }),
      button(mute, { 'aria-label': `${mute} ${client.name}`, ...waiting(model, `mute ${client.id}`), onclick: () => tell({ is: 'mute', client }) })));
}

// Connect one -----------------------------------------------------------

type App = Pick<Platform, 'id' | 'name' | 'channel'>;
/** `origin`: where this page is. */
interface Setup { readonly me: Me; readonly how: Connecting; readonly origin: string; readonly tell: Tell }

export function connect({ origin }: Model, { me, how, platform }: ConnectPage, tell: Tell) {
  const app: App = PLATFORMS.find((p) => p.id === platform) ?? { id: 'app', name: 'the app', channel: 'mcp' };
  const steps = app.channel === 'hook' ? onComputer : how.key ? withKey : signingIn;
  const choice = (id: string, label: string, hint: string) => radio('platform', id, h('span', { class: `platform p${platformSlot(id)}` }, label), hint, id === platform, () => tell({ is: 'platform', id }));
  return [
    h('a', { class: 'back', href: '#/connections' }, 'Back to connections'),
    pageHead('Connect an agent', h('p', { class: 'lede' }, 'It starts in the space \u201cpersonal\u201d. Once it has connected, you can choose its spaces here.')),
    h('fieldset', { class: 'platforms' }, h('legend', { class: 'sr' }, 'Agent'),
      PLATFORMS.map((p) => choice(p.id, p.name, p.channel === 'hook' ? 'On your computer' : 'Chat app')),
      choice('other', 'Something else', 'Any app that supports MCP')),
    h('div', { class: 'setup' }, h('ol', { class: 'steps' }, steps(app, { me, how, origin, tell }), tryIt(app))),
  ];
}

const step = (title: string, ...body: Child[]) => h('li', null, h('h2', null, title), body);
/** Hooks report whole conversations. An MCP app only saves what it is asked to remember. */
const tryIt = ({ name, channel }: App) => step('Try it', channel === 'hook'
  ? h('p', null, `Have a short conversation with ${name}, then look for it in your `, h('a', { href: '#/timeline' }, 'timeline'), '.')
  : h('p', null, `Ask ${name} to remember something, then look for it in `, h('a', { href: '#/memory' }, 'Memory'), '. Only what it is asked to remember is saved, not whole conversations.'));
const mcpAddress = ({ how: { address }, origin, tell }: Setup, app: string) => [
  copyable('Server address', address, tell),
  !reachableFromInternet(address) && h('p', { class: 'notice' }, `${app.charAt(0).toUpperCase()}${app.slice(1)} usually runs on the internet, where ${origin} does not exist. Put this server behind a public https address first, then open this page from there.`),
];
/** The agent reaches one memory: the one of where its person allowed it. */
const where = ({ organization, organizations }: Me) =>
  `Let it work for \u201c${organizations?.find((o) => o.id === organization)?.name ?? 'Only me'}\u201d, so that it uses the memory you see here.`;

function onComputer({ id, name }: App, { me, how: { key, page }, origin, tell }: Setup) {
  const command = `agent-memory connect ${id}`;
  if (!key) {
    return [
      step('Make a key', h('p', null, 'On your page of agents in Agent Access. ', where(me)), h('p', null, h('a', { class: 'button', href: page, target: '_blank', rel: 'noopener' }, 'Open Agent Access'))),
      step(`Run this where you use ${name}`, h('p', null, 'In a terminal on that computer. It asks for the key.'), copyable('Command', `${command} --url ${origin}`, tell)),
    ];
  }
  return [
    step(`Run this where you use ${name}`, h('p', null, 'In a terminal on the computer that runs this server.'), copyable('Command', command, tell)),
    step('Or on another computer', h('p', null, 'It asks for the key below. Everyone who has it can use this memory as your agent.'), copyable('Command', `${command} --url ${origin}`, tell), copyable('Key', key, tell)),
  ];
}
const inSettings = (app: string) => h('p', null, `Open the settings of ${app}, find connectors (some apps call them MCP servers), and add a custom one with this address.`);
const signingIn = ({ name }: App, setup: Setup) => [
  step(`Add this address in ${name}`, inSettings(name), mcpAddress(setup, name)),
  step('Sign in when it asks', h('p', null, 'A page of Agent Access opens, where you allow it. ', where(setup.me))),
];
const withKey = ({ name }: App, setup: Setup) => [
  step(`Add this address in ${name}`, inSettings(name), mcpAddress(setup, name)),
  step('Give it this key', h('p', null, 'As the bearer token, sometimes called an API key.'), setup.how.key && copyable('Key', setup.how.key, setup.tell),
    h('p', { class: 'notice' }, 'Some apps, such as ChatGPT and Claude, take no key and want you to sign in. For those, this server has to use Agent Access. The guide to self-hosting says how.')),
];
