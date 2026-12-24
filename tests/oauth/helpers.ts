import { createHash, randomBytes } from 'node:crypto';
import type { Hono } from 'hono';
import type { FetchedJson } from '../../src/server/oauth/fetch-public.js';
import { createOAuth, type OAuthApp, type OAuthOptions, type OAuthStore } from '../../src/server/oauth.js';

export const ORIGIN = 'https://memory.example.com';
export const OWNER_KEY = 'am_owner_test';
export const CALLBACK = 'https://claude.ai/api/mcp/auth_callback';

/** Keeps the promises OAuthStore asks for, in plain maps. */
export class MemoryStore implements OAuthStore {
  apps = new Map<string, OAuthApp>();
  grants = new Map<string, { data: string; expiresAt: Date }>();
  connections = new Map<string, { userId: string; name: string; platform: string; writeSpace: string; readSpaces: string[] }>();
  tokens = new Map<string, { kind: 'access' | 'refresh'; connectionId: string; appId: string; resource: string; used: boolean }>();
  identities: { issuer: string; subject: string; email?: string; name?: string }[] = [];
  knownSpaces = ['personal', 'work'];
  private n = 0;

  async userByOwnerKey(key: string) { return key === OWNER_KEY ? { userId: 'u1', name: 'Ada' } : null; }
  async userByIdentity(id: MemoryStore['identities'][number]) { this.identities.push(id); return { userId: `u-${id.subject}`, name: id.name ?? 'Someone' }; }
  async saveApp(app: OAuthApp) { this.apps.set(app.clientId, app); }
  async getApp(id: string) { return this.apps.get(id) ?? null; }
  async putGrant(hash: string, data: unknown, expiresAt: Date) { this.grants.set(hash, { data: JSON.stringify(data), expiresAt }); }
  async takeGrant(hash: string) {
    const g = this.grants.get(hash);
    this.grants.delete(hash);
    return g && g.expiresAt > new Date() ? JSON.parse(g.data) as unknown : null;
  }
  async createConnection(c: { userId: string; name: string; platform: string; writeSpace: string; readSpaces: string[] }) {
    const clientId = `c${++this.n}`;
    this.connections.set(clientId, c);
    return { clientId };
  }
  async revokeConnection(id: string) { for (const [t, v] of this.tokens) if (v.connectionId === id) this.tokens.delete(t); }
  async issueTokens(c: { connectionId: string; appId: string; resource: string }) {
    const accessToken = `access-${++this.n}`;
    const refreshToken = `refresh-${++this.n}`;
    this.tokens.set(accessToken, { kind: 'access', used: false, ...c });
    this.tokens.set(refreshToken, { kind: 'refresh', used: false, ...c });
    return { accessToken, refreshToken, expiresIn: 3600 };
  }
  async rotate(token: string, appId: string) {
    const t = this.tokens.get(token);
    if (!t || t.kind !== 'refresh' || t.appId !== appId) return null;
    if (t.used) { await this.revokeConnection(t.connectionId); return null; }
    t.used = true;
    return this.issueTokens(t);
  }
  async revoke(token: string, appId: string) {
    const t = this.tokens.get(token);
    if (t?.appId === appId) await this.revokeConnection(t.connectionId);
  }
  async spaces() { return this.knownSpaces; }
}

export function setup(options: Partial<OAuthOptions> = {}, fetchDocument?: (url: URL) => Promise<FetchedJson>) {
  const store = new MemoryStore();
  const app = createOAuth({ origin: ORIGIN, store, ...options }, fetchDocument);
  return { store, app, browser: new Browser(app) };
}

/** Just enough browser: cookies, forms, and an Origin header on POST. */
export class Browser {
  cookies = new Map<string, string>();
  constructor(private readonly app: Hono, private readonly origin = ORIGIN) {}

  async get(url: string): Promise<Page> { return this.send(url, {}); }
  async post(path: string, form: Record<string, string | string[]>, headers: Record<string, string> = { origin: this.origin }): Promise<Page> {
    const body = new URLSearchParams();
    for (const [k, v] of Object.entries(form)) for (const one of [v].flat()) body.append(k, one);
    return this.send(path, { method: 'POST', body, headers });
  }
  private async send(url: string, init: RequestInit & { headers?: Record<string, string> }): Promise<Page> {
    const cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    const res = await this.app.request(url, { ...init, headers: { ...init.headers, ...(cookie && { cookie }) } });
    for (const line of res.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)!;
      this.cookies.set(name!, value!);
    }
    return { status: res.status, headers: res.headers, html: await res.text(), location: res.headers.get('location') };
  }
}
export interface Page { status: number; headers: Headers; html: string; location: string | null }
export const ticketOf = (page: Page): string => /name="ticket" value="([^"]+)"/.exec(page.html)?.[1] ?? '';

export function pkce() {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

export async function register(app: Hono, body: Record<string, unknown> = {}) {
  const res = await app.request('/register', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: 'Claude', redirect_uris: [CALLBACK], token_endpoint_auth_method: 'none', ...body }),
  });
  return { status: res.status, body: await res.json() as Record<string, any> };
}

export function authorizeUrl(clientId: string, challenge: string, more: Record<string, string | undefined> = {}): string {
  const all = {
    response_type: 'code', client_id: clientId, redirect_uri: CALLBACK, code_challenge: challenge, code_challenge_method: 'S256',
    resource: `${ORIGIN}/mcp`, state: 's t&a=te', ...more,
  };
  return `/authorize?${new URLSearchParams(Object.entries(all).filter((e): e is [string, string] => e[1] !== undefined))}`;
}

/** Sign in with the owner key and approve. Returns the address the app is sent back to. */
export async function approve(browser: Browser, url: string, choice: Record<string, string | string[]> = { write: 'personal' }, key = OWNER_KEY): Promise<URL> {
  const signIn = await browser.get(url);
  const consent = await browser.post('/authorize/sign-in', { ticket: ticketOf(signIn), key });
  const done = await browser.post('/authorize/consent', { ticket: ticketOf(consent), action: 'allow', ...choice });
  return new URL(done.location ?? `error:${done.status} ${done.html}`);
}

export async function token(app: Hono, form: Record<string, string>, headers: Record<string, string> = {}, path = '/token') {
  const res = await app.request(path, { method: 'POST', body: new URLSearchParams(form), headers });
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: (text ? JSON.parse(text) : null) as Record<string, any> };
}

/** From registration to a code that is ready to exchange. */
export async function codeFor(app: Hono, browser: Browser, registration: Record<string, unknown> = {}) {
  const { body: client } = await register(app, registration);
  const { verifier, challenge } = pkce();
  const back = await approve(browser, authorizeUrl(client.client_id, challenge));
  return { client, form: { grant_type: 'authorization_code', client_id: client.client_id as string, code: back.searchParams.get('code')!, code_verifier: verifier, redirect_uri: CALLBACK } };
}
