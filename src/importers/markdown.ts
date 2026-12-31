/**
 * Memories kept as Markdown: a folder or one file.
 *
 *   Claude Code auto memory   one memory per file, frontmatter `type`, and MEMORY.md as an index of links
 *                             https://code.claude.com/docs/en/memory#how-it-works
 *   Codex memories            memory_summary.md and MEMORY.md, bullets under fixed headings
 *                             openai/codex codex-rs/memories/write/templates/memories/consolidation.md
 *   a pasted list             "[date] - memory", the shape Anthropic's import prompt asks any assistant for
 *                             https://support.claude.com/en/articles/12123587-import-and-export-your-memory-from-claude
 */
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { basename, dirname, relative } from 'node:path';
import { Effect, Stream } from 'effect';
import { MAX_FACT_CHARS, type FactInput, type FactKind } from '../types.js';
import { attempt, batches, bytes, newStats, type NotReadable, oneOf, projectOf, skip, toDate, walk, type Importer, type ImportStats, type Item } from './common.js';

const MAX_FILE = 5 * 1024 * 1024;

/** The text of a small file. What cannot be read is counted, and is empty. */
export const readSmall = (content: Stream.Stream<Buffer, NotReadable>, stats: ImportStats) => Effect.suspend(() => {
  let size = 0;
  return content.pipe(Stream.takeWhile((chunk) => (size += chunk.length) <= MAX_FILE), Stream.runCollect,
    Effect.map((parts) => (size <= MAX_FILE ? Buffer.concat(parts).toString('utf8') : skip(stats, 'memory file too large') ?? '')),
    Effect.catchTag('NotReadable', ({ why }) => Effect.sync(() => skip(stats, `unreadable file (${why})`) ?? '')));
});

const KIND_OF_TYPE: Record<string, FactKind> = { user: 'profile', feedback: 'preference', project: 'project', reference: 'note' };

function kindOfHeading(heading: string): FactKind | undefined {
  if (/prefer|instruction|how i like|feedback|correction|\bstyle\b/i.test(heading)) return 'preference';
  if (/\babout\b|profile|personal|identity/i.test(heading)) return 'profile';
  if (/project/i.test(heading)) return 'project';
  return undefined;
}

/** Codex's own routing tables: file lists, search words, and a table of contents. */
const BOOKKEEPING = /^(?:rollout_summary_files|keywords|what.s in memory)$/i;

