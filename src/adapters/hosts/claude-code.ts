/**
 * Claude Code, and the Claude app and Cowork through the plugin.
 * Payloads, output and matchers: https://code.claude.com/docs/en/hooks
 * MCP: https://code.claude.com/docs/en/mcp
 */
import { join } from 'node:path';
import { claudeTurn, machineMade } from '../../turns.js';
import { additionalContext, headersOf, inHome, isOwnTool, mcpServer, mcpUrl, nestedHooks, obj, str, textOf, type Host } from './types.js';

export const claudeCode: Host = {
  id: 'claude-code',
  name: 'Claude Code',
  maxChars: 10_000,
  hooks: [
    { on: 'SessionStart', event: 'start' },
    { on: 'UserPromptSubmit', event: 'prompt' },
    { on: 'PostToolUse', event: 'tool', matcher: '^(WebFetch$|WebSearch$|mcp__)' },
    { on: 'Stop', event: 'stop' },
  ],
  parse(p, event) {
    // The Cursor app and the Grok terminal run Claude's hooks too. Those turns are not Claude's.
    if ('cursor_version' in p || 'hookEventName' in p) return null;
    const session = str(p.session_id);
    if (!session) return null;
    // A subagent's web reading still ends up in the user's turn, so only its other events are ignored.
    if (event === 'tool') return isOwnTool(str(p.tool_name) ?? '') ? null : { session };
    if (p.agent_id) return null;
    const prompt = str(p.prompt);
    const machine = prompt !== undefined && machineMade(prompt);
    return {
      session,
      // Only at the end: the docs do not promise that it is already the new one at UserPromptSubmit.
      name: event === 'stop' ? claudeTurn(p) : undefined,
      cwd: str(p.cwd), prompt: machine ? '' : prompt, external: machine, assistant: str(p.last_assistant_message), transcript: str(p.transcript_path),
    };
  },
  inject: { start: additionalContext('SessionStart'), prompt: additionalContext('UserPromptSubmit') },
  transcript: {
    // Only for versions without last_assistant_message. The line format is not documented.
    always: false,
    line(record) {
      if (record.isSidechain || record.isMeta) return {};
      const content = obj(record.message).content;
      const toolResult = Array.isArray(content) && content.some((part) => obj(part).type === 'tool_result');
      return record.type === 'user' ? { user: !toolResult } : record.type === 'assistant' ? { assistant: textOf(content) } : {};
    },
  },
  edits(c) {
    const settings = c.scope === 'user' ? join(inHome(c, 'CLAUDE_CONFIG_DIR', '.claude'), 'settings.json') : join(c.root, '.claude/settings.local.json');
    return [
      ...nestedHooks(this, settings, 5, c.command),
      ...mcpServer(c, join(c.env.CLAUDE_CONFIG_DIR || c.root, '.claude.json'), { type: 'http', url: mcpUrl(c.url), headers: headersOf(c) }),
    ];
  },
  next: ['Start a new Claude Code session. /hooks lists the hooks and /mcp shows the agent-memory server.'],
};
