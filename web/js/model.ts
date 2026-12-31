/** All that the dashboard knows, what can happen to it, and what it can ask of the browser and the server. */
import type { BriefResult, Client, ClientChange, Connecting, ErasureReceipt, EventRecord, Fact, FactChange, FactKind, Me, RecallResult, SessionSummary, Stats } from '../../src/types.js';

export interface Problem { readonly code: string; readonly message: string }
export type View = 'memory' | 'timeline' | 'ask' | 'connections' | 'settings';
export interface Route { readonly view: View; readonly args: readonly string[]; readonly params: Readonly<Record<string, string | undefined>> }

// Pages -----------------------------------------------------------------

export type Shown = 'active' | 'archived' | 'superseded';
export interface Filter { readonly q: string; readonly space: string; readonly status: Shown }
export interface Group { readonly kind: FactKind; readonly facts: readonly Fact[]; readonly total: number }
/** The other side may have been erased since; then there is only one claim to decide on. */
export interface Dispute { readonly disputed: Fact; readonly current: Fact | null }
export interface Found {
  readonly filter: Filter; readonly groups: readonly Group[]; readonly disputed: readonly Dispute[];
  /** The one that the address names, when it is in none of the groups. */
  readonly linked: Fact | null;
  /** The address names one that no longer exists. */
  readonly isGone: boolean;
  /** Only when nothing is remembered at all, not even something forgotten. */
  readonly empty: Stats | null;
}
export interface Edit { readonly fact: Fact; readonly text: string; readonly kind: string; readonly project: string }
export interface MemoryPage {
  readonly is: 'memory'; readonly clients: readonly Client[];
  readonly filter: Filter; readonly wanted: Readonly<Record<FactKind, number>>;
  /** In the search field, and the last time that it changed. */
  readonly typed: string; readonly typing: number;
  /** The old list stays up until the new one is ready, so nothing jumps. */
  readonly found: Found | null; readonly problem: Problem | null;
  /** The row that is open, and the turns it came from once they are known. */
  readonly open: string | null; readonly sources: readonly EventRecord[] | Problem | null;
  readonly edit: Edit | null;
  /** The last question, so that a late answer to an earlier one is left out. */
  readonly asked: number;
}
export interface TimelinePage {
  readonly is: 'timeline'; readonly platform: string | undefined; readonly space: string | undefined;
  readonly sessions: readonly SessionSummary[]; readonly total: number; readonly stats: Stats; readonly clients: readonly Client[];
}
export interface ConversationPage { readonly is: 'conversation'; readonly platform: string; readonly session: string; readonly events: readonly EventRecord[] }
export type Mode = 'search' | 'auto';
export interface Around { readonly isOpen: boolean; readonly events: readonly EventRecord[] }
export interface AskPage {
  readonly is: 'ask'; readonly query: string; readonly project: string; readonly mode: Mode; readonly asked: number;
  readonly found: { readonly mode: Mode; readonly result: RecallResult } | null; readonly around: ReadonlyMap<string, Around>;
  readonly briefProject: string; readonly brief: BriefResult | Problem | null;
}
export interface ConnectionsPage { readonly is: 'connections'; readonly clients: readonly Client[]; readonly access: string | null }
export interface ConnectPage { readonly is: 'connect'; readonly me: Me; readonly how: Connecting; readonly platform: string }
export interface SettingsPage { readonly is: 'settings'; readonly stats: Stats; readonly me: Me }
export type Page = MemoryPage | TimelinePage | ConversationPage | AskPage | ConnectionsPage | ConnectPage | SettingsPage;
export type PageOf<Is extends Page['is']> = Extract<Page, { is: Is }>;

// Over the page ---------------------------------------------------------

export type Erasing =
  | { readonly what: 'fact'; readonly fact: Fact; readonly sources: number; readonly alsoSources: boolean }
  | { readonly what: 'conversation'; readonly platform: string; readonly session: string; readonly events: readonly EventRecord[] }
  | { readonly what: 'turn'; readonly event: EventRecord };
