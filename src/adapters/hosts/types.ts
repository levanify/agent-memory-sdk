import { join } from 'node:path';
import type { Edit } from '../edits.js';
import type { Env } from '../home.js';

/**
 * Our names for the moments a host can report. Hosts name and split them differently.
 * start     a session began, resumed or was compacted
 * prompt    the user sent a prompt
 * tool      a tool that reads outside content ran
 * response  the answer, on hosts that do not repeat it at the end of the turn
 * stop      the turn ended
 */
export const HOOK_EVENTS = ['start', 'prompt', 'tool', 'response', 'stop'] as const;
export type HookEvent = (typeof HOOK_EVENTS)[number];
export const HOST_IDS = ['claude-code', 'codex', 'antigravity', 'cursor', 'gemini-cli', 'copilot', 'muse-code'] as const;
export type HostId = (typeof HOST_IDS)[number];

export type Payload = Record<string, unknown>;

export interface HookInput {
  session: string;
  cwd?: string | undefined;
  /** The host's own id of the turn, given only if prompt and stop are known to carry the same one. */
  turn?: string | undefined;
  /** The host's name for the turn that ends, where only the end can tell it. An import finds the turn by it. */
  name?: string | undefined;
  prompt?: string | undefined;
  /** The prompt was written by a machine: a scheduled task, a subagent or another session. */
  external?: boolean | undefined;
  assistant?: string | undefined;
  /** The end of the turn is not final: background work will bring the agent back to it. */
  unfinished?: boolean | undefined;
  transcript?: string | undefined;
}

/** What one transcript line says about the current turn. `user` marks where a turn begins. */
export interface TranscriptLine { user?: boolean | undefined; assistant?: string | undefined; external?: boolean | undefined }

export interface ConnectContext {
  scope: 'user' | 'project';
  /** The user's home, or the project folder. */
  root: string;
  /** The host's own variables that move its config folder. Empty when the caller chose the home. */
  env: Env;
  url: string;
  token: string;
  platform: HostId;
  command: (event: HookEvent) => string;
}

export interface Host {
  id: HostId;
  name: string;
  /** Most text the host passes to the model whole. */
  maxChars: number;
  hooks: { on: string; event: HookEvent; matcher?: string }[];
  /** Null when this is not a turn of the user's: a subagent, our own tools, or another host running this host's hooks. */
  parse(payload: Payload, event: HookEvent): HookInput | null;
  /** Stdout that hands context to the model. An event is missing where the host offers no way to do that. */
  inject: Partial<Record<'start' | 'prompt', (context: string, payload: Payload) => unknown>>;
  /** `always`: the payload never has the whole story. Otherwise read only if the answer is missing. */
  transcript?: { always: boolean; line(record: Payload): TranscriptLine };
  /** Everything connect writes for this host apart from the skill. */
  edits(context: ConnectContext): Edit[];
  /** Runs hooks without the user's PATH, so the command must name its programs in full. */
  bareEnvironment?: boolean;
  next: string[];
}

export const SERVER = 'agent-memory';

export const str = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined);
export const obj = (value: unknown): Payload => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Payload : {});
/** Text of a message whose content is a string or a list of parts. */
export function textOf(content: unknown): string | undefined {
  if (!Array.isArray(content)) return str(content);
  return str(content.map((part) => obj(part)).filter((p) => p.type === 'text' || p.type === 'output_text').map((p) => str(p.text) ?? '').join('\n'));
}

/** Our own tools return what memory already holds, so using them does not make a turn external. */
export const isOwnTool = (tool: string): boolean => OWN_TOOL.test(tool);
/** Whole names, server and all: `mcp__agent-memory__recall`, and the same through our Claude plugin. */
const OWN_TOOL = /^mcp__(plugin_agent-memory_)?agent[-_]memory__(recall|remember|forget)$|^mcp_agent[-_]memory_(recall|remember|forget)$/;

/** The shape Claude Code introduced and Codex, Gemini CLI and Muse Code adopted. */
export const additionalContext = (hookEventName: string) => (context: string) => ({ hookSpecificOutput: { hookEventName, additionalContext: context } });

/** Hook registration in that same shape. `timeout` is in the host's unit. */
export const nestedHooks = (host: Pick<Host, 'hooks'>, file: string, timeout: number, command: ConnectContext['command']): Edit[] =>
  host.hooks.map(({ on, event, matcher }) => ({
    kind: 'item', file, path: ['hooks', on],
    value: { ...(matcher ? { matcher } : {}), hooks: [{ type: 'command', command: command(event), timeout }] },
  }));

export const mcpUrl = (url: string): string => `${url.replace(/\/+$/, '')}/mcp`;
/** Who the agent is, and what it is: agents of one person may share a key. */
export const headersOf = (c: ConnectContext) => ({ Authorization: `Bearer ${c.token}`, 'Agent-Memory-Platform': c.platform });

/** An MCP entry holds the token, so it only ever goes to the user's own files, never into a project. */
export const mcpServer = ({ scope }: ConnectContext, file: string, value: Payload, key = 'mcpServers'): Edit[] =>
  scope === 'user' ? [{ kind: 'key', file, path: [key, SERVER], value, secret: true }] : [];

export const inHome = (c: ConnectContext, variable: string, folder: string): string => c.env[variable] || join(c.root, folder);
