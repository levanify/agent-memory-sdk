/**
 * The database, as an ordered list of migrations. Works unchanged on Postgres 16+ and on the
 * embedded Postgres (PGlite) used on a laptop. Only the `vector` extension is required.
 *
 * Isolation. Memory tables carry `user_id` first in every key and have row-level security. Requests
 * run as the powerless role `agent_memory_app` with `app.user_id` set, so a query that forgets its
 * user filter returns nothing instead of someone else's memory.
 *
 * Never edit a released migration: databases have run it, and would silently differ from new ones. Add another
 * at the end. tests/database.test.ts holds the hash of each.
 */

/**
 * With row-level security on, Postgres refuses to use a full-text index, since the match operator
 * is not "leakproof". So the index is reached only through these three small functions, which run as
 * the owner and apply the user filter themselves. They also count only what the caller may see, or the
 * counts would give away words from other spaces. Keep them this short: they are the one place that
 * steps around row-level security.
 */
const searchFunctions = (table: 'events' | 'facts') => `
create function ${table}_frequency(words text[], cap int, spaces text[], muted text[]) returns table (word text, n int)
language sql stable security definer set search_path from current as $$
  select w, (select count(*)::int from (
    select 1 from ${table} t where t.terms @@ quote_literal(w)::tsquery and (spaces is null or t.space = any(spaces)) and (t.client_id is null or t.client_id::text <> all(muted))
      and t.user_id = nullif(current_setting('app.user_id', true), '')::uuid limit cap) hits)
  from unnest(words) w $$;
create function ${table}_recent(query tsquery, cap int, spaces text[], muted text[]) returns setof text
language sql stable security definer set search_path from current as $$
  select t.id from ${table} t where t.terms @@ query and (spaces is null or t.space = any(spaces)) and (t.client_id is null or t.client_id::text <> all(muted))
    and t.user_id = nullif(current_setting('app.user_id', true), '')::uuid order by t.${table === 'events' ? 'at' : 'since'} desc limit cap $$;
create function ${table}_matching(query tsquery, cap int, spaces text[], muted text[]) returns setof text
language sql stable security definer set search_path from current as $$
  select t.id from ${table} t where t.terms @@ query and (spaces is null or t.space = any(spaces)) and (t.client_id is null or t.client_id::text <> all(muted))
    and t.user_id = nullif(current_setting('app.user_id', true), '')::uuid limit cap $$;
revoke all on function ${table}_frequency(text[], int, text[], text[]), ${table}_matching(tsquery, int, text[], text[]), ${table}_recent(tsquery, int, text[], text[]) from public;
grant execute on function ${table}_frequency(text[], int, text[], text[]), ${table}_matching(tsquery, int, text[], text[]), ${table}_recent(tsquery, int, text[], text[]) to agent_memory_app;
`;

const MEMORY_TABLES = ['events', 'facts', 'fact_sources', 'tombstones', 'audit', 'model_usage'];