export interface Erased { readonly receipt: ErasureReceipt; readonly clients: readonly Client[] }
export type Dialog =
  | { readonly is: 'erase'; readonly erasing: Erasing; readonly erased: Erased | null }
  | { readonly is: 'client'; readonly client: Client; readonly name: string; readonly spaces: readonly string[]; readonly write: string; readonly reads: readonly string[]; readonly typed: string };
export interface Toast { readonly n: number; readonly message: string; readonly isBad: boolean; /** The fact that comes back. */ readonly undo?: string | undefined }

export interface Model {
  readonly door: 'starting' | 'open' | 'closed' | Problem;
  /** Whose memory everything here is about: an organization's id, or null for what is only the person's. */
  readonly organization: string | null;
  readonly me: Me | null;
  /** Where this page is, such as https://memory.example. */
  readonly origin: string;
  readonly hash: string;
  readonly route: Route;
  /** Counts the pages that were opened. An answer for one that the reader has left changes nothing on the next. */
  readonly visit: number;
  /** Null until it is loaded. */
  readonly page: Page | Problem | null;
  readonly dialog: Dialog | null; readonly toast: Toast | null;
  /** The buttons whose work is not done. */
  readonly busy: ReadonlySet<string>;
  /** Long texts that are shown whole. */
  readonly whole: ReadonlySet<string>;
  /** The last number given to a question or a toast. */
  readonly last: number;
}

// What is asked of the browser and the server ----------------------------

/** With `busy`, that button waits for the answer. */
interface Asked { readonly visit: number; readonly busy?: string }
export type FromServer =
  | Asked & { readonly do: 'start'; readonly organization: string | null }
  /** `isAgain`: the page is there already, and stays until the new one is. */
  | Asked & { readonly do: 'load'; readonly route: Route; readonly focus?: boolean; readonly isAgain?: boolean }
  /** `focus`: the fact where the reader goes on, or '' for the heading. */
  | Asked & { readonly do: 'find'; readonly n: number; readonly filter: Filter; readonly wanted: MemoryPage['wanted']; readonly open: string | null; readonly focus?: string | undefined; /** The page was just opened. */ readonly isArrival?: boolean }
  | Asked & { readonly do: 'sources'; readonly id: string }
  | Asked & { readonly do: 'change fact'; readonly id: string; readonly change: FactChange | 'forget'; readonly say: string; readonly from: 'row' | 'dispute' | 'undo' }
  | Asked & { readonly do: 'erase'; readonly erasing: Erasing }
  | Asked & { readonly do: 'change client'; readonly id: string; readonly change: ClientChange; readonly say: string }
  | Asked & { readonly do: 'more'; readonly platform: string | undefined; readonly space: string | undefined; readonly offset: number }
  | Asked & { readonly do: 'recall'; readonly n: number; readonly query: string; readonly project: string; readonly mode: Mode }
  | Asked & { readonly do: 'around'; readonly id: string }
  | Asked & { readonly do: 'brief'; readonly project: string }
  | Asked & { readonly do: 'distil' }
  | Asked & { readonly do: 'put back'; readonly file: File }
  | Asked & { readonly do: 'sign out' };
export type Browser =
  | { readonly do: 'wait'; readonly ms: number; readonly then: Message }
  /** The address changes, and the page stays. */
  | { readonly do: 'address'; readonly hash: string }
  | { readonly do: 'go'; readonly hash: string }
  | { readonly do: 'top' | 'choose a file' }
  | { readonly do: 'focus'; readonly on: string; readonly scroll: boolean }
  | { readonly do: 'copy'; readonly value: string }
  /** For the next start too. Null is the person's own memory. */
  | { readonly do: 'choose'; readonly organization: string | null }
  /** Leaves this page: for the same address, or after signing out for the start. */
  | { readonly do: 'begin anew' | 'leave' };
export type Command = FromServer | Browser;
export type CommandTo<Do extends Command['do']> = Extract<Command, { do: Do }>;

// What happened ----------------------------------------------------------

