/** Our own export (Memory.exportLines in src/core/engine.ts), for moving between servers. */
import { DEFAULT_SPACE, type EventInput, type FactKind } from '../types.js';
import { batches, newStats, peek, records, skip, str, toDate, walk, type Importer, type ImportStats, type Item } from './common.js';

async function* readAll(path: string, stats: ImportStats): AsyncGenerator<Item> {
  for await (const file of walk(path, stats)) {
    if (!file.endsWith('.jsonl')) continue;
    stats.files++;
    for await (const r of records(file, stats)) {
      const space = str(r.space) || DEFAULT_SPACE;
      const at = toDate(r.at);
      const project = str(r.project) || undefined;
      if (r.type === 'event') {
        const event: EventInput = {
          session: str(r.session),
          // The export adds the original turn id; without it the record's own id still keeps a second import from doubling up.
          turn: str(r.turn) || str(r.id), user: str(r.user), assistant: str(r.assistant), external: r.trust === 'external',
          ...(at && { at }), ...(project && { project }), ...(str(r.platform) && { platform: str(r.platform) }),
        };
        yield { event, space };
      } else if (r.type === 'fact') {
        // An imported fact is stored as currently believed, so one that was replaced, disputed or forgotten must stay behind.
        if (r.status !== undefined && r.status !== 'active') { skip(stats, `${str(r.status)} fact`); continue; }
        const since = toDate(r.since);
        yield { fact: { text: str(r.text), kind: (str(r.kind) || 'note') as FactKind, ...(project && { project }), ...(since && { since }) }, space };
      } else if (r.type !== 'agent-memory') skip(stats, 'unknown record');
    }
  }
}

export const agentMemory: Importer = {
  describe: 'agent-memory export (JSONL)',
  detect: (path) => peek(path, (name) => name.endsWith('.jsonl'), (r) => r.type === 'agent-memory'
    || (r.type === 'event' && 'session' in r && 'trust' in r) || (r.type === 'fact' && 'text' in r && 'trust' in r)),
  read: (path, { stats = newStats() } = {}) => batches(readAll(path, stats), stats),
};