const BULLET = /^\s*(?:[-*+•]|\d{1,3}[.)])\s+(.*)$/;
const LAYOUT = /^\s*(?:```.*|~~~.*|[-*_]{3,})\s*$/;

const DATE_WORDS = /^(?:[\d\s,./:TZ+-]|\d(?:st|nd|rd|th)\b|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*)+$/i;

/** "[2025-03-14] - text", "[date unknown] - text" or "2025-03-14: text". */
function dated(text: string): { text: string; since?: Date } | undefined {
  const m = /^\[([^\]]{1,40})\]\s*[-–—:]?\s*([\s\S]+)$/.exec(text) ?? /^(\d{4}-\d\d(?:-\d\d)?)\s*[-–—:]\s+([\s\S]+)$/.exec(text);
  if (!m) return undefined;
  const when = m[1]!.trim();
  if (/unknown|not available|unavailable|no date|undated|^n\/a$/i.test(when)) return { text: m[2]! };
  // Date parsing accepts almost any words around a year, so only things written like dates get that far.
  if (!/\b(?:19|20)\d\d\b/.test(when) || !DATE_WORDS.test(when)) return undefined;
  // Spelled-out dates are read in local time unless told otherwise, which would move them by a day.
  const plain = when.replace(/(\d)(?:st|nd|rd|th)\b/, '$1');
  const since = toDate(/^\d{4}(?:-\d\d){0,2}$/.test(plain) ? plain : `${plain} UTC`) ?? toDate(plain);
  return since && { text: m[2]!, since };
}

interface Block { text: string; bullet: boolean; heading: string; kind?: FactKind; project?: string }

/** One block per top-level bullet (with what is nested under it), dated line, or paragraph. */
function blocks(body: string): Block[] {
  const out: Block[] = [];
  let headings: { level: number; text: string }[] = [];
  let project: string | undefined;
  let current: Block | undefined;
  let indentOfBullet = 0;
  let afterBlank = false;
  for (const line of body.split('\n')) {
    const heading = /^(#{1,6})\s+(.+?)\s*#*$/.exec(line);
    if (heading) {
      const level = heading[1]!.length;
      headings = [...headings.filter((h) => h.level < level), { level, text: heading[2]! }];
      if (level === 1) project = undefined;
      current = undefined;
      continue;
    }
    if (!line.trim() || LAYOUT.test(line)) { afterBlank = true; continue; }
    // Codex heads each group with "scope:" and the folder it applies to. The folder is its project.
    const applies = /^applies_to:\s*cwd=([^;]+)/.exec(line);
    if (applies) { project = projectOf(applies[1]!.trim()); continue; }
    if (/^scope:\s/.test(line) || headings.some((h) => BOOKKEEPING.test(h.text))) continue;

    const indent = line.search(/\S/);
    const nested = current?.bullet === true && indent > indentOfBullet;
    const item = nested ? undefined : BULLET.exec(line)?.[1] ?? (dated(line.trim()) && line.trim());
    if (current && item === undefined && (nested || !afterBlank)) current.text += `\n${line.trim()}`;
    else {
      const kind = headings.map((h) => kindOfHeading(h.text)).findLast((k) => k !== undefined);
      current = { text: item ?? line.trim(), bullet: item !== undefined, heading: headings.at(-1)?.text ?? '', ...(kind && { kind }), ...(project && { project }) };
      if (item !== undefined) indentOfBullet = indent;
      out.push(current);
    }
    afterBlank = false;
  }
  return out;
}

/** Markdown layout to one line of prose: nested bullets become a list with semicolons. */
const tidy = (text: string): string => text
  .replace(/^\s*(?:```|~~~).*$/gm, '')
  .replace(/^#{1,6}\s+(.+?)\s*#*$/gm, '$1:')
  .replace(/([:;,.]?)\s*\n\s*(?:[-*+•]|\d{1,3}[.)])\s+/g, (_, end: string) => (end ? `${end} ` : '; '))
  .replace(/^\[[ xX]\]\s+/, '')
  // Codex marks which task a bullet came from.
  .replace(/(?:\s*\[Task \d+\])+\s*$/, '')
  .replace(/\s+/g, ' ').trim();

/** Cut at sentence ends, then at words, then anywhere. Later pieces say what they continue. */
function split(text: string, label: string): string[] {
  if (text.length <= MAX_FACT_CHARS) return text ? [text] : [];
  const prefix = label ? `${label.slice(0, 80)} (continued): ` : '';
  const room = MAX_FACT_CHARS - prefix.length;
  const units = text.split(/(?<=[.!?。！？;])\s+/)
    .flatMap((s) => (s.length <= room ? [s] : s.split(' ')))
    .flatMap((s) => (s.length <= room ? [s] : s.match(new RegExp(`.{1,${Math.floor(room / 2)}}`, 'gsu')) ?? []));
  const out: string[] = [];
  for (const unit of units) {
    const last = out.at(-1);
    if (last !== undefined && last.length + 1 + unit.length <= room) out[out.length - 1] = `${last} ${unit}`; else out.push(unit);
  }
  return out.map((piece, i) => (i ? prefix + piece : piece));
}

