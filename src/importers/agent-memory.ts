/** Our own export (Memory.exportLines in src/core/engine.ts), for moving between servers. */
import { Result, Stream } from 'effect';
import { read } from '../input.js';
import { SavedRecord } from '../types.js';
import { MAX_BATCH, MAX_BATCH_CHARS, newStats, peek, type Reader, records, skip, through, walk, type ImportBatch, type Importer, type ImportStats, type Json } from './common.js';

const readRecord = read(SavedRecord);
const isRecord = (r: unknown): r is SavedRecord => Result.isSuccess(readRecord(r));

/** In the order of the file: a fact points to turns that come before it. */
const inBatches = (stats: ImportStats) => through((): Reader<Json, ImportBatch> => {
  let open: SavedRecord[] = [];
  let chars = 0;
  return {
    *next(r) {
      if (r.type === 'agent-memory') return;
      if (!isRecord(r)) return skip(stats, 'invalid record');
      const record: SavedRecord = r;
      const size = record.type === 'event' ? record.user.length + record.assistant.length : 300;
      if (open.length >= MAX_BATCH || (open.length && chars + size > MAX_BATCH_CHARS)) { yield { records: open }; open = []; chars = 0; }
      open.push(record);
      chars += size;
      if (record.type === 'event') stats.events++;
      if (record.type === 'fact') stats.facts++;
    },
    *end() { if (open.length) yield { records: open }; },
  };
});

const readAll = (path: string, stats: ImportStats) => walk(path, stats).pipe(
  Stream.filter((file) => file.endsWith('.jsonl')), Stream.flatMap((file) => { stats.files++; return records(file, stats); }), inBatches(stats));

export const agentMemory: Importer = {
  describe: 'agent-memory export (JSONL)',
  detect: (path) => peek(path, (name) => name.endsWith('.jsonl'), (r) => r.type === 'agent-memory'),
  read: (path, { stats = newStats() } = {}) => readAll(path, stats),
};
