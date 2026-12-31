/**
 * What a muted connection wrote is hidden by access.ts wherever somebody reads. This is about what else it did, which must
 * not go on hiding or replacing what others wrote. Doing it twice changes nothing, and everything comes back when the
 * connection is heard again.
 */
import { TRUST } from '../types.js';
import { Effect } from 'effect';
import { admin, query } from './db.js';

/** The connections of a memory that nobody hears now. Asked as the owner of the database, because the role of a request does not see connections. */
export const mutedIn = (userId: string) => Effect.map(admin.query<{ id: string }>('select id::text from clients where user_id = $1 and muted_at is not null', [userId]), ({ rows }) => rows.map((r) => r.id));

/** `muted` holds the connections that are muted now, and `added` the one that just became so. Needs `oneWriter`. */
export const settleMuted = Effect.fnUntraced(function* (userId: string, muted: string[], added: string | null = null) {
  const args = [userId, muted];
  const hidden = (alias: string) => `(${alias}.client_id is not null and ${alias}.client_id::text = any($2::text[]))`;

  // Whoever else said it still says it.
  yield* query(
    `update facts f set client_id = x.other, also_by = array_append(array_remove(f.also_by, x.other), f.client_id)
       from (select id, (select o from unnest(also_by) o where o::text <> all($2::text[]) limit 1) as other from facts where user_id = $1) x
      where f.user_id = $1 and x.id = f.id and x.other is not null and ${hidden('f')}`, args);

  // A fact is as muted as any turn it was drawn from. As with erasing, the other turns are read again.
  const { rows } = yield* query<{ id: string }>(
    `update facts f set client_id = x.client_id from (
       select distinct on (s.fact_id) s.fact_id, e.client_id from fact_sources s join events e on e.user_id = s.user_id and e.id = s.event_id
        where s.user_id = $1 and ${hidden('e')} order by s.fact_id, e.id) x
      where f.user_id = $1 and f.id = x.fact_id and f.distilled_by is not null and f.trust < ${TRUST.confirmed} and not ${hidden('f')} returning f.id`, args);
  yield* query(
    `update events e set distilled_at = null where user_id = $1 and not sealed and not ${hidden('e')} and id in (select event_id from fact_sources where user_id = $1
       and (fact_id = any($3::text[]) or fact_id in (select id from facts where user_id = $1 and client_id::text = $4)))`, [...args, rows.map((r) => r.id), added]);

  // Who replaced a fact, and who replaced that: whatever of it is heard, both the new fact and whoever said that it replaces. An active fact in this list was brought back below.
  const replaces = (alias: string) => `not ${hidden('n')} and (${alias}.closed_by is null or ${alias}.closed_by::text <> all($2::text[]))`;
  const chain = `with recursive chain(id, next, heard) as (
      select f.id, n.id, ${replaces('f')} from facts f join facts n on n.user_id = $1 and n.id = f.replaced_by where f.user_id = $1 and f.status in ('active', 'superseded') and not ${hidden('f')}
      union select c.id, n.id, ${replaces('x')} from chain c join facts x on x.user_id = $1 and x.id = c.next join facts n on n.user_id = $1 and n.id = x.replaced_by where not c.heard)
    , replaced(id, heard) as (select id, bool_or(heard) from chain group by id)`;
  const back = (yield* query<{ id: string }>(
    `${chain} select distinct on (f.space, coalesce(f.project, ''), f.text_hash) f.id from facts f join replaced r on r.id = f.id
      where f.user_id = $1 and f.status = 'superseded' and not r.heard
        -- Said again since, and then forgotten, or replaced by somebody who is heard.
        and not exists (select 1 from facts x where x.user_id = $1 and x.id <> f.id and x.space = f.space and coalesce(x.project, '') = coalesce(f.project, '') and x.text_hash = f.text_hash
          and x.until >= f.until and (x.status = 'archived' or (x.status = 'superseded' and (x.closed_by::text <> all($2::text[]) or exists (select 1 from replaced h where h.id = x.id and h.heard)))))
      order by f.space, coalesce(f.project, ''), f.text_hash, f.until desc`, args)).rows.map((r) => r.id);
  if (back.length) {
    // The muted one may have said the same words since. There is room for one, and it is the one that is heard.
    const twins = (yield* query<{ id: string; heir: string; muted: boolean }>(
      `select t.id, f.id as heir, ${hidden('t')} as muted from facts f join facts t on t.user_id = $1 and t.status = 'active' and t.space = f.space and coalesce(t.project, '') = coalesce(f.project, '') and t.text_hash = f.text_hash
        where f.user_id = $1 and f.id = any($3::text[])`, [...args, back])).rows;
    for (const { id, heir } of twins.filter((t) => t.muted)) {
      yield* query('update facts set replaced_by = case when id = $3 then null when replaced_by = $2 then $3 else replaced_by end, disputes = case when disputes = $2 then $3 else disputes end where user_id = $1 and (id = $3 or replaced_by = $2 or disputes = $2)', [userId, id, heir]);
      yield* query('delete from facts where user_id = $1 and id = $2', [userId, id]);
    }
    const said = new Set(twins.filter((t) => !t.muted).map((t) => t.heir));
    yield* query(`update facts set status = 'active', until = null where user_id = $1 and id = any($2::text[])`, [userId, back.filter((id) => !said.has(id))]);
  }
  yield* query(
    `${chain} update facts f set status = 'superseded', until = greatest(f.since, n.since) from replaced r, facts n
      where f.user_id = $1 and f.id = r.id and r.heard and f.status = 'active' and n.user_id = $1 and n.id = f.replaced_by`, args);
});
