/** The one place that makes elements. It changes only what is different, so the reader keeps their place, their focus and what they type. */
import type { Happened, Markup, Props } from './markup.js';

interface Drawn { markup: Markup; /** Events that this element listens to already. */ readonly heard: Set<string> }
const drawn = new WeakMap<Node, Drawn>();

const happened = (event: Event): Happened => {
  const at = event.currentTarget;
  const input = at instanceof HTMLInputElement ? at : undefined;
  return {
    value: at instanceof HTMLInputElement || at instanceof HTMLSelectElement || at instanceof HTMLTextAreaElement ? at.value : '',
    checked: input?.checked ?? false, file: input?.files?.[0],
    key: event instanceof KeyboardEvent ? event.key : '',
    stop: () => event.preventDefault(),
  };
};
/** The handler of the last drawing answers, and not the one that was there when the element was made. */
const listen = (node: Element, name: string, { heard }: Drawn) => {
  if (heard.has(name)) return;
  heard.add(name);
  node.addEventListener(name.slice(2), (event) => {
    const handler = drawn.get(node)?.markup.props[name];
    if (typeof handler === 'function') handler(happened(event));
  });
};

function set(node: Element, name: string, value: Props[string], before: Props[string]): void {
  // What the reader typed or ticked is not in the attribute.
  if (name === 'value' && 'value' in node) { if (value !== undefined && String(node.value) !== String(value)) node.value = value; return; }
  if (name === 'checked' && node instanceof HTMLInputElement) { if (node.checked !== (value === true)) node.checked = value === true; return; }
  if (value === before) return;
  if (value === undefined || value === null || value === false) node.removeAttribute(name);
  else node.setAttribute(name, value === true ? '' : String(value));
}

function change(node: Element, wanted: Markup, was: Drawn): void {
  const before = was.markup.props;
  was.markup = wanted;
  for (const name of new Set([...Object.keys(before), ...Object.keys(wanted.props)])) {
    if (name.startsWith('on')) listen(node, name, was);
    else if (name !== 'key' && name !== 'value') set(node, name, wanted.props[name], before[name]);
  }
  draw(node, wanted.children);
  // A list has its values only once it has its options.
  set(node, 'value', wanted.props['value'], before['value']);
}

/** Makes the inside of `parent` what is wanted. */
export function draw(parent: Element, wanted: readonly (Markup | string)[]): void {
  const old = new Set(parent.childNodes);
  const isSame = (node: ChildNode, one: Markup | string) => {
    if (typeof one === 'string') return node instanceof Text;
    const was = drawn.get(node)?.markup;
    return was?.tag === one.tag && was.props['key'] === one.props['key'];
  };
  const nodes = wanted.map((one) => {
    for (const node of old) if (isSame(node, one)) { old.delete(node); return node; }
    if (typeof one === 'string') return document.createTextNode(one);
    const node = document.createElement(one.tag);
    drawn.set(node, { markup: { tag: one.tag, props: {}, children: [] }, heard: new Set() });
    return node;
  });
  // First what goes, so that what stays is not moved: an element that moves loses the focus.
  for (const node of old) node.remove();
  let at: ChildNode | null = parent.firstChild;
  for (const [i, node] of nodes.entries()) {
    if (node === at) at = node.nextSibling; else parent.insertBefore(node, at);
    const one = wanted[i];
    const was = drawn.get(node);
    if (typeof one === 'string') { if (node.textContent !== one) node.textContent = one; } else if (one && was && node instanceof Element) change(node, one, was);
  }
}
