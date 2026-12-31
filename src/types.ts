/**
 * The contract every part of agent-memory shares: server, hook client, SDK, importers, dashboard.
 *
 * Two kinds of record, and only two:
 *   Event  one finished turn, word for word, exactly as an agent platform reported it. The truth.
 *   Fact   one short statement worth carrying forward. Either said outright ("remember ...") or
 *          distilled from events. Always points back at the events it came from.
 * Everything an agent is shown (the brief, recall results) is computed from these on demand.
 */
import { dropping, int, oneOf, telling, trimmed, withDefault } from '@agent-kit/product/effect/schema';
import { Schema, SchemaTransformation } from 'effect';

/**
 * How far a record can be trusted, decided by the server from the channel it came through and never
 * from what the text claims. A derived record takes the lowest trust among its sources.
 */
export const TRUST = {
  /** A turn that read web pages, mail or other content from outside. */
  external: 1,
  /** An agent's own words: facts it chose to save, and imported history. */
  agent: 2,
  /** The user's words, reported by a hook running on the user's machine. */
  user: 3,
  /** The user confirmed it themselves in the dashboard or CLI. */
  confirmed: 4,
} as const;
export type TrustName = keyof typeof TRUST;
export const trustName = (n: number): TrustName =>
  (Object.keys(TRUST) as TrustName[]).find((k) => TRUST[k] === n) ?? 'external';

/** Spaces keep lives apart (personal, work). A connection writes to one and reads only those granted. */
export const SpaceName = Schema.String.pipe(Schema.decodeTo(Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9_-]{0,39}$/)),
  SchemaTransformation.transform({ decode: (s: string) => s.trim().toLowerCase(), encode: (s: string) => s })));
export const DEFAULT_SPACE = 'personal';

/** Names end up in what agents read, one record per line, so none may hold a line break. */
const line = (s: string) => s.replace(/[\s\p{Cc}]+/gu, ' ').trim();
const lineOf = (max: number) => Schema.String.pipe(Schema.decodeTo(Schema.String.check(
  // The limits hold for what is left of the text. Something that is no text at all is not also told that it is too long.
  Schema.makeFilter((s: string) => s !== '', { message: 'Too small: expected string to have >=1 characters' }),
  Schema.makeFilter((s: string) => [...s].length <= max, { message: `Too big: expected string to have <=${max} characters` })),
  SchemaTransformation.transform({ decode: line, encode: (s: string) => s })));
const Id = lineOf(200);
/** A project is a hint for ranking and tidiness inside a space, for example a repository name. */
const Project = Id;

/** Queries and other programs send numbers and days as text. What JavaScript makes of them is what counts. */
const numberFrom = (least: number, most?: number) => Schema.Unknown.pipe(Schema.decodeTo(
  most === undefined ? int.check(Schema.isGreaterThanOrEqualTo(least)) : int.check(Schema.isGreaterThanOrEqualTo(least), Schema.isLessThanOrEqualTo(most)),
  SchemaTransformation.transform({ decode: Number, encode: (n: number): unknown => n })));
const noDay = 'Invalid input: expected date, received Date';
const Day = Schema.instanceOf(Date).check(Schema.makeFilter((d: Date) => !Number.isNaN(d.getTime()), { message: noDay }));
const asDay = (at: unknown) => new Date(at as string);
const When = Schema.Unknown.pipe(Schema.decodeTo(Day, SchemaTransformation.transform({ decode: asDay, encode: (d: Date): unknown => d })), telling(() => noDay));
/** Null stays null here. `When` makes 1970 of it, as JavaScript does. */
const WhenOrNull = Schema.Unknown.pipe(Schema.decodeTo(Schema.NullOr(Day),
  SchemaTransformation.transform({ decode: (at: unknown) => (at === null ? null : asDay(at)), encode: (d: Date | null): unknown => d })), telling(() => noDay));

