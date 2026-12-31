/** The timeline, and one conversation of it. */
import { buildRoute, formatDay, formatTime, layoutTimeline, platformName, platformSlot, plural, sortPlatforms, spacesOf, type Cell } from '../logic.js';
import { h } from '../markup.js';
import type { ConversationPage, Model, Tell, TimelinePage } from '../model.js';
import { button, pageHead, platformTag, spaceFilter, turn, turnTitle, turnsWord, waiting } from '../ui.js';

export function timeline(model: Model, { platform = '', space = '', sessions, total, stats, clients }: TimelinePage, tell: Tell) {
  if (stats.sessions === 0) {
    return [pageHead('No conversations yet', h('p', { class: 'lede' }, 'Each finished turn from a connected agent appears here, word for word, in the order it happened.')),
      h('p', null, h('a', { class: 'button primary', href: '#/connections/new' }, 'Connect an agent'))];
  }
  const to = (change: { platform?: string; space?: string }) => buildRoute('timeline', [], { platform, space, ...change });
  const known = sortPlatforms(stats.platforms.map((p) => p.platform));
  const filterLink = (id: string, label: string) => h('li', null,
    h('a', { href: to({ platform: id }), 'aria-current': platform === id && 'true', class: id && `platform p${platformSlot(id)}` }, label));
  return [
    pageHead(plural(total, 'conversation'), h('p', { class: 'lede' }, `From ${platform ? platformName(platform) : plural(known.length, 'agent')}, newest first`)),
    h('div', { class: 'filters' },
      h('ul', { class: 'lane-filter', 'aria-label': 'Platform' }, filterLink('', 'All'), known.map((p) => filterLink(p, platformName(p)))),
      spaceFilter(spacesOf(clients), space, (e) => tell({ is: 'browser', command: { do: 'go', hash: to({ space: e.value }) } }))),
    h('div', { class: 'map' }, sessions.length ? map(sessions) : h('p', { class: 'empty' }, 'No conversations match. ', h('a', { href: '#/timeline' }, 'Show all'))),
    button('Show earlier', { hidden: sessions.length >= total, ...waiting(model, 'more'), onclick: () => tell({ is: 'show earlier' }) }, 'more'),
  ];
}

const lanes = (cells: readonly Cell[]) => h('div', { class: 'lanes', 'aria-hidden': 'true' }, cells.map((c) =>
  h('span', { class: `lane p${platformSlot(c.platform)}${c.up ? ' up' : ''}${c.down ? ' down' : ''}${c.stop ? ' stop' : ''}` })));

const map = (sessions: TimelinePage['sessions']) => layoutTimeline(sessions).days.map((day) => h('section', null,
  h('div', { class: 'day' }, lanes(day.cells), h('h2', null, day.label)),
  h('ol', null, day.rows.map(({ session: s, cells }) => h('li', null,
    lanes(cells),
    h('time', { datetime: s.lastAt }, formatTime(s.lastAt)),
    h('div', { class: 'stop-body' },
      h('a', { href: buildRoute('timeline', [s.platform, s.session]) }, s.title || 'Untitled conversation'),
      h('p', { class: 'meta' }, h('span', { class: 'platform-word' }, platformName(s.platform)), s.project && h('span', { class: 'project' }, s.project), h('span', null, turnsWord(s.turns)))))))));

export function conversation(model: Model, { platform, session, events }: ConversationPage, tell: Tell) {
  const back = h('a', { class: 'back', href: '#/timeline' }, 'Back to timeline');
  const [first] = events;
  if (!first) return [back, pageHead('This conversation is gone', h('p', { class: 'lede' }, 'It was erased, or it never reached this server.'))];
  const days = events.map((event) => formatDay(event.at));
  return [
    back,
    pageHead(turnTitle(first), h('p', { class: 'meta' },
      platformTag(platform), first.project && h('span', { class: 'project' }, first.project),
      h('span', null, `Saved in ${first.space}`), h('span', null, turnsWord(events.length)),
      h('button', { type: 'button', class: 'link', onclick: () => tell({ is: 'ask to erase', erasing: { what: 'conversation', platform, session, events } }) }, 'Erase conversation'))),
    h('div', { class: 'transcript' }, events.map((event, i) => [
      days[i] !== days[i - 1] && h('h2', null, days[i]),
      turn(model, tell, event, { onErase: () => tell({ is: 'ask to erase', erasing: { what: 'turn', event } }) }),
    ])),
  ];
}
