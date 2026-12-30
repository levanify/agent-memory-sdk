import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach } from 'vitest';
import type { EventInput } from '../../src/types.js';

const cleanups: (() => void)[] = [];
afterEach(() => { for (const clean of cleanups.splice(0)) clean(); });

export function tempHome(): string {
  const dir = mkdtempSync(join(tmpdir(), 'agent-memory-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

export interface Call { method: string; path: string; auth: string | undefined; platform: string | string[] | undefined; body: any }
export interface FakeServer {
  url: string;
  calls: Call[];
  /** Turns as the real server keeps them: one per session and turn id. */
  turns: Map<string, EventInput>;
  /** Change how it answers. */
  mode: 'ok' | 'error' | 'reject' | 'hang';
  brief: { text: string; ids: string[] };
  recall: { items: { id: string }[]; text: string };
}

export async function fakeServer(): Promise<FakeServer> {
  const fake: FakeServer = {
    url: '', calls: [], turns: new Map(), mode: 'ok',
    brief: { text: '<agent-memory>\nLikes short answers.\n</agent-memory>', ids: ['f_1'] },
    recall: { items: [{ id: 'f_2' }], text: '<agent-memory>\nDeploys on Fridays.\n</agent-memory>' },
  };
  const server: Server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const path = req.url ?? '';
    const body = raw ? JSON.parse(raw) : undefined;
    fake.calls.push({ method: req.method ?? '', path, auth: req.headers.authorization, platform: req.headers['agent-memory-platform'], body });
    if (fake.mode === 'hang') return;
    const send = (status: number, value: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
    if (fake.mode === 'error') return send(503, { error: { code: 'down', message: 'down' } });
    if (fake.mode === 'reject') return send(400, { error: { code: 'invalid', message: 'bad turn' } });
    if (path.startsWith('/v1/brief')) return send(200, fake.brief);
    if (path === '/v1/recall') return send(200, fake.recall);
    if (path === '/v1/events') {
      for (const event of body.events as EventInput[]) fake.turns.set(`${event.session}/${event.turn}`, event);
      return send(200, { stored: body.events.length, duplicates: 0, erased: 0 });
    }
    return send(404, { error: { code: 'not_found', message: 'no such path' } });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  cleanups.push(() => { server.closeAllConnections(); server.close(); });
  return fake;
}

/** Every file under a folder with its text, to compare before and after. */
export function snapshot(dir: string, skip: RegExp = /$^/): Record<string, string> {
  return Object.fromEntries((readdirSync(dir, { recursive: true }) as string[])
    .filter((name) => !skip.test(name) && statSync(join(dir, name)).isFile()).sort()
    .map((name) => [name, readFileSync(join(dir, name), 'utf8')]));
}
