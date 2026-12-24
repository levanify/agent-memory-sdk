/**
 * The SDK for people who own their agent loop: a typed client over the HTTP API (docs/http-api.md)
 * and `conversation`, which adds memory to any loop in one call. No runtime dependencies.
 */
import type {
  BriefQuery, BriefResult, Client, ClientInput, EventInput, EventRecord, Fact, FactInput, FactKind, FactStatus,
  IngestResult, RecallQuery, RecallResult, SessionSummary, Stats, SavedRecord,
} from '../types.js';

export type * from '../types.js';

export interface MemoryClientOptions {
  url: string;
  token: string;
  fetch?: typeof fetch;
  /** Per request. */
  timeoutMs?: number;
}

export type Item =
  | { type: 'fact'; fact: Fact; sources: EventRecord[] }
  | { type: 'event'; event: EventRecord; before: EventRecord[]; after: EventRecord[] };

export interface ErasureReceipt { events: number; facts: number; requeued: number; readBy: string[] }

/** The server said no. A server that could not be reached throws whatever fetch throws. */
export class MemoryHttpError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
    this.name = 'MemoryHttpError';
  }
}

type Query = Record<string, string | number | boolean | undefined>;

export class MemoryClient {
  private readonly base: string;
  constructor(private readonly options: MemoryClientOptions) {
    this.base = options.url.replace(/\/+$/, '');
  }

  // What any connection may do.

  /** Store finished turns. Sending a turn again with the same session and turn id is safe. */
  ingest(events: EventInput | EventInput[]): Promise<IngestResult> {
    return this.json('POST', '/v1/events', { events: Array.isArray(events) ? events : [events] });
  }
  /** What an agent should know when a conversation starts. */
  brief(query: BriefQuery = {}): Promise<BriefResult> { return this.json('GET', `/v1/brief${search(query as Query)}`); }
  recall(query: RecallQuery | string): Promise<RecallResult> {
    return this.json('POST', '/v1/recall', typeof query === 'string' ? { query } : query);
  }
  /** One record in full, by an id from brief or recall. */
  get(id: string): Promise<Item> { return this.json('GET', `/v1/items/${seg(id)}`); }
  async remember(fact: FactInput | string): Promise<Fact> {
    return (await this.json<{ fact: Fact }>('POST', '/v1/facts', typeof fact === 'string' ? { text: fact } : fact)).fact;
  }
  /** Hide a fact from every agent. The user can restore it. */
  async archive(id: string): Promise<Fact> { return (await this.json<{ fact: Fact }>('POST', `/v1/facts/${seg(id)}/archive`)).fact; }
  listFacts(filter: { status?: FactStatus; kind?: FactKind; space?: string; project?: string; q?: string; limit?: number; offset?: number } = {}): Promise<{ facts: Fact[]; total: number }> {
    return this.json('GET', `/v1/facts${search(filter)}`);
  }
  sessions(filter: { platform?: string; space?: string; limit?: number; offset?: number } = {}): Promise<{ sessions: SessionSummary[]; total: number }> {
    return this.json('GET', `/v1/sessions${search(filter)}`);
  }
  /** Oldest first, 200 at a time unless `limit` says otherwise. */
  async sessionEvents(platform: string, session: string, page: { limit?: number; offset?: number } = {}): Promise<EventRecord[]> {
    return (await this.json<{ events: EventRecord[] }>('GET', `/v1/sessions/events${search({ platform, session, ...page })}`)).events;
  }

  // What only the user may do, with an owner token.

