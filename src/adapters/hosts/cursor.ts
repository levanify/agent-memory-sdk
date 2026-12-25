/**
 * The Cursor app, now also called Grok Build (Agents Window). Not the Grok Build terminal, which
 * names its fields differently and does not document how a hook gets the prompt or the answer.
 * Hooks: https://cursor.com/docs/hooks
 * MCP: https://cursor.com/docs/mcp
 */
import { join } from 'node:path';
import { headersOf, mcpServer, mcpUrl, str, type Host } from './types.js';

export const cursor: Host = {
  id: 'cursor',
  name: 'Cursor / Grok Build',
  maxChars: 8_000, // No limit is documented.
  hooks: [
    { on: 'sessionStart', event: 'start' },
    { on: 'beforeSubmitPrompt', event: 'prompt' },
    { on: 'postToolUse', event: 'tool', matcher: '^(WebFetch$|WebSearch$|MCP:)' },
    { on: 'afterAgentResponse', event: 'response' },
    { on: 'stop', event: 'stop' },
  ],
  parse(p, event) {
    const session = str(p.conversation_id) ?? str(p.session_id);
    if (!session) return null;
    // Tool names here do not include the server, so our three are known by their own names.
    if (event === 'tool') return /^MCP:(recall|remember|forget)$/.test(str(p.tool_name) ?? '') ? null : { session };
    const roots = Array.isArray(p.workspace_roots) ? p.workspace_roots : [];
    return { session, cwd: str(roots[0]), turn: event === 'start' ? undefined : str(p.generation_id), prompt: str(p.prompt), assistant: str(p.text) };
  },
  // beforeSubmitPrompt can only block a prompt, not add to it. After the start the model recalls through MCP.
  inject: { start: (context) => ({ additional_context: context }) },
  edits(c) {
    const dir = join(c.root, '.cursor');
    const file = join(dir, 'hooks.json');
    return [
      { kind: 'need', file, path: ['version'], value: 1 },
      ...this.hooks.map(({ on, event, matcher }) => ({
        kind: 'item' as const, file, path: ['hooks', on], value: { command: c.command(event), ...(matcher ? { matcher } : {}), timeout: 5 },
      })),
      ...mcpServer(c, join(dir, 'mcp.json'), { url: mcpUrl(c.url), headers: headersOf(c) }),
    ];
  },
  next: [
    'Start a new chat. Customize > Hooks lists the hooks.',
    'Cursor lets hooks add memory only when a chat starts. Later in the chat the agent has to call the recall tool itself.',
  ],
};
