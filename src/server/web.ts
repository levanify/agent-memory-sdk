/** The dashboard: a fixed set of files, read once, so no request path ever reaches the disk. */
import { readdir, readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { extname, join, relative, sep } from 'node:path';
import { Effect, Schema } from 'effect';

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const POLICY = "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

interface WebFile { readonly body: Uint8Array<ArrayBuffer>; readonly type: string }

export class PagesNotRead extends Schema.TaggedError<PagesNotRead, { readonly brand: unique symbol }>()('PagesNotRead', { message: Schema.String }) {}
const reading = <A>(work: () => Promise<A>) => Effect.tryPromise({ try: work, catch: (e) => new PagesNotRead({ message: e instanceof Error ? e.message : 'The pages cannot be read.' }) });

/** A built server has JavaScript already, from scripts/pages.mjs. This is for working on the pages, without a build. */
const readScript = (path: string) => Effect.map(reading(() => readFile(path, 'utf8')), stripTypeScriptTypes);
const encoder = new TextEncoder();

/** Without `web/dev`, which is for working on the page. */
export const readWeb = Effect.fnUntraced(function* (dir: string) {
  const entries = yield* reading(() => readdir(dir, { recursive: true, withFileTypes: true }));
  const files = yield* Effect.forEach(entries, Effect.fnUntraced(function* (entry) {
    const path = join(entry.parentPath, entry.name);
    const name = `/${relative(dir, path).split(sep).join('/')}`;
    const type = TYPES[extname(entry.name)];
    if (!entry.isFile() || name.startsWith('/dev/')) return [];
    if (name.endsWith('.ts')) return [[name.replace(/ts$/, 'js'), { body: encoder.encode(yield* readScript(path)), type: TYPES['.js'] ?? '' }] satisfies [string, WebFile]];
    if (!type) return [];
    const body = new Uint8Array(yield* reading(() => readFile(path)));
    return [[name, { body, type }] satisfies [string, WebFile]];
  }), { concurrency: 1 });
  const all = new Map(files.flat());
  const panel = all.get('/panel.js');
  if (!panel) return yield* new PagesNotRead({ message: `There is no panel.js in ${dir}.` });
  return { files: all, panel: new TextDecoder().decode(panel.body) };
});

export const answerFile = (files: ReadonlyMap<string, WebFile>, path: string): Response => {
  const file = files.get(path === '/' ? '/index.html' : path);
  if (!file) return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=UTF-8' } });
  return new Response(file.body, { headers: { 'content-type': file.type, 'cache-control': 'no-cache', 'content-security-policy': POLICY } });
};
