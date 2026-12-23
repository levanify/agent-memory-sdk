import { auth, type OAuthClientProvider } from '@modelcontextprotocol/client';
import { describe, expect, it, vi } from 'vitest';
import { FetchError } from '../../src/server/oauth/fetch-public.js';
import { bearerChallenge, createOAuth } from '../../src/server/oauth.js';
import { approve, authorizeUrl, Browser, CALLBACK, codeFor, MemoryStore, ORIGIN, OWNER_KEY, pkce, register, setup, ticketOf, token } from './helpers.js';

const RESOURCE = `${ORIGIN}/mcp`;

/** The official MCP client, talking to the app as if over the network. */
async function connectWithSdk(o: ReturnType<typeof setup>, client: Partial<OAuthClientProvider>, redirectUrl: string) {
  const saved: Record<string, any> = {};
  const provider: OAuthClientProvider = {
    redirectUrl,
    clientMetadata: { client_name: 'Claude', redirect_uris: [redirectUrl] },
    state: () => 'xyz',
    clientInformation: () => saved.client,
    saveClientInformation: (i) => { saved.client = i; },
    tokens: () => saved.tokens,
    saveTokens: (t) => { saved.tokens = t; },
    redirectToAuthorization: (url) => { saved.url = url; },
    saveCodeVerifier: (v) => { saved.verifier = v; },
    codeVerifier: () => saved.verifier,
    ...client,
  };
  const fetchFn = async (url: string | URL, init?: RequestInit) => o.app.request(String(url), init);
  const go = (more = {}) => auth(provider, { serverUrl: RESOURCE, fetchFn, ...more });
  expect(await go()).toBe('REDIRECT');
  const back = await approve(o.browser, saved.url.href, { write: 'work', read: ['personal'] });
  expect(await go({ authorizationCode: back.searchParams.get('code')!, iss: back.searchParams.get('iss')! })).toBe('AUTHORIZED');
  return { saved, go, back };
}

describe('the MCP SDK client connects', () => {
  it('by registering itself, and can refresh', async () => {
    const o = setup();
    const { saved, go, back } = await connectWithSdk(o, {}, CALLBACK);
    expect(back.searchParams.get('state')).toBe('xyz');
    expect(o.store.apps.size).toBe(1);
    expect([...o.store.connections.values()]).toEqual([
      { userId: 'u1', name: 'Claude', platform: 'claude', writeSpace: 'work', readSpaces: ['work', 'personal'] }]);
    expect(o.store.tokens.get(saved.tokens.access_token)?.resource).toBe(RESOURCE);

    const first = saved.tokens.access_token;
    expect(await go()).toBe('AUTHORIZED');
    expect(saved.tokens.access_token).not.toBe(first);
  });

  it('by metadata document, on any local port, without being registered', async () => {
    const id = 'https://claude.ai/oauth/claude-code-client-metadata';
    const fetched = vi.fn(async () => ({
      cacheControl: 'public, max-age=300',
      body: { client_id: id, client_name: 'Claude Code', redirect_uris: ['http://localhost/callback', 'http://127.0.0.1/callback'], token_endpoint_auth_method: 'none' },
    }));
    const o = setup({}, fetched);
    const { saved } = await connectWithSdk(o, { clientMetadataUrl: id }, 'http://localhost:3118/callback');
    expect(saved.client.client_id).toBe(id);
    expect(o.store.apps.size).toBe(0);
    expect([...o.store.connections.values()][0]).toMatchObject({ name: 'Claude Code', platform: 'claude-code' });
    await o.browser.get(authorizeUrl(id, pkce().challenge, { redirect_uri: 'http://127.0.0.1:9/callback' }));
    expect(fetched).toHaveBeenCalledTimes(1);
  });
});

