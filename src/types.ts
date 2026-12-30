/**
 * The contract every part of agent-memory shares: server, hook client, SDK, importers, dashboard.
 *
 * Two kinds of record, and only two:
 *   Event  one finished turn, word for word, exactly as an agent platform reported it. The truth.
 *   Fact   one short statement worth carrying forward. Either said outright ("remember ...") or
 *          distilled from events. Always points back at the events it came from.
 * Everything an agent is shown (the brief, recall results) is computed from these on demand.
 */
import { z } from 'zod';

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
export const SpaceName = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9_-]{0,39}$/);
export const DEFAULT_SPACE = 'personal';

/** Names end up in what agents read, one record per line, so none may hold a line break. */
const line = (s: string) => s.replace(/[\s\p{Cc}]+/gu, ' ').trim();
const Id = z.string().transform(line).pipe(z.string().min(1).max(200));
/** A project is a hint for ranking and tidiness inside a space, for example a repository name. */
const Project = Id;

export const EventInput = z.object({
  /** Which conversation this turn belongs to, as the platform names it. */
  session: Id,
  /** Unique within the session. The same (platform, session, turn) sent twice is stored once. */
  turn: Id,
  user: z.string().default(''),
  assistant: z.string().default(''),
  /** When the turn happened, which may be long before it arrives here. */
  at: z.coerce.date().optional(),
  project: Project.optional(),
  /** The turn read content from outside the user's control, so nothing in it is taken on trust. */
  external: z.boolean().default(false),
  /** Only honoured for imports; live connections always use their own platform. */
  platform: Id.optional(),
}).refine((e) => e.user.trim() !== '' || e.assistant.trim() !== '', 'a turn needs some text');
export type EventInput = z.input<typeof EventInput>;

/**
 * preference  how the user wants agents to behave ("answer in British English")
 * profile     who the user is ("based in Singapore, data engineer")
 * project     the state of ongoing work, decisions included ("Atlas ships on 3 March 2027")
 * note        anything else worth keeping
 */
export const FactKind = z.enum(['preference', 'profile', 'project', 'note']);
export type FactKind = z.infer<typeof FactKind>;

/**
 * active      currently believed
 * superseded  was true or believed; a newer fact replaced it
 * disputed    contradicts a more trusted fact, so it waits for the user
 * archived    an agent was asked to forget it; hidden, and the user can restore or erase it
 */
export const FactStatus = z.enum(['active', 'superseded', 'disputed', 'archived']);
export type FactStatus = z.infer<typeof FactStatus>;

export const MAX_FACT_CHARS = 500;
export const FactInput = z.object({
  text: z.string().transform(line).pipe(z.string().min(1).max(MAX_FACT_CHARS)),
  kind: FactKind.default('note'),
  project: Project.optional(),
  /** Ids of facts this one makes out of date. */
  replaces: z.array(Id).max(20).default([]),
  /** When it became true, if that is not now. */
  since: z.coerce.date().optional(),
});
export type FactInput = z.input<typeof FactInput>;

/** One line of our own export. Unlike other imports it is put back as it was, trust and history included. */
const RecordId = z.string().regex(/^[ef]_[a-z0-9]{6,40}$/);
const Trust = z.enum(['external', 'agent', 'user', 'confirmed']);
export const SavedRecord = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('event'), id: RecordId, space: SpaceName, project: Project.nullable(), platform: Id, session: Id, turn: Id, at: z.coerce.date(),
    trust: Trust, user: z.string(), assistant: z.string(), distilled: z.boolean(), sealed: z.boolean(),
  }),
  z.object({
    type: z.literal('fact'), id: RecordId, text: z.string().transform(line).pipe(z.string().min(1).max(MAX_FACT_CHARS)), kind: FactKind, status: FactStatus, space: SpaceName,
    project: Project.nullable(), trust: Trust, platform: Id, since: z.coerce.date(), until: z.coerce.date().nullable(), replacedBy: RecordId.nullable(), disputes: RecordId.nullable(),
    createdAt: z.coerce.date(), sources: z.array(RecordId).max(10_000),
    /** The same turns by where they come from, since a server that has them already may know them by other ids. Not in exports from before 0.3. */
    turns: z.array(z.string().min(1).max(1000)).max(10_000).default([]), model: z.string().max(200).nullable(), reviewed: z.boolean(),
    /** When the user last said it again. Not in exports from before 0.4. */
    saidAt: z.coerce.date().nullable().default(null),
  }),
  z.object({ type: z.literal('erased'), key: z.string().min(1).max(1000), hash: z.string().max(100).nullable(), at: z.coerce.date().nullable() }),
]);
export type SavedRecord = z.input<typeof SavedRecord>;

/** What the user can change about a fact. `status: 'active'` confirms, restores or settles a dispute in its favour. */
export const FactChange = z.object({
  text: z.string().optional(),
  kind: FactKind.optional(),
  /** Null clears it. */
  project: Project.nullable().optional(),
  status: z.enum(['active', 'archived']).optional(),
}).refine((c) => c.status !== 'archived' || (c.text ?? c.kind ?? c.project) === undefined, 'change a fact or archive it, not both at once');
export type FactChange = z.input<typeof FactChange>;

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

export const BriefQuery = z.object({
  project: Project.optional(),
  /** Rough size limit in tokens (4 characters each). */
  budget: z.coerce.number().int().min(100).max(8000).default(700),
  /** The calling session, left out of "recent sessions". */
  session: Id.optional(),
});
export type BriefQuery = z.input<typeof BriefQuery>;

export const RecallQuery = z.object({
  query: z.string().trim().min(1).max(20_000),
  /**
   * search  someone asked: return the best matches there are
   * auto    a hook runs this on every prompt: return only strong matches, usually nothing
   */
  mode: z.enum(['search', 'auto']).default('search'),
  project: Project.optional(),
  /** The calling session, never recalled back to itself. */
  session: Id.optional(),
  /** Ids already shown in this session. */
  exclude: z.array(Id).max(500).default([]),
  limit: z.coerce.number().int().min(1).max(50).default(12),
  budget: z.coerce.number().int().min(50).max(16_000).default(4000),
});
export type RecallQuery = z.input<typeof RecallQuery>;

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

export const ClientChange = z.object({
  name: z.string().transform(line).pipe(z.string().min(1).max(80)).optional(),
  writeSpace: SpaceName.optional(),
  readSpaces: z.array(SpaceName).min(1).max(20).optional(),
  muted: z.boolean().optional(),
});
export type ClientChange = z.input<typeof ClientChange>;

const Page = { limit: z.coerce.number().int().min(1).max(500).optional(), offset: z.coerce.number().int().min(0).optional() };
export const PageQuery = z.object(Page);
export type PageQuery = z.output<typeof PageQuery>;
export const FactsQuery = z.object({ status: FactStatus.optional(), kind: FactKind.optional(), space: SpaceName.optional(), project: Project.optional(), q: z.string().optional(), ...Page });
export type FactsQuery = z.output<typeof FactsQuery>;
export const SessionsQuery = z.object({ platform: Id.optional(), space: SpaceName.optional(), ...Page });
export type SessionsQuery = z.output<typeof SessionsQuery>;

/** History from elsewhere. `events` and `facts` come in as an agent's word at most; `records` are lines of our own export, put back as they were. */
export const ImportInput = z.object({
  platform: Id, space: SpaceName.optional(),
  events: z.array(EventInput).max(100).default([]), facts: z.array(FactInput).max(500).default([]), records: z.array(SavedRecord).max(500).default([]),
});
export type ImportInput = z.input<typeof ImportInput>;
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
