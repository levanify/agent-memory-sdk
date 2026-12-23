import { api } from '../api.js';
import { h, fill } from '../dom.js';
import { buildRoute, formatDay, formatTime, layoutTimeline, platformName, platformSlot, plural, sortPlatforms, spacesOf } from '../logic.js';
import { eraseDialog, pageHead, platformTag, select, turn, turnTitle, turnsWord, busy } from '../ui.js';

const PAGE = 50;

export function timeline(page, route) {
  const [platform, sessionId] = route.args;
  return platform && sessionId ? conversation(page, platform, sessionId) : list(page, route.params);
}

async function list(page, params) {
  const query = { platform: params.platform, space: params.space, limit: PAGE };
  const [{ sessions, total }, stats, { clients }] = await Promise.all([api.sessions({ ...query, offset: 0 }), api.stats(), api.clients()]);
  if (stats.sessions === 0) {
    return fill(page, pageHead('No conversations yet', h('p', { class: 'lede' }, 'Each finished turn from a connected agent appears here, word for word, in the order it happened.')),
      h('p', null, h('a', { class: 'button primary', href: '#/connections/new' }, 'Connect an agent')));
  }
  const spaces = spacesOf(clients);
  const to = (change) => buildRoute('timeline', [], { platform: params.platform, space: params.space, ...change });
  const known = sortPlatforms(stats.platforms.map((p) => p.platform));
  const filterLink = (platform, label) => h('li', null,
    h('a', { href: to({ platform }), 'aria-current': (params.platform ?? '') === platform && 'true', class: platform && `platform p${platformSlot(platform)}` }, label));

  const map = h('div', { class: 'map' });
  const more = h('button', { type: 'button', class: 'button more', onclick: async () => {
    const next = await busy(more, () => api.sessions({ ...query, offset: sessions.length }));
    if (next) { sessions.push(...next.sessions); draw(); }
  } }, 'Show earlier');
  const draw = () => {
    fill(map, sessions.length ? drawMap(sessions) : h('p', { class: 'empty' }, 'No conversations match. ', h('a', { href: '#/timeline' }, 'Show all')));
    more.hidden = sessions.length >= total;
  };
  draw();

  const space = spaces.length > 1 && select('space', [['', 'All spaces'], ...spaces.map((s) => [s, s])], params.space ?? '',
    { 'aria-label': 'Space', onchange: () => { location.hash = to({ space: space.value }); } });
  fill(page,
    pageHead(plural(total, 'conversation'), h('p', { class: 'lede' }, `${platformsLine(params.platform, known.length)}, newest first`)),
    h('div', { class: 'filters' },
      h('ul', { class: 'lane-filter', 'aria-label': 'Platform' }, filterLink('', 'All'), known.map((p) => filterLink(p, platformName(p)))),
      space),
    map, more);
}

const platformsLine = (platform, count) => (platform ? `From ${platformName(platform)}` : `From ${plural(count, 'agent')}`);

const lanes = (cells) => h('div', { class: 'lanes', 'aria-hidden': 'true' }, cells.map((c) =>
  h('span', { class: `lane p${platformSlot(c.platform)}${c.up ? ' up' : ''}${c.down ? ' down' : ''}${c.stop ? ' stop' : ''}` })));

function drawMap(sessions) {
  return layoutTimeline(sessions).days.map((day) => h('section', null,
    h('div', { class: 'day' }, lanes(day.cells), h('h2', null, day.label)),
    h('ol', null, day.rows.map(({ session: s, cells }) => h('li', null,
      lanes(cells),
      h('time', { datetime: s.lastAt }, formatTime(s.lastAt)),
      h('div', { class: 'stop-body' },
        h('a', { href: buildRoute('timeline', [s.platform, s.session]) }, s.title || 'Untitled conversation'),
        h('p', { class: 'meta' }, h('span', { class: 'platform-word' }, platformName(s.platform)), s.project && h('span', { class: 'project' }, s.project), h('span', null, turnsWord(s.turns)))))))));
}

async function conversation(page, platform, sessionId) {
  const { events } = await api.sessionEvents(platform, sessionId);
  const back = h('a', { class: 'back', href: '#/timeline' }, 'Back to timeline');
  if (events.length === 0) {
    return fill(page, back, pageHead('This conversation is gone', h('p', { class: 'lede' }, 'It was erased, or it never reached this server.')));
  }
  const first = events[0];
  const eraseAll = async () => {
    const erased = await eraseDialog({
      title: 'Erase this conversation?',
      body: [
        h('blockquote', null, turnTitle(first)),
        h('p', null, `${plural(events.length, 'turn')} will be erased, along with the memories drawn from ${events.length === 1 ? 'it' : 'them'}.`),
        h('p', { class: 'quiet' }, `This cannot be undone. ${platformName(platform)} keeps its own copy, which this does not touch.`),
      ],
      erase: () => api.eraseSession(platform, sessionId),
    });
    if (erased) location.hash = '#/timeline';
  };
  const eraseTurn = async (event) => {
    const erased = await eraseDialog({
      title: 'Erase this turn?',
      body: [
        h('blockquote', null, turnTitle(event)),
        h('p', { class: 'quiet' }, 'Your words and the reply are both erased, along with the memories drawn from this turn. This cannot be undone.'),
      ],
      erase: () => api.eraseEvent(event.id),
    });
    if (erased) await conversation(page, platform, sessionId);
  };

  let day = '';
  fill(page, back,
    pageHead(turnTitle(first), h('p', { class: 'meta' },
      platformTag(platform), first.project && h('span', { class: 'project' }, first.project),
      h('span', null, `Saved in ${first.space}`), h('span', null, turnsWord(events.length)),
      h('button', { type: 'button', class: 'link', onclick: eraseAll }, 'Erase conversation'))),
    h('div', { class: 'transcript' }, events.map((event) => {
      const label = formatDay(event.at);
      const heading = label !== day && h('h2', null, label);
      day = label;
      return [heading, turn(event, { onErase: eraseTurn })];
    })));
}
