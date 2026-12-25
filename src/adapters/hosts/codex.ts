/**
 * Codex CLI, IDE extension and desktop app.
 * Hooks: https://learn.chatgpt.com/docs/hooks, with exact schemas in openai/codex, codex-rs/hooks/schema/generated
 * MCP: https://learn.chatgpt.com/docs/extend/mcp
 */
import { join } from 'node:path';
import { additionalContext, headersOf, inHome, isOwnTool, mcpUrl, nestedHooks, obj, SERVER, str, textOf, type Host } from './types.js';

export const codex: Host = {
  id: 'codex',
  name: 'Codex',
  // About 2,500 tokens; beyond that Codex shows the model a preview instead.
  maxChars: 8_000,
  hooks: [
    { on: 'SessionStart', event: 'start' },
    { on: 'UserPromptSubmit', event: 'prompt' },
    { on: 'PostToolUse', event: 'tool', matcher: '^mcp__.*' },
    { on: 'Stop', event: 'stop' },
  ],
  parse(p, event) {
    const session = str(p.session_id);
    if (!session) return null;
    if (event === 'tool') return isOwnTool(str(p.tool_name) ?? '') ? null : { session };
    if (p.agent_id) return null;
    return { session, cwd: str(p.cwd), turn: str(p.turn_id), prompt: str(p.prompt), assistant: str(p.last_assistant_message), transcript: str(p.transcript_path) };
  },
  inject: { start: additionalContext('SessionStart'), prompt: additionalContext('UserPromptSubmit') },
  transcript: {
    // Web search runs at OpenAI and never reaches a hook, so the session file is the only sign of it.
    // Line shapes are from Codex's source (protocol.rs, models.rs), which its docs call unstable: if
    // they change, turns with a web search are no longer marked, and nothing else breaks.
    always: true,
    line(record) {
      const item = obj(record.payload);
      if (record.type === 'event_msg') return { user: item.type === 'task_started' || item.type === 'turn_started' };
      if (record.type !== 'response_item') return {};
      return { external: item.type === 'web_search_call', assistant: item.type === 'message' && item.role === 'assistant' ? textOf(item.content) : undefined };
    },
  },
  edits(c) {
    const dir = c.scope === 'user' ? inHome(c, 'CODEX_HOME', '.codex') : join(c.root, '.codex');
    const hooks = nestedHooks(this, join(dir, 'hooks.json'), 5, c.command);
    if (c.scope === 'project') return hooks;
    const quoted = (s: string) => JSON.stringify(s); // Also a valid TOML string.
    return [...hooks, {
      kind: 'toml', file: join(dir, 'config.toml'), table: `mcp_servers.${SERVER}`, secret: true,
      text: `[mcp_servers.${SERVER}]\nurl = ${quoted(mcpUrl(c.url))}\nhttp_headers = { ${Object.entries(headersOf(c)).map(([k, v]) => `${k} = ${quoted(v)}`).join(', ')} }`,
    }];
  },
  next: ['Open Codex, type /hooks, and trust the four agent-memory hooks. Codex skips them until you do, and asks again if they change.'],
};
