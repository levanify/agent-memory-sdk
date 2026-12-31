import { describe, expect, it } from 'vitest';
import { Effect, Stream } from 'effect';
import { readZip } from '../../src/importers/zip.js';
import { folder, zip, type ZipOptions } from './helpers.js';

const text = 'hello zip '.repeat(1000);
async function read(options: ZipOptions = {}, max?: number, damage?: (b: Buffer) => Buffer): Promise<string> {
  const bytes = zip({ 'dir/': '', '../../etc/a.txt': text }, options);
  const [entry] = await Effect.runPromise(readZip(`${folder({ 'x.zip': damage ? damage(bytes) : bytes })}/x.zip`, max));
  return Buffer.concat(await Effect.runPromise(Stream.runCollect(entry!.content))).toString();
}

describe('zip', () => {
  it('reads stored, deflated and zip64 entries', async () => {
    expect(await read({ method: 0 })).toBe(text);
    expect(await read({ method: 8 })).toBe(text);
    expect(await read({ zip64: true })).toBe(text);
    expect(await read({ zip64: true, method: 0 })).toBe(text);
  });

  it('is not fooled by a comment that looks like the end record', async () => {
    const comment = Buffer.from('PK\x05\x06 made by somebody or other');
    expect(await read({}, undefined, (b) => { b.writeUInt16LE(comment.length, b.length - 2); return Buffer.concat([b, comment]); })).toBe(text);
  });

  it('refuses entries that are too large, lie about their size, or are damaged', async () => {
    await expect(read({}, 100)).rejects.toThrow('too large');
    await expect(read({ claimSize: 50 })).rejects.toThrow('larger than it claims');
    await expect(read({ claimSize: 99_999 })).rejects.toThrow('damaged');
    await expect(read({ badCrc: true })).rejects.toThrow('damaged');
    await expect(read({}, undefined, (b) => b.subarray(0, b.length - 30))).rejects.toThrow('not a complete zip');
    await expect(read({}, undefined, () => Buffer.from('tiny'))).rejects.toThrow('not a complete zip');
  });
});
