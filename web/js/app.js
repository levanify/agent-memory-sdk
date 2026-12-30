// Shell: decides between sign-in and the signed-in frame, and swaps views as the hash changes.
import { api, chosen, session } from './api.js';
import { h, fill } from './dom.js';
import { buildRoute, parseRoute } from './logic.js';
import { problem, select, skeleton } from './ui.js';
import { memory } from './views/memory.js';
import { timeline } from './views/timeline.js';
import { ask } from './views/ask.js';
import { connections } from './views/connections.js';
import { settings } from './views/settings.js';

const VIEWS = {
  memory: { title: 'Memory', render: memory },
  timeline: { title: 'Timeline', render: timeline },
  ask: { title: 'Ask', render: ask },
  connections: { title: 'Connections', render: connections },
  settings: { title: 'Settings', render: settings },
};

const app = document.getElementById('app');
let main = null;
let visit = 0;

const signedIn = () => main !== null;

/** Waits for a click, so that signing out is not followed by signing in. The way back keeps the page they were on. */
function showDoor() {
  main = null;
  visit += 1;
  document.querySelectorAll('dialog').forEach((d) => d.close());
  document.title = 'Sign in, Agent memory';
  const door = h('a', { class: 'button primary', href: '/access/signin', onclick: () => {
    door.href = `/access/signin?return=${encodeURIComponent(location.pathname + location.search + location.hash)}`;
  } }, 'Sign in');
  fill(app, h('main', { class: 'alone' },
    h('h1', null, 'Agent memory'),
    h('p', { class: 'lede' }, 'See what your AI agents remember about you. Correct it, or erase it.'),
    h('p', null, door)));
  door.focus();
}

const CHOICE = 'agent-memory organization';

/** Somebody has a memory of their own and one in each organization. Agents reach only the one they were allowed in. */
function memoryChoice({ organization, organizations }) {
  return organizations?.length > 0 && h('label', { class: 'whose' }, h('span', { class: 'sr' }, 'Whose memory'),
    select('whose', [['', 'Only me'], ...organizations.map((o) => [o.id, o.name])], organization ?? '', {
      onchange: (e) => {
        localStorage.setItem(CHOICE, e.target.value);
        // Everything on the page is about the other one, so it starts anew.
        location.assign(location.pathname);
      },
    }));
}

function showFrame(me) {
  main = h('main', { id: 'main', tabindex: '-1' });
  fill(app,
    h('a', { class: 'skip', href: '#main', onclick: (e) => { e.preventDefault(); main.focus(); } }, 'Skip to content'),
    h('header', { class: 'top' },
      h('a', { class: 'brand', href: '#/memory' }, 'Agent memory'),
      h('nav', { 'aria-label': 'Main' },
        Object.entries(VIEWS).map(([view, { title }]) => h('a', { href: buildRoute(view), 'data-view': view }, title))),
      memoryChoice(me)),
    main);
  void showView(false);
}

async function showView(moveFocus = true) {
  if (!signedIn()) return;
  const mine = ++visit;
  const route = parseRoute(location.hash);
  const { title, render } = VIEWS[route.view];
  document.title = `${title}, Agent memory`;
  for (const link of document.querySelectorAll('nav a')) {
    if (link.dataset.view === route.view) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  // Each visit draws into its own element, so a slow answer for a page the user has left goes nowhere.
  const page = h('div', { class: `page ${route.view}` }, skeleton());
  fill(main, page);
  scrollTo(0, 0);
  try {
    await render(page, route);
  } catch (error) {
    if (mine === visit) fill(page, problem(error, () => showView()));
  }
  if (mine === visit && moveFocus) page.querySelector('h1')?.focus({ preventScroll: true });
}

session.onSignedOut = showDoor;
addEventListener('hashchange', () => void showView());

async function start() {
  chosen.organization = localStorage.getItem(CHOICE) || null;
  try {
    showFrame(await api.me());
  } catch (error) {
    if (error.code === 'unauthorized') showDoor();
    else if (error.code === 'not_found' && chosen.organization) {
      // They left that organization, or somebody else uses this browser now.
      localStorage.removeItem(CHOICE);
      await start();
    } else fill(app, h('main', { class: 'alone' }, h('h1', null, 'Agent memory'), problem(error, start)));
  }
}
void start();
