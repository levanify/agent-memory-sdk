/** Shared pieces of interface. */
import type { EventRecord } from '../../src/types.js';
import { buildRoute, formatDate, formatTime, isProblem, platformName, platformSlot, plural, shorten } from './logic.js';
import { h, type Child, type Handler, type Props } from './markup.js';
import type { Message, Model, Problem, Tell } from './model.js';

export const platformTag = (platform: string) => h('span', { class: `platform p${platformSlot(platform)}` }, platformName(platform));
export const skeleton = () => h('div', { class: 'skeleton', role: 'status' },
  h('span', { class: 'sr' }, 'Loading'), Array.from({ length: 6 }, () => h('div', { class: 'bone', 'aria-hidden': 'true' })));
export const problem = (error: Problem, retry: Handler) => h('div', { class: 'problem', role: 'alert' },
  h('p', null, error.message), h('button', { type: 'button', class: 'button', onclick: retry }, 'Try again'));
export const pageHead = (title: string, ...rest: Child[]) => h('header', { class: 'page-head' }, h('h1', { tabindex: '-1' }, title), rest);
/** What was asked for, or why it did not come. */
export const orProblem = <A extends object>(what: A | Problem, retry: Handler, draw: (what: A) => Child): Child => (isProblem(what) ? problem(what, retry) : draw(what));

/** For a button whose work takes a while. */
export const waiting = ({ busy }: Model, key: string): Props => ({ disabled: busy.has(key), 'aria-busy': busy.has(key) && 'true' });
export const button = (label: string, props: Props, kind = '') => h('button', { type: 'button', class: `button${kind && ` ${kind}`}`, ...props }, label);
/** A form that the page answers, and not the browser. */
export const form = (props: Props, send: () => void, ...children: Child[]) => h('form', { ...props, onsubmit: (e) => { e.stop(); send(); } }, children);

export const radio = (name: string, value: string, label: Child, hint: string, checked: boolean, onchange: Handler) => h('label', { class: 'choice' },
  h('input', { type: 'radio', name, value, checked, onchange }), h('span', null, label, h('small', null, hint)));
export const field = (label: string, control: Child, hint?: string) => h('label', { class: 'field' }, h('span', null, label), control, hint && h('small', null, hint));
export const select = (name: string, options: readonly (readonly [string, string])[], value: string, onchange: Handler, props: Props = {}) =>
  h('select', { name, value, onchange, ...props }, options.map(([v, label]) => h('option', { value: v }, label)));
/** Which space, when there is more than one. */
export const spaceFilter = (spaces: readonly string[], value: string, onchange: Handler) => spaces.length > 1
  && select('space', [['', 'All spaces'], ...spaces.map((s) => [s, s] as const)], value, onchange, { 'aria-label': 'Space' });

/** A read-only value with a copy button. */
export const copyable = (label: string, value: string, tell: Tell) => h('div', { class: 'copyable' },
  h('code', { tabindex: '0', 'aria-label': label }, value),
  button('Copy', { 'aria-label': `Copy ${label.toLowerCase()}`, onclick: () => tell({ is: 'browser', command: { do: 'copy', value } }) }));

const LONG = 1100;
const speech = (who: string, text: string, isWhole: boolean, showWhole: Message, tell: Tell) => text.trim() !== '' && [h('dt', null, who), h('dd', null, h('div', { class: 'said' },
  text.length <= LONG || isWhole ? text : [`${text.slice(0, LONG - 200).trimEnd()}…\n`, h('button', { type: 'button', class: 'link', onclick: () => tell(showWhole) }, 'Show all of it')]))];

/** One finished turn, word for word. */
export function turn({ whole }: Model, tell: Tell, event: EventRecord, { link = false, isAround = false, onErase }: { link?: boolean; isAround?: boolean; onErase?: Handler } = {}) {
  const said = (part: 'user' | 'assistant', who: string) => { const key = `${part} ${event.id}`; return speech(who, event[part], whole.has(key), { is: 'show whole', key }, tell); };
  return h('article', { key: event.id, class: `turn p${platformSlot(event.platform)}${isAround ? ' around' : ''}` },
    h('header', { class: 'meta' },
      link && platformTag(event.platform),
      h('time', { datetime: event.at }, link ? `${formatDate(event.at)}, ${formatTime(event.at)}` : formatTime(event.at)),
      event.trust === 'external' && h('span', { class: 'outside' }, 'Read outside content'),
      link && h('a', { href: buildRoute('timeline', [event.platform, event.session]) }, 'Open conversation'),
      onErase && h('button', { type: 'button', class: 'link', onclick: onErase }, 'Erase turn')),
    h('dl', null, said('user', 'You'), said('assistant', platformName(event.platform))));
}
export const turnTitle = (event: EventRecord) => shorten(event.user || event.assistant || 'Conversation', 90);
export const turnsWord = (n: number) => plural(n, 'turn');
