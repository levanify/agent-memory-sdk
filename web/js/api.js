// Every call to the server. The session cookie is HttpOnly, so no token is ever readable here.

export class ApiError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/** app.js sets this to show the sign-in page when a session has ended. */
export const session = { onSignedOut: () => {} };

/** Whose memory everything here is about: an organization's id, or null for what is only the person's. */
export const chosen = { organization: null };

async function call(method, path, { query, body, quiet401 } = {}) {
  const params = new URLSearchParams(
    Object.entries({ ...query, organization: chosen.organization }).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, String(v)]),
  ).toString();
  let response;
  try {
    response = await fetch(`/v1${path}${params ? `?${params}` : ''}`, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError('offline', 'Cannot reach your memory server. Check that it is running, then try again.');
  }
  const data = await response.json().catch(() => null);
  if (response.ok) return data ?? {};
  const code = data?.error?.code ?? (response.status === 401 ? 'unauthorized' : 'server');
  if (code === 'unauthorized' && !quiet401) session.onSignedOut();
  throw new ApiError(code, data?.error?.message ?? `The server answered with an error (${response.status}).`);
}

const id = encodeURIComponent;

export const api = {
  me: () => call('GET', '/me', { quiet401: true }),
  async signOut() {
    const { ok } = await fetch('/access/signout', { method: 'POST' }).catch(() => ({ ok: false }));
    if (!ok) throw new ApiError('offline', 'You are still signed in, because the server could not be reached. Try again.');
  },
  connecting: () => call('GET', '/connecting'),

  facts: (query) => call('GET', '/facts', { query }),
  item: (itemId) => call('GET', `/items/${id(itemId)}`),
  updateFact: (factId, body) => call('PATCH', `/facts/${id(factId)}`, { body }),
  forgetFact: (factId) => call('POST', `/facts/${id(factId)}/archive`),
  eraseFact: (factId, sources) => call('DELETE', `/facts/${id(factId)}`, { query: { sources: sources || undefined } }),

  sessions: (query) => call('GET', '/sessions', { query }),
  async sessionEvents(platform, session) {
    const events = [];
    for (;;) {
      const page = await call('GET', '/sessions/events', { query: { platform, session, limit: 200, offset: events.length } });
      events.push(...page.events);
      if (page.events.length < 200) return { events };
    }
  },
  eraseSession: (platform, sessionId) => call('DELETE', '/sessions', { query: { platform, session: sessionId } }),
  eraseEvent: (eventId) => call('DELETE', `/events/${id(eventId)}`),

  recall: (body) => call('POST', '/recall', { body }),
  brief: (query) => call('GET', '/brief', { query }),

  clients: () => call('GET', '/clients'),
  updateClient: (clientId, body) => call('PATCH', `/clients/${id(clientId)}`, { body }),

  stats: () => call('GET', '/stats'),
  consolidate: () => call('POST', '/consolidate'),
  exportUrl: (format) => `/v1/export?${new URLSearchParams({ format, ...(chosen.organization && { organization: chosen.organization }) })}`,
  putBack: (records) => call('POST', '/import', { body: { platform: 'agent-memory', records } }),
};

/** All facts of one filter, up to `count`, a page at a time. */
export async function factPages(query, count) {
  const facts = [];
  let total = 0;
  do {
    const page = await api.facts({ ...query, limit: Math.min(100, count - facts.length), offset: facts.length });
    facts.push(...page.facts);
    total = page.total;
    if (page.facts.length === 0) break;
  } while (facts.length < Math.min(count, total));
  return { facts, total };
}
