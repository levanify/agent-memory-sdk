/** Moving house: everything a person has as lines of JSON, those lines put back, and the facts as Markdown. */
import type { z } from 'zod';
import { FactKind, TRUST, type Fact, type FactsQuery, type ImportResult, type SavedRecord } from '../types.js';
import { heard, wordPrefix } from './access.js';
import type { Sql } from './db.js';
import { factVector, hashText, turnKey, turnWasErased, wasErased } from './facts.js';
import { EVENT_COLUMNS, FACT_COLUMNS, MAX_ASSISTANT_CHARS, MAX_USER_CHARS, toEvent, toFact, type EventRow, type FactRow } from './records.js';
import { clean, day, oneLine, toVector } from './text.js';

type Run = <T>(work: (sql: Sql) => Promise<T>) => Promise<T>;

/**
 * Everything except what muted connections wrote, one JSON object per line. `restore` reads it back.
 * Turns come before facts, because a fact points to its turns.
 */
export async function* exportLines(run: Run, userId: string, muted: string[]): AsyncIterable<string> {
  yield `${JSON.stringify({ type: 'agent-memory', version: 1, exportedAt: new Date().toISOString() })}\n`;
  const page = 500;
  for (let last = ''; ;) {
    const rows = (await run((sql) => sql.query<{ source_key: string; text_hash: string | null; at: Date | null }>(
      `select source_key, text_hash, at from tombstones where user_id = $1 and source_key > $2 order by source_key limit ${page}`, [userId, last]))).rows;
    if (!rows.length) break;
    yield rows.map((r) => `${JSON.stringify({ type: 'erased', key: r.source_key, hash: r.text_hash, at: r.at } satisfies SavedRecord)}\n`).join('');
    last = rows.at(-1)!.source_key;
  }
  for (let last = ''; ;) {
    const rows = (await run((sql) => sql.query<EventRow & { source_key: string; distilled: boolean; sealed: boolean }>(
      `select ${EVENT_COLUMNS}, e.source_key, e.distilled_at is not null as distilled, e.sealed from events e where e.user_id = $1 and e.id > $2 and ${heard('e', 3)} order by e.id limit ${page}`, [userId, last, muted]))).rows;
    if (!rows.length) break;
    yield rows.map((r) => `${JSON.stringify({ type: 'event', ...toEvent(r), turn: r.source_key.slice(`${r.platform}:${r.session}:`.length), distilled: r.distilled, sealed: r.sealed } satisfies SavedRecord)}\n`).join('');
    last = rows.at(-1)!.id;
  }
  for (let last = ''; ;) {
    const rows = (await run((sql) => sql.query<FactRow & { model: string | null; reviewed: boolean; said_at: Date | null; turns: string[] }>(
      `select ${FACT_COLUMNS}, f.distilled_by as model, f.reviewed_at is not null as reviewed, f.said_at,
        array(select e.source_key from fact_sources s join events e on e.user_id = s.user_id and e.id = s.event_id where s.user_id = f.user_id and s.fact_id = f.id) as turns from facts f where f.user_id = $1 and f.id > $2 and ${heard('f', 3)} order by f.id limit ${page}`, [userId, last, muted]))).rows;
    if (!rows.length) break;
    yield rows.map((r) => `${JSON.stringify({ type: 'fact', ...toFact(r), turns: r.turns, model: r.model, reviewed: r.reviewed, saidAt: r.said_at } satisfies SavedRecord)}\n`).join('');
    last = rows.at(-1)!.id;
  }
}

