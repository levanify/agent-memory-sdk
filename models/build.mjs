/**
 * Makes words.bin and words.txt from minishlab/potion-base-8M (MIT): one vector per word piece, which
 * stands in for a neural model at search time. Each row is stored as 8-bit numbers with its own scale,
 * a quarter of the original size.
 *
 *   node models/build.mjs <folder with model.safetensors and tokenizer.json>
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const from = process.argv[2];
const file = readFileSync(join(from, 'model.safetensors'));
const headerSize = Number(file.readBigUInt64LE(0));
const header = JSON.parse(file.subarray(8, 8 + headerSize).toString('utf8'));
const { dtype, shape: [rows, size], data_offsets: [start, end] } = header.embeddings;
if (dtype !== 'F32') throw new Error(`Expected F32, got ${dtype}`);
const table = new Float32Array(new Uint8Array(file.subarray(8 + headerSize + start, 8 + headerSize + end)).buffer);

const { vocab } = JSON.parse(readFileSync(join(from, 'tokenizer.json'), 'utf8')).model;
const words = Object.entries(vocab).sort((a, b) => a[1] - b[1]).map(([w]) => w);
if (words.length !== rows) throw new Error(`${words.length} words but ${rows} rows`);

const scales = new Float32Array(rows);
const small = new Int8Array(rows * size);
for (let r = 0; r < rows; r++) {
  const row = table.subarray(r * size, (r + 1) * size);
  scales[r] = row.reduce((m, x) => Math.max(m, Math.abs(x)), 0) / 127 || 1;
  for (let i = 0; i < size; i++) small[r * size + i] = Math.round(row[i] / scales[r]);
}
writeFileSync(new URL('words.bin', import.meta.url), Buffer.concat([Buffer.from(scales.buffer), Buffer.from(small.buffer)]));
writeFileSync(new URL('words.txt', import.meta.url), words.join('\n'));
console.log(`${rows} word pieces, ${size} numbers each`);
