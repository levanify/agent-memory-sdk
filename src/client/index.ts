/**
 * The SDK for people who own their agent loop: a typed client over the HTTP API (docs/http-api.md)
 * and `conversation`, which adds memory to any loop in one call. No runtime dependencies.
 */
import type {
  BriefQuery, BriefResult, Client, ClientChange, Connecting, ErasureReceipt, EventInput, EventRecord, Fact, FactChange, FactInput, FactsQuery,
  ImportInput, ImportResult, IngestResult, Item, Me, PageQuery, RecallQuery, RecallResult, SessionsQuery, SessionSummary, Stats,
} from '../types.js';

export type * from '../types.js';

export interface MemoryClientOptions {
  url: string;
  /** Key of an agent. */
  token?: string | undefined;
  /** What the agent is, such as "codex". It counts the first time the agent comes. */
  platform?: string | undefined;
  /** Instead of a token: the cookie of somebody who signed in, for what only the user may do. See `signIn`. */
  session?: string | undefined;
  /** With a session: the organization whose memory this is about. Without it, the person's own. */
  organization?: string | undefined;
  fetch?: typeof fetch;
  /** Per request. */
  timeoutMs?: number | undefined;
}

/** The server said no. A server that could not be reached throws whatever fetch throws. */
export class MemoryHttpError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
    this.name = 'MemoryHttpError';
  }
}

/** For a server that one person has to themselves: signs in with the owner key and gives a client that acts as them. */
export async function signIn({ ownerKey, ...options }: { ownerKey: string } & Omit<MemoryClientOptions, 'token' | 'platform' | 'session'>): Promise<MemoryClient> {
  const { origin } = new URL(options.url);
  const response = await (options.fetch ?? fetch)(`${origin}/access/signin`, {
    method: 'POST', headers: { origin }, body: new URLSearchParams({ key: ownerKey, return: '/' }), redirect: 'manual', signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
  });
  const session = response.headers.get('set-cookie')?.split(';')[0];
  if (response.status === 303 && session) return new MemoryClient({ ...options, session });
  throw new MemoryHttpError(response.status, 'unauthorized', response.status === 404 ? 'This server takes no owner key, because people sign in to it with Agent Access.' : 'The server did not take that owner key.');
}

type Query = Record<string, string | number | boolean | undefined>;

export class MemoryClient {
  private readonly base: string;
  constructor(private readonly options: MemoryClientOptions) {
    this.base = options.url.replace(/\/+$/, '');
  }

  // What an agent may do, as far as the user allowed it.

  me(): Promise<Me> { return this.json('GET', '/v1/me'); }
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
  listFacts(filter: FactsQuery = {}): Promise<{ facts: Fact[]; total: number }> {
    return this.json('GET', `/v1/facts${search(filter)}`);
  }
  sessions(filter: SessionsQuery = {}): Promise<{ sessions: SessionSummary[]; total: number }> {
    return this.json('GET', `/v1/sessions${search(filter)}`);
  }
  /** Oldest first, 200 at a time unless `limit` says otherwise. */
  async sessionEvents(platform: string, session: string, page: PageQuery = {}): Promise<EventRecord[]> {
    return (await this.json<{ events: EventRecord[] }>('GET', `/v1/sessions/events${search({ platform, session, ...page })}`)).events;
  }

  // What only the user may do, with a session.

  async updateFact(id: string, change: FactChange): Promise<Fact> {
    return (await this.json<{ fact: Fact }>('PATCH', `/v1/facts/${seg(id)}`, change)).fact;
  }
  eraseFact(id: string, options: { sources?: boolean } = {}): Promise<ErasureReceipt> { return this.json('DELETE', `/v1/facts/${seg(id)}${search(options)}`); }
  eraseEvent(id: string): Promise<ErasureReceipt> { return this.json('DELETE', `/v1/events/${seg(id)}`); }
  eraseSession(platform: string, session: string): Promise<ErasureReceipt> { return this.json('DELETE', `/v1/sessions${search({ platform, session })}`); }
  async clients(): Promise<Client[]> { return (await this.json<{ clients: Client[] }>('GET', '/v1/clients')).clients; }
  async updateClient(id: string, change: ClientChange): Promise<Client> {
    return (await this.json<{ client: Client }>('PATCH', `/v1/clients/${seg(id)}`, change)).client;
  }
  /** The address, page and key it takes to connect an agent. */
  connecting(): Promise<Connecting> { return this.json('GET', '/v1/connecting'); }
  stats(): Promise<Stats> { return this.json('GET', '/v1/stats'); }
  consolidate(): Promise<{ events: number; facts: number }> { return this.json('POST', '/v1/consolidate'); }
  async export(format: 'jsonl' | 'markdown' = 'jsonl'): Promise<string> { return (await this.send('GET', `/v1/export${search({ format })}`)).text(); }
  /** The same, for a memory that may not fit in this one. */
  async exportStream(format: 'jsonl' | 'markdown' = 'jsonl'): Promise<ReadableStream<Uint8Array>> { return (await this.send('GET', `/v1/export${search({ format })}`)).body!; }
  import(data: ImportInput): Promise<ImportResult> {
    return this.json('POST', '/v1/import', data);
  }

  private async json<T>(method: string, path: string, body?: unknown): Promise<T> {
    return await (await this.send(method, path, body)).json() as T;
  }

  private async send(method: string, path: string, body?: unknown): Promise<Response> {
    const { token, platform, session, organization } = this.options;
    const url = new URL(this.base + path);
    if (organization) url.searchParams.set('organization', organization);
    const response = await (this.options.fetch ?? fetch)(url.href, {
      method,
      headers: {
        ...(token && { authorization: `Bearer ${token}` }), ...(platform && { 'agent-memory-platform': platform }),
        // A server takes a cookie only from its own pages, and this stands in for one.
        ...(session && { cookie: session, origin: url.origin }), ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(this.options.timeoutMs ?? 10_000),
      // The token must not follow a redirect to somewhere else.
      redirect: 'error',
    });
    if (response.ok) return response;
    const { code, message } = errorIn(await response.json().catch(() => null));
    throw new MemoryHttpError(response.status, code ?? 'http_error', message ?? `The memory server answered ${response.status}.`);
  }
}

/** What a proxy in between answers has none. */
function errorIn(body: unknown): { code?: string | undefined; message?: string | undefined } {
  if (typeof body !== 'object' || body === null || !('error' in body) || typeof body.error !== 'object' || body.error === null) return {};
  const { code, message }: { code?: unknown; message?: unknown } = body.error;
  return { code: typeof code === 'string' ? code : undefined, message: typeof message === 'string' ? message : undefined };
}
const seg = encodeURIComponent;
function search(query: Query): string {
  const pairs = Object.entries(query).filter((p): p is [string, string | number | boolean] => p[1] !== undefined);
  return pairs.length ? `?${new URLSearchParams(pairs.map(([k, v]) => [k, String(v)])).toString()}` : '';
}

export interface ConversationOptions {
  /** Your own id for this conversation. */
  session: string;
  project?: string | undefined;
  /** Memory never breaks the loop: a failure means no context, or a turn not saved, and is reported here. */
  onError?: ((error: unknown) => void) | undefined;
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
