/**
 * Codex rollouts: <sessions>/YYYY/MM/DD/rollout-<time>-<thread id>.jsonl, compressed to .jsonl.zst once cold.
 *
 * Read from the openai/codex source at 481ab934 (Dec 2026), under codex-rs/:
 *   history/src/rollout_payload.rs    a line is {timestamp, type, payload}
 *   protocol/src/protocol.rs          SessionMeta, SessionSource, UserMessageEvent, AgentMessageEvent, TurnCompleteEvent
 *   protocol/src/items.rs             UserMessage and AgentMessage items
 *   rollout/src/policy.rs             "legacy" history keeps user_message events, "paginated" keeps item_completed instead
 *   core/src/context/*.rs             markers of text Codex adds in the user's name
 * and at tag rust-v0.20.0, core/src/rollout.rs: until about September 2025 a line was a bare response item.
 */
import { basename } from 'node:path';
import { Stream } from 'effect';
import { batches, list, newStats, obj, peek, projectOf, type Reader, records, skip, str, through, toDate, turnItem, walk, type Importer, type ImportStats, type Item, type Json, type Turn } from './common.js';

const INJECTED = /^\s*(?:# AGENTS\.md instructions|<(?:user_instructions|environment_context|environments_instructions|turn_aborted|subagent_notification|agent_message_board_notification|codex_internal_context|goal_context|user_shell_command|recommended_plugins|skill|hook_prompt|external_[\w-]+)\b)/;
/** Editor extensions put the open files before this line: strip_user_message_prefix in protocol.rs. */
const REQUEST = '## My request for Codex:';

const ROLLOUT = /^rollout-.*\.jsonl(?:\.zst)?$/;

/** Reviews, spawned agents and memory jobs talk to themselves; none of it was typed by the user. */
function isSubagent(meta: Json): boolean {
  const source = obj(meta.source);
  return 'subagent' in source || 'internal' in source || ['subagent', 'guardian_review', 'memory_consolidation'].includes(str(meta.thread_source));
}

const joined = (content: unknown): string => list(content).map((c) => str(obj(c).text)).filter(Boolean).join('\n');

/** A rollout is read no further than a first header that says it is not the user's. */
const typedByUser = (stats: ImportStats) => {
  let first = true;
  return (r: Json): boolean => {
    const isHeader = first && (!('payload' in r) || r.type === 'session_meta');
    first = false;
    if (!isHeader || !isSubagent('payload' in r ? obj(r.payload) : r)) return true;
    skip(stats, 'subagent transcript');
    return false;
  };
};

type Said = { who: 'user' | 'assistant'; text: string; turn?: string; phase?: string };
/** The one or two shapes each generation uses for a message. Everything else in a rollout is machinery. */
function said(kind: string, p: Json): Said | undefined {
  if (kind === 'event_msg' && p.type === 'user_message') return { who: 'user', text: str(p.message) };
  if (kind === 'event_msg' && p.type === 'agent_message') return { who: 'assistant', text: str(p.message), phase: str(p.phase) };
  if (kind === 'event_msg' && p.type === 'item_completed') {
    const item = obj(p.item);
    if (item.type === 'UserMessage') return { who: 'user', text: joined(item.content), turn: str(p.turn_id) };
    if (item.type === 'AgentMessage') return { who: 'assistant', text: joined(item.content), turn: str(p.turn_id), phase: str(item.phase) };
  }
  if (kind === 'bare' && p.type === 'message' && (p.role === 'user' || p.role === 'assistant')) return { who: p.role, text: joined(p.content) };
  return undefined;
}

function thread(file: string, turnsSeen: Set<string>, stats: ImportStats): Reader<Json, Item> {
  let session = /([0-9a-f]{8}-[0-9a-f-]{27})(?:_[0-9a-f-]{36})?\.jsonl/.exec(file)?.[1] ?? basename(file).replace(/\.jsonl(\.zst)?$/, '');
  // Bare lines carry no time of their own, so they keep the header's.
  let at: Date | undefined;
  let project: string | undefined;
  let started = false;
  let prompts = 0;
  let open: string | undefined;
  let turn: (Turn & { commentary?: boolean }) | undefined;

  const finish = (): Item | undefined => {
    const done = turn;
    turn = undefined;
    if (!done) return undefined;
    // Forking or reverting a thread copies its earlier turns into the new file with their ids.
    if (turnsSeen.has(done.turn)) { skip(stats, 'turn copied into a fork'); return undefined; }
    if (!/^n\d+$/.test(done.turn)) turnsSeen.add(done.turn);
    return turnItem(done);
  };

  return {
    *next(r) {
      const p = 'payload' in r ? obj(r.payload) : r;
      const kind = 'payload' in r ? str(r.type) : 'bare';
      at = toDate(r.timestamp) ?? at;
      if (!started) {
        // The first header is this thread's own. A fork copies its parent's header in after it.
        started = true;
        if (kind === 'session_meta' || kind === 'bare') {
            session = str(p.id) || session;
          project = projectOf(p.cwd);
          if (kind === 'session_meta') return;
        }
      }
      if (kind === 'turn_context') { project = projectOf(p.cwd) ?? project; return; }
      if (kind === 'event_msg' && (p.type === 'task_started' || p.type === 'turn_started')) {
        const last = finish();
        if (last) yield last;
        open = str(p.turn_id) || undefined;
        return;
      }
      if (kind === 'event_msg' && (p.type === 'task_complete' || p.type === 'turn_complete' || p.type === 'turn_aborted')) {
        // What a Stop hook is given as last_assistant_message, so prefer it to our own reading.
        if (turn && str(p.last_agent_message).trim()) turn.assistant = str(p.last_agent_message).trim();
        const last = finish();
        if (last) yield last;
        open = undefined;
        return;
      }

      const message = said(kind, p);
      if (!message) return;
      const text = message.text.trim();
      if (message.who === 'assistant') {
        if (!turn || !text) return;
        // Commentary is progress notes. It counts only for a turn that never got to an answer.
        const commentary = message.phase === 'commentary';
        if (commentary && turn.assistant && !turn.commentary) return;
        turn.assistant = text;
        turn.commentary = commentary;
        return;
      }
      const cut = text.indexOf(REQUEST);
      const typed = cut >= 0 ? text.slice(cut + REQUEST.length).trim() : text;
      if (INJECTED.test(typed)) { skip(stats, 'injected message'); return; }
      if (!typed) { skip(stats, 'prompt without text'); return; }
      const id = message.turn || open;
      // Typed while the agent was working: the same turn, steered.
      if (turn && id && turn.turn === id) { turn.user += `\n\n${typed}`; return; }
      const last = finish();
      if (last) yield last;
      prompts++;
      // Rollouts are only ever appended to, so where there is no turn id the position is stable.
      turn = { session, turn: id ?? `n${prompts}`, user: typed, assistant: '', at, project };
    },
    *end() {
      const last = finish();
      if (last) yield last;
    },
  };
}

const readAll = (path: string, stats: ImportStats) => Stream.suspend(() => {
  const turnsSeen = new Set<string>();
  let previous = '';
  return walk(path, stats).pipe(Stream.filter((file) => ROLLOUT.test(basename(file))), Stream.flatMap((file) => {
    // Both can exist for a moment while Codex compresses one. The plain file sorts first.
    if (file === `${previous}.zst`) return Stream.empty;
    previous = file;
    stats.files++;
    return records(file, stats).pipe(Stream.takeWhile(typedByUser(stats)), through(() => thread(file, turnsSeen, stats)));
  }));
});

export const codex: Importer = {
  describe: 'Codex sessions (~/.codex/sessions)',
  detect: (path) => peek(path, (name) => ROLLOUT.test(name), (r) => r.type === 'session_meta' || (typeof r.id === 'string' && typeof r.timestamp === 'string')),
  read: (path, { stats = newStats() } = {}) => readAll(path, stats).pipe(batches(stats)),
};
