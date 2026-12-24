import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Hono } from 'hono';
import { exportJWK, generateKeyPair, SignJWT, type JWTPayload } from 'jose';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createApp } from '../../src/server/http.js';
import { openTest } from '../helpers.js';
import { authorizeUrl, Browser, ORIGIN, pkce, register, setup, ticketOf, token } from './helpers.js';
import { createHash } from 'node:crypto';

/** A small identity provider that signs in whoever `claims` says. */
class FakeIssuer {
  claims: JWTPayload = { sub: 'ada', email: 'ada@corp.example', email_verified: true, name: 'Ada L' };
  userinfo: Record<string, unknown> = {};
  signWith?: CryptoKey;
  url = '';
  private asked = new Map<string, URLSearchParams>();
  private keys = generateKeyPair('RS256');
  private server: Server = createServer(async (req, res) => {
    const send = (body: unknown, status = 200) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    const { publicKey, privateKey } = await this.keys;
    switch (req.url) {
      case '/.well-known/openid-configuration':
        return send({ issuer: this.url, authorization_endpoint: `${this.url}/auth`, token_endpoint: `${this.url}/token`, jwks_uri: `${this.url}/jwks`, userinfo_endpoint: `${this.url}/userinfo` });
      case '/jwks': return send({ keys: [{ ...await exportJWK(publicKey), kid: 'k', alg: 'RS256' }] });
      case '/userinfo': return send(this.userinfo);
      case '/token': {
        let text = '';
        for await (const chunk of req) text += chunk;
        const form = new URLSearchParams(text);
        const asked = this.asked.get(form.get('code')!);
        const verifierHash = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url');
        const client = Buffer.from(req.headers.authorization?.split(' ')[1] ?? '', 'base64').toString();
        if (!asked || client !== 'memory:s%2Bcret' || verifierHash !== asked.get('code_challenge') || form.get('redirect_uri') !== asked.get('redirect_uri')) {
          return send({ error: 'invalid_grant' }, 400);
        }
        const id_token = await new SignJWT({ nonce: asked.get('nonce')!, iss: this.url, aud: 'memory', ...this.claims })
          .setProtectedHeader({ alg: 'RS256', kid: 'k' }).setIssuedAt().setExpirationTime('5m').sign(this.signWith ?? privateKey);
        return send({ id_token, access_token: 'at', token_type: 'Bearer' });
      }
    }
    return send({}, 404);
  });
  async start() {
    await new Promise<void>((done) => this.server.listen(0, '127.0.0.1', done));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }
  stop() { this.server.closeAllConnections(); this.server.close(); }
  /** The person signs in: turns our redirect into the provider's redirect back. */
  signIn(location: string): string {
    const asked = new URL(location).searchParams;
    this.asked.set('the-code', asked);
    return `/authorize/callback?${new URLSearchParams({ code: 'the-code', state: asked.get('state')! })}`;
  }
}