/** Put lines of our own export back as they were. What is already here, or was erased here, is left alone. Needs `oneWriter`. */
export async function restore(sql: Sql, user: string, records: z.output<typeof SavedRecord>[]): Promise<{ result: ImportResult; added: string[] }> {
  const result = { stored: 0, duplicates: 0, erased: 0, facts: 0 };
  const added: string[] = [];
  for (const r of records) {
    if (r.type === 'erased') {
      await sql.query('insert into tombstones (user_id, source_key, text_hash, at) values ($1, $2, $3, $4) on conflict do nothing', [user, r.key, r.hash, r.at]);
    } else if (r.type === 'event') {
      const key = `${r.platform}:${r.session}:${r.turn}`;
      const [said, answer] = [clean(r.user, MAX_USER_CHARS), clean(r.assistant, MAX_ASSISTANT_CHARS)];
      if (await turnWasErased(sql, user, key, hashText(said, answer), r.at)) {
        result.erased++;
        // Facts name their turns by id, and may come in a later part of the file.
        await sql.query('insert into tombstones (user_id, source_key) values ($1, $2) on conflict do nothing', [user, turnKey(r.id)]);
        continue;
      }
      const { vector, length } = toVector(wordPrefix(user), `${said}\n${answer}`);
      const { count } = await sql.query(
        `insert into events (user_id, id, source_key, space, project, platform, session, at, trust, user_text, assistant_text, text_hash, terms, length, distilled_at, sealed)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::tsvector, $14, case when $15 then now() end, $16) on conflict do nothing`,
        [user, r.id, key, r.space, r.project, r.platform, r.session, r.at, TRUST[r.trust], said, answer, hashText(said, answer), vector, length, r.distilled, r.sealed]);
      if (count) { result.stored++; added.push(r.id); } else result.duplicates++;
    } else {
      if (await wasErased(sql, user, r.text)) { result.erased++; continue; }
      // The rule of `erase`: a fact goes with any of its turns, and the turns that stayed are distilled again.
      if (r.sources.length && (await sql.query('select 1 from tombstones where user_id = $1 and source_key = any($2::text[]) limit 1', [user, [...r.sources.map(turnKey), ...r.turns]])).count) {
        await sql.query('update events set distilled_at = null where user_id = $1 and (id = any($2::text[]) or source_key = any($3::text[])) and not sealed', [user, r.sources, r.turns]);
        result.erased++;
        continue;
      }
      const { vector, length } = factVector(user, r.text, r.project);
      const { count } = await sql.query(
        `insert into facts (user_id, id, text, kind, status, space, project, trust, platform, distilled_by, since, until, replaced_by, disputes, text_hash, terms, length, created_at, reviewed_at, said_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16::tsvector, $17, $18, case when $19 then now() end, $20) on conflict do nothing`,
        [user, r.id, r.text, r.kind, r.status, r.space, r.project, TRUST[r.trust], r.platform, r.model, r.since, r.until, r.replacedBy, r.disputes, hashText(r.text), vector, length, r.createdAt, r.reviewed, r.saidAt]);
      if (!count) { result.duplicates++; continue; }
      await sql.query('insert into fact_sources (user_id, fact_id, event_id) select $1, $2, id from events where user_id = $1 and (id = any($3::text[]) or source_key = any($4::text[]))', [user, r.id, r.sources, r.turns]);
      result.facts++;
      added.push(r.id);
    }
  }
  return { result, added };
}

/** Current facts as Markdown any person or assistant can read. */
export async function exportMarkdown(list: (filter: FactsQuery) => Promise<{ facts: Fact[]; total: number }>): Promise<string> {
  const titles: Record<FactKind, string> = { preference: 'How I like agents to work', profile: 'About me', project: 'Projects', note: 'Notes' };
  const out = ['# My memory', '', `Exported ${day(new Date())}.`];
  for (const kind of FactKind.options) {
    const lines: string[] = [];
    for (let offset = 0; ;) {
      const { facts, total } = await list({ status: 'active', kind, limit: 500, offset });
      lines.push(...facts.map((f) => `- ${oneLine(f.text)} (${day(f.since)}, ${f.platform}${f.project ? `, ${f.project}` : ''}${f.space === 'personal' ? '' : `, ${f.space}`})`));
      offset += facts.length;
      if (!facts.length || offset >= total) break;
    }
    if (lines.length) out.push('', `## ${titles[kind]}`, '', ...lines);
  }
  return `${out.join('\n')}\n`;
}
