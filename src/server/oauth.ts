/**
 * The authorization server for the MCP endpoint, so that cloud apps can connect to a self-hosted
 * instance: OAuth 2.1 code flow with PKCE as the MCP authorization spec (2026-07-28 and 2025-11-25)
 * asks for it. One flow: the app sends the person here, they sign in, choose what the app may use,
 * and go back with a code that the app exchanges for tokens.
 */
import {
  bearerAuthChallengeResponse, buildOAuthProtectedResourceMetadata, getOAuthProtectedResourceMetadataUrl, OAuthError, OAuthErrorCode,
} from '@modelcontextprotocol/server';
import { getConnInfo } from '@hono/node-server/conninfo';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { getCookie, setCookie } from 'hono/cookie';
import { cors } from 'hono/cors';
import { DEFAULT_SPACE, SpaceName } from '../types.js';
import { AppError, documentClients, guessPlatform, isDocumentId, isLoopback, matchesRedirect, registerApp } from './oauth/apps.js';
import { randomToken, sameHash, sha256 } from './oauth/crypto.js';
import type { FetchedJson } from './oauth/fetch-public.js';
import { createOidc, type OidcAttempt } from './oauth/oidc.js';
import { consentPage, NEW_SPACE, problemPage, signInPage } from './oauth/pages.js';
import { rateLimit } from './oauth/rate-limit.js';
import { SCOPE, type OAuthApp, type OAuthOptions, type OAuthTokens } from './oauth/types.js';

export * from './oauth/types.js';

/** What the app asked for, checked, carried from page to page. */
interface AuthRequest {
  appId: string;
  appName: string;
  redirectUri: string;
  local: boolean;
  state: string | null;
  challenge: string;
}
interface User { userId: string; name: string }

/** Everything short-lived. Each record is found by the hash of a random secret and works once. */
interface Grants {
  signIn: { browser: string; request: AuthRequest };
  oidc: { browser: string; request: AuthRequest; attempt: OidcAttempt };
  consent: { browser: string; request: AuthRequest; user: User };
  code: { request: AuthRequest; userId: string; writeSpace: string; readSpaces: string[] };
  /** Left behind by an exchanged code, to notice when it is used again. */
  usedCode: { connectionId: string };
}
const LIFETIME_SECONDS: Record<keyof Grants, number> = { signIn: 900, oidc: 900, consent: 900, code: 120, usedCode: 900 };

/** Stops the flow with a message for the person in the browser. */
class PageError extends Error {
  constructor(message: string, readonly status: 400 | 403 | 429 | 502 = 400, readonly request?: AuthRequest) { super(message); }
}

/** The MCP endpoint's `WWW-Authenticate` value for a 401. Pass `error` only when a token was sent and refused (RFC 6750, 3.1). */
export function bearerChallenge(origin: string, error?: string): string {
  const resourceMetadataUrl = getOAuthProtectedResourceMetadataUrl(new URL('/mcp', origin));
  if (!error) return `Bearer resource_metadata="${resourceMetadataUrl}", scope="${SCOPE}"`;
  return bearerAuthChallengeResponse(new OAuthError(OAuthErrorCode.InvalidToken, error), { requiredScopes: [SCOPE], resourceMetadataUrl })
    .headers.get('WWW-Authenticate')!;
}

