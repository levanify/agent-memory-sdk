/**
 * GitHub Copilot CLI. (Copilot in the cloud reads hooks from the repository only and blocks most
 * hosts by default, so it needs the project scope and an administrator who allows the memory server.)
 * Hooks: https://docs.github.com/en/copilot/reference/hooks-reference
 * MCP: https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-mcp-servers
 */
import { join } from 'node:path';
import { headersOf, inHome, mcpServer, mcpUrl, obj, SERVER, str, type Host } from './types.js';

export const copilot: Host = {
  id: 'copilot',
  name: 'GitHub Copilot',
  maxChars: 8_000, // The documented limit is 10 MiB.
  hooks: [
    { on: 'sessionStart', event: 'start' },
    // Not userPromptSubmitted, whose output is dropped for command hooks. This one sees the same
    // prompt and may rewrite what the model receives.
    { on: 'userPromptTransformed', event: 'prompt' },
    { on: 'agentStop', event: 'stop' },
  ],
  parse(p) {
    const session = str(p.sessionId);
    if (!session || p.agentId) return null;
    return { session, cwd: str(p.cwd), prompt: str(p.prompt), transcript: str(p.transcriptPath) };
  },
  inject: {
    start: (context) => ({ additionalContext: context }),
    prompt: (context, p) => (str(p.transformedPrompt) ? { modifiedTransformedPrompt: `${str(p.transformedPrompt)}\n\n${context}` } : undefined),
  },
  transcript: {
    // agentStop has no answer text. Event shapes are from GitHub's own SDK
    // (github/copilot-sdk, nodejs/src/generated/session-events.ts).
    always: true,
    line(record) {
      const data = obj(record.data);
      if (record.type === 'tool.execution_start') {
        const server = str(data.mcpServerName);
        return { external: server ? server !== SERVER : /^web_/.test(str(data.toolName) ?? '') };
      }
      if (record.agentId) return {};
      return { user: record.type === 'user.message', assistant: record.type === 'assistant.message' ? str(data.content) : undefined };
    },
  },
  edits(c) {
    const user = inHome(c, 'COPILOT_HOME', '.copilot');
    const file = c.scope === 'user' ? join(user, 'hooks/agent-memory.json') : join(c.root, '.github/hooks/agent-memory.json');
    return [
      { kind: 'need', file, path: ['version'], value: 1 },
      ...this.hooks.map(({ on, event }) => ({
        kind: 'item' as const, file, path: ['hooks', on], value: { type: 'command', command: c.command(event), timeoutSec: 5 },
      })),
      ...mcpServer(c, join(user, 'mcp-config.json'), { type: 'http', url: mcpUrl(c.url), headers: headersOf(c), tools: ['*'] }),
    ];
  },
  next: ['Start a new Copilot CLI session. /mcp shows the agent-memory server.'],
};