describe('discovery', () => {
  it('answers at every path clients try, for any site', async () => {
    const { app } = setup();
    for (const path of ['oauth-protected-resource', 'oauth-protected-resource/mcp']) {
      const res = await app.request(`/.well-known/${path}`, { headers: { origin: 'https://inspector.example' } });
      expect(res.headers.get('access-control-allow-origin')).toBe('*');
      expect(await res.json()).toMatchObject({ resource: RESOURCE, authorization_servers: [ORIGIN], scopes_supported: ['memory'] });
    }
    for (const path of ['oauth-authorization-server', 'openid-configuration', 'oauth-authorization-server/mcp']) {
      expect(await (await app.request(`/.well-known/${path}`)).json()).toMatchObject({
        issuer: ORIGIN, authorization_endpoint: `${ORIGIN}/authorize`, registration_endpoint: `${ORIGIN}/register`,
        code_challenge_methods_supported: ['S256'], client_id_metadata_document_supported: true,
        authorization_response_iss_parameter_supported: true, token_endpoint_auth_methods_supported: expect.arrayContaining(['none']),
      });
    }
    const preflight = await app.request('/token', { method: 'OPTIONS', headers: { origin: 'https://a.example', 'access-control-request-method': 'POST', 'access-control-request-headers': 'mcp-protocol-version' } });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-headers')).toBe('mcp-protocol-version');
  });

  it('does not open the pages to other sites, nor touch routes beside it', async () => {
    const { app } = setup();
    expect((await app.request('/authorize')).headers.get('access-control-allow-origin')).toBeNull();
    expect((await app.request('/v1/facts')).headers.get('access-control-allow-origin')).toBeNull();
  });

  it('challenges with the metadata address, and an error only for a refused token', () => {
    const metadata = `resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/mcp"`;
    expect(bearerChallenge(ORIGIN)).toBe(`Bearer ${metadata}, scope="memory"`);
    expect(bearerChallenge(ORIGIN, 'The token "x" expired')).toBe(
      `Bearer error="invalid_token", error_description="The token \\"x\\" expired", scope="memory", ${metadata}`);
  });

  it('refuses a plain http origin that is not this machine', () => {
    const store = new MemoryStore();
    expect(() => createOAuth({ origin: 'http://memory.example.com', store })).toThrow(/HTTPS/);
    expect(() => createOAuth({ origin: 'http://localhost:8787', store })).not.toThrow();
  });
});

describe('registration', () => {
  it('keeps the allowed addresses of a mixed list, as Cursor and Grok Bot send', async () => {
    const { app } = setup();
    const web = 'https://www.cursor.com/agents/mcp/oauth/callback';
    const { status, body } = await register(app, { redirect_uris: ['cursor://anysphere.cursor-mcp/oauth/callback', web, 'http://localhost:8787/callback'] });
    expect(status).toBe(201);
    expect(body.redirect_uris).toEqual([web, 'http://localhost:8787/callback']);
    expect(body.client_secret).toBeUndefined();
  });

  it.each([
    'javascript:alert(1)', 'http://evil.example/cb', 'https://a.example/cb#x', 'https://user@a.example/cb', 'https://a.example\\@b.example/', 'https://a.example/\r\nx', 'nonsense',
  ])('refuses %j as the only address', async (uri) => {
    expect(await register(setup().app, { redirect_uris: [uri] })).toMatchObject({ status: 400, body: { error: 'invalid_redirect_uri' } });
  });

  it('refuses what it cannot serve', async () => {
    const { app } = setup();
    expect((await register(app, { token_endpoint_auth_method: 'private_key_jwt' })).body.error).toBe('invalid_client_metadata');
    expect((await register(app, { grant_types: ['client_credentials'] })).body.error).toBe('invalid_client_metadata');
    expect((await app.request('/register', { method: 'POST', body: 'x' })).status).toBe(400);
  });

  it('is rate limited', async () => {
    const { app } = setup();
    for (let i = 0; i < 100; i++) await register(app);
    expect(await register(app)).toMatchObject({ status: 429, body: { error: 'too_many_requests' } });
  });

  it.each(['client_secret_post', 'client_secret_basic'])('gives a confidential app a secret and holds it to it (%s)', async (method) => {
    const { app, browser, store } = setup();
    const { client, form } = await codeFor(app, browser, { token_endpoint_auth_method: method });
    expect(JSON.stringify([...store.apps.values()])).not.toContain(client.client_secret);
    expect(await token(app, form)).toMatchObject({ status: 401, body: { error: 'invalid_client' } });
    const basic = (secret: string) => ({ authorization: `Basic ${Buffer.from(`${client.client_id}:${secret}`).toString('base64')}` });
    const wrong = await token(app, form, basic('nope'));
    expect(wrong.status).toBe(401);
    expect(wrong.headers.get('www-authenticate')).toMatch(/^Basic/);
    const right = method === 'client_secret_post'
      ? await token(app, { ...form, client_secret: client.client_secret })
      : await token(app, form, basic(client.client_secret));
    expect(right.status).toBe(200);
  });
});