/** `fetchDocument` is replaceable for tests only. */
export function createOAuth(options: OAuthOptions, fetchDocument?: (url: URL) => Promise<FetchedJson>): Hono {
  const { store } = options;
  const { origin, host, protocol } = new URL(options.origin);
  const resource = `${origin}/mcp`;
  const secure = protocol === 'https:';
  // `__Host-` stops a sibling subdomain from planting the cookie. Browsers only accept it with https.
  const cookieName = secure ? '__Host-agent_memory_connect' : 'agent_memory_connect';
  const documentApp = documentClients(fetchDocument);
  const oidc = options.oidc && createOidc(options.oidc, `${origin}/authorize/callback`);

  const addressOf = options.clientAddress ?? ((c: Context) => {
    try { return getConnInfo(c).remote.address ?? ''; } catch { return ''; } // no socket in tests
  });
  const signInAllowed = rateLimit(20, 5 * 60_000);
  // Cloud apps register from a few shared addresses, so this has to leave room for a whole company connecting at once.
  const registrationAllowed = rateLimit(100, 10 * 60_000);
  const startAllowed = rateLimit(200, 10 * 60_000);

  // -- single-use records

  async function put<K extends keyof Grants>(kind: K, data: Grants[K], secret = randomToken()): Promise<string> {
    await store.putGrant(sha256(`${kind}:${secret}`), data, new Date(Date.now() + LIFETIME_SECONDS[kind] * 1000));
    return secret;
  }
  const take = async <K extends keyof Grants>(kind: K, secret: string): Promise<Grants[K] | null> =>
    await store.takeGrant(sha256(`${kind}:${secret}`)) as Grants[K] | null;

  /** Ties a sign-in to the browser that started it, so nobody can finish theirs in yours, or yours in theirs. */
  function browserOf(c: Context): string {
    let id = getCookie(c, cookieName);
    if (!id || !/^[\w-]{43}$/.test(id)) {
      id = randomToken();
      // Lax, because the identity provider sends the browser back here from another site.
      setCookie(c, cookieName, id, { path: '/', httpOnly: true, secure, sameSite: 'Lax' });
    }
    return sha256(id);
  }

  /** Take the record behind a page, for the browser it was shown to. */
  async function resume<K extends 'signIn' | 'oidc' | 'consent'>(c: Context, kind: K, ticket: string | null): Promise<Grants[K]> {
    const grant = ticket ? await take(kind, ticket) : null;
    const cookie = getCookie(c, cookieName);
    if (!grant || !cookie || !sameHash(grant.browser, sha256(cookie))) throw new PageError('This page has expired or was already used.');
    return grant;
  }

  /** The ticket is the anti-CSRF token. The origin check is a second, independent reason to refuse. */
  async function readForm(c: Context): Promise<URLSearchParams> {
    const from = c.req.header('origin');
    if (from !== undefined && from !== origin) throw new PageError('This form was sent from another site.', 403);
    return new URLSearchParams(await c.req.text());
  }

  // -- answers to the app

  /** The app's address with our answer added. `iss` lets the app notice an answer from the wrong server (RFC 9207). */
  function answerUrl(r: AuthRequest, answer: Record<string, string>): string {
    const params = new URLSearchParams({ ...answer, ...(r.state !== null && { state: r.state }), iss: origin });
    return `${r.redirectUri}${r.redirectUri.includes('?') ? '&' : '?'}${params.toString()}`;
  }
  const cancelUrl = (r: AuthRequest) => answerUrl(r, { error: 'access_denied', error_description: 'The user did not approve the connection.' });

  async function findApp(clientId: string): Promise<OAuthApp> {
    if (isDocumentId(clientId)) return documentApp(clientId);
    const app = await store.getApp(clientId);
    if (!app) throw new AppError('This server does not know the app. Remove the connection in the app and add it again.');
    return app;
  }

  // -- discovery

  const app = new Hono();
  // Only on these paths: this app is mounted at the root, beside routes that must not be readable from other sites.
  const openToBrowserApps = cors({ origin: '*', allowMethods: ['GET', 'POST'], exposeHeaders: ['WWW-Authenticate'], maxAge: 86_400 });
  const limited = bodyLimit({ maxSize: 64 * 1024 });
  for (const path of ['/.well-known/*', '/register', '/token', '/revoke']) app.use(path, openToBrowserApps);
  for (const path of ['/register', '/token', '/revoke', '/authorize/*']) app.use(path, limited);

  const authMethods = ['none', 'client_secret_post', 'client_secret_basic'];
  const serverMetadata = {
    issuer: origin,
    authorization_endpoint: `${origin}/authorize`,
    token_endpoint: `${origin}/token`,
    registration_endpoint: `${origin}/register`,
    revocation_endpoint: `${origin}/revoke`,
    // Claude and ChatGPT add offline_access when they see it here. We issue refresh tokens either way.
    scopes_supported: [SCOPE, 'offline_access'],
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    token_endpoint_auth_methods_supported: authMethods,
    revocation_endpoint_auth_methods_supported: authMethods,
    code_challenge_methods_supported: ['S256'],
    authorization_response_iss_parameter_supported: true,
    client_id_metadata_document_supported: true,
  };
  // Also checks, at start-up, that the origin is https or localhost.
  const resourceMetadata = buildOAuthProtectedResourceMetadata({
    oauthMetadata: serverMetadata, resourceServerUrl: new URL(resource), scopesSupported: [SCOPE], resourceName: 'Agent memory',
  });
  for (const path of ['', '/mcp']) {
    app.get(`/.well-known/oauth-protected-resource${path}`, (c) => c.json(resourceMetadata));
    app.get(`/.well-known/oauth-authorization-server${path}`, (c) => c.json(serverMetadata));
    // Not an OpenID provider, but some clients only look here (RFC 8414, section 5).
    app.get(`/.well-known/openid-configuration${path}`, (c) => c.json(serverMetadata));
  }

  app.post('/register', async (c) => {
    if (!registrationAllowed(addressOf(c))) throw new OAuthError(OAuthErrorCode.TooManyRequests, 'Too many registrations. Try again in a few minutes.');
    const { app: registered, answer } = registerApp(await c.req.json().catch(() => null));
    await store.saveApp(registered);
    c.header('Cache-Control', 'no-store');
    return c.json(answer, 201);
  });

  // -- the pages

  app.get('/authorize', async (c) => {
    // Each start stores a record and may fetch a document, all before anyone has signed in.
    if (!startAllowed(addressOf(c))) throw new PageError('Too many attempts. Wait a few minutes and try again.', 429);
    const q = new URL(c.req.url).searchParams;
    // Until the app and its address are known there is nowhere safe to send an error, so the person sees it.
    const clientId = single(q, 'client_id');
    if (!clientId) throw new PageError('The app did not say who it is.');
    const client = await findApp(clientId);
    const redirectUri = single(q, 'redirect_uri') ?? (client.redirectUris.length === 1 ? client.redirectUris[0]! : '');
    if (!matchesRedirect(client.redirectUris, redirectUri)) throw new PageError('The app asked to return to an address it has not registered.');

    const request: AuthRequest = {
      appId: client.clientId, appName: client.name, redirectUri, local: isLoopback(redirectUri),
      state: q.get('state'), challenge: q.get('code_challenge') ?? '',
    };
    const wrong = requestProblem(q, resource);
    if (wrong) {
      // Anyone can register an app, so redirecting before the person has done anything would make this an open redirect.
      return problemPage(c, `The app sent a request this server cannot accept: ${wrong.message}`, {
        back: { host: new URL(redirectUri).host, url: answerUrl(request, { error: wrong.code, error_description: wrong.message }) },
      });
    }
    return showSignIn(c, request);
  });

  async function showSignIn(c: Context, request: AuthRequest, error?: string) {
    const ticket = await put('signIn', { browser: browserOf(c), request });
    return signInPage(c, {
      app: request.appName, server: host, ticket, cancelUrl: cancelUrl(request),
      ...(options.oidc && { provider: options.oidc.label ?? 'single sign-on', leadsTo: options.oidc.issuer }),
      ...(error && { error }),
    });
  }

  app.post('/authorize/sign-in', async (c) => {
    const form = await readForm(c);
    if (!signInAllowed(addressOf(c))) throw new PageError('Too many attempts. Wait a few minutes and try again.', 429);
    const { request, browser } = await resume(c, 'signIn', form.get('ticket'));
    if (oidc) {
      const attempt = oidc.begin();
      const state = await put('oidc', { browser, request, attempt });
      const url = await oidc.signInUrl(attempt, state).catch((e: Error) => {
        console.error(`Sign-in provider unavailable: ${e.message}`);
        throw new PageError('Your sign-in provider is not answering. Try again in a few minutes.', 502, request);
      });
      return c.redirect(url, 303);
    }
    const user = await store.userByOwnerKey((form.get('key') ?? '').trim());
    if (!user) return showSignIn(c, request, 'That key is not right. Check it and try again.');
    return showConsent(c, request, user);
  });

  app.get('/authorize/callback', async (c) => {
    if (!oidc) return c.notFound();
    const q = new URL(c.req.url).searchParams;
    const { request, attempt } = await resume(c, 'oidc', q.get('state'));
    const code = q.get('code');
    if (q.has('error') || !code) throw new PageError('You were not signed in.', 400, request);
    const identity = await oidc.finish(attempt, code, q.get('iss')).catch((e: Error) => {
      // For the operator. The message names what failed and holds no token or code.
      console.error(`Sign-in failed: ${e.message}`);
      throw new PageError('The answer from your sign-in provider could not be used.', 502, request);
    });
    const user = identity && await store.userByIdentity(identity);
    if (!user) throw new PageError('Your account is not allowed to use this server. Ask the person who runs it.', 403, request);
    return showConsent(c, request, user);
  });

  type Choice = { write: string; read: string[]; newSpace: string; error: string };
  async function showConsent(c: Context, request: AuthRequest, user: User, choice?: Choice) {
    const found = await store.spaces(user.userId);
    const spaces = found.length ? found : [DEFAULT_SPACE];
    const ticket = await put('consent', { browser: browserOf(c), request, user });
    return consentPage(c, {
      app: request.appName, redirectUri: request.redirectUri, local: request.local, user: user.name, ticket, spaces,
      ...(isDocumentId(request.appId) && { describedBy: new URL(request.appId).host }),
      write: spaces.includes(DEFAULT_SPACE) ? DEFAULT_SPACE : spaces[0]!, read: [], ...choice,
    });
  }

  app.post('/authorize/consent', async (c) => {
    const form = await readForm(c);
    const { request, user } = await resume(c, 'consent', form.get('ticket'));
    if (form.get('action') !== 'allow') return c.redirect(cancelUrl(request), 303);

    const spaces = new Set([DEFAULT_SPACE, ...await store.spaces(user.userId)]);
    const write = form.get('write') ?? '';
    const newSpace = form.get('new_space') ?? '';
    const read = form.getAll('read').filter((s) => spaces.has(s));
    const writeSpace = write === NEW_SPACE ? SpaceName.safeParse(newSpace.trim().replace(/\s+/g, '-')).data : spaces.has(write) ? write : undefined;
    if (!writeSpace) {
      return showConsent(c, request, user, { write, read, newSpace, error: 'Name the new space with letters, numbers, hyphens or underscores.' });
    }
    const code = await put('code', { request, userId: user.userId, writeSpace, readSpaces: [...new Set([writeSpace, ...read])] });
    return c.redirect(answerUrl(request, { code }), 303);
  });

  // -- tokens

  /** Who is calling the token endpoint. Returns the app's id. */
  async function authenticate(c: Context, form: URLSearchParams): Promise<string> {
    let id = single(form, 'client_id');
    let secret = single(form, 'client_secret');
    const header = c.req.header('authorization');
    const refuse = (message: string) => {
      if (header) c.header('WWW-Authenticate', 'Basic realm="oauth"');
      return new OAuthError(OAuthErrorCode.InvalidClient, message);
    };
    if (header) {
      const basic = parseBasic(header);
      if (!basic) throw refuse('The Authorization header is not valid.');
      if (secret || (id && id !== basic.id)) throw new OAuthError(OAuthErrorCode.InvalidRequest, 'Use one way to authenticate, not two.');
      ({ id, secret } = basic);
    }
    if (!id) throw refuse('client_id is missing.');
    if (form.has('client_assertion')) throw refuse('Signed client assertions are not supported.');
    // A metadata document app is always public here, so its id is all there is to check. The code or token is bound to it.
    const known = isDocumentId(id) ? { secretHash: undefined } : await store.getApp(id);
    if (!known) throw refuse('Unknown client_id.');
    if (known.secretHash ? !secret || !sameHash(sha256(secret), known.secretHash) : secret) throw refuse('The client secret is wrong.');
    return id;
  }

  async function exchangeCode(form: URLSearchParams, appId: string): Promise<OAuthTokens> {
    const code = single(form, 'code');
    const verifier = single(form, 'code_verifier');
    if (!code || !verifier) throw new OAuthError(OAuthErrorCode.InvalidRequest, 'code and code_verifier are required.');
    const grant = await take('code', code);
    if (!grant) {
      const used = await take('usedCode', code);
      if (used) await store.revokeConnection(used.connectionId);
      throw new OAuthError(OAuthErrorCode.InvalidGrant, 'The code is unknown, expired or already used.');
    }
    const { request } = grant;
    const redirectUri = single(form, 'redirect_uri'); // OAuth 2.1 no longer sends it here; if it comes, it must agree
    if (request.appId !== appId || (redirectUri && redirectUri !== request.redirectUri)) {
      throw new OAuthError(OAuthErrorCode.InvalidGrant, 'The code was issued to another app or address.');
    }
    if (!/^[\w.~-]{43,128}$/.test(verifier) || !sameHash(sha256(verifier), request.challenge)) {
      throw new OAuthError(OAuthErrorCode.InvalidGrant, 'The code_verifier does not match.');
    }
    const { clientId: connectionId } = await store.createConnection({
      userId: grant.userId, name: request.appName, platform: guessPlatform(request.appName, request.redirectUri),
      writeSpace: grant.writeSpace, readSpaces: grant.readSpaces,
    });
    await put('usedCode', { connectionId }, code);
    return store.issueTokens({ connectionId, userId: grant.userId, appId, resource });
  }

  app.post('/token', async (c) => {
    c.header('Cache-Control', 'no-store');
    const form = await readApiForm(c);
    const appId = await authenticate(c, form);
    if (!isResource(form, resource)) throw new OAuthError(OAuthErrorCode.InvalidTarget, `The only resource here is ${resource}`);
    let tokens: OAuthTokens | null;
    switch (single(form, 'grant_type')) {
      case 'authorization_code': tokens = await exchangeCode(form, appId); break;
      case 'refresh_token': {
        const refreshToken = single(form, 'refresh_token');
        if (!refreshToken) throw new OAuthError(OAuthErrorCode.InvalidRequest, 'refresh_token is required.');
        tokens = await store.rotate(refreshToken, appId);
        if (!tokens) throw new OAuthError(OAuthErrorCode.InvalidGrant, 'The refresh token is unknown, expired or already used.');
        break;
      }
      case null: throw new OAuthError(OAuthErrorCode.InvalidRequest, 'grant_type is required.');
      default: throw new OAuthError(OAuthErrorCode.UnsupportedGrantType, 'Use authorization_code or refresh_token.');
    }
    return c.json({
      access_token: tokens.accessToken, token_type: 'Bearer', expires_in: tokens.expiresIn, refresh_token: tokens.refreshToken, scope: SCOPE,
    });
  });

  // RFC 7009: the answer is the same whether or not the token existed.
  app.post('/revoke', async (c) => {
    const form = await readApiForm(c);
    const appId = await authenticate(c, form);
    const token = single(form, 'token');
    if (!token) throw new OAuthError(OAuthErrorCode.InvalidRequest, 'token is required.');
    await store.revoke(token, appId);
    return c.body(null, 200);
  });

  app.onError((e, c) => {
    const forPerson = c.req.path.startsWith('/authorize');
    if (e instanceof OAuthError) {
      if (forPerson) return problemPage(c, e.message);
      const status = e.code === OAuthErrorCode.InvalidClient ? 401 : e.code === OAuthErrorCode.TooManyRequests ? 429 : 400;
      return c.json({ error: e.code, error_description: e.message }, status);
    }
    if (e instanceof AppError) return problemPage(c, e.message);
    if (e instanceof PageError) {
      return problemPage(c, e.message, { status: e.status, ...(e.request && { back: { host: new URL(e.request.redirectUri).host, url: cancelUrl(e.request) } }) });
    }
    console.error(e);
    return forPerson
      ? problemPage(c, 'Something went wrong on this server. Try again in a moment.', { status: 500 })
      : c.json({ error: OAuthErrorCode.ServerError, error_description: 'Internal server error' }, 500);
  });
  return app;
}

