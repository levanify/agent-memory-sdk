/** Who is asking to connect: registered applications, metadata documents, redirect rules, platform names. */
import { randomUUID } from 'node:crypto';
import { OAuthError, OAuthErrorCode } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { randomToken, sha256 } from './crypto.js';
import { FetchError, fetchPublicJson, type FetchedJson } from './fetch-public.js';
import type { OAuthApp } from './types.js';

// -- redirect URIs

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
export const isLoopback = (uri: string): boolean => LOOPBACK.has(new URL(uri).hostname);

/** The MCP spec allows https, and http back to the user's own machine. Nothing else: not `javascript:`, not `cursor:`. */
export function isAllowedRedirect(uri: string): boolean {
  if (!/^[\x21-\x7e]{1,2000}$/.test(uri) || /[#\\]/.test(uri) || !URL.canParse(uri)) return false;
  const u = new URL(uri);
  return !u.username && !u.password && (u.protocol === 'https:' || (u.protocol === 'http:' && LOOPBACK.has(u.hostname)));
}

/** Exact match, except that an app on the user's machine may listen on any port (RFC 8252, 7.3). */
export function matchesRedirect(registered: string[], asked: string): boolean {
  if (!isAllowedRedirect(asked)) return false;
  if (registered.includes(asked)) return true;
  const a = new URL(asked);
  if (a.protocol !== 'http:') return false;
  return registered.some((r) => {
    const b = new URL(r);
    return b.protocol === 'http:' && b.hostname === a.hostname && b.pathname === a.pathname && b.search === a.search;
  });
}

// -- names

/** A name a stranger chose, made safe to show: one short line, no control or text-direction characters. */
const cleanName = (name: string): string =>
  name.replace(/[\p{C}\p{Z}\s]+/gu, ' ').trim().slice(0, 80).trim();

const HOSTS: [RegExp, string][] = [
  [/(^|\.)(claude\.(ai|com)|anthropic\.com)$/, 'claude'],
  [/(^|\.)(chatgpt|openai)\.com$/, 'chatgpt'],
  [/(^|\.)(grok\.com|x\.ai)$/, 'grok'],
  [/(^|\.)(google|googleusercontent)\.com$/, 'gemini'],
  [/(^|\.)manus\.(im|ai)$/, 'manus'],
];
const NAMES: [RegExp, string][] = [
  [/claude[\s-]?code/i, 'claude-code'], [/claude/i, 'claude'], [/codex/i, 'codex'], [/chatgpt|openai/i, 'chatgpt'],
  [/grok/i, 'grok'], [/gemini/i, 'gemini'], [/manus/i, 'manus'], [/cursor/i, 'cursor'], [/copilot/i, 'copilot'],
];

/** The host comes first, because only the real app can receive a redirect there. */
export function guessPlatform(name: string, redirectUri: string): string {
  const host = new URL(redirectUri).hostname;
  return HOSTS.find(([re]) => re.test(host))?.[1]
    ?? NAMES.find(([re]) => re.test(name))?.[1]
    ?? (name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40).replace(/^-|-$/g, '') || 'app');
}

// -- dynamic client registration (RFC 7591)

const Registration = z.object({
  redirect_uris: z.array(z.string()).min(1).max(20),
  client_name: z.string().max(1000).optional(),
  // Left out means "none" here rather than the RFC's client_secret_basic: PKCE protects the exchange, and the answer says which it is.
  token_endpoint_auth_method: z.enum(['none', 'client_secret_post', 'client_secret_basic']).default('none'),
  grant_types: z.array(z.string()).default(['authorization_code']),
  response_types: z.array(z.string()).default(['code']),
});

/** Returns the app to store and the answer for the caller, which is the only place its secret appears. */
export function registerApp(body: unknown): { app: OAuthApp; answer: Record<string, unknown> } {
  const parsed = Registration.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    const code = issue.path[0] === 'redirect_uris' ? OAuthErrorCode.InvalidRedirectUri : OAuthErrorCode.InvalidClientMetadata;
    throw new OAuthError(code, `${issue.path.join('.') || 'body'}: ${issue.message}`);
  }
  const wants = parsed.data;
  if (!wants.grant_types.includes('authorization_code') || !wants.response_types.includes('code')) {
    throw new OAuthError(OAuthErrorCode.InvalidClientMetadata, 'Only the authorization code flow is supported.');
  }
  // Cursor and Grok Bot send a cursor:// address beside the https and localhost ones they really use.
  // Keep what is allowed and say so in the answer, instead of refusing all of it.
  const redirectUris = wants.redirect_uris.filter(isAllowedRedirect);
  if (!redirectUris.length) throw new OAuthError(OAuthErrorCode.InvalidRedirectUri, 'Redirect URIs must use https, or http on localhost.');

  const secret = wants.token_endpoint_auth_method === 'none' ? undefined : randomToken();
  const app: OAuthApp = {
    clientId: randomUUID(),
    name: cleanName(wants.client_name ?? '') || new URL(redirectUris[0]!).hostname,
    redirectUris,
    ...(secret && { secretHash: sha256(secret) }),
  };
  return {
    app,
    answer: {
      client_id: app.clientId,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      ...(secret && { client_secret: secret, client_secret_expires_at: 0 }),
      client_name: app.name,
      redirect_uris: redirectUris,
      token_endpoint_auth_method: wants.token_endpoint_auth_method,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      scope: 'memory',
    },
  };
}

