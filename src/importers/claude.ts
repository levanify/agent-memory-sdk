/**
 * The claude.ai data export (conversations.json, plus memory) and the separate "Export memory" zip of Markdown files.
 *
 * Anthropic documents what is in the exports but not their format:
 *   https://support.claude.com/en/articles/9450526-export-your-claude-data
 *   https://support.claude.com/en/articles/12123587-import-and-export-your-memory-from-claude
 * The format is taken from convoviz at 2128536b, which records where each fact comes from:
 *   https://github.com/mohamed-chs/convoviz/blob/main/docs/dev/claude-export-format.md
 *   https://github.com/mohamed-chs/convoviz/blob/main/src/convoviz/claude/   (parse.py for messages, extras.py for memory)
 * and agrees with https://docs.rs/pond-db/0.3.2/src/pond/adapter/claude_ai_export.rs.html.
 */
import { basename } from 'node:path';
import { Effect, Stream } from 'effect';
import { batches, broken, countBroken, isObject, list, newStats, obj, skip, str, toDate, turnItem, type Importer, type ImportStats, type Item, type Json, type Turn } from './common.js';
import { branch, conversationFiles, conversations, exportFiles, jsonItems, latestLeaf, looksLike, type ExportFile } from './export-files.js';
import { factsIn, readSmall } from './markdown.js';

const isSpeech = (b: Json): boolean => b.type === 'text' || b.type === 'voice_note';
const isTool = (b: Json): boolean => b.type === 'tool_use' || b.type === 'tool_result';

function textOf(m: Json, role: 'user' | 'assistant'): string {
  const blocks = list(m.content).map(obj);
  const say = (some: Json[]): string => some.filter(isSpeech).map((b) => str(b.text)).filter(Boolean).join('\n').trim();
  // One assistant message holds the whole turn, tools included. What follows the last tool is the answer.
  const answer = role === 'assistant' ? say(blocks.slice(blocks.findLastIndex(isTool) + 1)) : '';
  // `text` repeats the blocks, and is all there is in old exports.
  return answer || say(blocks) || str(m.text).trim();
}

function* readConversation(c: Json, stats: ImportStats): Generator<Item> {
  const session = str(c.uuid);
  if (!session) { skip(stats, 'conversation without an id or messages'); return; }
  const messages = new Map<string, Json>();
  for (const [i, m] of list(c.chat_messages).entries()) {
    if (isObject(m)) messages.set(str(m.uuid) || `message-${i}`, m); else skip(stats, 'malformed record');
  }
  const time = (id: string): Date | undefined => toDate(messages.get(id)?.created_at);
  let path: string[];
  if ([...messages.values()].some((m) => 'parent_message_uuid' in m)) {
    // Since spring 2026 edits and retries are exported too, as siblings. A first message has a parent that does not exist.
    const parents = new Map([...messages].map(([id, m]) => [id, str(m.parent_message_uuid) || undefined]));
    const current = str(c.current_leaf_message_uuid);
    path = branch(parents, parents.has(current) ? current : latestLeaf(parents, time));
  } else {
    path = [...messages.keys()].sort((a, b) => (time(a)?.getTime() ?? 0) - (time(b)?.getTime() ?? 0));
  }

  let turn: Turn | undefined;
  let found = false;
  for (const id of path) {
    const m = messages.get(id)!;
    if (m.sender === 'human') {
      const blocks = list(m.content).map(obj);
      if (blocks.length && blocks.every(isTool)) continue;
      const text = textOf(m, 'user');
      if (turn) yield turnItem(turn);
      if (!text) skip(stats, 'prompt without text');
      found = true;
      turn = text ? { session, turn: id, user: text, assistant: '', at: toDate(m.created_at) ?? toDate(c.created_at) } : undefined;
    } else if (m.sender === 'assistant' && turn) {
      turn.assistant = textOf(m, 'assistant') || turn.assistant;
    }
  }
  if (turn) yield turnItem(turn);
  if (!found) skip(stats, 'conversation without prompts');
}

const MEMORY_JSON = /(?:^|\/)memories(?:-\d+)?(?:\.json|\/[^/]+\.json)$/i;

/** Memory is JSON inside the data export and Markdown files in the memory export. */
function memoryFiles(files: ExportFile[]): { json: ExportFile[]; markdown: ExportFile[] } {
  // Next to conversations, other Markdown is artifacts and project documents, not memory.
  const alone = !conversationFiles(files).length;
  return {
    json: files.filter((f) => MEMORY_JSON.test(f.name)),
    markdown: files.filter((f) => /\.md$/i.test(f.name) && (alone || /memor/i.test(f.name))),
  };
}

const readMemory = (files: ExportFile[], stats: ImportStats) => {
  const { json, markdown } = memoryFiles(files);
  const inJson = Stream.fromIterable(json).pipe(Stream.flatMap((file) => {
    stats.files++;
    return file.content.pipe(jsonItems(stats), countBroken(stats));
  }), Stream.map(obj), Stream.flatMap((memory) => Stream.fromIterable([
    ...factsIn(str(memory.conversations_memory), { name: 'summary' }, stats),
    ...list(memory.memory_files).map(obj).flatMap((entry) => factsIn(str(entry.content), { name: basename(str(entry.path)), modified: toDate(entry.updated_at) }, stats)),
  ])));
  const inMarkdown = Stream.fromIterable(markdown).pipe(Stream.flatMap((file) => {
    stats.files++;
    return Stream.fromIterableEffect(Effect.map(readSmall(file.content, stats), (text) => factsIn(text, { name: basename(file.name), modified: file.modified }, stats)));
  }));
  return Stream.concat(inJson, inMarkdown).pipe(Stream.map((fact): Item => ({ fact })));
};

const readAll = (path: string, stats: ImportStats) => Stream.unwrap(Effect.map(exportFiles(path, stats), (files) => {
  const chats = conversationFiles(files);
  const memory = memoryFiles(files);
  if (!chats.length && !memory.json.length && !memory.markdown.length) {
    return Stream.fail(broken('No conversations.json or memory files here. Give the zip Anthropic sent, or the folder it unpacks to.'));
  }
  return Stream.concat(Stream.flatMap(conversations(chats, stats), (conversation) => Stream.fromIterable(readConversation(conversation, stats))), readMemory(files, stats));
}));

export const claude: Importer = {
  describe: 'Claude data or memory export (zip or folder)',
  // Loose Markdown is the markdown importer's; only a zip of it is Claude's memory export.
  detect: (path) => looksLike(path, (c) => Array.isArray(c.chat_messages), (files) => {
    const { json, markdown } = memoryFiles(files);
    return json.length > 0 || (/\.zip$/i.test(path) && markdown.length > 0);
  }),
  read: (path, { stats = newStats() } = {}) => readAll(path, stats).pipe(batches(stats)),
};
