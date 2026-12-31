/** Words, dates and addresses: no page, no network. Everything here is covered by tests/web. */
import type { Client, ErasureReceipt, FactKind, SessionSummary, Stats, TrustName } from '../../src/types.js';
import type { Problem, Route, View } from './model.js';

export const KINDS: readonly { readonly kind: FactKind; readonly title: string; readonly one: string; readonly hint: string }[] = [
  { kind: 'preference', title: 'Preferences', one: 'Preference', hint: 'How you want agents to behave' },
  { kind: 'profile', title: 'About you', one: 'About you', hint: 'Who you are' },
  { kind: 'project', title: 'Projects', one: 'Project', hint: 'Where work stands' },
  { kind: 'note', title: 'Notes', one: 'Note', hint: 'Anything else worth keeping' },
];

export const MAX_FACT_CHARS = 500;

/**
 * `channel` follows the API: a hook runs beside the agent on your machine, mcp is an app that calls the server.
 * `slot` picks the platform's colour in app.css, so a platform keeps its colour everywhere.
 */
export interface Platform { readonly id: string; readonly name: string; readonly channel: 'hook' | 'mcp'; readonly slot: number }
export const PLATFORMS: readonly [Platform, ...Platform[]] = [
  { id: 'claude-code', name: 'Claude Code', channel: 'hook', slot: 1 },
  { id: 'codex', name: 'Codex', channel: 'hook', slot: 2 },
  { id: 'antigravity', name: 'Antigravity', channel: 'hook', slot: 3 },
  { id: 'cursor', name: 'Cursor', channel: 'hook', slot: 0 },
  { id: 'gemini-cli', name: 'Gemini CLI', channel: 'hook', slot: 0 },
  { id: 'copilot', name: 'GitHub Copilot', channel: 'hook', slot: 0 },
  { id: 'muse-code', name: 'Muse Code', channel: 'hook', slot: 0 },
  { id: 'claude', name: 'Claude', channel: 'mcp', slot: 1 },
  { id: 'chatgpt', name: 'ChatGPT', channel: 'mcp', slot: 4 },
  { id: 'manus', name: 'Manus', channel: 'mcp', slot: 5 },
  { id: 'grok-bot', name: 'Grok Bot', channel: 'mcp', slot: 6 },
];
/** What the server calls this dashboard and the command line, which act for the user. */
export const OWNER_PLATFORM = 'agent-memory';
/** Names the server gives apps that sign in by themselves. A maker's apps share its colour. */
const ALSO_KNOWN = [
  { id: 'grok', name: 'Grok', slot: 6 },
  { id: 'gemini', name: 'Gemini', slot: 0 },
];
const platformById = new Map([...PLATFORMS, ...ALSO_KNOWN].map(({ id, name, slot }) => [id, { name, slot }]));

