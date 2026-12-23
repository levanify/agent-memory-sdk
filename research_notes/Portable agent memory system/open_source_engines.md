# Open-source memory engines for AI agents (state at 23 December 2026)

Labels used: **[vendor]** = claimed by the maker. **[code]** = read by me in the repo, not run. **[independent]** = third party with no product in the comparison, as far as I could tell. **[rival]** = measured by a competitor. **[derived]** = my arithmetic.
Repo stars, licences, releases and push dates come from the GitHub API on 23 Dec 2026. Nothing was installed or run.

## 1. How do the engines compare on storage, licence, traction and open-core split?

### Takeaway
Hindsight (MIT, Postgres only) and Honcho (AGPL-3.0, Postgres, optional Redis) are the only two that combine a real server, simple storage, plugins for many agents, and a managed version of the same product. Mem0 and Supermemory hold back important parts. Zep has no self-hosted open-source product. Letta has left the "memory service" category.

### Cited Findings

| System | Licence | Stars | Last release | Storage for self-hosting | What self-hosted lacks |
|---|---|---|---|---|---|
| [Hindsight](https://github.com/hindsightai/hindsight) (was vectorize-io) | MIT | 76,022 | v1.4.1, 22 Dec 2026 | Postgres 15+ with pgvector; or Oracle; embedded Postgres for dev | SSO, managed backups; built-in auth is basic (see below) |
| [Mem0](https://github.com/mem0ai/mem0) | Apache-2.0 | 70,882 | v2.2.1, 25 Sep 2026 | Compose stack uses Postgres + pgvector; many vector stores supported | Temporal reasoning, graph, decay, Dream consolidation, webhooks, export, orgs |
| [Cognee](https://github.com/topoteretes/cognee) | Apache-2.0 | 34,152 | v1.6.18, 22 Dec 2026 | Relational + vector + graph stores; can run on one Postgres | Production version of Postgres-as-graph is a licensed product |
| [Graphiti](https://github.com/getzep/graphiti) | Apache-2.0 | 33,851 | v1.0.1, 17 Dec 2026 | A graph DB is required: Neo4j, FalkorDB, Neptune + OpenSearch, or Relate (embedded) | Users, threads, governance, tuned retrieval: all Zep only |
| [Supermemory](https://github.com/supermemoryai/supermemory) | MIT for the public repo; **server binary is closed** | 32,303 | server-v0.0.9, 12 Oct 2026 | One binary, embedded engine | Source code, MCP, connectors; capped at 10,000 documents |
| [Letta](https://github.com/letta-ai/letta) / [letta-code](https://github.com/letta-ai/letta-code) | Apache-2.0 | 25,808 / 4,060 | 0.16.8 (May 2026) / v0.34.117 (23 Dec 2026) | Git-tracked files (MemFS) | Old API server is retired |
| [Memori](https://github.com/MemoriLabs/Memori) | Apache-2.0 text (GitHub shows NOASSERTION) | 18,880 | v3.3.6, 28 May 2026 | Bring your own DB | Extraction engine is a hosted, rate-limited service |
| [EverOS](https://github.com/EverMind-AI/EverOS) (was EverMemOS) | Apache-2.0 | 14,149 | active, pushed 23 Dec 2026 | Markdown files + SQLite + LanceDB, all embedded | Any authentication; multi-tenancy |
| [MemOS](https://github.com/MemTensor/MemOS) | Apache-2.0 | 12,688 | v2.0.36, 9 Nov 2026 | Neo4j + Qdrant (server); SQLite (local plugin) | Not checked |
| [Honcho](https://github.com/plastic-labs/honcho) | **AGPL-3.0** | 8,591 | v3.9.0, 21 Dec 2026 | Postgres + pgvector; Redis optional | Tuned "Neuromancer" models (cloud) |
| [SimpleMem](https://github.com/aiming-lab/SimpleMem) | MIT | 3,896 | v0.3.0, 21 May 2026 (last push Jul) | Research package | Not a multi-user service |
| [MIRIX](https://github.com/Mirix-AI/MIRIX) | Apache-2.0 | 3,538 | v0.1.6, Dec 2025 (demo tag Dec 2026) | Postgres + Redis; Neo4j optional | Not checked |
| [Memobase](https://github.com/memodb-io/memobase) | Apache-2.0 | 2,985 | **No push since 11 Jan 2026** | Postgres + Redis | Effectively dormant |
| [LangMem](https://github.com/langchain-ai/langmem) | MIT | 1,828 | No GitHub releases | Any LangGraph store | It is a library, not a service |

Newcomers with traction:
- [OpenViking](https://github.com/volcengine/OpenViking) (ByteDance/Volcengine): 44,019 stars, created Jan 2026. Core server AGPL-3.0, SDKs and CLI Apache-2.0 — [LICENSING.md](https://github.com/volcengine/OpenViking/blob/main/LICENSING.md). A virtual filesystem with generated summaries at three depths. Supports accounts and user isolation. Distributed deployment needs a licence key — [README](https://github.com/volcengine/OpenViking).
- [TencentDB Agent Memory](https://github.com/TencentCloud/TencentDB-Agent-Memory): 31,638 stars, created Apr 2026, MIT text, v2.0.4 (19 Nov 2026). Three services. Captures by **proxying the agent's model base URL**, so most clients need no plugin or MCP. SQLite by default, MongoDB experimental — [README](https://github.com/TencentCloud/TencentDB-Agent-Memory), [INSTALL](https://github.com/TencentCloud/TencentDB-Agent-Memory/blob/main/INSTALL.md).
- [MemPalace](https://github.com/MemPalace/mempalace): 61,112 stars, MIT, v3.12.0 (12 Nov 2026). Stores raw text and searches it. No LLM extraction. ChromaDB by default.

Detail on the open-core splits:
- Mem0's own table lists Platform-only features: graph memory, decay, temporal reasoning (the open-source version raises an error for `timestamp` and `reference_date`), Dream, webhooks, export, feedback, summaries, organisations — [Mem0 docs](https://docs.mem0.ai/platform/platform-vs-oss).
- Mem0's README says its benchmark scores "reflect Mem0's managed platform", which has proprietary optimisations the open-source SDK lacks — [README](https://github.com/mem0ai/mem0).
- Supermemory's docs state the server binary comes from "a separate, non-public codebase", with a free limit of 10,000 stored documents, one API key, and no MCP or connectors — [overview](https://github.com/supermemoryai/supermemory/blob/main/apps/docs/self-hosting/overview.mdx), [local vs enterprise](https://github.com/supermemoryai/supermemory/blob/main/apps/docs/self-hosting/local-vs-enterprise.mdx).
- The `getzep/zep` repo now holds only examples and integrations for Zep Cloud — [README](https://github.com/getzep/zep).
- Graphiti says neither it nor Zep "is an agent memory product"; Graphiti is a graph-building framework — [README](https://github.com/getzep/graphiti).
- Letta's repo README calls the V1 API server "retired" and points to letta-code, which is an agent harness — [README](https://github.com/letta-ai/letta).
- Cognee: "Using Postgres as a graph store is currently released as a demo feature. The production-ready version is available as a licensed product" — [README](https://github.com/topoteretes/cognee).
- EverOS "ships no built-in authentication" — [api.md](https://github.com/EverMind-AI/EverOS/blob/main/docs/api.md). Multi-tenant deployment is listed as out of scope for v1 — [overview.md](https://github.com/EverMind-AI/EverOS/blob/main/docs/overview.md).
- Honcho docs say Honcho Cloud "runs the same open-source server for you" — [self-hosting docs](https://github.com/plastic-labs/honcho/blob/main/docs/v3/contributing/self-hosting.mdx).
- Honcho has a `MULTI_TENANT=true` mode: one database, row-level security on every tenant table, and a refusal to boot if the database roles are wrong — [README](https://github.com/plastic-labs/honcho).
- Hindsight Enterprise adds SSO, enforced MFA, audit logs, SIEM and BYOC — [pricing](https://hindsight.ai/pricing). The page also lists Memory Defense and webhooks as Enterprise, yet the open-source version documents webhooks and a working secrets/PII rule (redact or block, 45 patterns, off by default) — [Memory Defense docs](https://github.com/hindsightai/hindsight/blob/main/hindsight-docs/docs/developer/memory-defense/index.md).

### Inferences
- "MIT" on Supermemory is misleading for our purpose. The engine cannot be read, forked or hosted by us.
- AGPL (Honcho, OpenViking) allows self-hosting and even a managed service, but anyone who modifies the server and offers it over a network must publish the changes. That blocks a permissively licensed derivative.
- Star counts are weak evidence. Several repos passed 30,000 stars within a year, and I did not test for artificial stars.

### Gaps
- I did not establish whether Hindsight Cloud's control plane is fully in the public repo.
- No self-hosted feature split was checked for MemOS or MIRIX.

## 2. Write path: what does each engine do per message?

### Takeaway
The field has moved to asynchronous, batched extraction, with a separate background consolidation step. The main cost difference is how many messages share one LLM call and how large the fixed prompt is.

### Cited Findings

**Mem0 (algorithm of April 2026)**
- "Single-pass ADD-only extraction -- one LLM call, no UPDATE/DELETE. Memories accumulate; nothing is overwritten" — [README](https://github.com/mem0ai/mem0).
- [code] Each `add()` loads the last 10 messages, fetches the 10 nearest memories, makes one LLM call, removes exact duplicates by MD5 hash, then embeds and links entities without a further LLM call — [main.py](https://github.com/mem0ai/mem0/blob/main/mem0/memory/main.py).
- [code] The extraction system prompt is 33,661 characters, about 8,400 tokens, sent on every call — [prompts.py](https://github.com/mem0ai/mem0/blob/main/mem0/configs/prompts.py).
- Contradictions are not resolved at write time in the open-source version. Superseding old facts is a Platform feature (Dream) — [docs](https://docs.mem0.ai/platform/platform-vs-oss).

**Hindsight**
- `retain` uses an LLM to extract facts, dates, entities and links. Text is cut into chunks of about 3,000 characters — [retain docs](https://github.com/hindsightai/hindsight/blob/main/hindsight-docs/docs/developer/retain.md). A `chunks` mode stores text with no LLM call (same page).
- **Sessions** (recent): the client streams raw messages, which are stored and searchable with no LLM. They are extracted in batches every 10 turn ends, or after 10 quiet minutes. Repeated message ids are ignored. Raw turns are **deleted after 7 days by default** — [sessions docs](https://github.com/hindsightai/hindsight/blob/main/hindsight-docs/docs/developer/sessions.mdx).
- Consolidation turns facts into "observations", 8 facts per LLM call by default — [performance docs](https://github.com/hindsightai/hindsight/blob/main/hindsight-docs/docs/developer/performance.md). Contradictions are reconciled into a statement of how things changed, with history kept — [observations docs](https://github.com/hindsightai/hindsight/blob/main/hindsight-docs/docs/developer/observations.mdx).
- [vendor] An optional 0.8B open-weight "decision model" cuts consolidation LLM calls by about 40% at the same pass rate — [decision models](https://github.com/hindsightai/hindsight/blob/main/hindsight-docs/docs/developer/decision-models.mdx).

**Honcho**
- Messages are stored synchronously. A background worker does the reasoning — [README](https://github.com/plastic-labs/honcho).
- [code] The worker waits for at least 512 tokens, targets 1,024 tokens per call, and flushes after 30 minutes at most. "Dreams" run after 50 new documents, 60 idle minutes and at least 8 hours since the last one — [.env.template](https://github.com/plastic-labs/honcho/blob/main/.env.template).
- [code] The extraction prompt is short (whole file 6.5 KB). It cites the source message for each conclusion, resolves relative dates, and never derives a user fact from what the assistant said — [prompts.py](https://github.com/plastic-labs/honcho/blob/main/src/deriver/prompts.py).

**Graphiti**
- [code] One episode runs separate steps: extract nodes, resolve nodes, extract edges, resolve edges, extract attributes — [graphiti.py](https://github.com/getzep/graphiti/blob/main/graphiti_core/graphiti.py).
- Best time model in the group: facts have validity windows, and old facts are invalidated, not deleted — [README](https://github.com/getzep/graphiti).

**EverOS**
- Messages are buffered. One LLM call finds the episode boundary, then two calls per episode (language, extraction). Atomic facts, summary and profile are then built asynchronously. Markdown is the source of truth and the index can be rebuilt from it — [how-memory-works.md](https://github.com/EverMind-AI/EverOS/blob/main/docs/how-memory-works.md).

**Others**
- Memobase buffers per user and uses a fixed 3 LLM calls per flush, down from 3-10 — [README](https://github.com/memodb-io/memobase).
- Memori sends conversations to its hosted "Advanced Augmentation" service, which is rate-limited without an account — [README](https://github.com/MemoriLabs/Memori).
- MIRIX uses six memory types, each with its own agent — [README](https://github.com/Mirix-AI/MIRIX).
- Letta agents rewrite their own memory files, tracked in git, with periodic "dreaming" — [letta-code README](https://github.com/letta-ai/letta-code).
- MemPalace stores verbatim text with no summarising or extraction — [README](https://github.com/MemPalace/mempalace).

### Inferences
- Copy: Honcho's short prompt, source citations and "wait for N tokens or T minutes" gate; Hindsight's idempotent message ids and raw-turn log; Graphiti's validity dates (without its graph DB); EverOS's rebuildable index.
- Avoid: an LLM call on every message with an 8,400-token prompt, per-entity LLM calls, and one agent per memory type.
- Raw transcripts should be kept until the user deletes them. Prompts and models improve, and re-extraction is only possible if the source survives.

### Gaps
- Exact tokens per session are not published by any vendor in a comparable form.

## 3. Read path: signals, LLM use, latency, tokens injected

### Takeaway
The common design is vector + keyword + entity/time signals, fused, with **no LLM at read time**. A maintained profile that is read directly from the database covers session start.

### Cited Findings
- Hindsight recall runs semantic, BM25, graph and temporal searches in parallel, fuses them with reciprocal rank fusion, then reranks up to 300 candidates with a cross-encoder. No LLM. [vendor] 100-600 ms; the bottleneck is the reranker on CPU. Default budget 4,096 tokens — [retrieval](https://github.com/hindsightai/hindsight/blob/main/hindsight-docs/docs/developer/retrieval.md), [performance](https://github.com/hindsightai/hindsight/blob/main/hindsight-docs/docs/developer/performance.md).
- Hindsight "mental models" are pre-written answers; reading one is a database read — [README](https://github.com/hindsightai/hindsight).
- Mem0 fuses semantic, BM25 and entity scores in one pass. [vendor] About 6,700-7,000 tokens per query and 0.88-1.09 s at p50, at a top-200 retrieval budget, on the managed platform — [README](https://github.com/mem0ai/mem0).
- Honcho has two routes: a stored "representation" (low latency) and `chat`, an LLM agent with up to 10 tool rounds — [README](https://github.com/plastic-labs/honcho), [.env.template](https://github.com/plastic-labs/honcho/blob/main/.env.template). An open request notes that conclusion search is embedding-only, not hybrid — [issue 967](https://github.com/plastic-labs/honcho/issues/967).
- EverOS [vendor]: 0.27 s median hybrid search, 6.7 s for agentic search — [README](https://github.com/EverMind-AI/EverOS).
- Supermemory [vendor]: profile in about 50 ms; about 720 tokens added for LongMemEval at 95% Recall@15 — [README](https://github.com/supermemoryai/supermemory). Recall@15 is not answer accuracy.
- Memori [vendor]: 721 tokens per query on LoCoMo — [README](https://github.com/MemoriLabs/Memori).
- Memobase [vendor]: profile and timeline through SQL only, under 100 ms — [README](https://github.com/memodb-io/memobase).
- [independent] End-to-end answer time with one fixed agent: Mem0 7.1 s, Supermemory 7.1 s, Hindsight 8.9 s, Honcho 12.4 s, Cognee 23.9 s. Time until new memories were ready: Supermemory 10.4 s, Mem0 17.9 s, Cognee 22.4 s, Hindsight 160.9 s, Honcho 764.5 s — [Verging Labs, Agentic Memory Index v0.2, Sep 2026](https://verginglabs.com/).

### Inferences
- Slow consolidation is acceptable only if raw turns are searchable at once. Otherwise a user who switches from one agent to another finds nothing.
- A cross-encoder reranker is the first thing to leave out of a simple version.

### Gaps
- No independent latency test under many concurrent users was found.

## 4. What does it cost per 1,000 messages or per user per month?

### Takeaway
On the best public like-for-like run, memory costs about **$2 to $3.50 per 1,000 user messages** for Hindsight, Mem0 and Honcho, and about $21 for a patched self-hosted Supermemory. A batched design could reach roughly $0.10-0.20 by my estimate. That estimate is untested.

### Cited Findings
- DolphinBench (paper Sep 2026, **written by Mem0 staff**, so [rival] for the others) ran three simulated users and 600 tasks. Hermes agent, GPT-5.6 Luna — [arXiv 2609.24971](https://arxiv.org/html/2609.24971), [run records](https://github.com/mem0ai/dolphinbench/tree/main/results):

| Memory | Tasks passed | Memory cost | Total cost | Memory cost per 1,000 user messages [derived] |
|---|---|---|---|---|
| Built-in Hermes memory | 65.7% | $0 | $61.48 | $0 |
| Hindsight | 69.5% | $26.66 | $84.65 | $1.97 |
| Mem0 | 70.7% | $34.68 | $96.21 | $2.56 |
| Honcho | 68.5% | $46.30 | $142.85 | $3.42 |
| Supermemory (self-hosted, patched) | 59.2% | $281.79 | $345.64 | $20.81 |

  - Derivation: the run records show 5,011 + 3,400 + 5,128 = 13,539 user messages. Memory cost divided by 13.539. It includes memory calls made during the 600 tests, so it slightly overstates ingestion.
  - The repo states that the Supermemory setup was patched and is "not the unmodified hosted service" — [evaluation guide](https://github.com/mem0ai/dolphinbench/blob/main/docs/CANONICAL_EVALUATION.md).
  - With Claude Code and Sonnet 5, pass rates were 26.3% built-in, 32.3% Mem0, 35.8% Honcho; total costs $1,133, $1,831 and $1,566. The agent's own tokens dominated, not the memory engine.
- [independent] Verging Labs v0.2, cost per 1,000 questions: Hindsight $233, Mem0 $252, Cognee $256, Supermemory $266, Honcho $278 — [index](https://verginglabs.com/). Tool fees and pre-loading are excluded, so this is mostly agent cost — [methodology](https://verginglabs.com/methodology).
- Memobase [rival, old versions]: 900 chat turns cost about $0.042 with Memobase and about $0.24 with Mem0 0.1.2, both on gpt-4o-mini. The stated reason is batching — [experiment](https://github.com/memodb-io/memobase/blob/main/docs/experiments/900-chats/readme.md).
- Graphiti users: about 40 short chats cost nearly $0.80; 75% was per-entity property extraction — [issue 467, May 2025](https://github.com/getzep/graphiti/issues/467). Another reported 24,000 API calls and 41 million tokens in about two hours from loading one documentation set — [issue 290, 2025](https://github.com/getzep/graphiti/issues/290). Maintainers say token use has since been cut.
- Hindsight user test: about 120,000 tokens for two sessions and one knowledge page; 51% of it was a "reflect" call on the first prompt — [Starry Hope, 29 Sep 2026](https://www.starryhope.com/ai/hindsight-memory-for-coding-agents/).
- Managed prices:
  - Hindsight Cloud: retain $10 per million tokens, recall $0.75 per million, reflect $0.05 per call — [pricing](https://hindsight.ai/pricing).
  - Honcho: $2 per million tokens stored, context reads free, chat $0.001 to $0.50 per query — [honcho.dev](https://honcho.dev/).
  - Mem0: free tier of 50,000 adds and 10,000 retrievals a month with your own LLM key; above that is usage-billed or custom — [pricing](https://mem0.ai/pricing).
- Reference model price: GPT-5.6 Luna $0.20 input, $0.02 cached input, $1.20 output per million tokens — [OpenAI](https://developers.openai.com/api/docs/models/gpt-5.6-luna.md).

### Inferences
- [derived] Floor for a batched design. Assume 1,000 user messages of 100 tokens plus replies of 300 tokens, so 400,000 tokens. Extract in 25 batches of 16,000 tokens with a 1,500-token prompt and 800 output tokens each. That is 437,500 input ($0.09) and 20,000 output ($0.02): **about $0.11 per 1,000 exchanges** at Luna prices. Add consolidation and embeddings and it is plausibly under $0.20.
- [derived] One `add()` per message with Mem0's prompt: 8.4 million prompt tokens per 1,000 calls, which is $1.68 uncached or $0.17 fully cached, before messages, memories and output.
- At 1,000 user messages a month, today's engines cost very roughly $2-3.50 per user per month in model calls. Heavy coding-agent users will cost far more if tool output is ingested. Leave it out, as Hindsight sessions do.

### Gaps
- No vendor publishes cost per user per month for self-hosting.
- The floor estimate ignores the quality loss that larger batches might cause.

## 5. Agent integrations and one shared user memory

### Takeaway
Cross-agent sharing is now a common feature, not a gap. Hindsight, Honcho, EverOS, OpenViking and TencentDB all ship it for Claude Code and Codex. The weak spot is cloud chat apps talking to a **self-hosted** server.

### Cited Findings
- Hindsight: 60+ integrations, built-in MCP endpoint per bank, and one installer for Claude Code, Codex, Cursor, Copilot CLI, Antigravity CLI and others — [README](https://github.com/hindsightai/hindsight). Coding agents default to **one bank per repository**, not one per user — [coding agents docs](https://github.com/hindsightai/hindsight/blob/main/hindsight-docs/docs-integrations/coding-agents.md).
- Hindsight's MCP endpoint is open by default, with an optional API key — [MCP docs](https://github.com/hindsightai/hindsight/blob/main/hindsight-docs/docs/developer/mcp-server.md). Per-user keys need an add-on extension with users declared in environment variables — [extensions](https://github.com/hindsightai/hindsight/blob/main/hindsight-docs/docs/developer/extensions.md).
- Self-hosted Hindsight servers "don't natively expose an OAuth endpoint", which cloud MCP clients such as claude.ai require. The project offers a separate Cloudflare Worker proxy with a password gate — [OAuth proxy](https://github.com/hindsightai/hindsight/tree/main/hindsight-integrations/cloudflare-oauth-proxy). The ChatGPT guide uses Hindsight Cloud and relies on custom instructions to trigger saving — [ChatGPT guide](https://github.com/hindsightai/hindsight/blob/main/hindsight-docs/docs-integrations/chatgpt.md).
- Honcho: plugins for Claude Code, Codex, Cursor, Copilot CLI, OpenCode, OpenClaw, Hermes and others. All read one config file, and two agents on the same workspace share one memory — [README](https://github.com/plastic-labs/honcho). The self-hosted MCP host uses a bearer key and must run as one instance — [MCP README](https://github.com/plastic-labs/honcho/blob/main/mcp/README.md).
- EverOS: claims 31 agents, local MCP over stdio or HTTP; OAuth clients such as Claude and ChatGPT connect to its cloud endpoint — [README](https://github.com/EverMind-AI/EverOS), [mcp.md](https://github.com/EverMind-AI/EverOS/blob/main/docs/mcp.md).
- Mem0: the MCP server is documented under Platform — [docs source](https://github.com/mem0ai/mem0/blob/main/docs/platform/mem0-mcp.mdx). MCP for the self-hosted server is an open proposal — [issue 6370, Jul 2026](https://github.com/mem0ai/mem0/issues/6370). **OpenMemory is no longer in the Mem0 repo**: no path in the current file tree contains that name — [repo](https://github.com/mem0ai/mem0).
- Graphiti's MCP server is experimental, with no authentication, and says not to use it in production — [MCP README](https://github.com/getzep/graphiti/blob/main/mcp_server/README.md).
- [vendor] With Hindsight, coding agents needed fewer corrections and cost less per task (Claude Code $0.445 to $0.338), but accuracy did not move: 60-61 of 61 either way — [coding agents docs](https://github.com/hindsightai/hindsight/blob/main/hindsight-docs/docs-integrations/coding-agents.md).

### Inferences
- An open-source server with built-in OAuth 2.1, so claude.ai and ChatGPT can connect to a company's own instance, would be a real difference.
- Saving through MCP alone is unreliable, since the model must choose to call the tool. Hooks or a proxy are needed wherever the client allows them.

### Gaps
- I found no first-party Manus integration for any engine. I did not search Muse or Rockbot support in depth; Supermemory lists a Muse Code plugin and Honcho lists Grok Bot.

## 6. Criticisms, independent tests and benchmark disputes

### Takeaway
Do not choose on LoCoMo or LongMemEval scores. Independent tests rank the systems very differently from vendors and from each other, and simple baselines often match or beat them.

### Cited Findings

**The LoCoMo dispute**
- Mem0's 2025 paper gave Zep 65.99%. Zep replied with 84%, then corrected itself to **75.14%**. Zep also showed that putting the full conversation in context scored about 73%, above Mem0's best of about 68% — [Zep, May 2025, later updated](https://www.getzep.com/blog/lies-damn-lies-statistics-is-mem0-really-sota-in-agent-memory/). Mem0's side argued the true Zep figure was 58.44%; I saw this only in search summaries, not the original.
- Letta reported 74.0% on LoCoMo with a plain file and search tools on GPT-4o mini, against Mem0's 68.5% — [Letta, 12 Aug 2025](https://www.letta.com/blog/benchmarking-ai-agent-memory) (the page blocked my fetch; figures come from a search extract).
- An audit found 99 wrong answers among LoCoMo's 1,540 questions (6.4%), so a perfect system tops out near 93.6%. The LLM judge accepted 63% of deliberately wrong answers — [Penfield Labs, 4 Apr 2026](https://dev.to/penfieldlabs/we-audited-locomo-64-of-the-answer-key-is-wrong-and-the-judge-accepts-up-to-63-of-intentionally-33lg). EverOS claims 94.61% — [README](https://github.com/EverMind-AI/EverOS).
- Three vendors claim first place at once: Supermemory "#1", EverOS "#1", and Hindsight "most accurate ... ever tested" (their READMEs, linked above).

**Independent evaluations**
- Verging Labs v0.2 (Sep 2026), quality index: Cognee 97.1, **a self-kept Karpathy-style wiki 97.1**, Mem0 95.8, Hindsight 93.7, Supermemory 89.9, Honcho 74.2. The wiki cost about twice as much per question ($503) — [index](https://verginglabs.com/). One synthetic relationship, 150 scored probes per tool — [methodology](https://verginglabs.com/methodology).
- Ding and Wu (Sep 2026), 224 probes on updating versus retaining facts: full context 88.8%, A-MEM 88.4%, Cognee 81.7%, naive RAG 68.3%, LangMem 65.2%, Graphiti 62.5%, **Mem0 41.5%**. The most common failure was losing the source of a fact — [arXiv 2609.30558](https://arxiv.org/html/2609.30558).
- RECON (Jul 2026), multi-step reasoning: every memory system scored 10-15% — [arXiv 2607.16716](https://arxiv.org/html/2607.16716).
- A study of 11 memory designs (Aug 2026) found no single winner. Heavy designs could be 10-100 times slower without matching gains, and only flat indexes stayed under 10 s per query at 262,000 tokens — [arXiv 2608.15008](https://arxiv.org/html/2608.15008).

**Junk, duplicates and correction**
- An audit of 10,134 Mem0 entries from 32 days of production found 97.8% junk. A better extraction model still left 89.6%. The largest cause was re-extracting system prompts and boot files (52.7%) — [issue 4573, Mar 2026](https://github.com/mem0ai/mem0/issues/4573). This predates the April 2026 algorithm.
- A later issue says the new prompt also over-extracts and that the full prompt override was removed — [issue 5730, Jun 2026](https://github.com/mem0ai/mem0/issues/5730).
- Mem0 has an open race condition that creates permanent duplicates — [issue 6515](https://github.com/mem0ai/mem0/issues/6515) — and no rate limit on LLM endpoints — [issue 7260](https://github.com/mem0ai/mem0/issues/7260).
- Honcho, open issues: near-duplicates pile up despite a guard — [729](https://github.com/plastic-labs/honcho/issues/729); deleted conclusions come back — [725](https://github.com/plastic-labs/honcho/issues/725); peers cannot be merged or deleted — [998](https://github.com/plastic-labs/honcho/issues/998).
- Hindsight, open issues: no team or memory-level access control — [2235](https://github.com/hindsightai/hindsight/issues/2235); pages grow to 3-4 times their token limit — [5574](https://github.com/hindsightai/hindsight/issues/5574); no way to merge split entities — [3216](https://github.com/hindsightai/hindsight/issues/3216).
- Hindsight says its results were "independently reproduced" — [README](https://github.com/hindsightai/hindsight). A reviewer notes those collaborators co-authored the paper — [Starry Hope](https://www.starryhope.com/ai/hindsight-memory-for-coding-agents/).

### Inferences
- Mem0 ranks third in one independent test and last in another. Tests that emphasise changed facts punish add-only storage. Test on our own workload.
- Correction matters more than recall: delete must stick, across derived data too.

### Gaps
- Funding and full independence of Verging Labs were not verified beyond its own statement.
- DolphinBench used Hindsight 0.9.2; the current release is 1.4.1.

## 7. Which design decisions matter most, and is building new justified?

### Takeaway
**A new memory engine is not justified. A thin, portable user-memory layer may be.** Hindsight already meets most of the brief. Honcho is the closest on "one codebase, self-hosted or managed", but it is AGPL and did poorly in the one independent test that included it.

### Cited Findings

Fit against the brief (facts are cited in sections 1-6):

| Requirement | Hindsight | Honcho | EverOS | Mem0 | Supermemory |
|---|---|---|---|---|---|
| Works across agents | Yes | Yes | Yes | Mostly through its platform | Yes |
| Self-hosted and open | Yes, MIT | Yes, AGPL | Yes, Apache | Partly | No, closed binary |
| Managed from same codebase | Probably; not verified | Yes, per its docs | No: no auth or tenants in open version | No: features withheld | No |
| Simple to run | Postgres only, but a very large product | Postgres + worker | Files, one machine | Postgres | One binary |
| Cheap | Lowest measured | Middle | No comparable data | Low to middle | Highest measured (patched) |
| Multi-user auth in open version | Basic, via extensions | Row-level security, JWT | None | API keys; no organisations | One key |

- Size as a signal of complexity [code]: Hindsight's repo has about 6,000 files and its configuration page alone is 331 KB — [configuration.mdx](https://github.com/hindsightai/hindsight/blob/main/hindsight-docs/docs/developer/configuration.mdx).

### Inferences

**Five decisions that matter most**
1. **Batch, then extract.** Group by session idle time or token count, never per message. This is the biggest cost lever.
2. **Keep raw turns as the source of truth.** Store them without an LLM, make them searchable at once, and treat facts and profiles as rebuildable. This also fixes slow "time to ready".
3. **Date facts and close them; never silently overwrite or pile up.** Each fact needs a source message, a valid-from and a valid-to. Add-only fails on updates, and hard overwrite loses history.
4. **Postgres only, no LLM on the read path.** Vector + full-text + recency in one query, plus a small stored profile for session start. Skip the graph DB and, at first, the reranker.
5. **Make the user the owner, with identity and deletion built in.** One user memory with project scopes, a record of which agent wrote what, OAuth for cloud clients, full export, and deletes that reach derived data.

**Is building new justified?**
- Not for extraction, ranking or benchmark scores. Hindsight, Mem0 and others have large teams releasing weekly.
- Not for "one memory shared by Claude Code and Codex". At least five projects ship it.
- The remaining gap is narrower:
  - user-level memory by default, instead of per-repository banks;
  - OAuth in the self-hosted server, so claude.ai and ChatGPT can reach a company's own instance;
  - real multi-user access control under a permissive licence;
  - a codebase small enough for a company to audit;
  - a portable export format and import from vendors' built-in memories.
- Each of these could be closed by Hindsight in a release or two. This is a product and trust gap, not a technical moat.

**Recommendation**
1. First choice: build the connectors, identity, consent and export layer, with **Hindsight as a replaceable backend** behind a small interface. MIT allows this. It is the fastest way to learn whether users want portability.
2. If a small codebase and very low cost are hard requirements, write a minimal Postgres core using the five decisions. Copy ideas from Honcho, but not its code (AGPL).
3. Before committing to a new core, run it against Hindsight and a plain "raw turns + full-text search" baseline on our own transcripts. Stop if it does not win clearly on cost or on handling corrections.

### Gaps
- No engine was run, so operational effort is judged from docs and code only.
- Whether enterprises would pick a new project over Hindsight Enterprise or a cloud provider's memory service was outside this scope.
