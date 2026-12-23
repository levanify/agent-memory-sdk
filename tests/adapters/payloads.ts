/**
 * One turn as each host reports it. Fields are those of the pages named at the top of each file in
 * src/adapters/hosts, except where that file says a format is unverified.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { HookEvent, HostId } from '../../src/adapters/hosts/index.js';

export interface Scenario {
  events: Partial<Record<HookEvent, Record<string, unknown>>>;
  /** A web or outside MCP tool, and the use of one of our own. Absent when the transcript tells instead. */
  outside?: Record<string, unknown>;
  own?: Record<string, unknown>;
  /** The end of a subagent's work, where the host sends it to the same hook. */
  subagentStop?: Record<string, unknown>;
  /** Where the injected text is in the output, or null when the host cannot take any. */
  injected: { start: (out: any) => unknown; prompt: ((out: any) => unknown) | null };
}

export const PROMPT = 'When do we deploy?';
export const ANSWER = 'On Fridays.';

export function scenario(host: HostId, cwd: string): Scenario {
  const jsonl = (name: string, lines: unknown[]) => {
    const file = join(cwd, name);
    writeFileSync(file, `${lines.map((l) => JSON.stringify(l)).join('\n')}\n`);
    return file;
  };
  const context = (out: any) => out.hookSpecificOutput.additionalContext;

  switch (host) {
    case 'claude-code': {
      const base = { session_id: 'abc123', transcript_path: join(cwd, 'none.jsonl'), cwd, permission_mode: 'default' };
      const stop = { ...base, hook_event_name: 'Stop', stop_hook_active: false, last_assistant_message: ANSWER, background_tasks: [], session_crons: [] };
      return {
        events: {
          start: { ...base, hook_event_name: 'SessionStart', source: 'startup', model: 'claude-opus' },
          prompt: { ...base, hook_event_name: 'UserPromptSubmit', prompt: PROMPT },
          stop,
        },
        outside: { ...base, hook_event_name: 'PostToolUse', tool_name: 'WebFetch', tool_input: {}, tool_response: {}, tool_use_id: 'toolu_1' },
        own: { ...base, hook_event_name: 'PostToolUse', tool_name: 'mcp__agent-memory__recall', tool_input: {}, tool_use_id: 'toolu_2' },
        subagentStop: { ...stop, agent_id: 'agent-1', agent_type: 'Explore', last_assistant_message: 'Found three files.' },
        injected: { start: context, prompt: context },
      };
    }
    case 'codex':
    case 'muse-code': {
      const base = { session_id: 'abc123', transcript_path: null, cwd, model: 'm', permission_mode: 'default' };
      const stop = { ...base, hook_event_name: 'Stop', turn_id: 'turn-1', stop_hook_active: false, last_assistant_message: ANSWER };
      return {
        events: {
          start: { ...base, hook_event_name: 'SessionStart', source: 'startup' },
          prompt: { ...base, hook_event_name: 'UserPromptSubmit', turn_id: 'turn-1', prompt: PROMPT },
          stop,
        },
        outside: { ...base, hook_event_name: 'PostToolUse', turn_id: 'turn-1', tool_name: 'mcp__linear__get_issue', tool_input: {}, tool_response: {}, tool_use_id: 'c1' },
        own: { ...base, hook_event_name: 'PostToolUse', turn_id: 'turn-1', tool_name: 'mcp__agent_memory__recall', tool_input: {}, tool_response: {}, tool_use_id: 'c2' },
        subagentStop: { ...stop, agent_id: 'agent-1', last_assistant_message: 'Found three files.' },
        injected: { start: context, prompt: context },
      };
    }
    case 'antigravity': {
      const transcriptPath = jsonl('transcript.jsonl', [
        { type: 'USER_INPUT', content: `<USER_REQUEST>${PROMPT}</USER_REQUEST>` },
        { type: 'PLANNER_RESPONSE', content: ANSWER },
      ]);
      const base = { conversationId: 'abc123', rootConversationId: 'abc123', workspacePaths: [cwd], transcriptPath, cwd, lastUserInput: PROMPT };
      const stop = { ...base, hookEventName: 'Stop', executionNum: 1, terminationReason: 'completed', error: '', fullyIdle: true };
      const step = (out: any) => out.injectSteps[0].systemMessage.systemMessage;
      return {
        events: {
          start: { ...base, lastUserInput: '', hookEventName: 'SessionStart' },
          prompt: { ...base, hookEventName: 'PreInvocation', invocationNum: 0, initialNumSteps: 1 },
          stop,
        },
        outside: { ...base, hookEventName: 'PostToolUse', toolCall: { id: 't1', name: 'search_web', args: {} } },
        own: { ...base, hookEventName: 'PostToolUse', toolCall: { id: 't2', name: 'call_mcp_tool', args: { ServerName: 'agent-memory' } } },
        subagentStop: { ...stop, conversationId: 'child', fullyIdle: true },
        injected: { start: step, prompt: step },
      };
    }
    case 'cursor': {
      const base = { conversation_id: 'abc123', generation_id: 'gen-1', model: 'm', cursor_version: '3.0.0', workspace_roots: [cwd], user_email: null, transcript_path: null };
      return {
        events: {
          start: { ...base, hook_event_name: 'sessionStart', session_id: 'abc123', is_background_agent: false, composer_mode: 'agent' },
          prompt: { ...base, hook_event_name: 'beforeSubmitPrompt', prompt: PROMPT, attachments: [] },
          response: { ...base, hook_event_name: 'afterAgentResponse', text: ANSWER },
          stop: { ...base, hook_event_name: 'stop', status: 'completed', loop_count: 0 },
        },
        outside: { ...base, hook_event_name: 'postToolUse', tool_name: 'WebSearch', tool_input: {}, tool_output: '', cwd },
        own: { ...base, hook_event_name: 'postToolUse', tool_name: 'MCP:recall', tool_input: {}, tool_output: '', cwd },
        injected: { start: (out) => out.additional_context, prompt: null },
      };
    }
    case 'gemini-cli': {
      const base = { session_id: 'abc123', transcript_path: join(cwd, 'none.json'), cwd, timestamp: '2026-01-01T00:00:00Z' };
      return {
        events: {
          start: { ...base, hook_event_name: 'SessionStart', source: 'startup' },
          prompt: { ...base, hook_event_name: 'BeforeAgent', prompt: PROMPT },
          stop: { ...base, hook_event_name: 'AfterAgent', prompt: PROMPT, prompt_response: ANSWER, stop_hook_active: false },
        },
        outside: { ...base, hook_event_name: 'AfterTool', tool_name: 'google_web_search', tool_input: {}, tool_response: {} },
        own: { ...base, hook_event_name: 'AfterTool', tool_name: 'mcp_agent-memory_recall', tool_input: {}, tool_response: {} },
        injected: { start: context, prompt: context },
      };
    }
    case 'copilot': {
      const transcriptPath = jsonl('events.jsonl', [
        { type: 'user.message', data: { content: 'Earlier question' } },
        { type: 'tool.execution_start', data: { toolName: 'web_fetch' } },
        { type: 'assistant.message', data: { content: 'Earlier answer' } },
        { type: 'user.message', data: { content: PROMPT } },
        { type: 'tool.execution_start', data: { toolName: 'recall', mcpServerName: 'agent-memory' } },
        { type: 'assistant.message', agentId: 'sub', data: { content: 'Subagent words' } },
        { type: 'assistant.message', data: { content: ANSWER } },
      ]);
      const base = { sessionId: 'abc123', timestamp: 1_767_225_600_000, cwd };
      const stop = { ...base, transcriptPath, stopReason: 'end_turn', stop_hook_active: false };
      return {
        events: {
          start: { ...base, source: 'startup' },
          prompt: { ...base, prompt: PROMPT, transformedPrompt: `<now/>${PROMPT}` },
          stop,
        },
        subagentStop: { ...stop, agentId: 'sub' },
        injected: { start: (out) => out.additionalContext, prompt: (out) => out.modifiedTransformedPrompt.replace(`<now/>${PROMPT}\n\n`, '') },
      };
    }
  }
}
