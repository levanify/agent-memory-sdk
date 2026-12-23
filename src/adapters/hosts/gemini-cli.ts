/**
 * Gemini CLI.
 * Hooks: https://github.com/google-gemini/gemini-cli/blob/main/docs/hooks/reference.md
 * MCP: https://github.com/google-gemini/gemini-cli/blob/main/docs/tools/mcp-server.md
 */
import { join } from 'node:path';
import { additionalContext, bearer, isOwnTool, mcpServer, mcpUrl, nestedHooks, str, type Host } from './types.js';

export const geminiCli: Host = {
  id: 'gemini-cli',
  name: 'Gemini CLI',
  maxChars: 8_000, // No limit is documented.
  hooks: [
    { on: 'SessionStart', event: 'start' },
    { on: 'BeforeAgent', event: 'prompt' },
    { on: 'AfterTool', event: 'tool', matcher: '^(web_fetch$|google_web_search$|mcp_)' },
    { on: 'AfterAgent', event: 'stop' },
  ],
  parse(p, event) {
    const session = str(p.session_id);
    if (!session) return null;
    if (event === 'tool') return isOwnTool(str(p.tool_name) ?? '') ? null : { session };
    return { session, cwd: str(p.cwd), prompt: str(p.prompt), assistant: str(p.prompt_response) };
  },
  inject: { start: additionalContext('SessionStart'), prompt: additionalContext('BeforeAgent') },
  edits(c) {
    const settings = join(c.root, '.gemini/settings.json');
    return [
      ...nestedHooks(this, settings, 5000, c.command), // Milliseconds here.
      ...mcpServer(c, settings, { httpUrl: mcpUrl(c.url), headers: bearer(c.token) }),
    ];
  },
  next: ['Start a new Gemini CLI session. /mcp shows the agent-memory server.'],
};
