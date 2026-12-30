/** Reading a chat data export, whether it is still a zip, already a folder, or a single file. */
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { basename, relative } from 'node:path';
import type { Readable } from 'node:stream';
import { isDir, isObject, newStats, parse, reason, skip, walk, type ImportStats, type Json } from './common.js';
import { readZip } from './zip.js';

export interface ExportFile { name: string; modified?: Date | undefined; open(): Promise<Readable> }

/** Zips worth opening inside a folder: both vendors now split one export into several downloads. */
const PART = /^(?:conversations|memories)\b.*\.zip$|part[-_ ]?\d+\.zip$/i;

export async function exportFiles(path: string, stats: ImportStats): Promise<ExportFile[]> {
  if (!(await isDir(path))) return /\.zip$/i.test(path) ? zipFiles(path) : [await diskFile(path, basename(path))];
  const files: ExportFile[] = [];
  for await (const file of walk(path, stats)) {
    const name = relative(path, file).replaceAll('\\', '/');
    if (PART.test(basename(file))) {
      // One broken download should not cost the others.
      try { files.push(...await zipFiles(file)); } catch (e) { skip(stats, `unreadable file (${reason(e)})`); }
    } else if (/\.(?:json|md)$/i.test(name)) files.push(await diskFile(file, name));
  }
  return files;
}

const diskFile = async (path: string, name: string): Promise<ExportFile> =>
  ({ name, modified: (await stat(path)).mtime, open: async () => createReadStream(path) });
const zipFiles = async (path: string): Promise<ExportFile[]> =>
  (await readZip(path)).filter((e) => !e.name.startsWith('__MACOSX/'));

/** `conversations.json`, or since 2026 `conversations-000.json` and on. Order does not matter to the result, but keep it stable. */
export function conversationFiles(files: ExportFile[]): ExportFile[] {
  return files.filter((f) => /(?:^|\/)conversations(?:-\d+)?\.json$/i.test(f.name))
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
}

/** Longest single conversation held in memory. V8 cannot make a string much longer than this anyway. */
const MAX_ITEM = 256 * 1024 * 1024;

/**
 * The elements of a top-level JSON array, parsed one at a time: these files are one array on one
 * line and reach hundreds of megabytes. Only brackets, commas and strings need to be understood to
 * cut it up. A file holding a single object is returned as one element.
 */
export async function* jsonItems(input: Readable, stats: ImportStats): AsyncGenerator<unknown> {
  let parts: Buffer[] = [];
  let size = 0;
  let depth = 0;
  let array: boolean | undefined;
  let inString = false;
  let escaped = false;
  const add = (part: Buffer): void => {
    size += part.length;
    if (size <= MAX_ITEM) parts.push(part); else parts = [];
  };
  const end = (): unknown => {
    const text = size <= MAX_ITEM ? Buffer.concat(parts).toString('utf8') : undefined;
    parts = []; size = 0;
    if (text === undefined) { skip(stats, 'record too large'); return undefined; }
    // Trimming also drops a byte order mark.
    if (!text.trim()) return undefined;
    const value = parse(text.trim());
    if (value === undefined) skip(stats, 'malformed record');
    return value;
  };
  for await (const chunk of input as AsyncIterable<Buffer>) {
    let from = 0;
    for (let i = 0; i < chunk.length; i++) {
      const c = chunk[i]!;
      if (escaped) escaped = false;
      else if (inString) { if (c === 0x5c) escaped = true; else if (c === 0x22) inString = false; }
      else if (c === 0x22) inString = true;
      else if (c === 0x5b || c === 0x7b) {
        if (array === undefined) { array = c === 0x5b; if (array) from = i + 1; }
        depth++;
      } else if (c === 0x5d || c === 0x7d || (c === 0x2c && depth === 1)) {
        if (c !== 0x2c) depth--;
        // The end of an element: a comma directly inside the array, or the array's own end.
        if (array && depth === (c === 0x2c ? 1 : 0)) {
          add(chunk.subarray(from, i));
          from = i + 1;
          const value = end();
          if (value !== undefined) yield value;
        }
      }
    }
    if (from < chunk.length) add(chunk.subarray(from));
  }
  // The single object, or whatever a file that was cut short got to before it ended.
  const value = end();
  if (value !== undefined) yield value;
}

/** Conversation objects of every file. A damaged file loses only what comes after the damage. */
export async function* conversations(files: ExportFile[], stats: ImportStats): AsyncGenerator<Json> {
  for (const file of files) {
    stats.files++;
    try {
      for await (const value of jsonItems(await file.open(), stats)) {
        // Older exports also came as {"conversations": [...]}.
        for (const item of isObject(value) && Array.isArray(value.conversations) ? value.conversations : [value]) {
          if (isObject(item)) yield item; else skip(stats, 'malformed record');
        }
      }
    } catch (e) {
      skip(stats, `unreadable file (${reason(e)})`);
    }
  }
}

/** ChatGPT and Claude use the same file name, so the shape of the first conversations decides. */
export async function looksLike(path: string, matches: (c: Json) => boolean, orFiles?: (files: ExportFile[]) => boolean): Promise<boolean> {
  try {
    const files = await exportFiles(path, newStats());
    const found = conversationFiles(files);
    if (!found.length && orFiles) return orFiles(files);
    let seen = 0;
    for await (const conversation of conversations(found, newStats())) {
      if (matches(conversation)) return true;
      if (++seen >= 20) break;
    }
  } catch { /* missing, or not a zip */ }
  return false;
}

/**
 * Message ids from the first message to `leaf`. Both vendors keep every edit and retry as a sibling,
 * and only this path is the conversation as the user last saw it.
 */
export function branch(parents: Map<string, string | undefined>, leaf: string | undefined): string[] {
  const path: string[] = [];
  const seen = new Set<string>();
  for (let id = leaf; id !== undefined && parents.has(id) && !seen.has(id); id = parents.get(id)) {
    seen.add(id);
    path.push(id);
  }
  return path.reverse();
}

/** The most recent message nobody replied to, for exports that do not say which branch is current. */
export function latestLeaf(parents: Map<string, string | undefined>, time: (id: string) => Date | undefined): string | undefined {
  const replied = new Set(parents.values());
  let best: string | undefined;
  for (const id of parents.keys()) {
    if (!replied.has(id) && (best === undefined || (time(id)?.getTime() ?? 0) >= (time(best)?.getTime() ?? 0))) best = id;
  }
  return best;
}
