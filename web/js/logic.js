// Pure logic: no DOM, no network. Everything here is covered by tests/web.

export const KINDS = [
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
export const PLATFORMS = [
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
const platformById = new Map([...PLATFORMS, ...ALSO_KNOWN].map((p) => [p.id, p]));

export function platformName(id) {
  const known = platformById.get(id);
  if (known) return known.name;
  if (id === OWNER_PLATFORM) return 'You';
  const words = String(id).replace(/[-_]+/g, ' ').trim();
  return words ? words[0].toUpperCase() + words.slice(1) : 'Unknown';
}

/** 1 to 6 for known platforms, 0 (neutral) for the rest. */
export const platformSlot = (id) => platformById.get(id)?.slot ?? 0;

/** The one order platforms are listed in, so lanes and filters always line up. */
export function sortPlatforms(ids) {
  const rank = (id) => platformSlot(id) || 99;
  return [...ids].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

const TRUST_LABELS = {
  confirmed: { short: 'You confirmed', long: 'You confirmed this yourself.' },
  user: { short: 'You said', long: 'Your own words, captured on your machine.' },
  agent: { short: 'Agent noted', long: 'An agent chose to save this. You have not confirmed it.' },
  external: { short: 'Outside source', long: 'Came from an import or from outside content such as a web page. Trusted least.' },
};
export const trustLabel = (trust) => TRUST_LABELS[trust] ?? TRUST_LABELS.external;

export function groupByKind(facts) {
  return KINDS
    .map((k) => ({ ...k, facts: facts.filter((f) => f.kind === k.kind) }))
    .filter((g) => g.facts.length > 0);
}

// Routes ----------------------------------------------------------------

const VIEWS = ['memory', 'timeline', 'ask', 'connections', 'settings'];

function decode(part) {
  try { return decodeURIComponent(part); } catch { return part; }
}

/** `#/timeline/codex/s%201?space=work` becomes { view, args, params }. Anything unknown is the home view. */
export function parseRoute(hash) {
  const raw = String(hash ?? '').replace(/^#?\/?/, '');
  const cut = raw.indexOf('?');
  const path = cut < 0 ? raw : raw.slice(0, cut);
  const params = Object.fromEntries(new URLSearchParams(cut < 0 ? '' : raw.slice(cut + 1)));
  const [view, ...args] = path.split('/').filter(Boolean).map(decode);
  if (!VIEWS.includes(view)) return { view: 'memory', args: [], params: {} };
  return { view, args, params };
}

export function buildRoute(view, args = [], params = {}) {
  const query = new URLSearchParams(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  ).toString();
  return `#/${[view, ...args].map(encodeURIComponent).join('/')}${query ? `?${query}` : ''}`;
}

// Words and numbers -----------------------------------------------------

const number = new Intl.NumberFormat('en-GB');
export const formatNumber = (n) => number.format(n);
export const plural = (n, one, many = `${one}s`) => `${formatNumber(n)} ${n === 1 ? one : many}`;

export function joinWords(words) {
  if (words.length < 2) return words.join('');
  return `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
}

export function shorten(text, max) {
  const flat = String(text).replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

// Dates, in the reader's own time zone ----------------------------------

const DAY = 86_400_000;
const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
const daysApart = (a, b) => Math.round((startOfDay(b) - startOfDay(a)) / DAY);
const dayMonth = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const dayMonthYear = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'long' });
const clock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });

export function formatDate(iso, now = new Date()) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const days = daysApart(d, now);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return (d.getFullYear() === now.getFullYear() ? dayMonth : dayMonthYear).format(d);
}

/** For day headings: `Today`, `Yesterday`, `Thursday 17 Dec`. */
export function formatDay(iso, now = new Date()) {
  const short = formatDate(iso, now);
  return /^\d/.test(short) ? `${weekday.format(new Date(iso))} ${short}` : short;
}

/** For the middle of a sentence: `today`, `yesterday`, `on 17 Dec`. */
export function formatWhen(iso, now = new Date()) {
  const short = formatDate(iso, now);
  return /^\d/.test(short) ? `on ${short}` : short.toLowerCase();
}

export function formatTime(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : clock.format(d);
}

export function formatAgo(iso, now = new Date()) {
  if (!iso) return 'never';
  const minutes = Math.floor((now.getTime() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${plural(minutes, 'minute')} ago`;
  if (minutes < 24 * 60) return `${plural(Math.floor(minutes / 60), 'hour')} ago`;
  const days = Math.floor(minutes / (24 * 60));
  return days < 14 ? `${plural(days, 'day')} ago` : formatWhen(iso, now);
}

// Timeline --------------------------------------------------------------

/**
 * Lays sessions (newest first) out like a transit map: one lane per platform, a stop per session, and a
 * line from a platform's newest session down to its oldest. Returns one block per day.
 * A cell is { platform, stop, up, down }: whether the session is here and whether the line runs up or down from it.
 */
export function layoutTimeline(sessions, now = new Date()) {
  const first = new Map();
  const last = new Map();
  sessions.forEach((s, i) => {
    if (!first.has(s.platform)) first.set(s.platform, i);
    last.set(s.platform, i);
  });
  const lanes = sortPlatforms([...first.keys()]);
  const days = [];
  sessions.forEach((session, i) => {
    const label = formatDay(session.lastAt, now);
    if (days.at(-1)?.label !== label) {
      days.push({
        label,
        cells: lanes.map((platform) => {
          const through = first.get(platform) < i && last.get(platform) >= i;
          return { platform, stop: false, up: through, down: through };
        }),
        rows: [],
      });
    }
    days.at(-1).rows.push({
      session,
      cells: lanes.map((platform) => ({
        platform,
        stop: session.platform === platform,
        up: i > first.get(platform) && i <= last.get(platform),
        down: i >= first.get(platform) && i < last.get(platform),
      })),
    });
  });
  return { lanes, days };
}

// Erasing ---------------------------------------------------------------

/** Plain sentences for an ErasureReceipt. `clients` turns the ids in readBy into names. */
export function describeReceipt({ events, facts, requeued, readBy }, clients = []) {
  const readers = [...new Set(readBy.map((id) => clients.find((c) => c.id === id)?.name ?? 'a removed connection'))];
  const parts = [];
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
export function toSpaceName(text) {
  const name = String(text).trim().toLowerCase().replace(/\s+/g, '-');
  return /^[a-z0-9][a-z0-9_-]{0,39}$/.test(name) ? name : null;
}

/** Every space a connection writes to or reads. The API has no list of spaces, so this is where they come from. */
export function spacesOf(clients) {
  const names = new Set(clients.filter((c) => !c.revokedAt).flatMap((c) => [c.writeSpace, ...c.readSpaces]));
  return [...names].filter(Boolean).sort((a, b) => (b === 'personal') - (a === 'personal') || a.localeCompare(b));
}

export function describeSpaces({ writeSpace, readSpaces }) {
  const reads = joinWords(readSpaces);
  return readSpaces.length === 1 && reads === writeSpace
    ? `Reads and saves to ${writeSpace}`
    : `Saves to ${writeSpace}, reads ${reads}`;
}

/** Chat apps call the server from the internet: they need https on a public name, not this machine or the home network. */
export function reachableFromInternet(origin) {
  const { protocol, hostname } = new URL(origin);
  if (protocol !== 'https:') return false;
  if (hostname === 'localhost' || /\.(localhost|local|internal|lan|test)$/.test(hostname)) return false;
  if (hostname.startsWith('[')) return !/^\[(::1|f[cd]|fe80)/i.test(hostname);
  return !/^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(hostname);
}

export function usageAgainstLimit(llm) {
  const used = llm.monthInputTokens + llm.monthOutputTokens;
  const limit = llm.monthTokenLimit;
  return { used, limit, share: limit ? Math.min(1, used / limit) : null };
}
