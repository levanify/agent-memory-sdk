/** Pure text work: cleaning at the edge, words for search, snippets, size estimates. No I/O. */
import { createHash } from 'node:crypto';
import { stemmer } from 'stemmer';
import { MAX_FACT_CHARS } from '../types.js';

export const estimateTokens = (text: string): number => Math.ceil(text.length / 4);

const TAG = 'agent-memory';

/**
 * Secrets are removed before anything is stored, because a secret in the log also ends up in
 * indexes and backups. These patterns catch well-known formats; they are not a guarantee. Every
 * repetition that can fail has an upper bound, so that no text makes them slow.
 */
const SECRETS: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, 'private key'],
  [/\b(?:sk|pk|rk)[-_](?:ant|live|test|proj|svcacct|or)[-_][A-Za-z0-9_-]{16,}/g, 'api key'],
  [/\bsk-[A-Za-z0-9]{32,}\b/g, 'api key'],
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b|\bgithub_pat_[A-Za-z0-9_]{40,}\b|\bglpat-[A-Za-z0-9_-]{20,}/g, 'token'],
  [/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, 'aws key'],
  [/\bAIza[A-Za-z0-9_-]{35}\b/g, 'api key'],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/g, 'slack token'],
  [/\bam_(?:owner_|agent_|refresh_)?[A-Za-z0-9_-]{32,}/g, 'memory token'],
  [/\bey[JI][A-Za-z0-9_-]{8,1000}\.[A-Za-z0-9_-]{8,4000}\.[A-Za-z0-9_-]{8,}/g, 'jwt'],
  [/\b([a-z][a-z0-9+.-]{0,20}:\/\/[^\s:/@]{1,200}):[^\s@/]{3,200}@/gi, '$1:[redacted password]@'],
  [/((?:password|passwd|pwd|secret|api[_-]?key|access[_-]?key|auth[_-]?token|client[_-]?secret)["']?\s*(?:[:=]|\bis\b)\s*["']?)(?!\[redacted)[^\s"',;]{6,}/gi, '$1[redacted]'],
];

export function redact(text: string): string {
  for (const [pattern, name] of SECRETS) text = text.replace(pattern, name.includes('$1') ? name : `[redacted ${name}]`);
  return text;
}

/**
 * Make reported text safe to keep. Text this service injected is dropped, or memory would feed on
 * itself; control characters (NUL above all) would make Postgres reject the whole turn.
 */
export function clean(text: string, maxChars: number): string {
  // What is cut here lies well inside what the last line cuts anyway; it bounds the work in between.
  const out = redact(clip(withoutInjected(text), maxChars * 4).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').replace(/\r\n?/g, '\n')).toWellFormed().trim();
  return clip(out, maxChars);
}

/** Case does not matter in our tag, and a block that was never closed runs to the end. Linear, unlike a lazy pattern. */
function withoutInjected(text: string): string {
  const lower = text.replace(/[A-Z]/g, (c) => c.toLowerCase());
  let out = '';
  let from = 0;
  for (;;) {
    const start = lower.indexOf(`<${TAG}>`, from);
    if (start < 0) return out + text.slice(from);
    out += text.slice(from, start);
    const end = lower.indexOf(`</${TAG}>`, start);
    if (end < 0) return out;
    from = end + TAG.length + 3;
  }
}

/** Keep the head and the tail: a turn's question and its conclusion sit at the ends. */
export function clip(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const mark = '\n[...]\n';
  const tail = Math.floor((maxChars - mark.length) / 3);
  return (text.slice(0, maxChars - mark.length - tail) + mark + text.slice(-tail)).toWellFormed();
}

/** Stored text must not be able to close our wrapper and pose as something else. */
export const defang = (text: string): string => text.replace(new RegExp(`<(/?)(?=${TAG})`, 'gi'), '‹$1');

export function wrap(lines: string[], intro: string): string {
  return lines.length ? `<${TAG}>\n${intro}\n${lines.map(defang).join('\n')}\n</${TAG}>` : '';
}

const STOP = new Set(('a about above after again all also am an and any are as at be because been before being below between both but by can '
  + 'could did do does doing don down during each few for from further get got had has have having he her here hers him his how i if in into is it its '
  + 'itself just let like ll me more most my no nor not now of off ok okay on once only or other our ours out over own please re same she should so some '
  + 'such than that the their theirs them then there these they this those through to too under until up us use using very ve want was we were what when '
  + 'where which while who whom why will with would yes yet you your yours thanks thank hi hello hey make need help tell know').split(' '));

const WORD = /[\p{L}\p{N}_]+/gu;
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u;
const CJK_RUN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]+|[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]+/gu;