// -- Client ID Metadata Documents (draft-ietf-oauth-client-id-metadata-document)

export const isDocumentId = (clientId: string): boolean => clientId.startsWith('https://');

const Document = z.object({
  client_id: z.string(),
  client_name: z.string().min(1).max(1000),
  redirect_uris: z.array(z.string()).min(1).max(50),
  token_endpoint_auth_methods_supported: z.array(z.string()).optional(),
  token_endpoint_auth_method: z.string().optional(),
  grant_types: z.array(z.string()).default(['authorization_code']),
  response_types: z.array(z.string()).default(['code']),
});

/** Why an app could not be identified, in words for the person looking at the page. */
export class AppError extends Error {}

function parseDocument(clientId: string, body: unknown): OAuthApp {
  const parsed = Document.safeParse(body);
  if (!parsed.success) throw new AppError('The app’s description is incomplete.');
  const d = parsed.data;
  if (d.client_id !== clientId) throw new AppError('The app’s description belongs to a different app.');
  // We only take public clients here. Treating an app that insists on signing its requests as one would drop its protection.
  const methods = d.token_endpoint_auth_methods_supported ?? [d.token_endpoint_auth_method ?? 'none'];
  if (!methods.includes('none') || !d.grant_types.includes('authorization_code') || !d.response_types.includes('code')) {
    throw new AppError('The app needs a kind of sign-in this server does not support.');
  }
  const redirectUris = d.redirect_uris.filter(isAllowedRedirect);
  if (!redirectUris.length) throw new AppError('The app has no address this server can return to.');
  return { clientId, name: cleanName(d.client_name) || new URL(clientId).hostname, redirectUris };
}

/** Honour the document's own cache time, within reason. */
function cacheSeconds(cacheControl: string): number {
  if (/no-store|no-cache/i.test(cacheControl)) return 0;
  const age = Number(/max-age=(\d+)/i.exec(cacheControl)?.[1] ?? 300);
  return Math.min(Math.max(age, 60), 86_400);
}

const MAX_CACHED = 500;

export function documentClients(fetchDocument: (url: URL) => Promise<FetchedJson> = fetchPublicJson) {
  const cache = new Map<string, { app: OAuthApp; until: number }>();
  return async (clientId: string): Promise<OAuthApp> => {
    const known = cache.get(clientId);
    if (known && known.until > Date.now()) return known.app;
    // The parser cleans up "..", ports and case, so an id that changes was not written the one correct way.
    const url = URL.canParse(clientId) ? new URL(clientId) : null;
    if (!url || url.href !== clientId || url.pathname === '/' || url.username || url.password || clientId.includes('#')) {
      throw new AppError('The app’s identifier is not a valid address.');
    }
    try {
      const { body, cacheControl } = await fetchDocument(url);
      const app = parseDocument(clientId, body);
      cache.delete(clientId);
      if (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value!);
      cache.set(clientId, { app, until: Date.now() + cacheSeconds(cacheControl) * 1000 });
      return app;
    } catch (e) {
      if (!(e instanceof FetchError)) throw e;
      if (known && e.transient) return known.app;
      throw new AppError(`The app’s description could not be read from ${url.hostname}: ${e.message}.`);
    }
  };
}
