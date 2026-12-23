import { antigravity } from './antigravity.js';
import { claudeCode } from './claude-code.js';
import { codex } from './codex.js';
import { copilot } from './copilot.js';
import { cursor } from './cursor.js';
import { geminiCli } from './gemini-cli.js';
import { museCode } from './muse-code.js';
import type { Host, HostId } from './types.js';

export const HOSTS: Record<HostId, Host> = {
  'claude-code': claudeCode, codex, antigravity, cursor, 'gemini-cli': geminiCli, copilot, 'muse-code': museCode,
};
export const hostFor = (id: string): Host | undefined => (Object.hasOwn(HOSTS, id) ? HOSTS[id as HostId] : undefined);
export * from './types.js';