const optional = Schema.optional;
/** What a caller writes down: an object that they may build step by step, without room for fields of other names. */
type Plain<T> = T extends Date ? T : T extends readonly (infer Item)[] ? readonly Plain<Item>[] : T extends object ? { -readonly [Key in keyof T as string extends Key ? never : Key]: Plain<T[Key]> } : T;
export const EventInput = dropping({
  /** Which conversation this turn belongs to, as the platform names it. */
  session: Id,
  /** Unique within the session. The same (platform, session, turn) sent twice is stored once. */
  turn: Id,
  user: Schema.String.pipe(withDefault('')),
  assistant: Schema.String.pipe(withDefault('')),
  /** When the turn happened, which may be long before it arrives here. */
  at: optional(When),
  project: optional(Project),
  /** The turn read content from outside the user's control, so nothing in it is taken on trust. */
  external: Schema.Boolean.pipe(withDefault(false)),
  /** Only honoured for imports; live connections always use their own platform. */
  platform: optional(Id),
}).check(Schema.makeFilter((e) => e.user.trim() !== '' || e.assistant.trim() !== '', { message: 'a turn needs some text' }));
export type EventInput = Plain<Schema.Codec.Encoded<typeof EventInput>>;

/**
 * preference  how the user wants agents to behave ("answer in British English")
 * profile     who the user is ("based in Singapore, data engineer")
 * project     the state of ongoing work, decisions included ("Atlas ships on 3 March 2027")
 * note        anything else worth keeping
 */
export const FactKind = Schema.Literals(['preference', 'profile', 'project', 'note']);
export type FactKind = Schema.Schema.Type<typeof FactKind>;

/**
 * active      currently believed
 * superseded  was true or believed; a newer fact replaced it
 * disputed    contradicts a more trusted fact, so it waits for the user
 * archived    an agent was asked to forget it; hidden, and the user can restore or erase it
 */
export const FactStatus = Schema.Literals(['active', 'superseded', 'disputed', 'archived']);
export type FactStatus = Schema.Schema.Type<typeof FactStatus>;

export const MAX_FACT_CHARS = 500;
export const FactInput = dropping({
  text: lineOf(MAX_FACT_CHARS),
  kind: FactKind.pipe(withDefault('note' as const)),
  project: optional(Project),
  /** Ids of facts this one makes out of date. */
  replaces: Schema.Array(Id).check(Schema.isMaxLength(20)).pipe(withDefault([])),
  /** When it became true, if that is not now. */
  since: optional(When),
});
export type FactInput = Plain<Schema.Codec.Encoded<typeof FactInput>>;

/** One line of our own export. Unlike other imports it is put back as it was, trust and history included. */
const RecordId = Schema.String.check(Schema.isPattern(/^[ef]_[a-z0-9]{6,40}$/));
const text = (max: number) => Schema.String.check(Schema.isMinCodePoints(1), Schema.isMaxCodePoints(max));
const nullable = Schema.NullOr;
const many = <S extends Schema.Top>(of: S, most: number) => Schema.Array(of).check(Schema.isMaxLength(most));
const Trust = Schema.Literals(['external', 'agent', 'user', 'confirmed']);
export const SavedRecord = oneOf('type', [
  dropping({
    type: Schema.Literal('event'), id: RecordId, space: SpaceName, project: nullable(Project), platform: Id, session: Id, turn: Id, at: When,
    trust: Trust, user: Schema.String, assistant: Schema.String, distilled: Schema.Boolean, sealed: Schema.Boolean,
  }),
  dropping({
    type: Schema.Literal('fact'), id: RecordId, text: lineOf(MAX_FACT_CHARS), kind: FactKind, status: FactStatus, space: SpaceName,
    project: nullable(Project), trust: Trust, platform: Id, since: When, until: WhenOrNull, replacedBy: nullable(RecordId), disputes: nullable(RecordId),
    createdAt: When, sources: many(RecordId, 10_000),
    /** The same turns by where they come from, since a server that has them already may know them by other ids. Not in exports from before 0.3. */
    turns: many(text(1000), 10_000).pipe(withDefault([])), model: nullable(Schema.String.check(Schema.isMaxCodePoints(200))), reviewed: Schema.Boolean,
    /** When the user last said it again. Not in exports from before 0.4. */
    saidAt: WhenOrNull.pipe(withDefault(null)),
  }),
  dropping({ type: Schema.Literal('erased'), key: text(1000), hash: nullable(Schema.String.check(Schema.isMaxCodePoints(100))), at: WhenOrNull }),
]);
export type SavedRecord = Plain<Schema.Codec.Encoded<typeof SavedRecord>>;