/** OAuth forbids repeating a parameter, and two readers could each pick a different copy. */
function single(params: URLSearchParams, name: string): string | null {
  const all = params.getAll(name);
  if (all.length > 1) throw new OAuthError(OAuthErrorCode.InvalidRequest, `${name} is repeated.`);
  return all[0] || null;
}

/** Older clients send no `resource`. There is only one here, so that is what they mean. */
function isResource(params: URLSearchParams, resource: string): boolean {
  return params.getAll('resource').every((r) =>
    URL.canParse(r) && !r.includes('#') && new URL(r).href.replace(/\/$/, '') === resource);
}

function requestProblem(q: URLSearchParams, resource: string): OAuthError | null {
  const repeated = [...new Set(q.keys())].find((k) => k !== 'resource' && q.getAll(k).length > 1);
  if (repeated) return new OAuthError(OAuthErrorCode.InvalidRequest, `${repeated} is repeated.`);
  if (!q.get('response_type')) return new OAuthError(OAuthErrorCode.InvalidRequest, 'response_type is missing.');
  if (q.get('response_type') !== 'code') return new OAuthError(OAuthErrorCode.UnsupportedResponseType, 'only response_type=code is supported.');
  if ((q.get('response_mode') ?? 'query') !== 'query') return new OAuthError(OAuthErrorCode.InvalidRequest, 'only response_mode=query is supported.');
  // Leaving the method out means "plain", which protects nothing.
  if (q.get('code_challenge_method') !== 'S256' || !/^[\w-]{43}$/.test(q.get('code_challenge') ?? '')) {
    return new OAuthError(OAuthErrorCode.InvalidRequest, 'PKCE with code_challenge_method=S256 is required.');
  }
  if (!isResource(q, resource)) return new OAuthError(OAuthErrorCode.InvalidTarget, `the only resource here is ${resource}`);
  return null;
}

async function readApiForm(c: Context): Promise<URLSearchParams> {
  if (!/^application\/x-www-form-urlencoded\s*(;|$)/i.test(c.req.header('content-type') ?? '')) {
    throw new OAuthError(OAuthErrorCode.InvalidRequest, 'Send application/x-www-form-urlencoded.');
  }
  return new URLSearchParams(await c.req.text());
}

/** The id and secret are form-encoded inside the header (RFC 6749, 2.3.1). */
function parseBasic(header: string): { id: string; secret: string | null } | null {
  const text = Buffer.from(/^basic ([\w+/=-]+)$/i.exec(header)?.[1] ?? '', 'base64').toString();
  const colon = text.indexOf(':');
  if (colon < 1) return null;
  try {
    const decode = (s: string) => decodeURIComponent(s.replaceAll('+', ' '));
    return { id: decode(text.slice(0, colon)), secret: decode(text.slice(colon + 1)) || null };
  } catch { return null; }
}
