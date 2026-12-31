/**
 * The ChatGPT data export: conversations.json, or conversations-000.json and on, in a zip.
 *
 * OpenAI does not document the format. It is taken from convoviz at 2128536b, which records where each fact comes from:
 *   https://github.com/mohamed-chs/convoviz/blob/main/docs/dev/export-format.md   (shards, missing `children`, channels)
 *   https://github.com/mohamed-chs/convoviz/blob/main/src/convoviz/chatgpt/parse.py   (hidden and tool messages, preambles)
 */
import { Effect, Stream } from 'effect';
import { batches, broken, isObject, list, newStats, obj, parse, skip, str, toDate, turnItem, type Importer, type ImportStats, type Item, type Json, type Turn } from './common.js';
import { branch, conversationFiles, conversations, exportFiles, latestLeaf, looksLike } from './export-files.js';

const THINKING = new Set(['thoughts', 'reasoning_recap']);
/** Asset pointers are objects without text, so pictures drop out and voice transcripts stay. */
const partsText = (parts: unknown): string => list(parts).map((p) => (typeof p === 'string' ? p : str(obj(p).text))).filter(Boolean).join('\n');

/** Answers carry private-use marks around citations: U+E200 kind U+E202 payload U+E201. Only an entity's payload is part of the sentence. */
const unmark = (text: string): string => text
  .replace(/\uE200([^\uE200\uE201]*)\uE201/g, (_, mark: string) => {
    const [kind, payload = ''] = mark.split('\uE202');
    if (kind !== 'entity') return '';
    return str(list(parse(payload))[1]);
  })
  .replace(/[\uE200-\uE204]/g, '');

/** The text a person saw in this message, or '' for scaffolding, tool traffic and thinking. */
function visible(m: Json, role: string): string {
  const content = obj(m.content);
  const meta = obj(m.metadata);
  const type = str(content.content_type) || 'text';
  if (meta.is_visually_hidden_from_conversation === true || (type !== 'text' && type !== 'multimodal_text')) return '';
  if (role === 'user') return partsText(content.parts).trim();
  // Sent to a tool, or a progress note: neither is the answer.
  if ((str(m.recipient) || 'all') !== 'all' || m.channel === 'commentary' || meta.is_thinking_preamble_message === true) return '';
  // Interactive replies keep widget markup in `parts` and the readable version here.
  const readable = str(obj(meta.model_dil_v2).fallbackMarkdown).replace(/<escape>([\s\S]*?)<\/escape>/g, '$1');
  return unmark(readable || partsText(content.parts)).trim();
}

function* readConversation(c: Json, stats: ImportStats): Generator<Item> {
  const session = str(c.conversation_id) || str(c.id);
  if (!session || !isObject(c.mapping)) { skip(stats, 'conversation without an id or messages'); return; }
  const nodes = c.mapping;
  const message = (id: string): Json => obj(obj(nodes[id]).message);
  const parents = new Map<string, string | undefined>();
  for (const [id, node] of Object.entries(nodes)) parents.set(id, str(obj(node).parent) || undefined);
  // Exports from before 2026 may give only the link from parent to child.
  for (const [id, node] of Object.entries(nodes)) {
    for (const child of list(obj(node).children)) if (typeof child === 'string' && parents.has(child) && !parents.get(child)) parents.set(child, id);
  }
  const current = str(c.current_node);
  const path = branch(parents, parents.has(current) ? current : latestLeaf(parents, (id) => toDate(message(id).create_time)));

  let turn: Turn | undefined;
  let found = false;
  for (const [i, id] of path.entries()) {
    const m = message(id);
    const role = str(obj(m.author).role);
    if (role === 'user') {
      const text = visible(m, role);
      if (!text) {
        // Custom instructions are stored as a hidden user message and start nothing.
        if (obj(m.metadata).is_visually_hidden_from_conversation === true || str(obj(m.content).content_type).endsWith('_context')) continue;
        skip(stats, 'prompt without text');
      }
      if (turn) yield turnItem(turn);
      found = true;
      turn = text ? { session, turn: str(m.id) || id, user: text, assistant: '', at: toDate(m.create_time) ?? toDate(c.create_time) } : undefined;
    } else if (role === 'assistant' && turn) {
      // Each run of a scheduled task is an answer to nobody.
      if (obj(m.metadata).automation_id) { skip(stats, 'scheduled run'); continue; }
      // The 2026 export dropped the preamble flag but kept the preambles: a reply followed by thinking is one.
      const next = path[i + 1];
      if (next && THINKING.has(str(obj(message(next).content).content_type))) continue;
      turn.assistant = visible(m, role) || turn.assistant;
    }
  }
  if (turn) yield turnItem(turn);
  if (!found) skip(stats, 'conversation without prompts');
}

const readAll = (path: string, stats: ImportStats) => Stream.unwrap(Effect.map(exportFiles(path, stats), (all) => {
  const files = conversationFiles(all);
  if (!files.length) return Stream.fail(broken('No conversations.json here. Give the zip OpenAI sent, or the folder it unpacks to.'));
  return Stream.flatMap(conversations(files, stats), (conversation) => Stream.fromIterable(readConversation(conversation, stats)));
}));

export const chatgpt: Importer = {
  describe: 'ChatGPT data export (zip or folder)',
  detect: (path) => looksLike(path, (c) => isObject(c.mapping)),
  read: (path, { stats = newStats() } = {}) => readAll(path, stats).pipe(batches(stats)),
};
