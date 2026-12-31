/** The dashboard: a fixed set of files, read once, so no request path ever reaches the disk. */
import { readdir, readFile } from 'node:fs/promises';
import { extname, join, relative, sep } from 'node:path';
import { Effect } from 'effect';

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const POLICY = "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

interface WebFile { readonly body: Uint8Array<ArrayBuffer>; readonly type: string }

/** Without `web/dev`, which is for working on the page. */
export const loadWeb = (dir: string) => Effect.promise(async () => {
  const files = new Map<string, WebFile>();
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name);
    const name = `/${relative(dir, path).split(sep).join('/')}`;
    const type = TYPES[extname(entry.name)];
    if (entry.isFile() && type && !name.startsWith('/dev/')) files.set(name, { body: new Uint8Array(await readFile(path)), type });
  }
  return files;
});

export const answerFile = (files: ReadonlyMap<string, WebFile>, path: string): Response => {
  const file = files.get(path === '/' ? '/index.html' : path);
  if (!file) return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=UTF-8' } });
  return new Response(file.body, { headers: { 'content-type': file.type, 'cache-control': 'no-cache', 'content-security-policy': POLICY } });
};