export function platformName(id: string): string {
  const known = platformById.get(id);
  if (known) return known.name;
  if (id === OWNER_PLATFORM) return 'You';
  const words = id.replace(/[-_]+/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : 'Unknown';
}

/** 1 to 6 for known platforms, 0 (neutral) for the rest. */
export const platformSlot = (id: string): number => platformById.get(id)?.slot ?? 0;

/** The one order platforms are listed in, so lanes and filters always line up. */
export function sortPlatforms(ids: Iterable<string>): string[] {
  const rank = (id: string) => platformSlot(id) || 99;
  return [...ids].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

const TRUST_LABELS: Record<TrustName, { readonly short: string; readonly long: string }> = {
  confirmed: { short: 'You confirmed', long: 'You confirmed this yourself.' },
  user: { short: 'You said', long: 'Your own words, captured on your machine.' },
  agent: { short: 'Agent noted', long: 'An agent chose to save this. You have not confirmed it.' },
  external: { short: 'Outside source', long: 'Came from an import or from outside content such as a web page. Trusted least.' },
};
/** A server newer than this page may have one that is not known here. */
export function trustLabel(trust: string) {
  const labels: Readonly<Record<string, (typeof TRUST_LABELS)[TrustName] | undefined>> = TRUST_LABELS;
  return labels[trust] ?? TRUST_LABELS.external;
}

// Routes ----------------------------------------------------------------

export const VIEWS: readonly { readonly view: View; readonly title: string }[] = [
  { view: 'memory', title: 'Memory' }, { view: 'timeline', title: 'Timeline' }, { view: 'ask', title: 'Ask' },
  { view: 'connections', title: 'Connections' }, { view: 'settings', title: 'Settings' },
];

function decode(part: string): string {
  try { return decodeURIComponent(part); } catch { return part; }
}

/** `#/timeline/codex/s%201?space=work` becomes { view, args, params }. Anything unknown is the home view. */
export function parseRoute(hash: string): Route {
  const raw = hash.replace(/^#?\/?/, '');
  const cut = raw.indexOf('?');
  const path = cut < 0 ? raw : raw.slice(0, cut);
  const params = Object.fromEntries(new URLSearchParams(cut < 0 ? '' : raw.slice(cut + 1)));
  const [first, ...args] = path.split('/').filter(Boolean).map(decode);
  const known = VIEWS.find(({ view }) => view === first);
  return known ? { view: known.view, args, params } : { view: 'memory', args: [], params: {} };
}

export function buildRoute(view: View, args: readonly string[] = [], params: Readonly<Record<string, string | undefined>> = {}): string {
  const query = new URLSearchParams(Object.entries(params).flatMap(([name, value]) => (value ? [[name, value]] : []))).toString();
  return `#/${[view, ...args].map(encodeURIComponent).join('/')}${query ? `?${query}` : ''}`;
}

export type Query = Readonly<Record<string, string | number | boolean | undefined>>;
/** What follows the address of a request. `organization`: whose memory it is about, or null for what is only the person's. */
export const search = (query: Query, organization: string | null): string => {
  const all: Query = { ...query, organization: organization ?? '' };
  const params = new URLSearchParams(Object.entries(all).flatMap(([name, value]) => (value === undefined || value === '' ? [] : [[name, String(value)]])));
  return params.size ? `?${params.toString()}` : '';
};
/** The address of a file with everything in this memory. */
export const exportUrl = (format: 'jsonl' | 'markdown', organization: string | null) => `/v1/export${search({ format }, organization)}`;

// Words and numbers -----------------------------------------------------

const number = new Intl.NumberFormat('en-GB');
export const formatNumber = (n: number): string => number.format(n);
export const plural = (n: number, one: string, many = `${one}s`): string => `${formatNumber(n)} ${n === 1 ? one : many}`;

export function joinWords(words: readonly string[]): string {
  const last = words.at(-1) ?? '';
  return words.length < 2 ? last : `${words.slice(0, -1).join(', ')} and ${last}`;
}

export function shorten(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** What went wrong stands where the thing itself would. */
export const isProblem = (what: object): what is Problem => 'code' in what && 'message' in what;

// Dates, in the reader's own time zone ----------------------------------

const DAY = 86_400_000;
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
const daysApart = (a: Date, b: Date) => Math.round((startOfDay(b) - startOfDay(a)) / DAY);
const dayMonth = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const dayMonthYear = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'long' });
const clock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });

export function formatDate(iso: string, now = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const days = daysApart(d, now);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return (d.getFullYear() === now.getFullYear() ? dayMonth : dayMonthYear).format(d);
}

/** For day headings: `Today`, `Yesterday`, `Thursday 17 Dec`. */
export function formatDay(iso: string, now = new Date()): string {
  const short = formatDate(iso, now);
  return /^\d/.test(short) ? `${weekday.format(new Date(iso))} ${short}` : short;
}

/** For the middle of a sentence: `today`, `yesterday`, `on 17 Dec`. */
export function formatWhen(iso: string, now = new Date()): string {
  const short = formatDate(iso, now);
  return /^\d/.test(short) ? `on ${short}` : short.toLowerCase();
}

export function formatTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : clock.format(d);
}

