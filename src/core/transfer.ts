/** Moving house: everything a person has as lines of JSON, those lines put back, and the facts as Markdown. */
import { DateTime, Effect, Option, Stream } from 'effect';
import { FactKind, TRUST, type Fact, type FactsQuery, type Given, type SavedRecord } from '../types.js';
import { heard, wordPrefix } from './access.js';
import { asUser, query } from './db.js';
import { factVector } from './facts.js';
import { mark, savedFactIsGone, turnIsGone, turnMark } from './gone.js';
import { EVENT_COLUMNS, FACT_COLUMNS, MAX_ASSISTANT_CHARS, MAX_USER_CHARS, toEvent, toFact, type EventRow, type FactRow } from './records.js';
import { clean, day, factText, hashText, oneLine, toVector } from './text.js';

const PAGE = 500;
/** A page of a table as lines of JSON, in the order of the key that the next one goes on from. */
const paged = <Row, E, R>(read: (last: string) => Effect.Effect<{ rows: Row[] }, E, R>, key: (row: Row) => string, record: (row: Row) => object) => (last: string) =>
  Effect.map(read(last), ({ rows }) => {
    const end = rows.at(-1);
    return [end ? [rows.map((row) => `${JSON.stringify(record(row))}\n`).join('')] : [], end ? Option.some(key(end)) : Option.none()] as const;
  });

/**
 * Everything except what muted connections wrote, one JSON object per line. `restore` reads it back.
 * Turns come before facts, because a fact points to its turns. The first page is read before there is a stream, so that a
 * database that is down does not look like the start of a file.
 */
export const exportLines = Effect.fnUntraced(function* (userId: string, muted: string[]) {
  const run = asUser(userId);
  const head = `${JSON.stringify({ type: 'agent-memory', version: 1, exportedAt: (yield* DateTime.nowAsDate).toISOString() })}\n`;
  const erased = paged((last) => run(query<{ source_key: string; text_hash: string | null; at: Date | null }>(
    `select source_key, text_hash, at from tombstones where user_id = $1 and source_key > $2 order by source_key limit ${PAGE}`, [userId, last])),
  (r) => r.source_key, (r) => ({ type: 'erased', key: r.source_key, hash: r.text_hash, at: r.at } satisfies SavedRecord));
  const events = paged((last) => run(query<EventRow & { source_key: string; distilled: boolean; sealed: boolean }>(
    `select ${EVENT_COLUMNS}, e.source_key, e.distilled_at is not null as distilled, e.sealed from events e where e.user_id = $1 and e.id > $2 and ${heard('e', 3)} order by e.id limit ${PAGE}`, [userId, last, muted])),
  (r) => r.id, (r) => ({ type: 'event', ...toEvent(r), turn: r.source_key.slice(`${r.platform}:${r.session}:`.length), distilled: r.distilled, sealed: r.sealed } satisfies SavedRecord));
  const facts = paged((last) => run(query<FactRow & { model: string | null; reviewed: boolean; said_at: Date | null; turns: readonly string[] }>(
    `select ${FACT_COLUMNS}, f.distilled_by as model, f.reviewed_at is not null as reviewed, f.said_at,
      array(select e.source_key from fact_sources s join events e on e.user_id = s.user_id and e.id = s.event_id where s.user_id = f.user_id and s.fact_id = f.id) as turns from facts f where f.user_id = $1 and f.id > $2 and ${heard('f', 3)} order by f.id limit ${PAGE}`, [userId, last, muted])),
  (r) => r.id, (r) => ({ type: 'fact', ...toFact(r), turns: r.turns, model: r.model, reviewed: r.reviewed, saidAt: r.said_at } satisfies Given<SavedRecord>));
  const [first, next] = yield* erased('');
  return Stream.make(head, ...first).pipe(
    Stream.concat(Option.match(next, { onNone: () => Stream.empty, onSome: (last) => Stream.paginate(last, erased) })),
    Stream.concat(Stream.paginate('', events)), Stream.concat(Stream.paginate('', facts)));
});

