/**
 * Google Antigravity: app, CLI and IDE, which share these files.
 * Hooks: https://antigravity.google/docs/hooks/
 * MCP: https://antigravity.google/docs/mcp/
 */
import { join } from 'node:path';
import { bearer, mcpServer, mcpUrl, obj, SERVER, str, type Host } from './types.js';

const inject = (context: string) => ({ injectSteps: [{ systemMessage: { systemMessage: context } }] });

export const antigravity: Host = {
  id: 'antigravity',
  name: 'Antigravity',
  // No limit is documented, but injected steps stay in the history, so they are kept small.
  maxChars: 8_000,
  hooks: [
    { on: 'SessionStart', event: 'start' },
    // There is no prompt event. This one runs before every model call and carries the last user input;
    // the hook ignores it while that input has not changed.
    { on: 'PreInvocation', event: 'prompt' },
    { on: 'PostToolUse', event: 'tool', matcher: 'search_web|read_resource|call_mcp_tool|mcp_.*|browser_.*' },
    { on: 'Stop', event: 'stop' },
  ],
  parse(p, event) {
    const conversation = str(p.conversationId);
    if (!conversation) return null;
    const root = str(p.rootConversationId) ?? conversation;
    if (event === 'tool') {
      const call = obj(p.toolCall);
      return (call.name === 'call_mcp_tool' && obj(call.args).ServerName === SERVER) ? null : { session: root };
    }
    if (root !== conversation) return null; // A subagent.
    const workspaces = Array.isArray(p.workspacePaths) ? p.workspacePaths : [];
    return { session: conversation, cwd: str(p.cwd) ?? str(workspaces[0]), prompt: str(p.lastUserInput), unfinished: p.fullyIdle === false, transcript: str(p.transcriptPath) };
  },
  inject: { start: inject, prompt: inject },
  transcript: {
    // The payload has no answer text. The docs give the path of this file but NOT its line format,
    // which is unverified: these shapes are what other open-source memory tools read from it.
    always: true,
    line(record) {
      const message = obj(record.message);
      const role = str(record.role) ?? str(message.role) ?? str(record.type);
      if (role === 'user' || role === 'USER_INPUT') return { user: true };
      if (role !== 'assistant' && role !== 'model' && role !== 'PLANNER_RESPONSE') return {};
      return { assistant: str(record.content) ?? str(record.text) ?? str(message.content) ?? str(message.text) };
    },
  },
  edits(c) {
    const dir = join(c.root, c.scope === 'user' ? '.gemini/config' : '.agents');
    // One named group in the file is ours, whole.
    const group = Object.fromEntries(this.hooks.map(({ on, event, matcher }) => {
      const handler = { type: 'command', command: c.command(event), timeout: 5 };
      return [on, [matcher ? { matcher, hooks: [handler] } : handler]];
    }));
    return [
      { kind: 'key', file: join(dir, 'hooks.json'), path: [SERVER], value: group },
      ...mcpServer(c, join(dir, 'mcp_config.json'), { serverUrl: mcpUrl(c.url), headers: bearer(c.token) }),
    ];
  },
  next: ['Start a new conversation. In the CLI, /hooks and /mcp list what is loaded.'],
};
