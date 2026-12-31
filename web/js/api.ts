/** Every call to the server. The session cookie is HttpOnly, so no token is ever readable here. */
import type { BriefResult, Client, ClientChange, Connecting, ErasureReceipt, EventRecord, Fact, FactChange, Item, Me, RecallResult, SessionSummary, Stats } from '../../src/types.js';
import { search, type Query } from './logic.js';
import type { Mode } from './model.js';

/** An expected failure, in words for the reader. Its cause is the code. */
export const failure = (code: string, message: string) => new Error(message, { cause: code });

const id = encodeURIComponent;

/** `organization`: whose memory all of it is about, or null for what is only the person's. */
export function apiFor(organization: string | null) {
  /** What comes back is what docs/http-api.md says: the server that sends this page answers. */
  async function call<A>(method: string, path: string, { query = {}, body }: { query?: Query; body?: object } = {}): Promise<A> {
    const response = await fetch(`/v1${path}${search(query, organization)}`, {
      method, credentials: 'same-origin',
      ...(body && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    }).catch(() => { throw failure('offline', 'Cannot reach your memory server. Check that it is running, then try again.'); });
    const data = await response.json().catch(() => null);
    if (response.ok) return data ?? {};
    throw failure(data?.error?.code ?? (response.status === 401 ? 'unauthorized' : 'server'), data?.error?.message ?? `The server answered with an error (${response.status}).`);
  }
  return {
    me: () => call<Me>('GET', '/me'),
    async signOut(): Promise<void> {
      const { ok } = await fetch('/access/signout', { method: 'POST' }).catch(() => ({ ok: false }));
      if (!ok) throw failure('offline', 'You are still signed in, because the server could not be reached. Try again.');
    },
    connecting: () => call<Connecting>('GET', '/connecting'),

    facts: (query: Query) => call<{ facts: Fact[]; total: number }>('GET', '/facts', { query }),
    item: (itemId: string) => call<Item>('GET', `/items/${id(itemId)}`),
    updateFact: (factId: string, body: FactChange) => call<{ fact: Fact }>('PATCH', `/facts/${id(factId)}`, { body }),
    forgetFact: (factId: string) => call<{ fact: Fact }>('POST', `/facts/${id(factId)}/archive`),
    eraseFact: (factId: string, sources: boolean) => call<ErasureReceipt>('DELETE', `/facts/${id(factId)}`, { query: { sources: sources || undefined } }),

    sessions: (query: Query) => call<{ sessions: SessionSummary[]; total: number }>('GET', '/sessions', { query }),
    async sessionEvents(platform: string, session: string): Promise<EventRecord[]> {
      const events: EventRecord[] = [];
      for (;;) {
        const page = await call<{ events: EventRecord[] }>('GET', '/sessions/events', { query: { platform, session, limit: 200, offset: events.length } });
        events.push(...page.events);
        if (page.events.length < 200) return events;
      }
    },
    eraseSession: (platform: string, session: string) => call<ErasureReceipt>('DELETE', '/sessions', { query: { platform, session } }),
    eraseEvent: (eventId: string) => call<ErasureReceipt>('DELETE', `/events/${id(eventId)}`),

    recall: (body: { query: string; mode: Mode; project: string | undefined }) => call<RecallResult>('POST', '/recall', { body }),
    brief: (project: string) => call<BriefResult>('GET', '/brief', { query: { project } }),

    clients: async () => (await call<{ clients: Client[] }>('GET', '/clients')).clients,
    updateClient: (clientId: string, body: ClientChange) => call<{ client: Client }>('PATCH', `/clients/${id(clientId)}`, { body }),

    stats: () => call<Stats>('GET', '/stats'),
    consolidate: () => call<{ events: number; facts: number }>('POST', '/consolidate'),
    putBack: (records: readonly object[]) => call<{ stored: number; facts: number }>('POST', '/import', { body: { platform: 'agent-memory', records } }),
  };
}
export type Api = ReturnType<typeof apiFor>;