describe('the authorization request', () => {
  it.each([
    ['another address', { redirect_uri: 'https://evil.example/cb' }],
    ['a longer path', { redirect_uri: `${CALLBACK}/x` }],
    ['an added query', { redirect_uri: `${CALLBACK}?x=1` }],
    ['another port', { redirect_uri: 'https://claude.ai:8443/api/mcp/auth_callback' }],
    ['an unknown app', { client_id: 'nobody' }],
  ])('never leads to %s', async (_, change) => {
    const { app, browser } = setup();
    const { body } = await register(app);
    const page = await browser.get(authorizeUrl(body.client_id, pkce().challenge, change));
    expect(page).toMatchObject({ status: 400, location: null });
    expect(page.html).not.toContain('href=');
  });

  it.each([
    ['no PKCE', { code_challenge: undefined, code_challenge_method: undefined }, 'invalid_request'],
    ['plain PKCE', { code_challenge_method: 'plain' }, 'invalid_request'],
    ['PKCE without a method', { code_challenge_method: undefined }, 'invalid_request'],
    ['the implicit flow', { response_type: 'token' }, 'unsupported_response_type'],
    ['another resource', { resource: 'https://other.example/mcp' }, 'invalid_target'],
    ['only the origin as resource', { resource: ORIGIN }, 'invalid_target'],
  ])('reports %s to the app, through a link the person chooses to follow', async (_, change, error) => {
    const { app, browser } = setup();
    const { body } = await register(app);
    const page = await browser.get(authorizeUrl(body.client_id, pkce().challenge, change));
    expect(page).toMatchObject({ status: 400, location: null });
    const back = new URL(/href="([^"]+)"/.exec(page.html)![1]!.replaceAll('&amp;', '&'));
    expect(back.origin + back.pathname).toBe(CALLBACK);
    expect(Object.fromEntries(back.searchParams)).toMatchObject({ error, state: 's t&a=te', iss: ORIGIN });
  });

  it('refuses a repeated parameter', async () => {
    const { app, browser } = setup();
    const { body } = await register(app);
    const page = await browser.get(`${authorizeUrl(body.client_id, pkce().challenge)}&redirect_uri=https://evil.example`);
    expect(page).toMatchObject({ status: 400, location: null });
    expect(page.headers.get('content-type')).toMatch(/html/);
  });

  it('accepts the resource in another case, with a slash, or left out by an older client', async () => {
    const { app, browser } = setup();
    const { body } = await register(app);
    for (const resource of ['HTTPS://Memory.Example.com/mcp', `${RESOURCE}/`, undefined]) {
      expect((await browser.get(authorizeUrl(body.client_id, pkce().challenge, { resource }))).status).toBe(200);
    }
  });
});