/** What a page begins with. */
export type Loaded = { readonly is: 'memory'; readonly clients: readonly Client[] } | { readonly is: 'ask' } | TimelinePage | ConversationPage | ConnectionsPage | Omit<ConnectPage, 'platform'> | SettingsPage;
/** Answers of the server, each with what was asked. */
export type Answer =
  | { readonly is: 'signed in'; readonly to: CommandTo<'start'>; readonly me: Me }
  | { readonly is: 'loaded'; readonly to: CommandTo<'load'>; readonly page: Loaded }
  | { readonly is: 'found'; readonly to: CommandTo<'find'>; readonly found: Found }
  | { readonly is: 'sources'; readonly to: CommandTo<'sources'>; readonly sources: readonly EventRecord[] }
  | { readonly is: 'fact changed'; readonly to: CommandTo<'change fact'>; readonly fact: Fact }
  | { readonly is: 'erased'; readonly to: CommandTo<'erase'>; readonly erased: Erased }
  | { readonly is: 'client changed'; readonly to: CommandTo<'change client'> }
  | { readonly is: 'more'; readonly to: CommandTo<'more'>; readonly sessions: readonly SessionSummary[] }
  | { readonly is: 'recalled'; readonly to: CommandTo<'recall'>; readonly result: RecallResult }
  | { readonly is: 'around'; readonly to: CommandTo<'around'>; readonly events: readonly EventRecord[] }
  | { readonly is: 'brief'; readonly to: CommandTo<'brief'>; readonly brief: BriefResult }
  | { readonly is: 'distilled'; readonly to: CommandTo<'distil'>; readonly events: number; readonly facts: number }
  | { readonly is: 'put back'; readonly to: CommandTo<'put back'>; readonly stored: number; readonly facts: number }
  | { readonly is: 'signed out'; readonly to: CommandTo<'sign out'> }
  | { readonly is: 'failed'; readonly to: FromServer; readonly problem: Problem };

export type OnMemory =
  | { readonly is: 'search typed'; readonly q: string }
  | { readonly is: 'search rested'; readonly n: number }
  | { readonly is: 'filtered'; readonly change: Partial<Filter> }
  | { readonly is: 'more of a kind'; readonly kind: FactKind }
  | { readonly is: 'find again' | 'clear search' | 'sources again' | 'edit closed' | 'edit sent' }
  | { readonly is: 'row'; readonly id: string }
  | { readonly is: 'edit'; readonly fact: Fact }
  | { readonly is: 'edited'; readonly change: Partial<Omit<Edit, 'fact'>> }
  | { readonly is: 'change fact'; readonly busy: string; readonly id: string; readonly change: FactChange | 'forget'; readonly say: string; readonly from: 'row' | 'dispute' };
export type OnAsk =
  | { readonly is: 'asked'; readonly change: Partial<Pick<AskPage, 'query' | 'project' | 'mode' | 'briefProject'>> }
  | { readonly is: 'look up' | 'show brief' | 'brief again' }
  | { readonly is: 'look around'; readonly id: string };
export type InDialog =
  | { readonly is: 'dialog closed' | 'erase' | 'add space' | 'save client' }
  | { readonly is: 'ask to erase'; readonly erasing: Erasing }
  | { readonly is: 'erase too'; readonly alsoSources: boolean }
  | { readonly is: 'edit client'; readonly client: Client }
  | { readonly is: 'client edited'; readonly change: { readonly name?: string; readonly typed?: string } }
  | { readonly is: 'client saves to'; readonly space: string }
  | { readonly is: 'client reads'; readonly space: string; readonly reads: boolean };
export type Message = Answer | OnMemory | OnAsk | InDialog
  | { readonly is: 'moved'; readonly hash: string }
  | { readonly is: 'start again' | 'open again' | 'undo' | 'show earlier' | 'distil' | 'sign out' }
  | { readonly is: 'whose'; readonly organization: string | null }
  | { readonly is: 'mute'; readonly client: Client }
  | { readonly is: 'platform'; readonly id: string }
  | { readonly is: 'file chosen'; readonly file: File | undefined }
  | { readonly is: 'show whole'; readonly key: string }
  | { readonly is: 'said'; readonly message: string }
  | { readonly is: 'toast over'; readonly n: number }
  /** What needs nothing of the model. */
  | { readonly is: 'browser'; readonly command: Browser };
export type Tell = (message: Message) => void;
export type Next = readonly [Model, readonly Command[]];