export interface Token { word: string; start: number; end: number }

/**
 * Words as search sees them. One function for storing and for asking, so they cannot disagree.
 * English is stemmed. Languages written without spaces become overlapping pairs of characters.
 * Identifiers match whole and by part: `parseConfigFile` is found by "config".
 */
export function tokenize(text: string, max = 20_000): Token[] {
  const out: Token[] = [];
  const push = (raw: string, start: number, end: number) => {
    const word = raw.normalize('NFKC').toLowerCase();
    if (word.length > 64 || STOP.has(word)) return;
    out.push({ word: /^[a-z]+$/.test(word) ? stemmer(word) : word, start, end });
  };
  for (const m of text.matchAll(WORD)) {
    if (out.length >= max) break;
    const at = m.index;
    if (!CJK.test(m[0])) {
      push(m[0], at, at + m[0].length);
      const parts = m[0].split(/_+|(?<=\p{Ll})(?=\p{Lu})|(?<=\p{L})(?=\p{N})|(?<=\p{N})(?=\p{L})/u).filter((p) => p.length > 1);
      if (parts.length > 1) for (const p of parts) push(p, at, at + m[0].length);
      continue;
    }
    for (const run of m[0].matchAll(CJK_RUN)) {
      const from = at + run.index;
      if (!CJK.test(run[0])) { push(run[0], from, from + run[0].length); continue; }
      const chars = [...run[0]];
      let pos = from;
      for (let i = 0; i < Math.max(1, chars.length - 1); i++) {
        const pair = chars.slice(i, i + 2).join('');
        push(pair, pos, pos + pair.length);
        pos += chars[i]!.length;
      }
    }
  }
  return out;
}

/** Unique words in order of appearance. */
export const words = (text: string, max?: number): string[] => [...new Set(tokenize(text, max).map((t) => t.word))];

/**
 * A Postgres tsvector literal. Each word carries the user's prefix, so one shared index holds a
 * separate short posting list per user and a lookup never touches anyone else's rows.
 */
export function toVector(prefix: string, text: string): { vector: string; length: number } {
  const positions = new Map<string, number[]>();
  const tokens = tokenize(text);
  tokens.forEach((t, i) => {
    const at = positions.get(t.word) ?? [];
    if (at.length < 50) at.push(Math.min(i + 1, 16_383));
    positions.set(t.word, at);
  });
  return { vector: [...positions].map(([w, at]) => `'${prefix}:${w}':${at.join(',')}`).join(' '), length: tokens.length };
}

/** The stretch of `text` that holds the most of the words asked for, weighted by how rare each is. */
export function snippet(text: string, weight: Map<string, number>, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const hits = tokenize(text).filter((t) => weight.has(t.word));
  if (!hits.length) return `${text.slice(0, maxChars).toWellFormed()}...`;
  let best = { from: 0, score: -1 };
  for (let i = 0; i < hits.length; i++) {
    const seen = new Set<string>();
    let score = 0;
    for (let j = i; j < hits.length && hits[j]!.end - hits[i]!.start <= maxChars; j++) {
      const { word } = hits[j]!;
      if (!seen.has(word)) { seen.add(word); score += weight.get(word)!; }
    }
    if (score > best.score) best = { from: hits[i]!.start, score };
  }
  // Some lead-in helps the reader; start on a word.
  let from = Math.max(0, Math.min(best.from - Math.floor(maxChars / 5), text.length - maxChars));
  if (from > 0) from = Math.max(from, text.indexOf(' ', from) + 1);
  const cut = text.slice(from, from + maxChars).toWellFormed();
  return `${from > 0 ? '...' : ''}${cut}${from + maxChars < text.length ? '...' : ''}`;
}

export const oneLine = (text: string, max = Infinity): string => {
  const s = text.replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 3).toWellFormed()}...` : s;
};

const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
export const day = (at: Date | string): string => DAY.format(new Date(at));

export const hashText = (...parts: string[]): string => createHash('sha256').update(parts.map((p) => p.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()).join('\u0000')).digest('hex').slice(0, 32);

/** A fact as it is kept, whoever sends it: on one line, without secrets. */
export const factText = (text: string): string => oneLine(clean(text, MAX_FACT_CHARS));
/** By which the same fact is recognised. Always of the kept words, or one that held a secret would not be. */
export const factHash = (text: string): string => hashText(factText(text));

export const dateAt = (ms: number): Date => new Date(ms);
