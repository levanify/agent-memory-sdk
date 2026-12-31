/** The dialogs over a page. */
import { describeReceipt, plural, platformName } from './logic.js';
import { h, type Child, type Markup } from './markup.js';
import type { Dialog, Erased, Erasing, Model, Tell } from './model.js';
import { IN_DIALOG } from './next.js';
import { button, field, form, radio, turnTitle, waiting } from './ui.js';

const frame = (title: string, tell: Tell, body: Child): Markup => h('dialog', { 'aria-labelledby': 'dialog-title', onclose: () => tell({ is: 'dialog closed' }) },
  h('h2', { id: 'dialog-title', tabindex: '-1' }, title), h('div', { class: 'dialog-body' }, body));
const actions = (...buttons: Child[]) => h('div', { class: 'actions' }, buttons);

const warning = (erasing: Erasing, tell: Tell): { title: string; body: Child } => {
  switch (erasing.what) {
    case 'fact': {
      const [n, isOne] = [erasing.sources, erasing.sources === 1];
      return {
        title: 'Erase this memory?',
        body: [
          h('blockquote', null, erasing.fact.text),
          n > 0 && h('fieldset', null, h('legend', { class: 'sr' }, 'What to erase'),
            radio('what', 'fact', 'Only this memory', `${isOne ? 'The turn' : 'The turns'} it came from ${isOne ? 'stays' : 'stay'} in your timeline, where agents can still find ${isOne ? 'it' : 'them'}.`, !erasing.alsoSources, () => tell({ is: 'erase too', alsoSources: false })),
            radio('what', 'sources', `This memory and ${isOne ? 'the turn' : `the ${n} turns`} it came from`, `Other memories drawn from ${isOne ? 'that turn' : 'those turns'} are erased too, so nothing is left here to learn it from again.`, erasing.alsoSources, () => tell({ is: 'erase too', alsoSources: true }))),
          h('p', { class: 'quiet' }, 'This cannot be undone, and every copy and earlier wording of it is erased too. To hide it and be able to restore it, use Forget.'),
        ],
      };
    }
    case 'conversation': return {
      title: 'Erase this conversation?',
      body: [
        erasing.events[0] && h('blockquote', null, turnTitle(erasing.events[0])),
        h('p', null, `${plural(erasing.events.length, 'turn')} will be erased, along with the memories drawn from ${erasing.events.length === 1 ? 'it' : 'them'}.`),
        h('p', { class: 'quiet' }, `This cannot be undone. ${platformName(erasing.platform)} keeps its own copy, which this does not touch.`),
      ],
    };
    case 'turn': return {
      title: 'Erase this turn?',
      body: [
        h('blockquote', null, turnTitle(erasing.event)),
        h('p', { class: 'quiet' }, 'Your words and the reply are both erased, along with the memories drawn from this turn. This cannot be undone.'),
      ],
    };
  }
};
const receiptOf = ({ receipt, clients }: Erased, close: () => void) => {
  const words = describeReceipt(receipt, clients);
  return [
    h('p', null, words.removed), words.requeued && h('p', null, words.requeued),
    h('p', { class: receipt.readBy.length ? 'notice' : 'quiet' }, words.readBy),
    actions(button('Done', { onclick: close }, 'primary')),
  ];
};

/** A small table: one row per space, one column to save to, one to read. */
const spaces = ({ spaces, write, reads, typed }: Extract<Dialog, { is: 'client' }>, tell: Tell) => h('fieldset', { class: 'spaces' }, h('legend', null, 'Spaces'),
  h('table', null, h('thead', null, h('tr', null, h('td'), h('th', { scope: 'col' }, 'Saves to'), h('th', { scope: 'col' }, 'Can read'))),
    h('tbody', null, spaces.map((space) => h('tr', { key: space },
      h('th', { scope: 'row' }, space),
      h('td', null, h('input', { type: 'radio', name: 'write', value: space, checked: space === write, 'aria-label': `Save to ${space}`, onchange: () => tell({ is: 'client saves to', space }) })),
      h('td', null, h('input', { type: 'checkbox', checked: reads.includes(space), 'aria-label': `Read ${space}`, onchange: (e) => tell({ is: 'client reads', space, reads: e.checked }) })))))),
  h('div', { class: 'add-space' },
    h('input', {
      'aria-label': 'New space', placeholder: 'New space, for example travel', autocapitalize: 'off', value: typed,
      oninput: (e) => tell({ is: 'client edited', change: { typed: e.value } }),
      onkeydown: (e) => { if (e.key === 'Enter') { e.stop(); tell({ is: 'add space' }); } },
    }),
    button('Add', { onclick: () => tell({ is: 'add space' }) })));

export function dialogOf(model: Model, tell: Tell): Markup | null {
  const { dialog } = model;
  const close = () => tell({ is: 'dialog closed' });
  const cancel = button('Cancel', { onclick: close });
  if (dialog === null) return null;
  if (dialog.is === 'client') {
    return frame('Edit connection', tell, form({}, () => tell({ is: 'save client' }),
      field('Name', h('input', { name: 'name', required: true, maxlength: '80', value: dialog.name, oninput: (e) => tell({ is: 'client edited', change: { name: e.value } }) })),
      spaces(dialog, tell),
      actions(button('Save', { type: 'submit', ...waiting(model, IN_DIALOG) }, 'primary'), cancel)));
  }
  if (dialog.erased) return frame('Erased', tell, receiptOf(dialog.erased, close));
  const { title, body } = warning(dialog.erasing, tell);
  return frame(title, tell, form({}, () => tell({ is: 'erase' }), body, actions(button('Erase for good', { type: 'submit', ...waiting(model, IN_DIALOG) }, 'danger'), cancel)));
}
