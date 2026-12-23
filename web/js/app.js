// Shell: decides between sign-in and the signed-in frame, and swaps views as the hash changes.
import { api, session } from './api.js';
import { h, fill } from './dom.js';
import { buildRoute, parseRoute } from './logic.js';
import { problem, skeleton } from './ui.js';
import { signIn } from './views/sign-in.js';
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

function showSignIn() {
  main = null;
  visit += 1;
  document.querySelectorAll('dialog').forEach((d) => d.close());
  document.title = 'Sign in, Agent memory';
  fill(app, signIn(showFrame));
  app.querySelector('input').focus();
}

function showFrame() {
  main = h('main', { id: 'main', tabindex: '-1' });
  fill(app,
    h('a', { class: 'skip', href: '#main', onclick: (e) => { e.preventDefault(); main.focus(); } }, 'Skip to content'),
    h('header', { class: 'top' },
      h('a', { class: 'brand', href: '#/memory' }, 'Agent memory'),
      h('nav', { 'aria-label': 'Main' },
        Object.entries(VIEWS).map(([view, { title }]) => h('a', { href: buildRoute(view), 'data-view': view }, title)))),
    main);
  showView(false);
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

session.onSignedOut = showSignIn;
addEventListener('hashchange', () => showView());

async function start() {
  try {
    const me = await api.me();
    if (me.role === 'owner') showFrame();
    else showSignIn();
  } catch (error) {
    if (error.code === 'unauthorized') showSignIn();
    else fill(app, h('main', { class: 'alone' }, h('h1', null, 'Agent memory'), problem(error, start)));
  }
}
start();