/** What the user can change about a fact. `status: 'active'` confirms, restores or settles a dispute in its favour. */
export const FactChange = dropping({
  text: optional(Schema.String),
  kind: optional(FactKind),
  /** Null clears it. */
  project: optional(nullable(Project)),
  status: optional(Schema.Literals(['active', 'archived'])),
}).check(Schema.makeFilter((c) => c.status !== 'archived' || (c.text ?? c.kind ?? c.project) === undefined, { message: 'change a fact or archive it, not both at once' }));
export type FactChange = Plain<Schema.Codec.Encoded<typeof FactChange>>;

export interface Fact {
  id: string;
  text: string;
  kind: FactKind;
  status: FactStatus;
  space: string;
  project: string | null;
  trust: TrustName;
  platform: string;
  /** Connection that wrote it. */
  client: string | null;
  since: string;
  until: string | null;
  replacedBy: string | null;
  /** For a disputed fact, the more trusted fact it contradicts. */
  disputes: string | null;
  createdAt: string;
  /** Ids of the events it was distilled from. Empty when it was stated outright. */
  sources: string[];
}

export interface EventRecord {
  id: string;
  space: string;
  project: string | null;
  platform: string;
  client: string | null;
  session: string;
  at: string;
  trust: TrustName;
  user: string;
  assistant: string;
}

export interface SessionSummary {
  platform: string;
  session: string;
  project: string | null;
  space: string;
  /** The first thing the user typed, shortened. Empty when nothing in it is known to be typed by the user. */
  title: string;
  turns: number;
  firstAt: string;
  lastAt: string;
}

export const BriefQuery = dropping({
  project: optional(Project),
  /** Rough size limit in tokens (4 characters each). */
  budget: numberFrom(100, 8000).pipe(withDefault(700)),
  /** The calling session, left out of "recent sessions". */
  session: optional(Id),
});
export type BriefQuery = Plain<Schema.Codec.Encoded<typeof BriefQuery>>;

export const RecallQuery = dropping({
  query: trimmed.check(Schema.isMinCodePoints(1), Schema.isMaxCodePoints(20_000)),
  /**
   * search  someone asked: return the best matches there are
   * auto    a hook runs this on every prompt: return only strong matches, usually nothing
   */
  mode: Schema.Literals(['search', 'auto']).pipe(withDefault('search' as const)),
  project: optional(Project),
  /** The calling session, never recalled back to itself. */
  session: optional(Id),
  /** Ids already shown in this session. */
  exclude: many(Id, 500).pipe(withDefault([])),
  limit: numberFrom(1, 50).pipe(withDefault(12)),
  budget: numberFrom(50, 16_000).pipe(withDefault(4000)),
});
export type RecallQuery = Plain<Schema.Codec.Encoded<typeof RecallQuery>>;

export interface RecallItem {
  /** `f_...` for a fact, `e_...` for an event. Pass it to open() for the whole record. */
  id: string;
  type: 'fact' | 'event';
  /** The fact, or the part of the turn that matched. */
  text: string;
  /** What else the user said in that conversation, as far as the budget allows. On the first of its turns only. */
  around?: string;
  at: string;
  platform: string;
  project: string | null;
  space: string;
  trust: TrustName;
  score: number;
}

export interface RecallResult {
  items: RecallItem[];
  /** The same items as text ready to hand to a model, marked as data. Empty when there are none. */
  text: string;
}

export interface BriefResult {
  text: string;
  /** Facts included, so a caller can exclude them from later recalls. */
  ids: string[];
}

export interface IngestResult {
  stored: number;
  /** Already known: same turn sent again, or the same text captured twice. */
  duplicates: number;
  /** Turns the user erased earlier, and facts of an import that they erased, forgot or replaced. They stay away. */
  erased: number;
}

/** `owner` is the user in person; `agent` is any AI platform. */
export type Role = 'owner' | 'agent';
/** A `hook` runs beside the agent and reports the user's own words; `mcp` is an app that reports what a model chose to say. */
export type Channel = 'hook' | 'mcp' | 'owner';
/** What the user allowed an agent: `read` to recall, `write` to remember, forget and report turns. */
export type Scope = 'read' | 'write';