  async updateFact(id: string, change: { text?: string; kind?: FactKind; project?: string | null; status?: 'active' | 'archived' }): Promise<Fact> {
    return (await this.json<{ fact: Fact }>('PATCH', `/v1/facts/${seg(id)}`, change)).fact;
  }
  eraseFact(id: string, options: { sources?: boolean } = {}): Promise<ErasureReceipt> { return this.json('DELETE', `/v1/facts/${seg(id)}${search(options)}`); }
  eraseEvent(id: string): Promise<ErasureReceipt> { return this.json('DELETE', `/v1/events/${seg(id)}`); }
  eraseSession(platform: string, session: string): Promise<ErasureReceipt> { return this.json('DELETE', `/v1/sessions${search({ platform, session })}`); }
  async clients(): Promise<Client[]> { return (await this.json<{ clients: Client[] }>('GET', '/v1/clients')).clients; }
  /** The token is shown this once. */
  createClient(input: ClientInput): Promise<{ client: Client; token: string }> { return this.json('POST', '/v1/clients', input); }
  async updateClient(id: string, change: { name?: string; writeSpace?: string; readSpaces?: string[]; muted?: boolean }): Promise<Client> {
    return (await this.json<{ client: Client }>('PATCH', `/v1/clients/${seg(id)}`, change)).client;
  }
  async revokeClient(id: string): Promise<Client> { return (await this.json<{ client: Client }>('DELETE', `/v1/clients/${seg(id)}`)).client; }
  stats(): Promise<Stats> { return this.json('GET', '/v1/stats'); }
  consolidate(): Promise<{ events: number; facts: number }> { return this.json('POST', '/v1/consolidate'); }
  async export(format: 'jsonl' | 'markdown' = 'jsonl'): Promise<string> { return (await this.send('GET', `/v1/export${search({ format })}`)).text(); }
  import(data: { platform: string; space?: string; events?: EventInput[]; facts?: FactInput[]; records?: SavedRecord[] }): Promise<IngestResult & { facts: number }> {
    return this.json('POST', '/v1/import', data);
  }

  private async json<T>(method: string, path: string, body?: unknown): Promise<T> {
    return await (await this.send(method, path, body)).json() as T;
  }

  private async send(method: string, path: string, body?: unknown): Promise<Response> {
    const response = await (this.options.fetch ?? fetch)(this.base + path, {
      method,
      headers: { authorization: `Bearer ${this.options.token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(this.options.timeoutMs ?? 10_000),
      // The token must not follow a redirect to somewhere else.
      redirect: 'error',
    });
    if (response.ok) return response;
    const error = (await response.json().catch(() => null) as { error?: { code?: string; message?: string } } | null)?.error;
    throw new MemoryHttpError(response.status, error?.code ?? 'http_error', error?.message ?? `The memory server answered ${response.status}.`);
  }
}

const seg = encodeURIComponent;
function search(query: Query): string {
  const pairs = Object.entries(query).filter((p): p is [string, string | number | boolean] => p[1] !== undefined);
  return pairs.length ? `?${new URLSearchParams(pairs.map(([k, v]) => [k, String(v)])).toString()}` : '';
}

export interface ConversationOptions {
  /** Your own id for this conversation. */
  session: string;
  project?: string;
  /** Memory never breaks the loop: a failure means no context, or a turn not saved, and is reported here. */
  onError?: (error: unknown) => void;
}

/**
 * Memory for one conversation in a loop you own:
 *
 *   const chat = conversation(client, { session: 'abc' });
 *   const answer = await chat.turn(prompt, (context) => callModel(`${context}\n\n${prompt}`));
 *
 * That is the brief before the first call, a recall before each call, and the turn saved after it.
 * For a loop that does not fit in one callback, call `context` and `save` yourself.
 */
export function conversation(memory: MemoryClient, { session, project, onError }: ConversationOptions) {
  const shown = new Set<string>();
  let briefed = false;
  const quietly = async <T>(work: Promise<T>): Promise<T | undefined> => {
    try { return await work; } catch (error) { onError?.(error); return undefined; }
  };

  /** Text to put in front of the model for this prompt. Often empty after the first turn. */
  async function context(user: string): Promise<string> {
    const parts: string[] = [];
    if (!briefed) {
      const brief = await quietly(memory.brief({ session, project }));
      if (brief) {
        briefed = true;
        parts.push(brief.text);
        for (const id of brief.ids) shown.add(id);
      }
    }
    if (user.trim()) {
      const found = await quietly(memory.recall({ query: user.slice(0, 20_000), mode: 'auto', session, project, exclude: [...shown].slice(-500) }));
      if (found) {
        parts.push(found.text);
        for (const item of found.items) shown.add(item.id);
      }
    }
    return parts.filter(Boolean).join('\n\n');
  }

  /** Set `external` when the turn read web pages, mail or other content the user did not write. */
  async function save(turn: { user: string; assistant: string; turn?: string; external?: boolean }): Promise<void> {
    await quietly(memory.ingest({ session, project, at: new Date(), ...turn, turn: turn.turn ?? crypto.randomUUID() }));
  }

  async function turn(user: string, run: (context: string) => Promise<string>): Promise<string> {
    const assistant = await run(await context(user));
    await save({ user, assistant });
    return assistant;
  }

  return { context, save, turn };
}
