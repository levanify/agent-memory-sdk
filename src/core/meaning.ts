/**
 * The built-in embedder: a table with one vector per word piece, averaged over the text. It needs no
 * network, key or neural runtime and takes microseconds, so it is always on. The table knows English;
 * in other languages search goes by words. See models/README.md for where the table comes from.
 */
import { readFileSync } from 'node:fs';
import type { Sql } from './db.js';
import { RejectedInput, type Embedder } from './models.js';
import { failure, Problem } from './problem.js';

const FOLDER = new URL('../../models/', import.meta.url);
const SIZE = 256;
const MAX_CHARS = 4000;
const MAX_WORD = 100;
/** Word pieces per word, and share of letters outside a to z, above which a text is not English. */
const MAX_PIECES = 1.4;
const MAX_FOREIGN = 0.03;

interface Table { ids: Map<string, number>; scales: Float32Array; rows: Int8Array }
let loaded: Table | undefined;
function table(): Table {
  if (loaded) return loaded;
  const words = readFileSync(new URL('words.txt', FOLDER), 'utf8').split('\n');
  const { buffer } = new Uint8Array(readFileSync(new URL('words.bin', FOLDER)));
  return loaded = { ids: new Map(words.map((w, i) => [w, i])), scales: new Float32Array(buffer, 0, words.length), rows: new Int8Array(buffer, words.length * 4) };
}

/** The pieces of BERT's uncased vocabulary, which is what the table was made for; null for a word it does not know. */
export function pieces(text: string): (number | null)[] {
  const { ids } = table();
  const out: (number | null)[] = [];
  const plain = text.toLowerCase().normalize('NFD').replace(/\p{Mn}/gu, '');
  for (const [word] of plain.matchAll(/[\p{Script=Han}]|[^\s\p{P}\p{S}\p{C}\p{Script=Han}]+|[\p{P}$+<=>^`|~]/gu)) {
    const found: number[] = [];
    for (let from = 0; from < word.length;) {
      let to = word.length > MAX_WORD ? from : word.length;
      while (to > from && !ids.has((from ? '##' : '') + word.slice(from, to))) to--;
      if (to === from) { found.length = 0; break; }
      found.push(ids.get((from ? '##' : '') + word.slice(from, to))!);
      from = to;
    }
    out.push(...(found.length ? found : [null]));
  }
  return out;
}

/**
 * Null when the text is not English enough: in other languages the table still finds pieces, but unrelated
 * sentences come out alike. Foreign words fall into many pieces, and most languages use letters English lacks.
 */
export function meaning(text: string): number[] | null {
  const part = text.slice(0, MAX_CHARS);
  const words = part.match(/[\p{L}\p{N}]+/gu)?.length ?? 0;
  const foreign = part.match(/[^\P{L}a-z]/giu)?.length ?? 0;
  const found = pieces(part);
  const known = found.filter((x) => x !== null);
  if (!words || !known.length || found.length > words * MAX_PIECES + 2 || foreign > part.length * MAX_FOREIGN) return null;
  const { scales, rows } = table();
  const sum = new Array<number>(SIZE).fill(0);
  for (const id of known) for (let i = 0; i < SIZE; i++) sum[i]! += rows[id * SIZE + i]! * scales[id]!;
  return unit(sum);
}

export const builtIn: Embedder = { name: 'builtin/potion-base-8M', instant: true, embed: async (texts) => texts.map(meaning) };

const unit = (v: number[]): number[] | null => { const length = Math.hypot(...v); return length ? v.map((x) => x / length) : null; };

/** What a turn is about is mostly what the user said; the reply adds some. */
const REPLY = 0.4;
function turnMeaning(user: number[] | null, reply: number[] | null): number[] | null {
  if (!user || !reply) return user ?? reply;
  const [u, r] = [unit(user), unit(reply)];
  return u && r && unit(u.map((x, i) => x + REPLY * r[i]!));
}

/** Give rows that have none their vector, newest first: one user's when `userId` is set, else everyone's. Returns how many. */
export async function embedRows(sql: Sql, embedder: Embedder, limit: number, userId: string | null = null): Promise<number> {
  const part = (table: string, said: string, reply: string, time: string) =>
    `(select '${table}' as table, user_id::text, id, ${said} as said, ${reply} as reply, text_hash from ${table} where embedding_model is null and ($1::uuid is null or user_id = $1) order by ${time} desc limit ${limit})`;
  const pending = (await sql.query<{ table: string; user_id: string; id: string; said: string; reply: string; text_hash: string }>(
    `${part('facts', 'text', `''`, 'created_at')} union all ${part('events', `left(user_text, ${MAX_CHARS})`, `left(assistant_text, ${MAX_CHARS})`, 'received_at')}`, [userId])).rows;
  const texts = pending.flatMap((r) => [r.said, r.reply]);
  const answers = await embedAll(embedder, texts.filter((x) => x.trim()));
  const vectors = texts.map((x) => (x.trim() ? answers.shift() ?? null : null));
  const given = pending.map((r, i) => ({ ...r, vector: turnMeaning(vectors[i * 2]!, vectors[i * 2 + 1]!) }));
  for (const table of ['facts', 'events']) {
    const rows = given.filter((r) => r.table === table);
    if (rows.length) await sql.query(
      `update ${table} t set embedding = v.vec::vector, embedding_model = $5 from unnest($1::uuid[], $2::text[], $3::text[], $4::text[]) as v(user_id, id, hash, vec)
        where t.user_id = v.user_id and t.id = v.id and t.text_hash = v.hash`,
      [rows.map((r) => r.user_id), rows.map((r) => r.id), rows.map((r) => r.text_hash), rows.map((r) => r.vector && `[${r.vector.join(',')}]`), embedder.name]);
  }
  return pending.length;
}

/** One text the provider will not take must not hold up everyone else's, so it goes without a vector. */
async function embedAll(embedder: Embedder, texts: string[]): Promise<(number[] | null)[]> {
  if (!texts.length) return [];
  try {
    const vectors = await embedder.embed(texts);
    // Or the rest would be marked as done, without a vector, for good.
    if (vectors.length !== texts.length) throw new Problem(`${embedder.name} answered for ${vectors.length} of ${texts.length} texts.`);
    return vectors;
  } catch (e) {
    if (!(e instanceof RejectedInput)) throw failure(embedder.name, e);
    if (texts.length === 1) return [null];
    const half = Math.ceil(texts.length / 2);
    return [...await embedAll(embedder, texts.slice(0, half)), ...await embedAll(embedder, texts.slice(half))];
  }
}

/** How alike a model finds sentences that have nothing in common. Many never go below 0.4, and only what is above counts. */
const UNRELATED = ['The bakery opens at seven.', 'Install the database driver first.', 'My knee hurts when I run.', 'The treaty was signed in 1648.', 'She paints birds in watercolour.', 'Interest rates rose again.'];
const floors = new WeakMap<Embedder, Promise<number>>();
export function floorOf(embedder: Embedder): Promise<number> {
  if (embedder.instant) return Promise.resolve(0);
  let floor = floors.get(embedder);
  if (!floor) {
    floor = embedder.embed(UNRELATED).then((vs) => {
      const v = vs.map((x) => x && unit(x)).filter((x) => x !== null);
      const pairs = v.flatMap((a, i) => v.slice(0, i).map((b) => a.reduce((s, x, k) => s + x * b[k]!, 0)));
      return Math.min(0.9, Math.max(0, pairs.reduce((a, b) => a + b, 0) / Math.max(1, pairs.length)));
    });
    floors.set(embedder, floor);
    floor.catch(() => floors.delete(embedder));
  }
  return floor;
}
