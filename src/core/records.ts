/** Turns and facts as the database returns them, and the columns that make them up. */
import { trustName, type EventRecord, type Fact, type FactKind, type FactStatus } from '../types.js';

/** As much of each side of a turn as is kept. */
export const MAX_USER_CHARS = 16_000;
export const MAX_ASSISTANT_CHARS = 16_000;

export interface EventRow {
  id: string; space: string; project: string | null; platform: string; client_id: string | null; session: string;
  at: Date; trust: number; user_text: string; assistant_text: string;
}
/** Of `events e`. */
export const EVENT_COLUMNS = 'e.id, e.space, e.project, e.platform, e.client_id, e.session, e.at, e.trust, e.user_text, e.assistant_text';

export interface FactRow {
  id: string; text: string; kind: FactKind; status: FactStatus; space: string; project: string | null; trust: number; platform: string;
  client_id: string | null; since: Date; until: Date | null; replaced_by: string | null; disputes: string | null; created_at: Date; sources?: string[];
}
/** Of `facts f`. */
export const FACT_COLUMNS = `f.id, f.text, f.kind, f.status, f.space, f.project, f.trust, f.platform, f.client_id, f.since, f.until, f.replaced_by, f.disputes, f.created_at,
  array(select s.event_id from fact_sources s where s.user_id = f.user_id and s.fact_id = f.id) as sources`;

export const toEvent = (r: EventRow): EventRecord => ({
  id: r.id, space: r.space, project: r.project, platform: r.platform, client: r.client_id, session: r.session, at: r.at.toISOString(),
  trust: trustName(r.trust), user: r.user_text, assistant: r.assistant_text,
});
export const toFact = (r: FactRow): Fact => ({
  id: r.id, text: r.text, kind: r.kind, status: r.status, space: r.space, project: r.project, trust: trustName(r.trust), platform: r.platform,
  client: r.client_id, since: r.since.toISOString(), until: r.until?.toISOString() ?? null, replacedBy: r.replaced_by, disputes: r.disputes,
  createdAt: r.created_at.toISOString(), sources: r.sources ?? [],
});
