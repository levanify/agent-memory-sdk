import { createServer, request as httpRequest, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchPublicJson, isPublicAddress, type Network } from '../../src/server/oauth/fetch-public.js';
import { authorizeUrl, pkce, setup } from './helpers.js';

describe('public addresses', () => {
  it.each(['8.8.8.8', '160.79.104.10', '2606:4700::6810:84e5'])('%s is one', (a) => expect(isPublicAddress(a)).toBe(true));
  it.each([
    '127.0.0.1', '0.0.0.0', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '198.18.0.1', '224.0.0.1', '255.255.255.255',
    '::1', '::', 'fe80::1', 'fd00:ec2::254', 'ff02::1', '::ffff:127.0.0.1', '::ffff:8.8.8.8', '64:ff9b::a00:1', '2002:7f00:1::', '2001:db8::1', '2001::1', 'localhost', '',
  ])('%s is not', (a) => expect(isPublicAddress(a)).toBe(false));
});

describe('fetching a stranger’s document', () => {
  let server: Server | undefined;
  afterEach(() => { server?.closeAllConnections(); server?.close(); server = undefined; });

  /** Plain http on this machine stands in for the internet; `resolve` and `isPublic` stay under test control. */
  async function serve(handler: RequestListener, network: Partial<Network> = {}): Promise<Network> {
    server = createServer(handler);
    await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done));
    const { port } = server.address() as AddressInfo;
    return {
      resolve: async () => ['127.0.0.1'], isPublic: () => true, timeoutMs: 2000,
      request: ((o: object, cb: never) => httpRequest({ ...o, port }, cb)) as unknown as Network['request'],
      ...network,
    };
  }
  const url = new URL('https://app.example.com/client.json');
  const json = (body: string, headers = {}): RequestListener => (_, res) => { res.writeHead(200, { 'content-type': 'application/json', ...headers }).end(body); };

  it('connects to the address it checked, under the name it was given', async () => {
    let host: string | undefined;
    const net = await serve((req, res) => { host = req.headers.host; json('{"a":1}', { 'cache-control': 'max-age=9' })(req, res); });
    const resolve = vi.fn(net.resolve);
    expect(await fetchPublicJson(url, { ...net, resolve })).toEqual({ body: { a: 1 }, cacheControl: 'max-age=9' });
    expect(host).toMatch(/^app\.example\.com/);
    // One lookup. app.example.com does not exist, so a second one would have failed.
    expect(resolve).toHaveBeenCalledTimes(1);
  });

  it('does not connect when the name points inside', async () => {
    const hit = vi.fn();
    const net = await serve(hit, { isPublic: isPublicAddress, resolve: async () => ['127.0.0.1', '169.254.169.254', '::1'] });
    await expect(fetchPublicJson(url, net)).rejects.toThrow('no public address');
    expect(hit).not.toHaveBeenCalled();
  });

  it.each(['http://app.example.com/c', 'https://app.example.com:8443/c', 'https://127.0.0.1/c', 'https://2130706433/c', 'https://0x7f.1/c', 'https://[::1]/c', 'https://8.8.8.8/c'])(
    'refuses %s without a lookup', async (bad) => {
      const resolve = vi.fn();
      await expect(fetchPublicJson(new URL(bad), { resolve } as unknown as Network)).rejects.toThrow('allowed');
      expect(resolve).not.toHaveBeenCalled();
    });

  it('does not follow a redirect', async () => {
    const seen: string[] = [];
    const net = await serve((req, res) => { seen.push(req.url!); res.writeHead(302, { location: '/other' }).end(); });
    await expect(fetchPublicJson(url, net)).rejects.toThrow('status 302');
    expect(seen).toEqual(['/client.json']);
  });

  it('stops at a large, slow, or wrong answer', async () => {
    await expect(fetchPublicJson(url, await serve(json(JSON.stringify('x'.repeat(20_000)))))).rejects.toThrow('too large');
    await expect(fetchPublicJson(url, await serve(json('{}', { 'content-type': 'text/html' })))).rejects.toThrow('not JSON');
    await expect(fetchPublicJson(url, await serve(json('{')))).rejects.toThrow('not valid JSON');
    const drip = await serve((_, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.write('{'); }, { timeoutMs: 100 });
    await expect(fetchPublicJson(url, drip)).rejects.toMatchObject({ message: 'it took too long', transient: true });
  });

  it('is what a client_id goes through', async () => {
    const { browser } = setup();
    const page = await browser.get(authorizeUrl('https://169.254.169.254/latest/meta-data', pkce().challenge));
    expect(page).toMatchObject({ status: 400, location: null });
    expect(page.html).toContain('an IP address is not allowed');
  });
});
