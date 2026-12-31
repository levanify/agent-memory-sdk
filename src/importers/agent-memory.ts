/** Our own export (Memory.exportLines in src/core/engine.ts), for moving between servers. */
import { Result } from 'effect';
import { read } from '../input.js';
import { SavedRecord } from '../types.js';
import { MAX_BATCH, MAX_BATCH_CHARS, newStats, peek, records, skip, walk, type ImportBatch, type Importer, type ImportStats } from './common.js';

const readRecord = read(SavedRecord);
const isRecord = (r: unknown): r is SavedRecord => Result.isSuccess(readRecord(r));

/** In the order of the file: a fact points to turns that come before it. */
async function* readAll(path: string, stats: ImportStats): AsyncGenerator<ImportBatch> {
  let open: SavedRecord[] = [];
  let chars = 0;
  for await (const file of walk(path, stats)) {
    if (!file.endsWith('.jsonl')) continue;
    stats.files++;
    for await (const r of records(file, stats)) {
      if (r.type === 'agent-memory') continue;
      if (!isRecord(r)) { skip(stats, 'invalid record'); continue; }
      const record: SavedRecord = r;
      const size = record.type === 'event' ? record.user.length + record.assistant.length : 300;
      if (open.length >= MAX_BATCH || (open.length && chars + size > MAX_BATCH_CHARS)) { yield { records: open }; open = []; chars = 0; }
      open.push(record);
      chars += size;
      if (record.type === 'event') stats.events++;
      if (record.type === 'fact') stats.facts++;
    }
  }
  if (open.length) yield { records: open };
}

export const agentMemory: Importer = {
  describe: 'agent-memory export (JSONL)',
  detect: (path) => peek(path, (name) => name.endsWith('.jsonl'), (r) => r.type === 'agent-memory'),
  read: (path, { stats = newStats() } = {}) => readAll(path, stats),
};
