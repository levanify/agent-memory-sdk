/** Every history and memory format we can read. The names double as the platform an import is filed under. */
import { stat } from 'node:fs/promises';
import { agentMemory } from './agent-memory.js';
import { chatgpt } from './chatgpt.js';
import { claude } from './claude.js';
import { claudeCode } from './claude-code.js';
import { codex } from './codex.js';
import type { Importer } from './common.js';
import { markdown } from './markdown.js';

export { newStats, type ImportBatch, type Importer, type ImportOptions, type ImportStats } from './common.js';

/** Most specific first: detectImporter takes the first that recognises the path, and Markdown is everywhere. */
export const importers: Record<string, Importer> = {
  'agent-memory': agentMemory,
  chatgpt,
  claude,
  codex,
  'claude-code': claudeCode,
  markdown,
};

/** Name of the importer for this path, or undefined when none recognises it. Throws only if nothing is there. */
export async function detectImporter(path: string): Promise<string | undefined> {
  await stat(path);
  for (const [name, importer] of Object.entries(importers)) if (await importer.detect(path)) return name;
  return undefined;
}
