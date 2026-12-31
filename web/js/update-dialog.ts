/** What happens in the dialogs: erasing for good, and the spaces of a connection. */
import { spacesOf, toSpaceName } from './logic.js';
import type { Dialog, Erasing, Message, Model, Next } from './model.js';
import { IN_DIALOG, again, focus, on, say, stay, chain, work } from './next.js';
import { erased as factErased } from './update-memory.js';

type Of<Is extends Message['is']> = Extract<Message, { is: Is }>;
type DialogOf<Is extends Dialog['is']> = Extract<Dialog, { is: Is }>;
const inErase = (model: Model, what: (dialog: DialogOf<'erase'>) => Next): Next => (model.dialog?.is === 'erase' ? what(model.dialog) : stay(model));
const inClient = (model: Model, what: (dialog: DialogOf<'client'>) => Next): Next => (model.dialog?.is === 'client' ? what(model.dialog) : stay(model));

/** The page after something was erased. */
const after = (model: Model, erasing: Erasing): Next => {
  if (erasing.what === 'fact') return factErased(model, erasing.fact.id);
  if (erasing.what === 'turn') return on(model, 'conversation', () => again(model));
  return on(model, 'conversation', () => stay(model, { do: 'go', hash: '#/timeline' }));
};

export const askToErase = (model: Model, { erasing }: Of<'ask to erase'>): Next => stay({ ...model, dialog: { is: 'erase', erasing, erased: null } });
export const eraseToo = (model: Model, { alsoSources }: Of<'erase too'>): Next => inErase(model, (dialog) =>
  stay(dialog.erasing.what === 'fact' ? { ...model, dialog: { ...dialog, erasing: { ...dialog.erasing, alsoSources } } } : model));
export const erase = (model: Model): Next => inErase(model, ({ erasing }) => work(model, { do: 'erase', visit: model.visit, busy: IN_DIALOG, erasing }));
export const erased = (model: Model, { to, erased }: Of<'erased'>): Next => {
  // Whoever closed the dialog before the answer came still sees a page without what is gone.
  if (model.dialog?.is !== 'erase' || model.dialog.erasing !== to.erasing) return after(model, to.erasing);
  return stay({ ...model, dialog: { ...model.dialog, erased } }, focus('#dialog-title'));
};
export const closed = (model: Model): Next => {
  const { dialog } = model;
  const without: Model = { ...model, dialog: null };
  return dialog?.is === 'erase' && dialog.erased ? after(without, dialog.erasing) : stay(without);
};

export const editClient = (model: Model, { client }: Of<'edit client'>): Next => on(model, 'connections', ({ clients }) =>
  stay({ ...model, dialog: { is: 'client', client, name: client.name, spaces: spacesOf(clients), write: client.writeSpace, reads: client.readSpaces, typed: '' } }));
export const clientEdited = (model: Model, { change }: Of<'client edited'>): Next => inClient(model, (dialog) => stay({ ...model, dialog: { ...dialog, ...change } }));
const reading = (reads: readonly string[], space: string) => [...new Set([...reads, space])];
export const savesTo = (model: Model, { space }: Of<'client saves to'>): Next => inClient(model, (dialog) =>
  stay({ ...model, dialog: { ...dialog, write: space, reads: reading(dialog.reads, space) } }));
export const reads = (model: Model, { space, reads }: Of<'client reads'>): Next => inClient(model, (dialog) => {
  const now = reads ? reading(dialog.reads, space) : dialog.reads.filter((each) => each !== space);
  return now.length === 0 ? say('It has to read at least one space.')(model) : stay({ ...model, dialog: { ...dialog, reads: now } });
});
export const addSpace = (model: Model): Next => inClient(model, (dialog) => {
  const name = toSpaceName(dialog.typed);
  if (name === null) return say('Use letters, numbers, - or _, up to 40 characters.', { isBad: true })(model);
  return stay({ ...model, dialog: { ...dialog, spaces: reading(dialog.spaces, name), reads: reading(dialog.reads, name), typed: '' } });
});
export const saveClient = (model: Model): Next => inClient(model, ({ client, name, spaces, write, reads }) => work(model, {
  do: 'change client', visit: model.visit, busy: IN_DIALOG, id: client.id, say: 'Saved.',
  change: { name: name.trim(), writeSpace: write, readSpaces: spaces.filter((space) => reads.includes(space)) },
}));
export const clientChanged = (model: Model, { to }: Of<'client changed'>): Next => chain(
  say(to.say)(to.busy === IN_DIALOG && model.dialog?.is === 'client' ? { ...model, dialog: null } : model),
  (m) => on(m, 'connections', () => again(m)));
