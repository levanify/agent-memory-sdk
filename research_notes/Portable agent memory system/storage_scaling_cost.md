# Storage, retrieval, scaling and unit economics of a multi-tenant user-memory service

Research date: 23-24 December 2026. Web pages were read on those dates. Three kinds of evidence are kept apart:

- **Cited**: read on the linked page.
- **[Local test]**: measured for this report on one laptop. It has no URL. See "Local test method" below.
- **[Estimate]**: arithmetic from stated assumptions.

**Local test method.** PostgreSQL 17.11 with pgvector 0.8.2 (the Supabase Postgres image) in Docker on an Apple M4. 2.5 GB shared buffers, 1M memory rows of about 40 words, 1M `halfvec(768)` vectors, about 2,000 users. Five test users held 1k, 10k, 50k, 100k and 300k rows, scattered across the table as real arrivals would be. Vectors were random, so this tests speed and says nothing about recall. Other containers shared the 8 GB VM, so timings are noisy. Treat them as orders of magnitude. The container was deleted afterwards.

---

## 1. Can Postgres alone carry it?

### Takeaway
Yes, for events, search, vectors, jobs and tenant isolation, up to roughly the low hundreds of thousands of active users on one primary [Estimate]. The portable set is Postgres 16-18, `vector`, `btree_gin` and `pg_trgm`. No real BM25 extension is available on RDS, Aurora or Azure Database for PostgreSQL, so BM25 must be optional. Two traps matter: row-level security stops the full-text index from being used, and a shared HNSW index silently loses results for small tenants.

### Cited Findings

**Extension support by platform**

| Platform | pgvector | BM25 | pgmq | Other |
|---|---|---|---|---|
| Amazon RDS (PG 16/17/18) | 0.8.6 | none of pg_textsearch, pg_search, vchord_bm25 | absent | pg_cron, pg_partman, pg_trgm, pg_bigm, pg_tle |
| Amazon Aurora (18.6) | 0.8.2 | pg_textsearch and pg_search absent | absent | pg_cron, pg_partman, btree_gin, pg_bigm |
| Azure Database for PostgreSQL flexible server (PG 13-19) | 0.8.7 | none listed | not listed | pg_diskann 0.6.6, pg_cron, pg_partman, btree_gin |
| Google Cloud SQL | 0.8.7 (PG 13+) | pg_textsearch, PG 17/18 only | not listed | pg_cron, pg_partman, pg_bigm |
| Google AlloyDB | 0.8.5.google-1 | pg_textsearch 1.3, PG 17/18 only | not listed | alloydb_scann, rum, btree_gin |
| Neon (PG 14-19) | 0.8.7 | own `lakebase_text`; pg_search unavailable | not listed | pg_cron only while compute is awake |
| Supabase (PG 17.11 image) | 0.8.2 | none; has pgroonga and rum | 1.5.1 | pg_cron, pg_partman, btree_gin |

