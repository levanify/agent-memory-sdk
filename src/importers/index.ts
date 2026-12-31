/** Every history and memory format we can read. */
import { stat } from 'node:fs/promises';
import { Effect } from 'effect';
import { agentMemory } from './agent-memory.js';
import { chatgpt } from './chatgpt.js';
import { claude } from './claude.js';
import { claudeCode } from './claude-code.js';
import { codex } from './codex.js';
import { attempt, type Importer } from './common.js';
import { markdown } from './markdown.js';
import { IMPORTERS, type ImporterName } from './names.js';

export { IMPORTERS } from './names.js';
export { newStats, type ImportBatch, type Importer, type ImportOptions, type ImportStats } from './common.js';

export const importers: Record<ImporterName, Importer> = {
  'agent-memory': agentMemory,
  chatgpt,
  claude,
  codex,
  'claude-code': claudeCode,
  markdown,
};

/** Name of the importer for this path, or undefined when none recognises it. Fails only if nothing is there. */
export const detectImporter = Effect.fnUntraced(function* (path: string) {
  yield* attempt(() => stat(path));
  for (const name of IMPORTERS) if (yield* importers[name].detect(path)) return name;
  return undefined;
});