let idp: FakeIssuer;
beforeEach(async () => { idp = new FakeIssuer(); await idp.start(); vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { idp.stop(); vi.restoreAllMocks(); });

async function start(more: { allowedDomains?: string[]; issuer?: string } = {}) {
  const o = setup({ oidc: { issuer: idp.url, clientId: 'memory', clientSecret: 's+cret', label: 'Corp SSO', ...more } });
  const { body: client } = await register(o.app);
  const { verifier, challenge } = pkce();
  const page = await o.browser.get(authorizeUrl(client.client_id, challenge));
  const leave = await o.browser.post('/authorize/sign-in', { ticket: ticketOf(page) });
  return { ...o, client, verifier, page, leave };
}

it('signs in through the provider and then asks for consent', async () => {
  const o = await start({ allowedDomains: ['Corp.example'] });
  expect(o.page.html).toContain('Continue with Corp SSO');
  expect(o.page.html).not.toContain('Owner key');
  expect(o.leave.status).toBe(303);
  expect(Object.fromEntries(new URL(o.leave.location!).searchParams)).toMatchObject({
    client_id: 'memory', redirect_uri: 'https://memory.example.com/authorize/callback', code_challenge_method: 'S256', nonce: expect.any(String) });
  const consent = await o.browser.get(idp.signIn(o.leave.location!));
  expect(consent.html).toContain('<dt>Signed in as</dt><dd>Ada L</dd>');
  expect(o.store.identities).toEqual([{ issuer: idp.url, subject: 'ada', email: 'ada@corp.example', name: 'Ada L' }]);
  const done = await o.browser.post('/authorize/consent', { ticket: ticketOf(consent), action: 'allow', write: 'work' });
  const code = new URL(done.location!).searchParams.get('code')!;
  expect((await token(o.app, { grant_type: 'authorization_code', client_id: o.client.client_id, code, code_verifier: o.verifier })).status).toBe(200);
  expect([...o.store.connections.values()][0]).toMatchObject({ userId: 'u-ada', writeSpace: 'work' });
});

it('uses an answer once, and only in the browser that asked', async () => {
  const o = await start();
  const back = idp.signIn(o.leave.location!);
  expect((await new Browser(o.app).get(back)).status).toBe(400);
  const again = await start();
  const backAgain = idp.signIn(again.leave.location!);
  expect((await again.browser.get(backAgain)).status).toBe(200);
  expect((await again.browser.get(backAgain)).status).toBe(400);
});

it.each<[string, JWTPayload]>([
  ['nonce', { nonce: 'other' }], ['audience', { aud: 'someone-else' }], ['issuer', { iss: 'https://other.example' }], ['party', { aud: ['memory', 'x'], azp: 'x' }],
])('refuses an ID token with the wrong %s', async (_, claims) => {
  const o = await start();
  idp.claims = { ...idp.claims, ...claims };
  expect((await o.browser.get(idp.signIn(o.leave.location!))).status).toBe(502);
  expect(o.store.identities).toEqual([]);
});

it('refuses an ID token signed by someone else', async () => {
  const o = await start();
  idp.signWith = (await generateKeyPair('RS256')).privateKey;
  expect((await o.browser.get(idp.signIn(o.leave.location!))).status).toBe(502);
});

it.each<[string, JWTPayload]>([
  ['another domain', { email: 'ada@evil.example' }],
  ['a lookalike', { email: 'ada@notcorp.example' }],
  ['an unverified email', { email_verified: 'false' }],
  ['no email', { email: undefined }],
  ['an address nobody vouches for', { email_verified: undefined }],
])('keeps out %s when domains are set', async (_, claims) => {
  const o = await start({ allowedDomains: ['corp.example'] });
  idp.claims = { ...idp.claims, ...claims };
  expect((await o.browser.get(idp.signIn(o.leave.location!))).status).toBe(403);
  expect(o.store.identities).toEqual([]);
});

it('asks userinfo when the ID token has no email, but only believes it about the same person', async () => {
  idp.claims = { sub: 'ada' };
  idp.userinfo = { sub: 'ada', email: 'ada@corp.example', email_verified: true };
  let o = await start({ allowedDomains: ['corp.example'] });
  expect((await o.browser.get(idp.signIn(o.leave.location!))).status).toBe(200);
  idp.userinfo = { sub: 'eve', email: 'ada@corp.example', email_verified: true };
  o = await start({ allowedDomains: ['corp.example'] });
  expect((await o.browser.get(idp.signIn(o.leave.location!))).status).toBe(403);
});

it('says so when the provider is down or refuses, and offers the way back', async () => {
  expect((await start({ issuer: 'http://127.0.0.1:1' })).leave.status).toBe(502);
  const o = await start();
  const state = new URL(o.leave.location!).searchParams.get('state')!;
  const page = await o.browser.get(`/authorize/callback?error=access_denied&state=${state}`);
  expect(page.html).toContain('You were not signed in.');
  expect(page.html).toContain('Return to claude.ai');
});

it('gives someone new an account only where registration is open', async () => {
  const t = await openTest();
  try {
    for (const openRegistration of [false, true]) {
      const app = await createApp({ service: t.service, origin: ORIGIN, webDir: 'web', oidc: { issuer: idp.url, clientId: 'memory', clientSecret: 's+cret' }, openRegistration }) as unknown as Hono;
      const browser = new Browser(app);
      const { body: client } = await register(app);
      const page = await browser.get(authorizeUrl(client.client_id, pkce().challenge));
      const leave = await browser.post('/authorize/sign-in', { ticket: ticketOf(page) });
      const consent = await browser.get(idp.signIn(leave.location!));
      expect(ticketOf(consent) !== '', consent.html).toBe(openRegistration);
      expect(await t.service.accounts.listUsers()).toHaveLength(openRegistration ? 1 : 0);
    }
  } finally { await t.close(); }
});
