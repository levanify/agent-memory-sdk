// Shared pieces of interface.
import { api } from './api.js';
import { h, fill } from './dom.js';
import { describeReceipt, formatDate, formatTime, platformName, platformSlot, plural, shorten, buildRoute } from './logic.js';

export const platformTag = (platform) =>
  h('span', { class: `platform p${platformSlot(platform)}` }, platformName(platform));

export const skeleton = (rows = 6) => h('div', { class: 'skeleton', role: 'status' },
  h('span', { class: 'sr' }, 'Loading'),
  Array.from({ length: rows }, () => h('div', { class: 'bone', 'aria-hidden': 'true' })));

export const problem = (error, retry) => h('div', { class: 'problem', role: 'alert' },
  h('p', null, error.message),
  retry && h('button', { type: 'button', class: 'button', onclick: retry }, 'Try again'));

export const pageHead = (title, ...rest) => h('header', { class: 'page-head' }, h('h1', { tabindex: '-1' }, title), rest);

/** Runs `work` with the button disabled. Errors show as a toast, and the promise resolves to undefined. */
export async function busy(button, work) {
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  try {
    return await work();
  } catch (error) {
    toast(error.message, { tone: 'bad' });
  } finally {
    button.disabled = false;
    button.removeAttribute('aria-busy');
  }
}

export function toast(message, { tone, action } = {}) {
  const area = document.getElementById('toasts');
  const node = h('div', { class: `toast${tone ? ` ${tone}` : ''}` }, h('span', null, message),
    action && h('button', { type: 'button', class: 'link', onclick: () => { node.remove(); action.run(); } }, action.label));
  area.replaceChildren(node);
  setTimeout(() => node.remove(), action ? 9000 : 5000);
}

/**
 * Opens a modal dialog. `render(show, close)` returns the first content; call `show(...nodes)` to replace it.
 * Focus goes back to where it was when the dialog closes.
 */
export function openDialog(title, render) {
  const opener = document.activeElement;
  const body = h('div', { class: 'dialog-body' });
  const heading = h('h2', { id: 'dialog-title', tabindex: '-1' }, title);
  const dialog = h('dialog', { 'aria-labelledby': 'dialog-title' }, heading, body);
  const close = () => dialog.close();
  const show = (newTitle, ...nodes) => {
    heading.textContent = newTitle;
    fill(body, nodes);
    heading.focus();
  };
  const closed = new Promise((resolve) => {
    dialog.addEventListener('close', () => {
      dialog.remove();
      if (opener?.isConnected) opener.focus();
      resolve();
    });
  });
  fill(body, render(show, close));
  document.body.append(dialog);
  dialog.showModal();
  return closed;
}

export const dialogActions = (...buttons) => h('div', { class: 'actions' }, buttons);

const receiptBody = (receipt, clients, close) => {
  const words = describeReceipt(receipt, clients);
  return [
    h('p', null, words.removed),
    words.requeued && h('p', null, words.requeued),
    h('p', { class: receipt.readBy.length ? 'notice' : 'quiet' }, words.readBy),
    dialogActions(h('button', { type: 'button', class: 'button primary', onclick: close }, 'Done')),
  ];
};

/** One dialog for every permanent delete: explain, erase, then show the receipt. Resolves to whether it was erased. */
export async function eraseDialog({ title, body, erase }) {
  let erased = false;
  await openDialog(title, (show, close) => {
    const form = h('form', {
      onsubmit: async (event) => {
        event.preventDefault();
        const receipt = await busy(submit, () => erase(new FormData(form)));
        if (!receipt) return;
        erased = true;
        // The receipt names connections by id. If the names cannot be had, the erase still happened: say so.
        const { clients } = await api.clients().catch(() => ({ clients: [] }));
        show('Erased', receiptBody(receipt, clients, close));
      },
    }, body);
    const submit = h('button', { type: 'submit', class: 'button danger' }, 'Erase for good');
    form.append(dialogActions(submit, h('button', { type: 'button', class: 'button', onclick: close }, 'Cancel')));
    return form;
  });
  return erased;
}

export const radio = (name, value, label, hint, checked, onchange) => h('label', { class: 'choice' },
  h('input', { type: 'radio', name, value, checked, onchange }),
  h('span', null, label, hint && h('small', null, hint)));

export const field = (label, control, hint) => h('label', { class: 'field' }, h('span', null, label), control, hint && h('small', null, hint));

export const select = (name, options, value, props) => {
  const node = h('select', { name, ...props }, options.map(([v, label]) => h('option', { value: v }, label)));
  node.value = value;
  return node;
};

/** A read-only value with a copy button. Falls back to selecting the text where the clipboard is not allowed. */
export function copyable(label, value) {
  const code = h('code', { tabindex: '0', 'aria-label': label }, value);
  const button = h('button', {
    type: 'button',
    class: 'button',
    'aria-label': `Copy ${label.toLowerCase()}`,
    onclick: async () => {
      try {
        await navigator.clipboard.writeText(value);
        toast('Copied.');
      } catch {
        getSelection().selectAllChildren(code);
        toast('Selected. Copy it with your keyboard or the menu.');
      }
    },
  }, 'Copy');
  return h('div', { class: 'copyable' }, code, button);
}

const LONG = 1100;
function speech(who, text) {
  if (!text.trim()) return null;
  const said = h('div', { class: 'said' }, text.length > LONG ? shortened(text) : text);
  if (text.length > LONG) {
    said.append(h('button', { type: 'button', class: 'link', onclick: () => fill(said, text) }, 'Show all of it'));
  }
  return [h('dt', null, who), h('dd', null, said)];
}
const shortened = (text) => `${text.slice(0, LONG - 200).trimEnd()}…\n`;

/** One finished turn, word for word. */
export function turn(event, { link = false, onErase } = {}) {
  return h('article', { class: `turn p${platformSlot(event.platform)}` },
    h('header', { class: 'meta' },
      link && platformTag(event.platform),
      h('time', { datetime: event.at }, link ? `${formatDate(event.at)}, ${formatTime(event.at)}` : formatTime(event.at)),
      event.trust === 'external' && h('span', { class: 'outside' }, 'Read outside content'),
      link && h('a', { href: buildRoute('timeline', [event.platform, event.session]) }, 'Open conversation'),
      onErase && h('button', { type: 'button', class: 'link', onclick: () => onErase(event) }, 'Erase turn')),
    h('dl', null, speech('You', event.user), speech(platformName(event.platform), event.assistant)));
}

export const turnTitle = (event) => shorten(event?.user || event?.assistant || 'Conversation', 90);
export const turnsWord = (n) => plural(n, 'turn');
