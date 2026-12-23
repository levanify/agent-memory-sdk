/**
 * Meta Muse Code.
 * Event names, the settings file and MCP: https://dev.meta.ai/docs/muse-code/extending and /configuration
 *
 * UNVERIFIED in Meta's docs: the fields of the payload, the output shape and the timeout unit. Meta
 * documents none of them. These are what several open-source tools captured from Muse Code 1.2 to
 * 1.4, and match Codex. If they are wrong the hook does nothing.
 */
import { join } from 'node:path';
import { additionalContext, bearer, isOwnTool, mcpServer, mcpUrl, nestedHooks, str, type Host } from './types.js';

export const museCode: Host = {
  id: 'muse-code',
  name: 'Muse Code',
  maxChars: 8_000, // No limit is documented.
  hooks: [
    { on: 'SessionStart', event: 'start' },
    { on: 'UserPromptSubmit', event: 'prompt' },
    { on: 'PostToolUse', event: 'tool', matcher: '^(web_|mcp__).*' },
    { on: 'Stop', event: 'stop' },
  ],
  parse(p, event) {
    const session = str(p.session_id);
    if (!session) return null;
    if (event === 'tool') return isOwnTool(str(p.tool_name) ?? '') ? null : { session };
    if (p.agent_id) return null;
    return { session, cwd: str(p.cwd), turn: str(p.turn_id), prompt: str(p.prompt), assistant: str(p.last_assistant_message) };
  },
  inject: { start: additionalContext('SessionStart'), prompt: additionalContext('UserPromptSubmit') },
  edits(c) {
    if (c.scope === 'project') return nestedHooks(this, join(c.root, '.muse/hooks.json'), 5, c.command);
    const settings = join(c.env.XDG_CONFIG_HOME || join(c.root, '.config'), 'muse/settings.json');
    return [
      { kind: 'need', file: settings, path: ['schema_version'], value: 1 }, // Without it every muse command fails.
      ...nestedHooks(this, settings, 5, c.command),
      // Optional, because Muse refuses to run at all while a required server is down.
      ...mcpServer(c, settings, { transport: 'streamable_http', url: mcpUrl(c.url), headers: bearer(c.token), mode: 'optional' }, 'mcp_servers'),
    ];
  },
  bareEnvironment: true, // Documented: "a cleared environment with a small allowlist".
  next: ['Start a new Muse Code session. /mcp shows the agent-memory server.'],
};