/** Put lines of our own export back as they were. What is already here, or was erased here, is left alone. Needs `oneWriter`. */
export const restore = Effect.fnUntraced(function* (user: string, records: (typeof SavedRecord.Type)[]) {
  const result = { stored: 0, duplicates: 0, erased: 0, facts: 0 };
  const added: string[] = [];
  for (const r of records) {
    if (r.type === 'erased') {
      yield* mark(user, [r]);
    } else if (r.type === 'event') {
      const key = `${r.platform}:${r.session}:${r.turn}`;
      const [said, answer] = [clean(r.user, MAX_USER_CHARS), clean(r.assistant, MAX_ASSISTANT_CHARS)];
      if (yield* turnIsGone(user, { platform: r.platform, session: r.session, key, user: said, assistant: answer, at: r.at })) {
        result.erased++;
        // Facts name their turns by id, and may come in a later part of the file.
        yield* mark(user, [{ key: turnMark(r.id), hash: null, at: null }]);
        continue;
      }
      const { vector, length } = toVector(wordPrefix(user), `${said}\n${answer}`);
      const { count } = yield* query(
        `insert into events (user_id, id, source_key, space, project, platform, session, at, trust, user_text, assistant_text, text_hash, terms, length, distilled_at, sealed)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::tsvector, $14, case when $15 then now() end, $16) on conflict do nothing`,
        [user, r.id, key, r.space, r.project, r.platform, r.session, r.at, TRUST[r.trust], said, answer, hashText(said, answer), vector, length, r.distilled, r.sealed]);
      if (count) { result.stored++; added.push(r.id); } else result.duplicates++;
    } else {
      const text = factText(r.text);
      if (yield* savedFactIsGone(user, r)) {
        // The rule of `erase`: a fact goes with any of its turns, and the turns that stayed are distilled again.
        yield* query('update events set distilled_at = null where user_id = $1 and (id = any($2::text[]) or source_key = any($3::text[])) and not sealed', [user, [...r.sources], [...r.turns]]);
        result.erased++;
        continue;
      }
      const { vector, length } = factVector(user, text, r.project);
      const { count } = yield* query(
        `insert into facts (user_id, id, text, kind, status, space, project, trust, platform, distilled_by, since, until, replaced_by, disputes, text_hash, terms, length, created_at, reviewed_at, said_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16::tsvector, $17, $18, case when $19 then now() end, $20) on conflict do nothing`,
        [user, r.id, text, r.kind, r.status, r.space, r.project, TRUST[r.trust], r.platform, r.model, r.since, r.until, r.replacedBy, r.disputes, hashText(text), vector, length, r.createdAt, r.reviewed, r.saidAt]);
      if (!count) { result.duplicates++; continue; }
      yield* query('insert into fact_sources (user_id, fact_id, event_id) select $1, $2, id from events where user_id = $1 and (id = any($3::text[]) or source_key = any($4::text[]))', [user, r.id, [...r.sources], [...r.turns]]);
      result.facts++;
      added.push(r.id);
    }
  }
  return { result, added };
});

/** Current facts as Markdown any person or assistant can read. */
export const exportMarkdown = Effect.fnUntraced(function* <E, R>(list: (filter: FactsQuery) => Effect.Effect<{ facts: Fact[]; total: number }, E, R>) {
  const titles: Record<FactKind, string> = { preference: 'How I like agents to work', profile: 'About me', project: 'Projects', note: 'Notes' };
  const out = ['# My memory', '', `Exported ${day(yield* DateTime.nowAsDate)}.`];
  for (const kind of FactKind.literals) {
    const lines: string[] = [];
    for (let offset = 0; ;) {
      const { facts, total } = yield* list({ status: 'active', kind, limit: 500, offset });
      lines.push(...facts.map((f) => `- ${oneLine(f.text)} (${day(f.since)}, ${f.platform}${f.project ? `, ${f.project}` : ''}${f.space === 'personal' ? '' : `, ${f.space}`})`));
      offset += facts.length;
      if (!facts.length || offset >= total) break;
    }
    if (lines.length) out.push('', `## ${titles[kind]}`, '', ...lines);
  }
  return `${out.join('\n')}\n`;
});