/** `key: value` lines are all the memory formats use, nested one level at most, so this is not a YAML parser. */
function frontmatter(text: string): { fields: Record<string, string>; body: string } {
  const m = /^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(text);
  const fields: Record<string, string> = {};
  for (const line of m?.[1]?.split('\n') ?? []) {
    const pair = /^\s*([\w-]+):\s*(.+?)\s*$/.exec(line);
    if (pair) fields[pair[1]!] = pair[2]!.replace(/^(["'])(.*)\1$/, '$2');
  }
  return { fields, body: m ? text.slice(m[0].length) : text };
}

export interface MemoryFile { name: string; modified?: Date | undefined; project?: string | undefined }

export function factsIn(source: string, file: MemoryFile, stats: ImportStats): FactInput[] {
  const { fields, body: raw } = frontmatter(source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'));
  let body = raw.replace(/<!--[\s\S]*?-->/g, '').trim();
  // Codex's format version.
  if (file.name === 'memory_summary.md') body = body.replace(/^v1\n/, '').trim();
  if (!body) { if (source) skip(stats, 'empty memory file'); return []; }
  // Claude Code's MEMORY.md only links to the files that hold the memories. Codex's holds the memories.
  if (file.name === 'MEMORY.md' && /^\s*(?:[-*+]\s+)?\[[^\]]*\]\([^)]*\.md\)/m.test(body)) { skip(stats, 'index file'); return []; }

  const modified = toDate(fields.modified) ?? file.modified;
  const fact = (text: string, kind: FactKind, project = file.project, since = modified): FactInput =>
    ({ text, kind, ...(project && { project }), ...(since && { since }) });

  const typed = KIND_OF_TYPE[fields.type ?? ''];
  if (typed) return split(tidy(body), fields.name ?? '').map((text) => fact(text, typed));

  const found = blocks(body);
  const whole = tidy(body);
  if (!found.some((b) => b.bullet) && whole.length <= MAX_FACT_CHARS) return found.length ? [fact(whole, found[0]!.kind ?? 'note', found[0]!.project ?? file.project)] : [];
  return found.flatMap((b) => {
    const { text, since } = dated(b.text) ?? { text: b.text, since: undefined };
    const plain = tidy(text);
    // "vitest" under "Test runner" says nothing without its heading.
    const full = plain && b.heading && plain.split(' ').length < 4 ? `${b.heading}: ${plain}` : plain;
    return split(full, b.heading).map((piece) => fact(piece, b.kind ?? 'note', b.project ?? file.project, since ?? modified));
  });
}

const isText = (path: string): boolean => /\.(?:md|markdown|txt)$/i.test(path);

const readAll = (path: string, project: string | undefined, stats: ImportStats) => Stream.unwrap(Effect.gen(function* () {
  const files = yield* walk(path, stats).pipe(Stream.filter(isText), Stream.runCollect);
  // Beside its memories Codex keeps the raw notes they were made from, and skills.
  const codexFolders = files.filter((f) => basename(f) === 'memory_summary.md').map((f) => dirname(f));
  const isWorkingFile = (file: string): boolean => codexFolders.some((folder) =>
    /^(?:raw_memories\.md$|phase2_workspace_diff\.md$|rollout_summaries[\\/]|skills[\\/])/.test(relative(folder, file)));

  const seen = new Set<string>();
  return Stream.fromIterable(files).pipe(Stream.mapEffect(Effect.fnUntraced(function* (file) {
    if (isWorkingFile(file)) { skip(stats, 'Codex working file'); return []; }
    stats.files++;
    const text = yield* readSmall(bytes(() => createReadStream(file)), stats);
    const { mtime: modified } = yield* attempt(() => stat(file));
    return factsIn(text, { name: basename(file), modified, ...(project && { project }) }, stats).filter((fact) => {
      const key = `${fact.project ?? ''}\n${fact.text.toLowerCase()}`;
      if (seen.has(key)) { skip(stats, 'repeated fact'); return false; }
      seen.add(key);
      return true;
    });
  }), { concurrency: 1 }), Stream.flatMap(Stream.fromIterable), Stream.map((fact): Item => ({ fact })));
}));

export const markdown: Importer = {
  describe: 'Markdown memories (Claude Code or Codex memory folder, or a pasted list)',
  detect: (path) => walk(path, newStats()).pipe(oneOf(Infinity, isText)),
  read: (path, { stats = newStats(), project } = {}) => readAll(path, project, stats).pipe(batches(stats)),
};
