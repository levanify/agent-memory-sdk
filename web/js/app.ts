/** Starts the dashboard, draws the model, and does what `update` asks of the browser. */
import { draw } from './draw.js';
import type { Browser, Command, Message, Model } from './model.js';
import { ask } from './perform.js';
import { begin, update } from './update.js';
import { look } from './view.js';

const CHOICE = 'agent-memory organization';
const part = (id: string): HTMLElement => {
  const found = document.getElementById(id);
  if (!found) throw new Error(`index.html has no #${id}.`);
  return found;
};
const [app, dialogs, toasts] = [part('app'), part('dialogs'), part('toasts')];

let model: Model;
function show(): void {
  const { title, app: page, dialog, toast } = look(model, tell);
  document.title = title;
  // Closed before it goes, so that the browser gives the focus back to where it was.
  if (!dialog) dialogs.querySelector('dialog')?.close();
  draw(app, page);
  draw(dialogs, dialog ? [dialog] : []);
  const opened = dialogs.querySelector('dialog');
  if (opened && !opened.open) opened.showModal();
  draw(toasts, toast ? [toast] : []);
}
function step([next, commands]: readonly [Model, readonly Command[]]): void {
  model = next;
  show();
  for (const command of commands) perform(command);
}
function tell(message: Message): void { step(update(model, message)); }

async function copy(value: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(value);
    tell({ is: 'said', message: 'Copied.' });
  } catch {
    const code = [...document.querySelectorAll('.copyable code')].find((each) => each.textContent === value);
    if (code) getSelection()?.selectAllChildren(code);
    tell({ is: 'said', message: 'Selected. Copy it with your keyboard or the menu.' });
  }
}
function focusOn({ on, scroll }: Extract<Browser, { do: 'focus' }>): void {
  const node = document.querySelector<HTMLElement>(on);
  node?.focus({ preventScroll: !scroll });
  if (node instanceof HTMLTextAreaElement) node.setSelectionRange(node.value.length, node.value.length);
}
function chooseFile(): void {
  const input = document.querySelector<HTMLInputElement>('input[type=file]');
  if (!input) return;
  // The same file can be chosen again.
  input.value = '';
  input.click();
}

function perform(command: Command): void {
  if ('visit' in command) { void ask(command, model.organization).then(tell); return; }
  switch (command.do) {
    case 'wait': setTimeout(() => tell(command.then), command.ms); return;
    case 'address': history.replaceState(null, '', command.hash); return;
    case 'go': location.hash = command.hash; return;
    case 'top': scrollTo(0, 0); return;
    case 'focus': focusOn(command); return;
    case 'copy': void copy(command.value); return;
    case 'choose a file': chooseFile(); return;
    case 'choose': if (command.organization === null) localStorage.removeItem(CHOICE); else localStorage.setItem(CHOICE, command.organization); return;
    // Everything on the page is about another memory then.
    case 'begin anew': location.assign(location.pathname); return;
    case 'leave': location.replace('./'); return;
  }
}

addEventListener('hashchange', () => tell({ is: 'moved', hash: location.hash }));
step(begin(location.origin, location.hash, localStorage.getItem(CHOICE) || null));