Sources, by row: [RDS](https://docs.aws.amazon.com/AmazonRDS/latest/PostgreSQLReleaseNotes/postgresql-extensions.html), [Aurora](https://docs.aws.amazon.com/AmazonRDS/latest/AuroraPostgreSQLReleaseNotes/AuroraPostgreSQL.Extensions.html), [Azure](https://learn.microsoft.com/en-us/azure/postgresql/extensions/concepts-extensions-versions), [Cloud SQL](https://docs.cloud.google.com/sql/docs/postgres/extensions), [AlloyDB](https://docs.cloud.google.com/alloydb/docs/reference/extensions), [Neon](https://neon.com/docs/extensions/pg-extensions). The Supabase row is a [Local test] reading of `pg_available_extensions` in image `17.11.0.018`; the hosted service may differ.

**BM25 options**
- pg_textsearch: PostgreSQL License — [LICENSE](https://raw.githubusercontent.com/timescale/pg_textsearch/main/LICENSE). Version 1.6.1 supports PG 17-19 and must be in `shared_preload_libraries` — [README](https://raw.githubusercontent.com/timescale/pg_textsearch/main/README.md).
- Its corpus statistics include rows hidden by RLS, which can leak term-frequency information. Statistics are local to each partition — [README](https://raw.githubusercontent.com/timescale/pg_textsearch/main/README.md).
- Google put it in public preview on AlloyDB and Cloud SQL on 21 Sept 2026, with GA "expected later this year" — [Tiger Data](https://www.tigerdata.com/newsroom/google-cloud-brings-native-bm25-full-text-search-to-alloydb-and-cloud-sql-via-tiger-datas-pg_textsearch). I could not confirm GA.
- Microsoft offers it in preview on Azure HorizonDB, a separate product from Azure Database for PostgreSQL — [Microsoft Learn](https://learn.microsoft.com/en-us/azure/horizondb/ai/full-text-search) (read as a search extract only).
- ParadeDB pg_search: AGPL-3.0 or commercial. Neon retired it on 21 Sept 2026 — [Neon, 13 Nov 2026](https://neon.com/faqs/pg-search-vs-pg-textsearch-vs-lakebase-search-bm25).
- VectorChord-bm25: AGPLv3 or Elastic License v2; its README says it has been tested only against English — [README](https://raw.githubusercontent.com/tensorchord/VectorChord-bm25/main/README.md).
- Built-in Postgres ranking uses no global information (so no inverse document frequency), and ranking reads the `tsvector` of every match — [PostgreSQL docs](https://www.postgresql.org/docs/current/textsearch-controls.html).

**pgvector**
- 1.0.0 shipped 8 Dec 2026 and turns iterative scans on by default for HNSW. It drops PG 13 and 14. Releases 0.8.2 to 0.8.7 fixed buffer overflows and HNSW vacuum corruption — [changelog](https://raw.githubusercontent.com/pgvector/pgvector/master/CHANGELOG.md). None of the managed platforms above listed 1.0 yet.
- Exact search is the default, with perfect recall. A `halfvec` takes 2 x dimensions + 8 bytes. HNSW handles `vector` up to 2,000 dimensions and `halfvec` up to 4,000. The README advises starting with an index on the filter column, and list partitioning or separate tables for tenant isolation — [README](https://raw.githubusercontent.com/pgvector/pgvector/master/README.md).
- An independent benchmark (PG 17.12, pgvector 0.8.7, 2 vCPU, 200k rows, 2,115 tenants, 128 dimensions) found tenant-filtered HNSW recall@10 of 0.10, 0.08, 0.54, 0.78 and 0.88 for tenants with 1, 10, 100, 1k and 10k rows. A B-tree on the tenant key gave 1.00 at every size, at 0.15 ms for small tenants and 5.4 ms for 10k rows — [pgvector-tenant-recall](https://github.com/atokim4/pgvector-tenant-recall).

**Row-level security**
- Policies are checked before the user's own conditions, except for functions marked leakproof. Table owners and `BYPASSRLS` roles skip policies unless `FORCE ROW LEVEL SECURITY` is set; superusers and `BYPASSRLS` roles skip them even then — [PostgreSQL docs](https://www.postgresql.org/docs/current/ddl-rowsecurity.html).
- PlanetScale argues for application-layer authorisation instead, citing pooling, testing and drift. Wrapping the policy function in a subquery cut estimated plan cost from about 34,829 to 10,096 — [PlanetScale, 30 Apr 2026](https://planetscale.com/blog/rls-sounds-great-until-it-isnt).

**[Local test] results: latency inside one user (warm, median, ms)**

| Rows for that user | Exact vector top-20 (halfvec 768) | Full-text top-20, no RLS | Full-text top-20, with RLS |
|---|---|---|---|
| 1,000 | 0.7-2.8 | 0.45 | 0.5 |
| 10,000 | 14-24 | 1.8 | 12 |
| 50,000 | 73-122 | 5.8 | 56 |
| 100,000 | 142-186 | 8.8 | 120 |
| 300,000 | 312-465 | 26.5 | 316 |

- Vector ranges span two runs. The p95 was often 2-4x the median on this noisy machine.
- "Latest 50 memories" took about 0.01 ms at every size.
- **RLS disabled the full-text index.** With a policy on, `tsv @@ query` moved from the index condition to a row filter, because `ts_match_vq` is not leakproof (checked in `pg_proc`; `jsonb_contains` and `arraycontains` are not either). Adding `user_id = X` to the query did not help. A `SECURITY DEFINER` search function with the user check inside it ran in 1.3 ms, against 35 ms for the RLS query, on the 100k-row user.
- **Cold reads were poor.** The first exact scan of 100k scattered rows took 11 s, and 1.4 s when rows were stored in user order.
- **Smaller vectors helped.** For 100k rows: 768 dimensions took about 110-500 ms, 256 dimensions about 60 ms, and 768-bit binary codes about 30 ms. Table sizes for 461k rows were 721 MB, 257 MB and 65 MB.

### Inferences
- **No ANN index is needed for a normal user.** Below about 10k vectors per user, exact scan is fast and has perfect recall. From 10k to 50k it is acceptable. Above about 50k, use 256 dimensions or a binary first pass, then consider HNSW for that user only.
- **Embed consolidated memories, not every raw event.** At 50 turns a day a user creates about 18,000 events a year but perhaps a few thousand memories. This keeps vector counts in the fast range and avoids the cold-read problem. Raw events need only full-text search.
- **Partitioning by tenant is unnecessary at the start.** Lead every primary key with `(tenant_id, user_id)`. If needed later, hash-partition into a fixed number of partitions; never create one per user.
- **Keep RLS as a safety net, not the only control.** Use a non-owner role, `FORCE ROW LEVEL SECURITY`, and one reviewed search function that takes the user from the session setting.
- **Combine full-text and vector results by rank (reciprocal rank fusion).** Rank fusion ignores score scale, so BM25 can later replace the built-in ranking without other changes.

### Gaps
- No independent, reproducible benchmark was found for per-user exact scans at production scale.
- Whether built-in ranking plus vectors is good enough for memory recall, compared with BM25, is untested here. It needs an evaluation on real memory data.
- Whether pg_textsearch reached GA on Google Cloud is unconfirmed. A February 2026 question about Azure Database for PostgreSQL support had no answer in the search results.

---

## 2. Alternatives: when does each win?

### Takeaway
Each alternative wins in one case, but none runs unchanged in a customer's AWS, Azure and GCP accounts and on a laptop. Postgres does.

### Cited Findings

| Option | Facts | Wins when |
|---|---|---|
| SQLite | FTS5 has built-in `bm25()` and a trigram tokenizer — [SQLite](https://sqlite.org/fts5.html). A sqlite-vec full scan of 100k x 384 dimensions took 67.84 ms on an M1 Pro, in a test by the author of a competing extension — [Bambini](https://marcobambini.substack.com/p/the-state-of-vector-search-in-sqlite) (search extract) | One user, one machine |
| Turso / libSQL | Now part of Supabase. Unlimited databases on paid plans; Scaler is $24.92/month with 24 GB, then $0.50/GB and $0.80 per million rows written; idle databases cost only storage — [Turso](https://turso.tech/pricing) | Managed-only, one database per user |
| Cloudflare Durable Objects | $0.15 per million requests, $12.50 per million GB-s, $1.00 per million rows written, $0.20/GB-month — [pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/). 10 GB maximum per object — [limits](https://developers.cloudflare.com/durable-objects/platform/limits) (search extract) | Managed-only; natural per-user ordering and isolation |
| turbopuffer | $16, $256 and $4,096+ monthly minimums. Storage up to $0.33/GB, writes up to $2/GB, queries up to $1/PB with a 1.28 GB minimum per query. Bring-your-own-cloud only on Enterprise — [pricing](https://turbopuffer.com/pricing) | Very large, mostly idle managed search |
| Amazon S3 Vectors | $0.06/GB-month, $0.20/GB written, $2.50 per million queries — [S3 pricing](https://aws.amazon.com/s3/pricing/). As low as 100 ms warm, sub-second cold; AWS suggests one index per tenant — [best practices](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-best-practices.html). 10,000 indexes per bucket and 10,000 buckets per region — [limits](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-limitations.html). Full-text and hybrid search on `ENHANCED` indexes | AWS-only cold archive |
| DuckDB | Multi-process writes need the Quack remote protocol or DuckLake with a PostgreSQL catalogue — [docs](https://duckdb.org/docs/2.0/connect/concurrency.html) | Offline analytics over exported events |

### Inferences
- Durable Objects fit the problem shape best, since each user is a small single-writer database. They cannot be self-hosted in a customer's AWS, Azure or GCP account as a supported product, so they would split the codebase.
- S3 Vectors and turbopuffer remove index cost, but Postgres is still needed for events, jobs and permissions. They add a moving part rather than remove one.

### Gaps
- LanceDB's writer limits and licence were not confirmed; the page fetched did not cover them.
- Turso's write-concurrency limits were not found.

---

## 3. Is a laptop mode realistic?

### Takeaway
Yes, by running real Postgres locally. Supporting SQLite as a second server database costs more than it saves.

### Cited Findings
- Hindsight, an open-source memory server, ships one Docker command with an embedded PostgreSQL ("pg0") on Linux, macOS and Windows. It also offers Docker Compose with external Postgres, pip and a Helm chart — [README](https://raw.githubusercontent.com/vectorize-io/hindsight/main/README.md). This is a direct precedent for one engine in both modes.
- PGlite runs Postgres in single-user mode, described as "a single connection". Version 0.4 (25 Mar 2026) added multiplexing, and true multi-connection support is still planned. Prisma bundles it for local development — [Electric](https://electric.ax/blog/2026/03/25/announcing-pglite-v04).
- A third-party project hosting PGlite reports connections serialised onto one session, deadlock when a dependent query is issued while a cursor is open elsewhere, and a working ceiling of about 0.5 GB. pgvector is a separate package — [zeropg](https://raw.githubusercontent.com/reisepass/zeropg/HEAD/docs/LIMITATIONS.md). These limits partly reflect its cloud-bucket design.

### Inferences
- A second engine means two versions of search, vectors, job claiming, isolation and migrations. Those are the core of the product.
- Suggested tiers:
  1. **Laptop or VM:** the server plus Postgres in one container or Compose file.
  2. **Zero-install trial:** PGlite in-process with one worker, running the same SQL. Mark it experimental.
  3. **Local hooks:** a small append-only spool (a JSONL file or SQLite) that only queues unsent events and caches the last brief. It is a buffer, not a second database.

### Gaps
- PGlite was not tested here with the full schema (RLS, `SKIP LOCKED`, GIN and pgvector together). This needs a short spike before promising it.

---

## 4. Job queue, ordering and idempotency

### Takeaway
A plain Postgres table is enough. Consolidating once a day per user is about 12 jobs a second at one million users [Estimate: 1,000,000 / 86,400 = 11.6], far below what Postgres queues handle. Redis, SQS and Kafka are not needed.

### Cited Findings
- graphile-worker reports about 183,000 trivial jobs/s with batching and about 15,600/s without, on an i9-14900K with everything on one machine — [performance](https://worker.graphile.org/docs/performance).
- Its `job_key` replace mode is described as useful for debouncing. If the job is already running, a new job is created — [job key](https://worker.graphile.org/docs/job-key).
- River (Go) did about 10k trivial jobs/s on a MacBook Air, measured informally. Enqueuing in the same transaction as the data avoids lost and premature jobs — [Brandur, 20 Nov 2023](https://brandur.org/river).
- pg-boss is MIT-licensed, needs Node 22.12+ or Bun and Postgres 13+, and supports debouncing through queue policies — [README](https://raw.githubusercontent.com/timgit/pg-boss/master/README.md).
- pgmq is what Supabase Queues uses — [Supabase](https://supabase.com/docs/guides/queues). It is absent on RDS, Aurora, Azure and Google (section 1).
- Microsoft warns that busy job tables build up dead tuples and can grow to tens of gigabytes when live data is a few megabytes. It suggests vacuum tuning, partitioning or advisory locks — [Microsoft, Apr 2026](https://techcommunity.microsoft.com/blog/adforpostgresql/potential-consequences-of-using-postgres-as-a-job-queue/4514332).

**[Local test]** One transaction that inserts an event (ignoring duplicates) and updates the user's debounce row ran at 4,772 transactions/s, averaging 3.4 ms, with 16 clients. `synchronous_commit` and `fsync` were on, though Docker on a Mac may not flush to disk as strictly as a server. The run left 76,191 job rows for 143,366 events, showing the merging effect. Eight workers claiming 10 jobs each with `SKIP LOCKED` emptied the table at about 950 claims/s; duplicate claims were not separately checked.

### Inferences
Suggested design, needing no extension:
- **Events:** unique key `(tenant_id, user_id, source, event_id)` with `ON CONFLICT DO NOTHING`. The client makes the event id, so retries are safe.
- **Jobs:** one row per user, holding `due_at`, `first_event_at`, `pending_tokens` and `lease_until`. New events push `due_at` later, up to a cap. Run early when pending tokens pass a threshold.
- **Order:** one row per user means one consolidation at a time per user. Order by server arrival and keep the client timestamp, because laptop clocks differ.
- **Safe re-runs:** store the last event consolidated. Commit the new memories and the new marker together, and check the marker has not moved. Hold a lease during the LLM call, never an open transaction.
- **Deletes:** if a user deletes an event or memory mid-run, the version check must fail the commit.

### Gaps
- A planned head-to-head of PgQue, PGMQ, River, Que and pg-boss has [published no results](https://gitlab.com/postgres-ai/postgresql-consulting/tests-and-benchmarks/-/issues/77); its figures are expectations.

---

## 5. Model prices, December 2026

### Takeaway
Small models are now very cheap: Claude Haiku 5.5 and gpt-6-luna both cost $0.10 in and $0.50 out per million tokens, halved in batch. Model price no longer decides the design at small scale. Output tokens and calls per message do.

### Cited Findings

**Language models, USD per 1M tokens**

| Model | Input | Cached input | Output | Batch in / out |
|---|---|---|---|---|
| Claude Haiku 5.5 (prompts up to 100k) | 0.10 | 0.01 | 0.50 | 0.05 / 0.25 |
| Claude Haiku 5.5 (prompts over 100k) | 0.50 | 0.05 | 2.50 | 0.25 / 1.25 |
| Claude Sonnet 5.6 | 2.00 | 0.10 | 10.00 | 1.00 / 5.00 |
| gpt-6-luna | 0.10 | 0.01 | 0.50 | 0.05 / 0.25 |
| gpt-6.1-terra | 1.00 | 0.05 | 5.00 | 0.50 / 2.50 |
| Gemini 2.5 Flash-Lite | 0.10 | 0.01 | 0.40 | 0.05 / 0.20 |
| Gemini 3.1 Flash-Lite | 0.25 | 0.025 | 1.50 | 0.125 / 0.75 |
| Gemini 3.5 Flash-Lite | 0.30 | 0.03 | 2.50 | 0.15 / 1.25 |
| gpt-oss-20b (open weight) | 0.017-0.20 | - | 0.085-0.36 | - |

- Sources: [Anthropic](https://platform.claude.com/docs/en/about-claude/pricing), [OpenAI](https://developers.openai.com/api/docs/pricing), [Google](https://aistudio.google.com/docs/pricing), [OpenRouter for gpt-oss-20b](https://openrouter.ai/openai/gpt-oss-20b/pricing). OpenRouter lists Bedrock at $0.07 / $0.30; not checked on AWS's own page.
- Haiku 5.5 was released 7 Oct 2026 — [Anthropic](https://www.anthropic.com/news/claude-haiku-5-5).
- Batch and cache discounts combine at Anthropic. Its newer tokenizer produces about 30% more tokens for the same text — [Anthropic](https://platform.claude.com/docs/en/about-claude/pricing).
- OpenAI also offers background windows at 30% off (2 hours) and 40% off (8 hours) for some models, including gpt-6-luna — [OpenAI](https://developers.openai.com/api/docs/pricing).
- Gemini 3.8 and 3.6 Flash prices roughly double on 1 Jan 2027 — [Google](https://aistudio.google.com/docs/pricing).

**Embeddings, USD per 1M tokens**
- OpenAI text-embedding-3-small $0.02, 3-large $0.13 — [OpenAI](https://developers.openai.com/api/docs/pricing).
- Voyage voyage-4-lite $0.02, voyage-4 $0.06; batch is 33% off — [Voyage](https://docs.voyageai.com/docs/pricing).
- Gemini Embedding 2 $0.20 ($0.10 batch); gemini-embedding-001 $0.15 — [Google](https://aistudio.google.com/docs/pricing).
- Self-hosted: EmbeddingGemma 2 is Apache 2.0, with a 270M-parameter text model, 768 dimensions that truncate to 512, 256 or 128, and 8,192-token context — [Google](https://gemma.ai/models/embeddinggemma/). Version 1 stays under 200 MB of RAM when quantised and has ONNX builds — [Hugging Face](https://huggingface.co/blog/embeddinggemma).

### Inferences
- Default to 256 or 512 dimensions, stored as `halfvec`. Record the model name and version on every row, because changing models means re-embedding.
- Re-embedding is cheap: 2,000 memories x 100 tokens is 0.2M tokens, or $0.004 per user at $0.02.

### Gaps
- No CPU throughput figures were found for EmbeddingGemma or similar models on standard cloud CPUs.
- Extraction quality of these small models was not compared.
- Prices on Bedrock, Azure and Vertex were not checked on those clouds' own pages.

---

## 6. Unit economics

### Takeaway
Daily batched consolidation costs about **$0.04 per user per month** at 50 turns a day and **$0.18** at 200. An LLM call per message costs about 18 times more and an LLM wiki about 20 times more, or 9 and 10 times more if (c) does not get the batch discount.

### Cited Findings
- Karpathy's LLM-wiki note says one source can touch 10-15 wiki pages — [gist](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f) (search extract). One secondary guide suggests budgeting 5-8 times the source tokens per ingest, with no measurement given. No measured figure was found.
- RDS PostgreSQL on-demand, us-east-1, effective 1 Dec 2026: db.t4g.medium Multi-AZ $0.129/hour, db.r8g.2xlarge Multi-AZ $1.912/hour, gp3 Multi-AZ $0.23/GB-month — [AWS price list](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonRDS/current/us-east-1/index.csv).

### Inferences

**Assumptions [Estimate]**
- 30 active days a month and 20 turns per session, so 2.5 or 10 sessions a day.
- 400 memory-relevant tokens per turn: the user's text and the final answer, with tool output removed.
- Haiku 5.5 or gpt-6-luna prices. (a), (b) and (e) use standard rates; (c) uses batch.
- No prompt-cache savings and no hidden reasoning tokens counted.

**Tokens per day**

| Strategy | Per-call shape | 50 turns/day: in / out | 200 turns/day: in / out |
|---|---|---|---|
| (a) per message, extract then reconcile | 3,700 in, 300 out per turn | 185,000 / 15,000 | 740,000 / 60,000 |
| (b) per session | 1,500 prompt + 2,000 memory + 8,000 text; 800 out | 28,750 / 2,000 | 115,000 / 8,000 |
| (c) per day or per 20k tokens | 4,500 fixed + text; 1,000 out | 24,500 / 1,000 | 98,000 / 4,000 |
| (d) index only | embed all text | 20,000 embedded | 80,000 embedded |
| (e) LLM wiki | (b) + read and rewrite 12 pages x 1,500 per session | 73,750 / 45,000 | 295,000 / 180,000 |

**Worked example, (c) at 50 turns:** (24,500 x $0.05 + 1,000 x $0.25) / 1M = $0.001475 a day, x 30 = **$0.044 a month**.

**Worked example, (a) at 50 turns:** (185,000 x $0.10 + 15,000 x $0.50) / 1M = $0.026 a day, x 30 = **$0.78 a month**.

**Monthly model cost, USD**

| Strategy | Per user, 50 / 200 turns | 1k users | 100k users | 1M users |
|---|---|---|---|---|
| (a) per message | 0.78 / 3.12 | 780 / 3,120 | 78k / 312k | 780k / 3.1M |
| (b) per session | 0.116 / 0.465 | 116 / 465 | 11.6k / 46.5k | 116k / 465k |
| (c) daily batch | 0.044 / 0.177 | 44 / 177 | 4.4k / 17.7k | 44k / 177k |
| (d) index only ($0.02/M) | 0.012 / 0.048 | 12 / 48 | 1.2k / 4.8k | 12k / 48k |
| (e) LLM wiki | 0.90 / 3.59 | 896 / 3,585 | 90k / 359k | 896k / 3.6M |

- Much of (c)'s lead is the batch discount. With every strategy at standard prices, (c) is $0.088, (b) $0.116, (a) $0.78 (9 times) and (e) $0.90 (10 times). Batch could also be applied to (b) and (e), halving them.
- (c) also embeds its new memories. At 20 a day x 100 tokens that is 60,000 tokens, or $0.0012 a month.

**What moves the result**
- **Model choice:** (c) at 50 turns costs $0.30 on Gemini 3.5 Flash-Lite, $0.89 on gpt-6.1-terra and $1.77 on Sonnet 5.6 at standard rates.
- **Tool output:** if raw tool output is kept, at 4,000 tokens per turn, (c) rises 10 times, from $0.044 to $0.44. Removing tool output before consolidation is the strongest cost control, stronger than the choice of small model.
- **Reasoning tokens:** 2,000 hidden tokens per run would add 2,000 x $0.25 / 1M x 30 = $0.015 a month.

**Database cost at 50 turns/day [Estimate]**
Assumes about 2.6 KB per stored event with indexes (47 MB per user per year), about 6 MB of memories per user, and 90 days of events kept in Postgres.

| Users | Database | Storage | Monthly total | Per user |
|---|---|---|---|---|
| 1k | t4g.medium Multi-AZ, $94 | 50 GB, $12 | $106 | $0.106 |
| 100k | r8g.2xlarge Multi-AZ, $1,396 | 1.8 TB, $414 | $1,810 | $0.018 |
| 1M | 4 shards, each r8g.4xlarge Multi-AZ, $11,166 | 18 TB, $4,140 | $15,306 | $0.015 |

- The r8g.4xlarge price ($3.824/hour) is scaled from the 2xlarge price, not read from the list.
- App servers, backups, network, logs and support are excluded.
- Adding model cost, (c) comes to about **$0.06 per user per month** at 100k users.

### Gaps
- Tokens per turn, turns per day and memories per user are assumptions. Real logs from Claude Code and Codex should replace them.
- The memory quality gained by (a) or (e) over (c) is not measured here, only the cost.

---

## 7. Read latency and the host agent's prompt cache

### Takeaway
Serve the session brief from a local cache, freeze it for the session, and put it after the stable system prompt. The tokens injected into the host agent cost far more than running the memory service.

### Cited Findings
- Anthropic's cache is a prefix cache in the order tools, system, messages. A change at one level invalidates that level and everything after it. The minimum cacheable prompt is 512 tokens on Opus 5.6, Sonnet 5.6 and Haiku 5.5 — [Anthropic](https://platform.claude.com/docs/en/build-with-claude/prompt-caching).
- On some newer models, editing the system prompt or an earlier message can also cause a 400 error when thinking blocks are sent back. Anthropic advises appending a mid-conversation system message instead — [Anthropic](https://platform.claude.com/docs/en/build-with-claude/prompt-caching).
- OpenAI also needs the entire rendered prefix to match. The minimum is 1,024 tokens for GPT-5.6 and later, writes cost 1.25 times input, and the default lifetime is 30 minutes — [OpenAI](https://developers.openai.com/api/docs/guides/prompt-caching).
- Claude Code hooks: SessionStart context goes before the first prompt and UserPromptSubmit context goes alongside the prompt, with a 30-second default timeout. SessionEnd hooks share a 1.5-second budget. Injected context is capped at 10,000 characters. Command hooks can run asynchronously — [Claude Code docs](https://code.claude.com/docs/en/hooks).

**[Local test]** Time to start a process that does nothing (median / p95): shell 17 / 37 ms, Python 43 / 64 ms, Bun 62 / 92 ms, Node 99 / 160 ms.

### Inferences

**Cost to the host agent on Opus 5.6 [Estimate].** Assumes a session of 20 prompts and 200 model calls, cache writes at $5/M and cache reads at $0.20/M.

| Pattern | Arithmetic | Per session |
|---|---|---|
| 1,500-token brief, fixed at start | 1,500 x $5/M + 200 x 1,500 x $0.20/M | $0.068 |
| 500 tokens added to every prompt | 10,000 x $5/M + 200 x 5,000 (average) x $0.20/M | $0.25 |
| Changing memory ahead of a 100k-token conversation | 100,000 x $5/M, instead of $0.20/M | $0.50 instead of $0.02, each time |

At 75 sessions a month the fixed brief costs the host about $5, against $0.044 for consolidation. Users on subscriptions pay this in quota rather than dollars.

**Suggested budget**

| Moment | Target | How |
|---|---|---|
| Session start | under 100 ms | Read the cached brief from disk; refresh in the background for next time |
| Each prompt | Off by default. If on, p95 under 200 ms with a hard 300 ms cutoff | Append only new items, and nothing when there is no strong match |
| Search tool call | p95 under 500 ms | Server call the agent chooses to make |
| Capture | No added wait | Append to the local spool; send asynchronously |

- Embedding the query through a remote API adds a network trip to per-prompt recall. Run full-text search alone there, or embed locally.
- Keep the brief under about 1,500 tokens. This fits the 10,000-character cap.
- SessionEnd's 1.5-second budget is too short for a reliable upload. Spool first and let the next hook or a background process send it.

### Gaps
- These latency targets are design judgements. No published study was found on how much hook delay users notice.
- Hook behaviour in Codex, Antigravity and Manus was not covered here.

---

## 8. Packaging and language

### Takeaway
Ship one container image that runs as server, worker or both, with a Compose file, a Helm chart and a Terraform example per cloud. TypeScript is the best single language for the SDK, server and hooks.

### Cited Findings
- Langfuse uses Docker Compose for local use and small single VMs, and Kubernetes (Helm) or cloud guides for production. It needs web, worker, Postgres, Redis, ClickHouse and blob storage — [Langfuse](https://langfuse.com/self-hosting). This is a useful contrast for "few moving parts".
- Hindsight supports 25+ model providers, including Bedrock, Vertex AI, Ollama and any OpenAI-compatible endpoint, with Python, TypeScript and Go clients — [README](https://raw.githubusercontent.com/vectorize-io/hindsight/main/README.md).
- Official MCP SDKs at Tier 1 include TypeScript, Python, C#, Go, Rust, Ruby and Swift — [MCP](https://modelcontextprotocol.io/docs/sdk).

### Inferences

| Language | For | Against |
|---|---|---|
| TypeScript | One language for SDK, server, web console and hooks; pg-boss and graphile-worker; PGlite runs in-process | Slow start for hooks (about 100 ms on Node) |
| Go | Small static binaries, quick start; River | Second language for the SDK and console; PGlite is not native |
| Python | Best fit for AI tooling and evaluation | Harder to ship as one file |
| Rust | Fastest and smallest | Slowest to build and hardest for contributors |

- Use TypeScript throughout, with a generated Python client. Keep hooks tiny: append to the spool and read the cached brief. If start-up time hurts, rewrite only the hook in Go or compile it with Bun.
- Support models through two adapters: an OpenAI-compatible endpoint (covers Ollama, vLLM and most gateways) and native cloud adapters for Bedrock, Azure OpenAI and Vertex that use the cloud's own identity.
- Batch APIs differ by provider, so batch must be an optional capability with a normal call as fallback.

### Gaps
- Go and Rust start-up times were not measured (neither toolchain was installed). The table's ratings for them are general judgement.
- Terraform norms were not confirmed; the Langfuse page read did not mention Terraform.

---

## 9. Recommended minimal stack and when to change it

### Takeaway
One container image plus one Postgres 16+ database. Optional extras are object storage for old events and a BM25 extension where the platform allows it.

### Cited Findings
Evidence is in sections 1-8. This section is the recommendation built on it.

### Inferences

**Stack**
1. **One TypeScript image**, run as `server`, `worker` or `all`.
2. **Postgres 16-18** with `vector`, `btree_gin` and `pg_trgm`. No other required extension.
3. **Core tables:** events, memories, memory vectors, briefs and jobs, all keyed by tenant and user first.
4. **Search:** built-in full-text plus exact vector scan within the user, merged by rank. No HNSW index.
5. **Jobs:** one debounced row per user, claimed with `SKIP LOCKED`.
6. **Write path:** no LLM call on ingest. Remove tool output, then consolidate once a day or per 20k pending tokens, using a small model in batch mode. Offer "consolidate now" for freshness.
7. **Read path:** a prebuilt brief under 1,500 tokens, cached locally and frozen per session, plus a search tool.
8. **Isolation:** explicit user filter, RLS as a safety net, and one reviewed search function.

**When to change it.** These thresholds are [Estimate], to be confirmed by load tests.

| Signal | Change |
|---|---|
| One user passes about 50k vectors, or vector p95 passes 200 ms | 256 dimensions or binary first pass; then HNSW for that user or tenant |
| Search must cover a whole organisation, not one user | Add HNSW with iterative scans, or partition by tenant |
| Evaluation shows keyword ranking is the weak point | Turn on pg_textsearch where allowed; watch its RLS statistics leak |
| Events pass about 1 TB, or 90 days old | Move old events to object storage, keeping ids and hashes |
| Sustained ingest passes about 2,000-3,000 events/s | Send events in batches per turn or session first; then shard by tenant |
| About 300k-500k active users at 50 turns a day | Shard Postgres by tenant. 1M users averages 579 events/s, perhaps 2,900/s at a 5x peak |
| Consolidation passes about 1,000 jobs/s | Consider a dedicated queue. Daily jobs at 1M users are only 12/s |
| Other systems need the event stream | Add Kafka or similar as an output, not as the core store |

**Main risks**
- Daily consolidation leaves today's facts out of the brief. Mitigate by making raw events searchable at once and by writing explicit "remember this" requests immediately.
- The cost lead of (c) depends on stripping tool output. Check that this does not lose useful facts.
- Prices change quickly, so keep the model configurable and record tokens used per user.

### Gaps
- No load test was run on real cloud hardware. The 100k and 1M sizings are arithmetic, not measurements.
- Recall and memory quality of the recommended design still need an evaluation set.
