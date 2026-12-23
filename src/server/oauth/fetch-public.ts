/**
 * Fetch a small JSON document from a URL that a stranger chose, without letting them use this server
 * to reach the network it sits in: https on the default port only, public addresses only, no
 * redirects, and a cap on size and time.
 */
import { lookup } from 'node:dns/promises';
import type { IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP, isIPv6, type LookupFunction } from 'node:net';

const MAX_BYTES = 16 * 1024;
const TIMEOUT_MS = 5000;

/** `transient` means that trying again later may work, so a copy we already have is still good. */
export class FetchError extends Error {
  constructor(message: string, readonly transient: boolean) { super(message); }
}

/** The network, replaceable in tests. */
export interface Network {
  resolve(host: string): Promise<string[]>;
  isPublic(address: string): boolean;
  request: typeof httpsRequest;
  timeoutMs: number;
}
const internet: Network = {
  resolve: async (host) => (await lookup(host, { all: true })).map((a) => a.address),
  isPublic: isPublicAddress,
  request: httpsRequest,
  timeoutMs: TIMEOUT_MS,
};

/** Special-purpose ranges from the IANA registries (RFC 6890) and multicast. */
const special = new BlockList();
for (const range of [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24',
  '192.88.99.0/24', '192.168.0.0/16', '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/4', '240.0.0.0/4',
  // Inside 2000::/3: protocol assignments with Teredo, documentation, and 6to4, which can carry a private IPv4 address.
  '2001::/23', '2001:db8::/32', '2002::/16', '3fff::/20',
]) {
  const [net, bits] = range.split('/') as [string, string];
  special.addSubnet(net, Number(bits), isIPv6(net) ? 'ipv6' : 'ipv4');
}
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');

export function isPublicAddress(address: string): boolean {
  switch (isIP(address)) {
    case 4: return !special.check(address, 'ipv4');
    // Everything outside 2000::/3 is local, reserved, or another way to write an IPv4 address.
    case 6: return globalV6.check(address, 'ipv6') && !special.check(address, 'ipv6');
    default: return false;
  }
}

export interface FetchedJson { body: unknown; cacheControl: string }

export async function fetchPublicJson(url: URL, network: Network = internet): Promise<FetchedJson> {
  const host = url.hostname;
  if (url.protocol !== 'https:' || url.port !== '') throw new FetchError('only https on the default port is allowed', false);
  if (isIP(host.replace(/^\[|\]$/g, ''))) throw new FetchError('an IP address is not allowed', false);

  // One deadline over everything: DNS, connecting, and a body sent one byte at a time.
  const signal = AbortSignal.timeout(network.timeoutMs);
  const late = new Promise<never>((_, reject) =>
    signal.addEventListener('abort', () => reject(new FetchError('it took too long', true)), { once: true }));
  return Promise.race([late, (async () => {
    const addresses = (await network.resolve(host).catch(() => { throw new FetchError('the host was not found', true); }))
      .filter((a) => network.isPublic(a));
    if (!addresses.length) throw new FetchError('the host has no public address', false);
    return read(await get(url, addresses, network, signal));
  })()]);
}

function get(url: URL, addresses: string[], network: Network, signal: AbortSignal): Promise<IncomingMessage> {
  // Connect to the addresses just checked. A second DNS lookup could give a different answer.
  const pinned = addresses.map((address) => ({ address, family: isIP(address) }));
  const lookupPinned: LookupFunction = (_host, options, done) =>
    options.all ? done(null, pinned) : done(null, pinned[0]!.address, pinned[0]!.family);
  return new Promise((resolve, reject) => {
    network.request({
      hostname: url.hostname, path: url.pathname + url.search, lookup: lookupPinned, agent: false, signal,
      headers: { accept: 'application/json', 'accept-encoding': 'identity', 'user-agent': 'agent-memory' },
    }, resolve).on('error', () => reject(new FetchError('the host could not be reached', true))).end();
  });
}

async function read(res: IncomingMessage): Promise<FetchedJson> {
  const refuse = (why: string, transient = false): never => { res.destroy(); throw new FetchError(why, transient); };
  const status = res.statusCode ?? 0;
  if (status !== 200) refuse(`it answered with status ${status}`, status >= 500 || status === 429);
  if (!/^application\/([\w.-]+\+)?json\s*(;|$)/i.test(res.headers['content-type'] ?? '')) refuse('it is not JSON');
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of res as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > MAX_BYTES) break;
      chunks.push(chunk);
    }
  } catch { refuse('the connection broke', true); }
  if (size > MAX_BYTES) refuse('it is too large');
  try {
    return { body: JSON.parse(Buffer.concat(chunks).toString('utf8')), cacheControl: res.headers['cache-control'] ?? '' };
  } catch { return refuse('it is not valid JSON'); }
}