describe('the pages', () => {
  async function toConsent(o = setup(), registration = {}, more = {}) {
    const { body } = await register(o.app, registration);
    const signIn = await o.browser.get(authorizeUrl(body.client_id, pkce().challenge, more));
    const consent = await o.browser.post('/authorize/sign-in', { ticket: ticketOf(signIn), key: OWNER_KEY });
    return { ...o, signIn, consent };
  }

  it('name the app and where it returns to, with safe headers and cookie', async () => {
    const { signIn, consent, app } = await toConsent();
    expect(consent.html).toContain('Let Claude use your memory?');
    expect(consent.html).toContain('<strong>claude.ai</strong>');
    expect(consent.html).toMatch(/value="personal" checked/);
    expect(consent.html).not.toMatch(/type="checkbox"[^>]*checked/);
    for (const page of [signIn, consent]) {
      const csp = page.headers.get('content-security-policy')!;
      expect(csp).toContain("default-src 'none'");
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).toContain(/<style nonce="([^"]+)"/.exec(page.html)![1]);
      expect(page.headers.get('cache-control')).toBe('no-store');
      expect(page.html).not.toMatch(/<script| style="/);
      // Without it, a `no-referrer` header added by the server around us makes browsers send `Origin: null`, and every form fails.
      expect(page.html).toContain('<meta name="referrer" content="same-origin">');
    }
    // Google's relay for Gemini redirects again, and Chrome holds that hop to form-action too.
    expect(consent.headers.get('content-security-policy')).toContain("form-action 'self' https:;");
    const { body } = await register(app);
    const res = await app.request(authorizeUrl(body.client_id, pkce().challenge));
    expect(res.headers.get('set-cookie')).toMatch(/^__Host-\w+=[\w-]{43}; Path=\/; HttpOnly; Secure; SameSite=Lax$/);
  });

  it('escape a hostile name, state and space', async () => {
    const o = setup();
    o.store.knownSpaces = ['personal', '"><b>x'];
    const evil = '<script>alert(1)</script>" onload="x\u202e\n';
    const { signIn, consent } = await toConsent(o, { client_name: evil }, { state: '"><script>alert(2)</script>' });
    for (const page of [signIn, consent]) {
      expect(page.html).not.toMatch(/<script|<b>|\u202e/);
      expect(page.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;&quot; onload=&quot;x');
    }
  });

  it('warn when the app is a program on this computer', async () => {
    const local = { redirect_uris: ['http://localhost:1/callback'] };
    const { consent } = await toConsent(setup(), local, { redirect_uri: 'http://localhost:4321/callback' });
    expect(consent.html).toContain('runs on your own computer');
    expect(consent.html).toContain('<strong>localhost:4321</strong>');
    expect(consent.headers.get('content-security-policy')).toContain("form-action 'self' https: http:;");
  });

  it('let the person try again after a wrong key, then stop a guesser', async () => {
    const { app, browser } = setup();
    const { body } = await register(app);
    let page = await browser.get(authorizeUrl(body.client_id, pkce().challenge));
    page = await browser.post('/authorize/sign-in', { ticket: ticketOf(page), key: 'wrong' });
    expect(page.html).toContain('That key is not right');
    expect((await browser.post('/authorize/sign-in', { ticket: ticketOf(page), key: OWNER_KEY })).html).toContain('use your memory?');
    for (let i = 0; i < 18; i++) await browser.post('/authorize/sign-in', { ticket: 'x', key: 'wrong' });
    expect((await browser.post('/authorize/sign-in', { ticket: 'x', key: OWNER_KEY })).status).toBe(429);
  });

  it('go back with access_denied when the person cancels', async () => {
    const { browser, consent, store } = await toConsent();
    const back = new URL((await browser.post('/authorize/consent', { ticket: ticketOf(consent), action: 'cancel' })).location!);
    expect(Object.fromEntries(back.searchParams)).toMatchObject({ error: 'access_denied', state: 's t&a=te', iss: ORIGIN });
    expect(store.connections.size).toBe(0);
  });

  it('take a new space, ask again for a bad name, and ignore spaces that are not the person’s', async () => {
    const o = setup();
    const { body: client } = await register(o.app);
    const { verifier, challenge } = pkce();
    const signIn = await o.browser.get(authorizeUrl(client.client_id, challenge));
    let page = await o.browser.post('/authorize/sign-in', { ticket: ticketOf(signIn), key: OWNER_KEY });
    page = await o.browser.post('/authorize/consent', { ticket: ticketOf(page), action: 'allow', write: ':new', new_space: '???', read: 'work' });
    expect(page.status).toBe(400);
    expect(page.html).toMatch(/name="read" value="work" checked/);
    page = await o.browser.post('/authorize/consent', { ticket: ticketOf(page), action: 'allow', write: 'someone-elses' });
    expect(page.status).toBe(400);
    page = await o.browser.post('/authorize/consent', { ticket: ticketOf(page), action: 'allow', write: ':new', new_space: 'Side Project', read: ['personal', 'someone-elses'] });
    const code = new URL(page.location!).searchParams.get('code')!;
    await token(o.app, { grant_type: 'authorization_code', client_id: client.client_id, code, code_verifier: verifier });
    expect([...o.store.connections.values()][0]).toMatchObject({ writeSpace: 'side-project', readSpaces: ['side-project', 'personal'] });
  });
});

