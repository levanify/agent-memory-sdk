/** Small steps that every part of `update` is made of. */
import { parseRoute } from './logic.js';
import type { Command, FromServer, Model, Next, Page, PageOf } from './model.js';

export const stay = (model: Model, ...commands: Command[]): Next => [model, commands];
/** One step after another, with the commands of both. */
export const chain = ([model, commands]: Next, ...steps: ((model: Model) => Next)[]): Next =>
  steps.reduce<Next>(([before, all], step) => { const [after, more] = step(before); return [after, [...all, ...more]]; }, [model, commands]);

const isPage = <Is extends Page['is']>(page: Model['page'], is: Is): page is PageOf<Is> => page !== null && 'is' in page && page.is === is;
/** What a page does. On another page nothing happens. */
export const on = <Is extends Page['is']>(model: Model, is: Is, what: (page: PageOf<Is>) => Next): Next => (isPage(model.page, is) ? what(model.page) : [model, []]);

/** Asks the server. While a button waits for its answer, a second click on it does nothing. */
export const work = (model: Model, command: FromServer): Next => {
  if (command.busy === undefined) return [model, [command]];
  return model.busy.has(command.busy) ? [model, []] : [{ ...model, busy: new Set([...model.busy, command.busy]) }, [command]];
};
/** The button of a dialog waits also when the page behind it changes. */
export const IN_DIALOG = 'dialog';
export const done = (model: Model, { busy, visit }: FromServer): Model => {
  if (busy === undefined || (visit !== model.visit && busy !== IN_DIALOG)) return model;
  return { ...model, busy: new Set([...model.busy].filter((each) => each !== busy)) };
};

export const say = (message: string, { isBad = false, undo }: { isBad?: boolean; undo?: string | undefined } = {}) => (model: Model): Next => {
  const n = model.last + 1;
  return [{ ...model, last: n, toast: { n, message, isBad, undo } }, [{ do: 'wait', ms: undo === undefined ? 5000 : 9000, then: { is: 'toast over', n } }]];
};

/** The address says where the reader is, without a new step in their history. */
export const address = (hash: string) => (model: Model): Next => [{ ...model, hash, route: parseRoute(hash) }, [{ do: 'address', hash }]];
export const focus = (selector: string, scroll = true): Command => ({ do: 'focus', on: selector, scroll });

/** Another page, or the same one from the start. */
export const open = (model: Model, isFocused: boolean): Next => {
  const visit = model.visit + 1;
  const busy = new Set([...model.busy].filter((each) => each === IN_DIALOG));
  return [{ ...model, visit, page: null, busy, whole: new Set() }, [{ do: 'top' }, { do: 'load', visit, route: model.route, focus: isFocused }]];
};
/** The same page with what is true now. It stays up until then. */
export const again = (model: Model): Next => [model, [{ do: 'load', visit: model.visit, route: model.route, isAgain: true }]];
