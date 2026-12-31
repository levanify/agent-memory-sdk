/** What a page looks like, as data. draw.ts makes elements of it. Text stays text, so nothing that comes from the API can become markup. */

/** What a handler learns of an event. */
export interface Happened {
  /** Of the control that it happened to. */
  readonly value: string;
  readonly checked: boolean;
  readonly key: string;
  readonly file: File | undefined;
  /** The browser does nothing by itself, such as sending the form. */
  readonly stop: () => void;
}
export type Handler = (happened: Happened) => void;
export type Props = Readonly<Record<string, string | number | boolean | null | undefined | Handler>>;
/** With a `key`, an element stays the same one when others come and go before it. */
export interface Markup { readonly tag: string; readonly props: Props; readonly children: readonly (Markup | string)[] }
export type Child = Markup | string | number | false | null | undefined | readonly Child[];

const flat = (child: Child): (Markup | string)[] => {
  if (child === undefined || child === null || child === false || child === '') return [];
  if (typeof child !== 'object') return [String(child)];
  return 'tag' in child ? [child] : child.flatMap(flat);
};

/** h('button', { class: 'link', onclick: fn, 'aria-label': 'x' }, 'text', markup, [more]) */
export const h = (tag: string, props?: Props | null, ...children: Child[]): Markup => ({ tag, props: props ?? {}, children: flat(children) });
