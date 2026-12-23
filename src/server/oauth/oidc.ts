/** Signing in through a company's identity provider: OpenID Connect code flow with PKCE, state and nonce. */
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { z } from 'zod';
import { randomToken, sha256 } from './crypto.js';
import type { OidcConfig } from './types.js';

const Discovery = z.object({
  issuer: z.string(),
  authorization_endpoint: z.url(),
  token_endpoint: z.url(),
  jwks_uri: z.url(),
  userinfo_endpoint: z.url().optional(),
  token_endpoint_auth_methods_supported: z.array(z.string()).default(['client_secret_basic']),
});
const Claims = z.object({
  sub: z.string().min(1),
  email: z.string().optional(),
  // Some providers send the string "false".
  email_verified: z.union([z.boolean(), z.string()]).optional(),
  name: z.string().optional(),
  preferred_username: z.string().optional(),
});

export interface Identity { issuer: string; subject: string; email?: string; name?: string }
/** What must be remembered between leaving for the provider and coming back. */
export interface OidcAttempt { nonce: string; verifier: string }

const REDISCOVER_MS = 3_600_000;

export function createOidc(config: OidcConfig, redirectUri: string) {
  const load = async () => {
    const res = await fetch(`${config.issuer.replace(/\/$/, '')}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`discovery answered ${res.status}`);
    const doc = Discovery.parse(await res.json());
    // Some providers' issuer ends in a slash that people leave out of their settings.
    if (doc.issuer.replace(/\/$/, '') !== config.issuer.replace(/\/$/, '')) throw new Error(`discovery names another issuer: ${doc.issuer}`);
    return { doc, keys: createRemoteJWKSet(new URL(doc.jwks_uri)) };
  };
  let cached: { value: ReturnType<typeof load>; until: number } | null = null;
  const provider = () => {
    if (!cached || cached.until < Date.now()) {
      const value = load();
      cached = { value, until: Date.now() + REDISCOVER_MS };
      value.catch(() => { cached = null; });
    }
    return cached.value;
  };

  return {
    begin: (): OidcAttempt => ({ nonce: randomToken(), verifier: randomToken() }),

    async signInUrl(attempt: OidcAttempt, state: string): Promise<string> {
      const url = new URL((await provider()).doc.authorization_endpoint);
      for (const [k, v] of Object.entries({
        response_type: 'code', client_id: config.clientId, redirect_uri: redirectUri, scope: 'openid email profile',
        state, nonce: attempt.nonce, code_challenge: sha256(attempt.verifier), code_challenge_method: 'S256',
      })) url.searchParams.set(k, v);
      return url.href;
    },

    /** Returns null when the person is known but not allowed in. Throws when the provider's answer cannot be trusted. */
    async finish(attempt: OidcAttempt, code: string, iss: string | null): Promise<Identity | null> {
      const { doc, keys } = await provider();
      if (iss !== null && iss !== doc.issuer) throw new Error('the answer came from another issuer');

      const form = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: attempt.verifier });
      const headers: Record<string, string> = { accept: 'application/json' };
      if (doc.token_endpoint_auth_methods_supported.includes('client_secret_basic')) {
        const encode = (s: string) => new URLSearchParams({ s }).toString().slice(2);
        headers.authorization = `Basic ${Buffer.from(`${encode(config.clientId)}:${encode(config.clientSecret)}`).toString('base64')}`;
      } else {
        form.set('client_id', config.clientId);
        form.set('client_secret', config.clientSecret);
      }
      const res = await fetch(doc.token_endpoint, { method: 'POST', headers, body: form, redirect: 'error', signal: AbortSignal.timeout(10_000) });
      if (!res.ok) throw new Error(`the token endpoint answered ${res.status}`);
      const tokens = z.object({ id_token: z.string(), access_token: z.string().optional() }).parse(await res.json());

      // A remote key set holds public keys only, so an unsigned or shared-secret token cannot pass.
      const { payload } = await jwtVerify(tokens.id_token, keys, {
        issuer: doc.issuer, audience: config.clientId, clockTolerance: 60, requiredClaims: ['sub', 'exp', 'iat', 'nonce'],
      });
      if (payload.nonce !== attempt.nonce) throw new Error('the ID token has the wrong nonce');
      if (Array.isArray(payload.aud) && payload.aud.length > 1 && payload.azp !== config.clientId) throw new Error('the ID token was made for another app');
      let who = Claims.parse(payload);

      // Some providers keep the ID token thin and give the email here only.
      if (!who.email && doc.userinfo_endpoint && tokens.access_token) {
        const info = await fetch(doc.userinfo_endpoint, { headers: { authorization: `Bearer ${tokens.access_token}` }, redirect: 'error', signal: AbortSignal.timeout(10_000) });
        const more = info.ok ? Claims.safeParse(await info.json()) : null;
        if (more?.success && more.data.sub === who.sub) who = { ...more.data, ...who };
      }

      // Where the address decides who gets in, the provider has to vouch for it. Those that never say
      // so (Entra ID) need AGENT_MEMORY_OIDC_TRUST_EMAIL=1.
      const vouched = config.allowedDomains?.length && !config.trustEmail ? 'false' : 'true';
      const email = String(who.email_verified ?? vouched) === 'false' ? undefined : who.email;
      if (config.allowedDomains?.length) {
        const domain = email?.split('@').at(-1)?.toLowerCase();
        if (!domain || !config.allowedDomains.some((d) => d.toLowerCase() === domain)) return null;
      }
      const name = who.name ?? who.preferred_username ?? email;
      return { issuer: doc.issuer, subject: who.sub, ...(email && { email }), ...(name && { name }) };
    },
  };
}
