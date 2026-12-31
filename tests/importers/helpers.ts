import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';
import { afterAll } from 'vitest';
import { Stream } from 'effect';
import type { ImporterName } from '../../src/importers/names.js';
import { importers, newStats, type ImportBatch, type ImportOptions } from '../../src/importers/index.js';

const made: string[] = [];
afterAll(() => { for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true }); });

/** A temporary folder holding these files. */
export function folder(files: Record<string, string | Buffer>): string {
  const root = mkdtempSync(join(tmpdir(), 'importers-'));
  made.push(root);
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), content);
  }
  return root;
}

export const jsonl = (...records: unknown[]): string => records.map((r) => (typeof r === 'string' ? r : JSON.stringify(r))).join('\n') + '\n';

export async function run(name: ImporterName, path: string, opts: ImportOptions = {}) {
  const stats = newStats();
  const batches: ImportBatch[] = [];
  for await (const batch of Stream.toAsyncIterable(importers[name].read(path, { ...opts, stats }))) batches.push(batch);
  return { stats, batches, events: batches.flatMap((b) => b.events ?? []), facts: batches.flatMap((b) => b.facts ?? []) };
}

export interface ZipOptions { method?: 0 | 8; zip64?: boolean; claimSize?: number; badCrc?: boolean }

/** A zip writer for fixtures, able to write the odd ones a normal tool would not. */
export function zip(files: Record<string, string | Buffer>, { method = 8, zip64 = false, claimSize, badCrc = false }: ZipOptions = {}): Buffer {
  const out: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.from(content);
    const packed = method === 8 ? deflateRawSync(data) : data;
    const crc = badCrc ? 1 : crc32(data);
    const size = claimSize ?? data.length;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(method, 8); local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(size, 22); local.writeUInt16LE(Buffer.byteLength(name), 26);
    // An extra field here only, so a reader that trusts the directory's lengths lands in the wrong place.
    local.writeUInt16LE(5, 28);
    out.push(local, Buffer.from(name), Buffer.from([0x99, 0x99, 1, 0, 0]), packed);

    const extra = Buffer.alloc(zip64 ? 28 : 0);
    if (zip64) {
      extra.writeUInt16LE(1, 0); extra.writeUInt16LE(24, 2);
      extra.writeBigUInt64LE(BigInt(size), 4); extra.writeBigUInt64LE(BigInt(packed.length), 12); extra.writeBigUInt64LE(BigInt(offset), 20);
    }
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(method, 10); entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(zip64 ? 0xffffffff : packed.length, 20); entry.writeUInt32LE(zip64 ? 0xffffffff : size, 24);
    entry.writeUInt16LE(Buffer.byteLength(name), 28); entry.writeUInt16LE(extra.length, 30); entry.writeUInt32LE(zip64 ? 0xffffffff : offset, 42);
    directory.push(entry, Buffer.from(name), extra);
    offset += 30 + Buffer.byteLength(name) + 5 + packed.length;
  }
  const dir = Buffer.concat(directory);
  const count = Object.keys(files).length;
  const tail: Buffer[] = [];
  if (zip64) {
    const record = Buffer.alloc(56);
    record.writeUInt32LE(0x06064b50, 0); record.writeBigUInt64LE(44n, 4); record.writeBigUInt64LE(BigInt(count), 24); record.writeBigUInt64LE(BigInt(count), 32);
    record.writeBigUInt64LE(BigInt(dir.length), 40); record.writeBigUInt64LE(BigInt(offset), 48);
    const pointer = Buffer.alloc(20);
    pointer.writeUInt32LE(0x07064b50, 0); pointer.writeBigUInt64LE(BigInt(offset + dir.length), 8); pointer.writeUInt32LE(1, 16);
    tail.push(record, pointer);
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(zip64 ? 0xffff : count, 8); end.writeUInt16LE(zip64 ? 0xffff : count, 10);
  end.writeUInt32LE(zip64 ? 0xffffffff : dir.length, 12); end.writeUInt32LE(zip64 ? 0xffffffff : offset, 16);
  return Buffer.concat([...out, dir, ...tail, end]);
}
