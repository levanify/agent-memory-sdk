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

export interface ZipEntry { name: string; size: number; open(): Promise<Readable> }

const MAX_DIRECTORY = 256 * 1024 * 1024;
/** An entry that inflates past this is taken for a zip bomb. Real exports are far smaller. */
export const MAX_INFLATED = 16 * 1024 ** 3;

async function readAt(file: FileHandle, position: number, length: number): Promise<Buffer> {
  const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, position);
  if (bytesRead < length) throw new Error('zip is cut short');
  return buffer;
}

export async function readZip(path: string, maxInflated = MAX_INFLATED): Promise<ZipEntry[]> {
  const file = await open(path, 'r');
  try {
    const { offset, size, count } = await findDirectory(file);
    if (size > MAX_DIRECTORY) throw new Error('zip directory is too large');
    const dir = await readAt(file, offset, size);
    const entries: ZipEntry[] = [];
    for (let at = 0, i = 0; i < count; i++) {
      if (at + 46 > dir.length || dir.readUInt32LE(at) !== 0x02014b50) throw new Error('zip directory is damaged');
      const nameEnd = at + 46 + dir.readUInt16LE(at + 28);
      const extraEnd = nameEnd + dir.readUInt16LE(at + 30);
      const name = dir.toString('utf8', at + 46, nameEnd).replaceAll('\\', '/');
      const raw = { size: dir.readUInt32LE(at + 24), packed: dir.readUInt32LE(at + 20), offset: dir.readUInt32LE(at + 42) };
      const real = zip64Sizes(dir.subarray(nameEnd, extraEnd), raw);
      const [flags, method, crc] = [dir.readUInt16LE(at + 8), dir.readUInt16LE(at + 10), dir.readUInt32LE(at + 16)];
      if (!name.endsWith('/')) entries.push({ name, size: real.size, open: () => openEntry(path, { ...real, flags, method, crc }, maxInflated) });
      at = extraEnd + dir.readUInt16LE(at + 32);
    }
    return entries;
  } finally {
    await file.close();
  }
}

async function findDirectory(file: FileHandle): Promise<{ offset: number; size: number; count: number }> {
  const { size: total } = await file.stat();
  // The end record is 22 bytes plus a comment of up to 65,535, and zip64 puts a 20-byte pointer before it.
  const start = Math.max(0, total - 22 - 0xffff - 20);
  const tail = await readAt(file, start, total - start);
  const mark = Buffer.from('PK\x05\x06', 'latin1');
  let end = tail.lastIndexOf(mark);
  // The comment comes last and may contain the mark itself. The real record's comment runs exactly to the end of the file.
  while (end >= 0 && (end + 22 > tail.length || end + 22 + tail.readUInt16LE(end + 20) !== tail.length)) end = end ? tail.lastIndexOf(mark, end - 1) : -1;
  if (end < 0) throw new Error('not a complete zip file');
  if (end >= 20 && tail.readUInt32LE(end - 20) === 0x07064b50) {
    const record = await readAt(file, Number(tail.readBigUInt64LE(end - 12)), 56);
    if (record.readUInt32LE(0) !== 0x06064b50) throw new Error('zip directory is damaged');
    return { count: Number(record.readBigUInt64LE(32)), size: Number(record.readBigUInt64LE(40)), offset: Number(record.readBigUInt64LE(48)) };
  }
  return { count: tail.readUInt16LE(end + 10), size: tail.readUInt32LE(end + 12), offset: tail.readUInt32LE(end + 16) };
}

/** Fields that did not fit in 32 bits are all ones, and follow in this order in extra field 1. */
function zip64Sizes<T extends { size: number; packed: number; offset: number }>(extra: Buffer, raw: T): T {
  for (let at = 0; at + 4 <= extra.length; at += 4 + extra.readUInt16LE(at + 2)) {
    if (extra.readUInt16LE(at) !== 1) continue;
    const out = { ...raw };
    let next = at + 4;
    for (const key of ['size', 'packed', 'offset'] as const) {
      if (raw[key] === 0xffffffff) { out[key] = Number(extra.readBigUInt64LE(next)); next += 8; }
    }
    return out;
  }
  return raw;
}

async function openEntry(path: string, e: { size: number; packed: number; offset: number; flags: number; method: number; crc: number }, maxInflated: number): Promise<Readable> {
  if (e.flags & 1) throw new Error('zip entry is encrypted');
  if (e.method !== 0 && e.method !== 8) throw new Error('zip entry uses an unsupported compression');
  if (e.size > maxInflated) throw new Error('zip entry is too large');
  const file = await open(path, 'r');
  const header = await readAt(file, e.offset, 30).finally(() => file.close());
  if (header.readUInt32LE(0) !== 0x04034b50) throw new Error('zip entry is damaged');
  // The local name and extra field may differ in length from the ones in the directory.
  const start = e.offset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28);
  const packed = e.packed ? createReadStream(path, { start, end: start + e.packed - 1 }) : Readable.from([]);

  // The directory's size is a claim: stop at the first byte beyond it, and check the sum at the end.
  let size = 0;
  let sum = 0;
  const check = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      size += chunk.length;
      sum = crc32(chunk, sum);
      if (size > e.size) done(new Error('zip entry is larger than it claims')); else done(null, chunk);
    },
    flush(done) { done(size === e.size && sum === e.crc ? null : new Error('zip entry is damaged')); },
  });
  // pipeline hands any failure to `check`, where the reader sees it.
  if (e.method === 8) pipeline(packed, createInflateRaw(), check, () => {}); else pipeline(packed, check, () => {});
  return check;
}
