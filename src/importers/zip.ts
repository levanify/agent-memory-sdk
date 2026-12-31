/**
 * Just enough zip to stream chosen entries of a data export, without a dependency.
 * Layout: PKWARE APPNOTE 6.3.10, sections 4.3.7 (local header), 4.3.12 (central directory),
 * 4.3.14-16 (end records) and 4.5.3 (zip64), https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT
 *
 * Nothing is written to disk, so an entry name is only ever a label and cannot escape a folder.
 */
import { createReadStream } from 'node:fs';
import { open, type FileHandle } from 'node:fs/promises';
import { pipeline, Readable, Transform } from 'node:stream';
import { crc32, createInflateRaw } from 'node:zlib';
import { Effect, Stream } from 'effect';
import { attempt, broken, bytes, type NotReadable } from './common.js';

export interface ZipEntry { readonly name: string; readonly size: number; readonly content: Stream.Stream<Buffer, NotReadable> }

const MAX_DIRECTORY = 256 * 1024 * 1024;
/** An entry that inflates past this is taken for a zip bomb. Real exports are far smaller. */
export const MAX_INFLATED = 16 * 1024 ** 3;

const opened = (path: string) => Effect.acquireRelease(attempt(() => open(path, 'r')), (file) => Effect.catchTag(attempt(() => file.close()), 'NotReadable', () => Effect.void));
const readAt = Effect.fnUntraced(function* (file: FileHandle, position: number, length: number) {
  const { buffer, bytesRead } = yield* attempt(() => file.read(Buffer.alloc(length), 0, length, position));
  return bytesRead < length ? yield* broken('zip is cut short') : buffer;
});

export const readZip = Effect.fnUntraced(function* (path: string, maxInflated = MAX_INFLATED) {
  const file = yield* opened(path);
  const { offset, size, count } = yield* findDirectory(file);
  if (size > MAX_DIRECTORY) return yield* broken('zip directory is too large');
  const dir = yield* readAt(file, offset, size);
  const entries: ZipEntry[] = [];
  for (let at = 0, i = 0; i < count; i++) {
    if (at + 46 > dir.length || dir.readUInt32LE(at) !== 0x02014b50) return yield* broken('zip directory is damaged');
    const nameEnd = at + 46 + dir.readUInt16LE(at + 28);
    const extraEnd = nameEnd + dir.readUInt16LE(at + 30);
    const name = dir.toString('utf8', at + 46, nameEnd).replaceAll('\\', '/');
    const real = zip64Sizes(dir.subarray(nameEnd, extraEnd), { size: dir.readUInt32LE(at + 24), packed: dir.readUInt32LE(at + 20), offset: dir.readUInt32LE(at + 42) });
    if (!real) return yield* broken('zip directory is damaged');
    const [flags, method, crc] = [dir.readUInt16LE(at + 8), dir.readUInt16LE(at + 10), dir.readUInt32LE(at + 16)];
    if (!name.endsWith('/')) entries.push({ name, size: real.size, content: contentOf(path, { ...real, flags, method, crc }, maxInflated) });
    at = extraEnd + dir.readUInt16LE(at + 32);
  }
  return entries;
}, Effect.scoped);

const findDirectory = Effect.fnUntraced(function* (file: FileHandle) {
  const { size: total } = yield* attempt(() => file.stat());
  // The end record is 22 bytes plus a comment of up to 65,535, and zip64 puts a 20-byte pointer before it.
  const start = Math.max(0, total - 22 - 0xffff - 20);
  const tail = yield* readAt(file, start, total - start);
  const mark = Buffer.from('PK\x05\x06', 'latin1');
  let end = tail.lastIndexOf(mark);
  // The comment comes last and may contain the mark itself. The real record's comment runs exactly to the end of the file.
  while (end >= 0 && (end + 22 > tail.length || end + 22 + tail.readUInt16LE(end + 20) !== tail.length)) end = end ? tail.lastIndexOf(mark, end - 1) : -1;
  if (end < 0) return yield* broken('not a complete zip file');
  if (end >= 20 && tail.readUInt32LE(end - 20) === 0x07064b50) {
    const record = yield* readAt(file, Number(tail.readBigUInt64LE(end - 12)), 56);
    if (record.readUInt32LE(0) !== 0x06064b50) return yield* broken('zip directory is damaged');
    return { count: Number(record.readBigUInt64LE(32)), size: Number(record.readBigUInt64LE(40)), offset: Number(record.readBigUInt64LE(48)) };
  }
  return { count: tail.readUInt16LE(end + 10), size: tail.readUInt32LE(end + 12), offset: tail.readUInt32LE(end + 16) };
});

/** Fields that did not fit in 32 bits are all ones, and follow in this order in extra field 1. Undefined when one is not there. */
function zip64Sizes<T extends { size: number; packed: number; offset: number }>(extra: Buffer, raw: T): T | undefined {
  for (let at = 0; at + 4 <= extra.length; at += 4 + extra.readUInt16LE(at + 2)) {
    if (extra.readUInt16LE(at) !== 1) continue;
    const out = { ...raw };
    let next = at + 4;
    for (const key of ['size', 'packed', 'offset'] as const) {
      if (raw[key] !== 0xffffffff) continue;
      if (next + 8 > extra.length) return undefined;
      out[key] = Number(extra.readBigUInt64LE(next));
      next += 8;
    }
    return out;
  }
  return raw;
}

interface Packed { readonly size: number; readonly packed: number; readonly offset: number; readonly flags: number; readonly method: number; readonly crc: number }
const contentOf = (path: string, e: Packed, maxInflated: number) => Stream.unwrap(Effect.scoped(Effect.gen(function* () {
  if (e.flags & 1) return yield* broken('zip entry is encrypted');
  if (e.method !== 0 && e.method !== 8) return yield* broken('zip entry uses an unsupported compression');
  if (e.size > maxInflated) return yield* broken('zip entry is too large');
  const header = yield* readAt(yield* opened(path), e.offset, 30);
  if (header.readUInt32LE(0) !== 0x04034b50) return yield* broken('zip entry is damaged');
  // The local name and extra field may differ in length from the ones in the directory.
  const start = e.offset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28);
  return bytes(() => unpacked(e.packed ? createReadStream(path, { start, end: start + e.packed - 1 }) : Readable.from([]), e));
})));

/** The directory's size is a claim: stop at the first byte beyond it, and check the sum at the end. */
function unpacked(packed: Readable, e: Packed): Readable {
  let size = 0;
  let sum = 0;
  const check = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      size += chunk.length;
      sum = crc32(chunk, sum);
      if (size > e.size) done(broken('zip entry is larger than it claims')); else done(null, chunk);
    },
    flush(done) { done(size === e.size && sum === e.crc ? null : broken('zip entry is damaged')); },
  });
  // pipeline hands any failure to `check`, where the reader sees it.
  if (e.method === 8) pipeline(packed, createInflateRaw(), check, () => {}); else pipeline(packed, check, () => {});
  return check;
}