describe('cross-site request forgery', () => {
  async function pages() {
    const o = setup();
    const { body } = await register(o.app);
    const signIn = await o.browser.get(authorizeUrl(body.client_id, pkce().challenge));
    return { ...o, signIn, consent: await o.browser.post('/authorize/sign-in', { ticket: ticketOf(signIn), key: OWNER_KEY }) };
  }

  it('fails from another site, even with the ticket', async () => {
    const { browser, consent } = await pages();
    const form = { ticket: ticketOf(consent), action: 'allow', write: 'personal' };
    for (const origin of ['https://evil.example', 'null']) {
      expect(await browser.post('/authorize/consent', form, { origin })).toMatchObject({ status: 403, location: null });
    }
  });

  it('fails without a ticket, in another browser, and the second time', async () => {
    const { app, browser, consent, signIn } = await pages();
    const form = { action: 'allow', write: 'personal' };
    expect((await browser.post('/authorize/consent', form)).status).toBe(400);
    expect((await browser.post('/authorize/sign-in', { ticket: ticketOf(signIn), key: OWNER_KEY })).status).toBe(400);
    // A ticket from one step is no good at another.
    expect((await browser.post('/authorize/sign-in', { ticket: ticketOf(consent), key: OWNER_KEY })).status).toBe(400);
    const other = new Browser(app);
    await other.get(authorizeUrl((await register(app)).body.client_id, pkce().challenge));
    expect(await other.post('/authorize/consent', { ...form, ticket: ticketOf(consent) })).toMatchObject({ status: 400, location: null });
  });
});