/** An agent that has been here, and what the user set for it in this memory. Adding and removing agents is done in Agent Access. */
export interface Client {
  id: string;
  name: string;
  platform: string;
  writeSpace: string;
  readSpaces: string[];
  createdAt: string;
  lastSeenAt: string | null;
  /** Everything it wrote is left out of every answer, but kept. Reversible. */
  mutedAt: string | null;
}

/** Who is asking, and which memory answers. */
export interface Me {
  name: string;
  /** The id of the person in Agent Access. Servers before 0.9 do not say. */
  person?: string;
  role: Role;
  channel: Channel;
  scopes: Scope[];
  clientId: string;
  platform: string;
  /** The organization this memory belongs to, or null for the person's own. */
  organization: string | null;
  /** The person's organizations, each with a memory of its own to switch to. Null when one person has this server to themselves. */
  organizations: { id: string; name: string }[] | null;
}

/** What it takes to connect an agent. */
export interface Connecting {
  /** The MCP address. */
  address: string;
  /** Where agents are allowed, given keys and removed. Null when there is no such page. */
  page: string | null;
  /** The key of every agent. Null when each one signs in, or gets a key of its own on that page. */
  key: string | null;
}

export const ClientChange = dropping({
  name: optional(lineOf(80)),
  writeSpace: optional(SpaceName),
  readSpaces: optional(Schema.Array(SpaceName).check(Schema.isMinLength(1), Schema.isMaxLength(20))),
  muted: optional(Schema.Boolean),
});
export type ClientChange = Plain<Schema.Codec.Encoded<typeof ClientChange>>;

export const Page = { limit: optional(numberFrom(1, 500)), offset: optional(numberFrom(0)) };
export const PageQuery = dropping(Page);
export type PageQuery = Plain<Schema.Schema.Type<typeof PageQuery>>;
export const FactsQuery = dropping({ status: optional(FactStatus), kind: optional(FactKind), space: optional(SpaceName), project: optional(Project), q: optional(Schema.String), ...Page });
export type FactsQuery = Plain<Schema.Schema.Type<typeof FactsQuery>>;
export const SessionsQuery = dropping({ platform: optional(Id), space: optional(SpaceName), ...Page });
export type SessionsQuery = Plain<Schema.Schema.Type<typeof SessionsQuery>>;

/** History from elsewhere. `events` and `facts` come in as an agent's word at most; `records` are lines of our own export, put back as they were. */
export const ImportInput = dropping({
  platform: Id, space: optional(SpaceName),
  events: many(EventInput, 100).pipe(withDefault([])), facts: many(FactInput, 500).pipe(withDefault([])), records: many(SavedRecord, 500).pipe(withDefault([])),
});
export type ImportInput = Plain<Schema.Codec.Encoded<typeof ImportInput>>;
export type ImportResult = IngestResult & { facts: number };

/** One record in full, with what surrounds it. */
export type Item =
  | { type: 'fact'; fact: Fact; sources: EventRecord[] }
  | { type: 'event'; event: EventRecord; before: EventRecord[]; after: EventRecord[] };

export interface ErasureReceipt {
  events: number;
  facts: number;
  /** Turns that stayed and will be distilled again. */
  requeued: number;
  /** Ids of the connections that may already have read what is gone. */
  readBy: string[];
}

export interface Stats {
  events: number;
  facts: Record<FactStatus, number>;
  sessions: number;
  platforms: { platform: string; events: number; lastAt: string }[];
  /** Turns not yet distilled. They are already searchable. */
  pending: number;
  llm: { model: string | null; monthCalls: number; monthInputTokens: number; monthOutputTokens: number; monthTokenLimit: number | null; lastError: string | null };
  embeddings: { model: string };
  /** Null when none is set up. Not ready while it is being fetched, or when that failed; the log says which. */
  reranker: { model: string; ready: boolean } | null;
}

/** An error the caller can act on. `code` maps to an HTTP status in one place (server/http.ts). */
export class MemoryError extends Error {
  constructor(readonly code: 'invalid' | 'unauthorized' | 'forbidden' | 'not_found' | 'conflict', message: string) {
    super(message);
    this.name = 'MemoryError';
  }
}