export const MIGRATIONS: string[] = [`
create extension if not exists vector;
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'agent_memory_app') then create role agent_memory_app nologin; end if;
exception when duplicate_object or unique_violation then null; -- Roles are shared by a whole cluster, and another database there got to it first.
end $$;
do $$ begin execute format('grant agent_memory_app to %I', current_user); end $$;

-- Who. Read before a request's user is known, so never visible to agent_memory_app.
create table tenants (id uuid primary key, name text not null, created_at timestamptz not null default now());
create table users (
  id uuid primary key,
  tenant_id uuid not null references tenants on delete cascade,
  name text not null,
  owner_key_hash text unique,
  issuer text, subject text,
  created_at timestamptz not null default now(),
  unique (issuer, subject));
create table clients (
  id uuid primary key,
  user_id uuid not null references users on delete cascade,
  name text not null,
  platform text not null,
  role text not null check (role in ('owner', 'agent')),
  channel text not null check (channel in ('hook', 'mcp', 'owner')),
  write_space text not null,
  read_spaces text[] not null,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz, muted_at timestamptz, revoked_at timestamptz);
create index on clients (user_id);
create table tokens (
  hash text primary key,
  client_id uuid not null references clients on delete cascade,
  kind text not null check (kind in ('static', 'session', 'access', 'refresh')),
  app_id text, resource text,
  expires_at timestamptz,
  -- A refresh token that was already exchanged. Seeing it again means it was stolen.
  used_at timestamptz,
  created_at timestamptz not null default now());
create index on tokens (client_id);
create table oauth_apps (id text primary key, data jsonb not null, created_at timestamptz not null default now());
create table oauth_grants (hash text primary key, data jsonb not null, expires_at timestamptz not null);

-- What happened. Append-only: a turn is added, or erased, and otherwise only its bookkeeping changes.
create table events (
  user_id uuid not null references users on delete cascade,
  id text not null,
  -- platform, session and turn: the same turn reported twice is one event.
  source_key text not null,
  space text not null, project text,
  client_id uuid, platform text not null, session text not null,
  at timestamptz not null, received_at timestamptz not null default now(),
  trust smallint not null,
  user_text text not null, assistant_text text not null,
  -- Same words through a second route (two hooks on one host, an import after live capture).
  text_hash text not null,
  terms tsvector not null, length int not null,
  embedding vector, embedding_model text,
  distilled_at timestamptz,
  -- The user erased a fact drawn from this turn, so it is not distilled again.
  sealed boolean not null default false,
  primary key (user_id, id), unique (user_id, source_key));
create index events_terms on events using gin (terms);
create index events_time on events (user_id, at desc);
create index events_session on events (user_id, platform, session, at);
create index events_text on events (user_id, text_hash);
create index events_pending on events (user_id, received_at) where distilled_at is null;
create index events_unembedded on events (received_at) where embedding_model is null;

-- What is worth carrying forward. One statement per row; a change adds a row and closes the old one.
create table facts (
  user_id uuid not null references users on delete cascade,
  id text not null,
  text text not null,
  kind text not null check (kind in ('preference', 'profile', 'project', 'note')),
  status text not null default 'active' check (status in ('active', 'superseded', 'disputed', 'archived')),
  space text not null, project text,
  trust smallint not null,
  client_id uuid, platform text not null,
  -- Which model wrote it; null when it was stated outright.
  distilled_by text,
  since timestamptz not null, until timestamptz,
  replaced_by text, disputes text,
  text_hash text not null,
  terms tsvector not null, length int not null,
  embedding vector, embedding_model text,
  created_at timestamptz not null default now(),
  -- Null until distilling has compared it with the other facts.
  reviewed_at timestamptz,
  primary key (user_id, id));
create index facts_terms on facts using gin (terms);
create index facts_active on facts (user_id, space, kind) where status = 'active';
create unique index facts_once on facts (user_id, space, coalesce(project, ''), text_hash) where status = 'active';
create index facts_unreviewed on facts (user_id, created_at) where reviewed_at is null;
create index facts_unembedded on facts (created_at) where embedding_model is null;

create table fact_sources (
  user_id uuid not null, fact_id text not null, event_id text not null,
  primary key (user_id, fact_id, event_id),
  foreign key (user_id, fact_id) references facts on delete cascade,
  foreign key (user_id, event_id) references events on delete cascade);
create index on fact_sources (user_id, event_id);

-- What was erased: no content, only the key and a hash, so a late retry or a re-import cannot bring it back.
create table tombstones (
  user_id uuid not null references users on delete cascade, source_key text not null,
  text_hash text, at timestamptz,
  erased_at timestamptz not null default now(), primary key (user_id, source_key));
create index on tombstones (user_id, text_hash);

-- Who did what to which records. Never their text.
create table audit (
  user_id uuid not null references users on delete cascade, at timestamptz not null default now(),
  client_id uuid, action text not null, count int not null, ids text[] not null default '{}');
create index on audit (user_id, at desc);

create table model_usage (
  user_id uuid not null references users on delete cascade, month date not null,
  calls int not null default 0, input_tokens bigint not null default 0, output_tokens bigint not null default 0,
  primary key (user_id, month));

-- One worker per user at a time. What is pending is read from the tables above, never queued here.
create table distilling (
  user_id uuid primary key references users on delete cascade,
  lease text, lease_until timestamptz, failures int not null default 0, retry_at timestamptz, last_error text);

${MEMORY_TABLES.map((t) => `
alter table ${t} enable row level security;
create policy own_rows on ${t} to agent_memory_app
  using (user_id = nullif(current_setting('app.user_id', true), '')::uuid)
  with check (user_id = nullif(current_setting('app.user_id', true), '')::uuid);
grant select, insert, update, delete on ${t} to agent_memory_app;`).join('')}
${searchFunctions('events')}
${searchFunctions('facts')}
`, `
-- When the user last said a fact again. Null if they said it once. "since" stays the day it became true.
alter table facts add column said_at timestamptz;
`, `
-- Accounts, keys and signing in belong to Agent Access now. A row in "users" is one memory: a person's own
-- when organization is null, else theirs in that organization. Both are the ids Agent Access gives.
drop table tokens, oauth_apps, oauth_grants;
alter table users add column person text, add column organization text;
-- Someone who was here alone still is, and keeps everything.
update users set person = 'me', organization = 'home' where (select count(*) from users) = 1;
update users set person = id::text where person is null;
alter table users alter column person set not null, add unique nulls not distinct (person, organization),
  drop column tenant_id, drop column name, drop column owner_key_hash, drop column issuer, drop column subject;
drop table tenants;
-- One row for each agent, by its id there, with what the user set for it here. Null is the user in person.
delete from clients where role = 'owner';
alter table clients add column agent text;
update clients set agent = id::text;
alter table clients add unique nulls not distinct (user_id, agent), drop column role, drop column channel, drop column revoked_at;
`, `
-- For asking whether the same words are here already.
create index facts_text on facts (user_id, text_hash);
-- Which other connections said the same outright, and which one closed the fact. Muting one of them must not take along what the others said.
alter table facts add column also_by uuid[] not null default '{}', add column closed_by uuid;
-- It used to hold what the provider of a model answered, which can quote a turn that was erased since.
update distilling set last_error = null;
`];