describe('tokens', () => {
  it('come once per code, and using it twice ends them', async () => {
    const { app, browser, store } = setup();
    const { client, form } = await codeFor(app, browser);
    const first = await token(app, form);
    expect(first).toMatchObject({ status: 200, body: { token_type: 'Bearer', expires_in: 3600, scope: 'memory' } });
    expect(first.headers.get('cache-control')).toBe('no-store');
    expect(store.tokens.size).toBe(2);
    expect(await token(app, form)).toMatchObject({ status: 400, body: { error: 'invalid_grant' } });
    expect(store.tokens.size).toBe(0);
    expect((await token(app, { grant_type: 'refresh_token', client_id: client.client_id, refresh_token: first.body.refresh_token })).body.error).toBe('invalid_grant');
  });

  it.each([
    ['a wrong verifier', { code_verifier: 'x'.repeat(43) }, 'invalid_grant'],
    ['no verifier', { code_verifier: '' }, 'invalid_request'],
    ['another redirect address', { redirect_uri: 'https://evil.example' }, 'invalid_grant'],
    ['another resource', { resource: 'https://other.example/mcp' }, 'invalid_target'],
    ['another grant type', { grant_type: 'password' }, 'unsupported_grant_type'],
    ['an unknown app', { client_id: 'nobody' }, 'invalid_client'],
    ['a different app', { client_id: 'https://other.example/client.json' }, 'invalid_grant'],
    ['a secret for an app that has none', { client_secret: 'x' }, 'invalid_client'],
  ])('are refused for %s', async (_, change, error) => {
    const { app, browser, store } = setup();
    const { form } = await codeFor(app, browser);
    const res = await token(app, { ...form, ...change });
    expect(res.body.error).toBe(error);
    expect(res.status).toBe(error === 'invalid_client' ? 401 : 400);
    expect(store.connections.size).toBe(0);
  });

  it('are refused for an expired code and a body that is not a form', async () => {
    const { app, browser, store } = setup();
    const { form } = await codeFor(app, browser);
    for (const g of store.grants.values()) g.expiresAt = new Date(0);
    expect((await token(app, form)).body.error).toBe('invalid_grant');
    const json = await app.request('/token', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    expect([json.status, await json.json()]).toMatchObject([400, { error: 'invalid_request' }]);
    expect(json.headers.get('access-control-allow-origin')).toBe('*');
  });

  it('rotate on refresh, and reusing an old one ends the connection', async () => {
    const { app, browser, store } = setup();
    const { client, form } = await codeFor(app, browser);
    const first = (await token(app, form)).body;
    const refresh = (t: string) => token(app, { grant_type: 'refresh_token', client_id: client.client_id, refresh_token: t, resource: RESOURCE });
    const second = await refresh(first.refresh_token);
    expect(second.status).toBe(200);
    expect(second.body.refresh_token).not.toBe(first.refresh_token);
    expect(await refresh(first.refresh_token)).toMatchObject({ status: 400, body: { error: 'invalid_grant' } });
    expect((await refresh(second.body.refresh_token)).body.error).toBe('invalid_grant');
    expect(store.tokens.size).toBe(0);
  });

  it('can be revoked by their own app only, with the same answer either way', async () => {
    const { app, browser, store } = setup();
    const { client, form } = await codeFor(app, browser);
    const { access_token } = (await token(app, form)).body;
    const other = (await register(app)).body.client_id;
    expect((await token(app, { client_id: other, token: access_token }, {}, '/revoke')).status).toBe(200);
    expect(store.tokens.size).toBe(2);
    expect((await token(app, { client_id: client.client_id, token: access_token }, {}, '/revoke')).status).toBe(200);
    expect(store.tokens.size).toBe(0);
  });
});

describe('metadata documents', () => {
  const id = 'https://app.example.com/client.json';
  const good = { client_id: id, client_name: 'Example', redirect_uris: [CALLBACK] };
  const start = async (body: unknown, clientId = id) => {
    const o = setup({}, async () => ({ body, cacheControl: '' }));
    return o.browser.get(authorizeUrl(clientId, pkce().challenge));
  };

  it('show who published them', async () => {
    const o = setup({}, async () => ({ body: good, cacheControl: '' }));
    const signIn = await o.browser.get(authorizeUrl(id, pkce().challenge));
    const consent = await o.browser.post('/authorize/sign-in', { ticket: ticketOf(signIn), key: OWNER_KEY });
    expect(consent.html).toContain('<dt>Published by</dt><dd>app.example.com</dd>');
  });

  it('are accepted from ChatGPT, which prefers signing but can go without', async () => {
    expect((await start({ ...good, token_endpoint_auth_method: 'private_key_jwt', token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'] })).status).toBe(200);
  });

  it.each([
    ['another client_id', { ...good, client_id: `${id}?x` }],
    ['no name', { ...good, client_name: undefined }],
    ['no such redirect', { ...good, redirect_uris: ['https://app.example.com/cb'] }],
    ['only signed clients', { ...good, token_endpoint_auth_method: 'private_key_jwt' }],
    ['a list', []],
  ])('are refused with %s', async (_, body) => {
    expect(await start(body)).toMatchObject({ status: 400, location: null });
  });

  it.each(['https://app.example.com', 'https://app.example.com/', 'https://app.example.com/a/../client.json', 'https://u:p@app.example.com/c', 'https://app.example.com/c#f', 'https://APP.example.com/c'])(
    'are not looked for at %s', async (clientId) => {
      expect((await start({ ...good, client_id: clientId }, clientId)).status).toBe(400);
    });

  it('survive a short outage of their host, but not an answer that takes them back', async () => {
    const fetched = vi.fn(async () => ({ body: good, cacheControl: 'no-store' }));
    const o = setup({}, fetched);
    const open = () => o.browser.get(authorizeUrl(id, pkce().challenge));
    expect((await open()).status).toBe(200);
    fetched.mockRejectedValueOnce(new FetchError('down', true));
    expect((await open()).status).toBe(200);
    fetched.mockRejectedValueOnce(new FetchError('gone', false));
    expect((await open()).status).toBe(400);
  });
});