export function formatAgo(iso: string | null, now = new Date()): string {
  if (!iso) return 'never';
  const minutes = Math.floor((now.getTime() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${plural(minutes, 'minute')} ago`;
  if (minutes < 24 * 60) return `${plural(Math.floor(minutes / 60), 'hour')} ago`;
  const days = Math.floor(minutes / (24 * 60));
  return days < 14 ? `${plural(days, 'day')} ago` : formatWhen(iso, now);
}

// Timeline --------------------------------------------------------------

/** Whether a session of this platform is here, and whether the line runs up or down from it. */
export interface Cell { readonly platform: string; readonly stop: boolean; readonly up: boolean; readonly down: boolean }
interface Day { readonly label: string; readonly cells: readonly Cell[]; readonly rows: { readonly session: SessionSummary; readonly cells: readonly Cell[] }[] }

/**
 * Lays sessions (newest first) out like a transit map: one lane per platform, a stop per session, and a
 * line from a platform's newest session down to its oldest. Returns one block per day.
 */
export function layoutTimeline(sessions: readonly SessionSummary[], now = new Date()): { lanes: string[]; days: Day[] } {
  const names = sessions.map((s) => s.platform);
  const lanes = sortPlatforms(new Set(names));
  const ends = lanes.map((platform) => ({ platform, first: names.indexOf(platform), last: names.lastIndexOf(platform) }));
  const days: Day[] = [];
  sessions.forEach((session, i) => {
    const label = formatDay(session.lastAt, now);
    let day = days.at(-1);
    if (day?.label !== label) {
      day = {
        label, rows: [],
        cells: ends.map(({ platform, first, last }) => {
          const through = first < i && last >= i;
          return { platform, stop: false, up: through, down: through };
        }),
      };
      days.push(day);
    }
    day.rows.push({ session, cells: ends.map(({ platform, first, last }) => ({ platform, stop: session.platform === platform, up: i > first && i <= last, down: i >= first && i < last })) });
  });
  return { lanes, days };
}

// Erasing ---------------------------------------------------------------

/** Plain sentences for an ErasureReceipt. `clients` turns the ids in readBy into names. */
export function describeReceipt({ events, facts, requeued, readBy }: ErasureReceipt, clients: readonly Pick<Client, 'id' | 'name'>[] = []) {
  const readers = [...new Set(readBy.map((id) => clients.find((c) => c.id === id)?.name ?? 'a removed connection'))];
  const parts: string[] = [];
  if (facts > 0) parts.push(plural(facts, 'memory', 'memories'));
  if (events > 0) parts.push(plural(events, 'turn'));
  return {
    removed: parts.length ? `${joinWords(parts)} erased from this server.` : 'There was nothing left to erase.',
    requeued: requeued > 0
      ? `${plural(requeued, 'other turn')} had a part in ${facts === 1 ? 'it' : 'them'} and will be distilled again.`
      : '',
    readBy: readers.length
      ? `${joinWords(readers)} may already have read this. Erasing it here does not remove it from ${readers.length === 1 ? 'that app' : 'those apps'}.`
      : 'No connection has read it.',
  };
}

// Connections -----------------------------------------------------------

/** Same rule as SpaceName in src/types.ts. Returns null when there is no valid name in the text. */
export function toSpaceName(text: string): string | null {
  const name = text.trim().toLowerCase().replace(/\s+/g, '-');
  return /^[a-z0-9][a-z0-9_-]{0,39}$/.test(name) ? name : null;
}

/** Every space a connection writes to or reads. The API has no list of spaces, so this is where they come from. */
type Spaces = Pick<Client, 'writeSpace' | 'readSpaces'>;
export function spacesOf(clients: readonly Spaces[]): string[] {
  const names = new Set(clients.flatMap((c) => [c.writeSpace, ...c.readSpaces]));
  return [...names].filter(Boolean).sort((a, b) => Number(b === 'personal') - Number(a === 'personal') || a.localeCompare(b));
}

export function describeSpaces({ writeSpace, readSpaces }: Spaces): string {
  const reads = joinWords(readSpaces);
  return readSpaces.length === 1 && reads === writeSpace
    ? `Reads and saves to ${writeSpace}`
    : `Saves to ${writeSpace}, reads ${reads}`;
}

/** Chat apps call the server from the internet: they need https on a public name, not this machine or the home network. */
export function reachableFromInternet(origin: string): boolean {
  const { protocol, hostname } = new URL(origin);
  if (protocol !== 'https:') return false;
  if (hostname === 'localhost' || /\.(localhost|local|internal|lan|test)$/.test(hostname)) return false;
  if (hostname.startsWith('[')) return !/^\[(::1|f[cd]|fe80)/i.test(hostname);
  return !/^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(hostname);
}

export function usageAgainstLimit(llm: Pick<Stats['llm'], 'monthInputTokens' | 'monthOutputTokens' | 'monthTokenLimit'>) {
  const used = llm.monthInputTokens + llm.monthOutputTokens;
  const limit = llm.monthTokenLimit;
  return { used, limit, share: limit ? Math.min(1, used / limit) : null };
}
