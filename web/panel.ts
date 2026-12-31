/** The memory beside a conversation, in Kit and in chat apps: search, remember and forget. */
/** From the bridge of `panelPage`, which stands before this script. */
declare const args: Asked, writable: boolean;
declare let dirty: boolean;
declare const tool: (name: string, params: Asked) => Promise<string>;
declare const change: (name: string, params: Asked, check: () => Promise<unknown>) => Promise<string>;
declare const run: (work: () => unknown) => Promise<void>;
declare const draw: (...parts: Node[]) => void;
declare const node: (tag: string, text: string | null, look?: string) => HTMLElement;
declare const row: (...parts: Node[]) => HTMLElement;
declare const input: (label: string, value?: string) => HTMLInputElement;
/** Its text is kept when the page is drawn again. */
declare const draft: (label: string, value?: string) => HTMLInputElement;
declare const button: (text: string, click: () => unknown, look?: string) => HTMLButtonElement;
declare const link: (text: string, id: string, click: () => unknown) => HTMLButtonElement;
declare const answer: (content: string, ids: RegExp, act: (id: string) => Node[]) => HTMLElement;
declare const say: (message: string) => void;
declare const boot: (onOpen: (content: string) => void, onReload: () => Promise<void>, onEmpty: () => void) => void;

interface Asked { readonly query?: string; readonly id?: string; readonly text?: string }

let query: Asked = {};
async function recall(next: Asked) {
  const content = await tool('recall', next);
  query = next;
  show(content);
}
const check = () => tool('recall', query);
function forget(id: string, content: string, actions: HTMLElement) {
  actions.replaceChildren(
    button('Confirm forget', async () => {
      await change('forget', { id }, check);
      await recall({});
      say('Forgotten. Permanent erasure is available in the Memory dashboard.');
    }),
    button('Cancel', () => show(content)),
  );
}
function show(content: string) {
  const q = input('Search personal memory', query.query ?? '');
  const search = () => recall({ query: q.value });
  q.onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) void run(search); };
  const fact = draft('Fact to remember');
  const save = button('Remember', async () => {
    const text = fact.value.trim();
    if (!text) return;
    const result = await change('remember', { text }, check);
    // What was typed is saved, so nothing is kept for the next drawing.
    dirty &&= false;
    await recall({ query: text });
    say(result);
  }, 'main');
  const actions = node('div', null, 'links');
  const { id } = query;
  if (writable && id?.startsWith('f_')) actions.append(button('Forget', () => forget(id, content, actions)));
  draw(
    row(q, button('Recall', search)),
    ...(writable ? [row(fact, save)] : []),
    actions,
    answer(content.replace(/\[(f_[a-z0-9]+)\]/g, '$1'), /\bf_[a-z0-9]+\b/g, (found) => [link('Review', found, () => recall({ id: found }))]),
    node('small', 'Only save a fact you want to share with your own authorized connections. Manage confirmations and erasure in your Memory dashboard.'),
  );
  say('Personal memory · Shared workspace search excludes these results.');
}
boot((content) => { query = args; show(content); }, () => recall(query), () => show(''));
