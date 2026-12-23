# File-based, wiki-style, log-based and coding-agent memory (as of 23 December 2026)

Conventions used in these notes. **[author]** = claim by the project or paper's own authors. **[independent]** = measured by someone else. **[user report]** = one user's logs in a GitHub issue, not reproduced by us. **[snippet]** = seen only in a search result, page not read. Star counts, licences and dates come from the GitHub API on 23 Dec 2026. Nothing was installed or run.

## 1. Karpathy's LLM Wiki: how it works, what each source costs, why cost grows

### Takeaway
The pattern moves work from query time to write time: each source makes an agent read an index and rewrite 10-15 pages. A real mature vault spent roughly 65k-108k tokens to file one ~16 KB source, about 20 times the source size. The index is the part that breaks: reading it costs O(N) per ingest and O(N^2) over the life of the wiki, and having the model rewrite it causes silent data loss.

### Cited Findings

**Mechanism (primary source)**
- Three layers: immutable raw sources, an LLM-owned markdown wiki, and a schema file (CLAUDE.md / AGENTS.md). Ingest reads a source, writes a summary page, updates the index, revises related entity and concept pages and appends to a log; one source may touch 10-15 pages — [Karpathy gist, April 2026](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f)
- Query reads `index.md` first, opens pages, answers with citations, and may file the answer back as a page. Lint is a periodic check for contradictions, stale claims, orphans and missing links — [gist](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f)
- Karpathy says index-first navigation works at about 100 sources and hundreds of pages; beyond that he points to a search tool, qmd — [gist](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f)
- The gist gives no token or dollar figures — [gist](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f)

**Implementations with traction**

| Project | Stars | Licence | Notable |
|---|---|---|---|
| [nashsu/llm_wiki](https://github.com/nashsu/llm_wiki) | 22.4k | GPL-3.0 | Desktop app; two-step ingest (analyse, then generate), SHA-256 skip of unchanged sources, serial queue |
| [AgriciDaniel/claude-obsidian](https://github.com/AgriciDaniel/claude-obsidian) | 17.3k | MIT | Hashes every note it will touch, applies one journaled transaction, stops on conflict |
| [inkeep/openknowledge](https://github.com/inkeep/openknowledge) | 5.1k | GPL-3.0 | Markdown IDE plus wiki (not read in depth) |
| [SamurAIGPT/llm-wiki-agent](https://github.com/SamurAIGPT/llm-wiki-agent) | 3.8k | MIT | SHA-256 cache, separate deterministic health check |
| [Astro-Han/karpathy-llm-wiki](https://github.com/Astro-Han/karpathy-llm-wiki) | 3.0k | MIT | Agent Skill form (not read in depth) |
| [atomicstrata/llm-wiki-compiler](https://github.com/atomicstrata/llm-wiki-compiler) | 2.3k | MIT | Incremental compile with reusable extraction snapshots, review queue, opt-in usage receipts |

**Measured ingest cost and failures**
- [user report] claude-obsidian vault with ~301 sources, ~595 entities and ~1,314 concepts: one ~16 KB source created 4 pages and edited 10, using 61 tool calls, 107,819 subagent tokens and 436 seconds. Three separate single-source ingests used 65k, 102k and 108k tokens, and all stopped silently at the 30-turn cap before writing the summary — [issue #119, 12 Jul 2026](https://github.com/AgriciDaniel/claude-obsidian/issues/119)
- [user report] nashsu/llm_wiki asks the model to output the **whole** updated `index.md` and `overview.md` on every ingest. From about the 7th book, output passed the 32,768-token cap and index, overview, log and entity pages were dropped with no error — [issue #476, 25 Jun 2026](https://github.com/nashsu/llm_wiki/issues/476)
- [user report] A second user saw the same truncation; the app then skipped index repair because the file was "too large to safely regenerate", and ingest kept getting slower — [issue #512, 1 Jul 2026](https://github.com/nashsu/llm_wiki/issues/512)
- [user report] A commenter's small test (6 and 20 posts): a wiki answer used about 29% of the tokens of reading all posts at 20 posts, and paid back its ingest cost after about 12 questions — [comment by woliveiras on the gist](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f)
- Compiling a wiki of a code repository cost $0.44 (Luna) to $9.18 (GLM 5.2) and took 11-50 minutes. Wiki plus source beat source alone at lower cost; **the wiki alone performed much worse** — [LangChain WikiBench, 26 Aug 2026](https://langchain.com/blog/evaluating-openwiki-with-wikibench)
- A preregistered test on a 709-page LLM-maintained wiki (960 runs) cut answer cost 30-58% by slimming the index, adding page summaries and adding a keyword search tool, with pooled quality flat (+0.01 on a 0-8 scale). Even so an answer cost about $0.47-0.50. Caveats: single author, human-judge agreement was poor (kappa 0.23), one corpus — [arXiv 2607.04576, Jul 2026](https://www.alphaxiv.org/abs/2607.04576.md)
- [snippet] Taktile, which built such a wiki, calls index navigation high latency and cost, with errors compounding because the LLM writes the index itself, and says BM25 lands close to the LLM methods "for a rounding error of the cost" — [Taktile engineering blog](https://engineering.taktile.com/blog/llm-wiki-agent-memory/) (page returned HTTP 500; not verified)

**Prices used below** — [Anthropic pricing](https://platform.claude.com/docs/en/about-claude/pricing), read 23 Dec 2026

| Model | Input | 5m cache write | Cache read | Output | Batch in / out |
|---|---|---|---|---|---|
| Claude Haiku 5.5, prompts up to 100k tokens | $0.10 | $0.125 | $0.01 | $0.50 | $0.05 / $0.25 |
| Claude Sonnet 5.6 | $2 | $2.50 | $0.10 | $10 | $1 / $5 |

All per million tokens. Haiku 5.5 costs 5x more for any request whose prompt exceeds 100k tokens, so keeping prompts under 100k matters. Haiku 5.5 was released 7 Oct 2026 ([model page](https://platform.claude.com/docs/en/models/haiku-5-5/overview)); most cost complaints quoted in these notes predate it.

### Inferences

**Estimate A: one agentic wiki ingest (our arithmetic, not a measurement).** Assume issue #119's shape: 30 turns, context growing evenly from 0 to 108k tokens, 12k output tokens (assumed), perfect caching. Issue #119 does not say what "subagent tokens" counts, so we treat it as final context size.
- Cache writes: 108k. Cache reads: 108k x 29 / 2 = 1.57M.
- Sonnet 5.6: 0.108M x $2.50 + 1.57M x $0.10 + 0.012M x $10 = $0.27 + $0.16 + $0.12 = **about $0.55 per source**.
- Haiku 5.5: $0.0135 + $0.0157 + $0.006 = **about $0.035 per source** (slightly more, since the last turns cross the 100k price step).
- Token multiplier: 108k / ~5k source tokens = **about 20x** counted once; about 300x if every cached re-read is counted.

**Estimate B: treating every chat session as a "source".** 10 sessions a day = 300 a month.

| Design | Haiku 5.5 / user / month | Sonnet 5.6 / user / month |
|---|---|---|
| Wiki ingest per session (Estimate A) | about $10.50 | about $164 |
| One summary call per session (20k tokens in, 600 out, batch API) | about $0.35 | about $6.90 |
| Append to log and index only | $0 LLM | $0 LLM |

The wiki is about 25-30 times dearer than one batched summary per session on the same model.

**Estimate C: why it is quadratic.** If each source adds 3 pages and each index line is 30 tokens, the index holds 90N tokens after N sources, and reading it once per ingest costs 45 x N^2 tokens in total.

| Sources N | Index size | Cumulative index tokens | Read on Haiku / Sonnet | If the LLM rewrites it (output price) |
|---|---|---|---|---|
| 100 | 9k | 0.45M | $0.05 / $0.90 | $0.23 / $4.50 |
| 1,000 | 90k | 45M | $4.50 / $90 | $22.50 / $450 |
| 5,000 | 450k | 1,125M | $113 / $2,250 | $563 / $11,250, and the output will not fit |

(Uncached base price for prompts up to 100k; at 5,000 sources Haiku's price step makes it 5x worse.) A second driver is link density: older vaults have more related pages to edit per source, which is what issue #119 hit.

**Mitigations, best first**
1. Never let the model write the index. Generate it from page metadata in code.
2. Find pages to touch by search (BM25), not by reading the index.
3. Emit small edits, not full pages. Skip unchanged input by hash.
4. Batch many sources into one compile pass per page, so a page touched by 10 sources is rewritten once.
5. Cap pages touched per pass and defer the rest.
6. Compile only what is read often; leave the rest as searchable raw text.

### Gaps
- No controlled study was found of dollars per ingest against wiki size. Estimates A-C are derived, not measured.
- Blog claims that the index breaks at "50k-100k tokens" appear repeatedly but seem to trace to one unmeasured estimate.
- One search result mentioned a test where agents writing to one shared page kept 41 of 57 facts. The source could not be located; do not cite it.

## 2. Projects with traction: mechanism, storage, write-time LLM use, multi-agent hooks, criticism

### Takeaway
The field has converged on one shape: lifecycle hooks capture, a plain store holds the truth, SQLite FTS5/BM25 (plus optional vectors) is a rebuildable index, and MCP plus skills serve recall. The dividing line is LLM use at write time. Projects that called a model on every tool call were hit by cost revolts, and two of the biggest automatic consolidators have since been cut back or removed.

### Cited Findings

| Project | Stars / licence | Source of truth | LLM at write time | How agents connect |
|---|---|---|---|---|
| [claude-mem](https://github.com/thedotmack/claude-mem) | 123.9k / Apache-2.0 | SQLite | **Yes, a second observer agent**; default model `haiku` | Hooks, worker process; Claude Code, Codex, Cursor, OpenCode "and 11 more"; log watching where there are no hooks |
| [MemPalace](https://github.com/MemPalace/mempalace) | 61.1k / MIT | Verbatim chunks in ChromaDB | None | Hooks for Claude Code, Codex, Cursor; 47 MCP tools |
| [qmd](https://github.com/tobi/qmd) | 32.2k / MIT | Your markdown | None (local models for query expansion and rerank) | CLI and MCP; a search engine, not a memory |
| [agentmemory](https://github.com/rohitg00/agentmemory) | 31.1k / Apache-2.0 | Key-value store | Opt-in compression; keyless mode works on BM25 | Hooks, 18 skills, MCP, REST |
| [beads](https://github.com/gastownhall/beads) | 29.8k / MIT | Dolt (versioned SQL) | Summarises old closed tasks | `bd` CLI; `bd prime` injects context; an issue tracker first, memory second |
| [ai-memory](https://github.com/akitaonrails/ai-memory) | 17.3k / MIT | Git-backed markdown wiki | **None by default**; LLM page-writing opt-in | Hooks and/or MCP for ~40 agents incl. Claude Code, Codex, Antigravity, Muse Code, Grok Build, OpenClaw, Hermes; one server for many machines and users |
| [EverOS](https://github.com/EverMind-AI/EverOS) | 14.1k / Apache-2.0 | Markdown in `~/.everos/`; SQLite + LanceDB index | Yes, needs an LLM key for writes | Claude Code, Codex, OpenClaw, Hermes |
| [Engram](https://github.com/Gentleman-Programming/engram) | 8.7k / MIT | SQLite + FTS5, one Go binary | The host agent decides what to save (`mem_save`) | MCP, HTTP, CLI; git or cloud sync |
| [basic-memory](https://github.com/basicmachines-co/basic-memory) | 5.1k / **AGPL-3.0** | Markdown, two-way sync; SQLite or Postgres index | The host agent writes the notes | MCP; paid cloud |
| [lossless-claw](https://github.com/Martian-Engineering/lossless-claw) | 4.9k / MIT | SQLite, every message | Summaries by token threshold | OpenClaw plugin (section 3) |
| [ByteRover CLI](https://github.com/campfirein/byterover-cli) | 4.9k / **Elastic 2.0** | "Context tree" files with git-like versioning | Yes | **Repo archived; last push 25 Jun 2026** |
| [memsearch](https://github.com/zilliztech/memsearch) | 3.1k / MIT | Markdown daily files; Milvus is a "shadow index" | One small-model summary per turn | Plugins for Claude Code, Codex, Antigravity, OpenClaw, OpenCode, Pi, DSH |
| [tigerless-labs/agent-memory](https://github.com/tigerless-labs/agent-memory) | 3.0k / MIT | One markdown file per memory, plus raw session archive | Borrows the host agent's CLI at session boundaries | CLI, MCP; Claude Code, Codex, Muse Code |
| [TencentDB Agent Memory](https://github.com/TencentCloud/TencentDB-Agent-Memory) | 31.6k / README badge says MIT, GitHub API says non-standard | Raw conversation -> atoms -> scenarios -> persona | Yes, async pipeline | Team server with access control |

**OpenClaw (396.7k stars, MIT): dreaming was removed this month**
- Current design: `USER.md` and `MEMORY.md` load at session start within a size budget; `memory/YYYY-MM-DD.md` daily notes are searchable, with only today's and yesterday's loaded on a reset; SQLite index with keyword and vector search; a silent turn saves notes before compaction, append-only — [OpenClaw memory docs](https://github.com/openclaw/openclaw/blob/main/docs/concepts/memory.md)
- Session-start loading, search and trigger-phrase recall add no model calls. Search halves a memory's weight every 30 days. Every indexed memory carries an origin: owner, agent, untrusted or system — [memory architecture](https://github.com/openclaw/openclaw/blob/main/docs/concepts/memory-architecture.md)
- "Dreaming" (nightly light/REM/deep phases promoting daily notes into `MEMORY.md`) is gone after stable 2026.12.15 — [docs](https://github.com/openclaw/openclaw/blob/main/docs/concepts/memory.md); [PR #222218, merged 17 Dec 2026](https://github.com/openclaw/openclaw/pull/222218)
- Reason given: in one workspace over 30 nights, 2,974 candidate appearances led to **zero** recorded promotions, while still running a scheduler and writing a diary. The issue states this is one workspace and that no token bill was measured — [issue #213463, 5 Dec 2026](https://github.com/openclaw/openclaw/issues/213463)
- Bugs explain part of it: ingestion of zero-recall entries evicted the entries users had really recalled from a 512-slot store, so nothing could reach the threshold — [issue #150635](https://github.com/openclaw/openclaw/issues/150635); promotion also stalled once `MEMORY.md` was full — [issue #163900](https://github.com/openclaw/openclaw/issues/163900)
- OpenClaw imports other agents' memory by copying markdown: Codex `~/.codex/memories/MEMORY.md` and `memory_summary.md`, Claude Code `~/.claude/projects/*/memory`, Hermes `MEMORY.md` and `USER.md` — [docs](https://github.com/openclaw/openclaw/blob/main/docs/concepts/memory.md)

**Hermes Agent (275.7k stars, MIT text in the licence file)**
- Two hard-capped files: `MEMORY.md` 2,200 characters (~800 tokens) and `USER.md` 1,375 characters (~500 tokens). They are injected once as a frozen snapshot to protect the prompt cache. When full, the tool returns an error with current entries and the agent must consolidate — [Hermes memory docs](https://github.com/NousResearch/hermes-agent/blob/main/apps/docs/content/en/user-guide/features/memory.md)
- Everything else is raw: all sessions in SQLite with FTS5, ~20 ms search, no LLM — [same](https://github.com/NousResearch/hermes-agent/blob/main/apps/docs/content/en/user-guide/features/memory.md)
- It dropped its `replace` action because models wiped other facts in the same entry; only span-level `patch` remains — [same](https://github.com/NousResearch/hermes-agent/blob/main/apps/docs/content/en/user-guide/features/memory.md)
- The docs warn that small models often say "I'll remember that" without calling the tool — [same](https://github.com/NousResearch/hermes-agent/blob/main/apps/docs/content/en/user-guide/features/memory.md)

**Cost criticism of per-event LLM capture**
- [user report] claude-mem used 649M tokens over 530 observer logs, about $581 at Sonnet 4.6 prices. Causes: full file contents sent on every edit, and an observer conversation that re-reads itself, so cost grows with the square of session length — [issue #2643, 24 May 2026](https://github.com/thedotmack/claude-mem/issues/2643). (We re-added the token lines and re-priced them: 649,375,085 tokens and $581.47, about $1.10 per log.)
- [user report] The observer took 43.3% of all logged token traffic in a 4-hour window — [issue #4070, 13 Sep 2026](https://github.com/thedotmack/claude-mem/issues/4070)
- [user report] Each queued tool call re-read up to ~100k tokens — [issue #5023, 23 Oct 2026](https://github.com/thedotmack/claude-mem/issues/5023). The project later cut the default observer budget from 400,000 to 100,000 characters, taking a turn from ~100k to ~26k tokens — [configuration docs](https://github.com/thedotmack/claude-mem/blob/main/docs/public/configuration.mdx)
- agentmemory had the same problem: per-tool-call compression was on by default until a user's allowance was gone in 20 minutes; it is now opt-in — [ai-memory's issue survey, May 2026](https://github.com/akitaonrails/ai-memory/blob/main/docs/issues-agentmemory.md) (competitor's write-up); [agentmemory README](https://github.com/rohitg00/agentmemory)

**MemPalace benchmark dispute**
- [independent] The raw 96.6% R@5 on LongMemEval reproduces exactly on other hardware. The features that made it a "palace" made it worse: rooms 89.4%, AAAK compression 84.2% — [issue #39, 7 Apr 2026](https://github.com/MemPalace/mempalace/issues/39)
- [independent] A code review found that 96.6% measures ChromaDB's default embeddings on verbatim text, "lossless" compression was lossy, contradiction detection did not exist, and the 100% score was not in the scripts — [issue #27, 7 Apr 2026](https://github.com/MemPalace/mempalace/issues/27). An arXiv analysis agrees that retrieval comes from standard vector search, not the spatial metaphor [snippet] — [arXiv 2604.21284](https://arxiv.org/abs/2604.21284)
- The README has since been corrected: it no longer headlines 100%, says that last 0.6% was "teaching to the test", and does not compare retrieval recall with others' QA accuracy. On LoCoMo, raw session recall@10 is only 60.3% — [README](https://github.com/MemPalace/mempalace)

**General user sentiment**
- A Hacker News user reports built-in memory injecting 50 KB per session of things the agent could work out itself, and found claude-mem "a lot of noise" at scale; several replies agree they turn auto-memory off — [HN, 6 Dec 2026](https://news.ycombinator.com/item?id=50779783). Anecdotal.

### Inferences
- "Markdown is the truth, the index is a cache" is now the majority view among file-first tools, and it gives portability almost free: other tools can import a folder.
- Two of the largest agents (OpenClaw, Hermes) ended up at the same place: a very small always-loaded profile plus keyword search over everything else. That is the best-supported read path here.
- Star counts are a poor guide to quality. MemPalace reached 60k+ stars with disputed claims, and claude-mem 124k with serious cost bugs.
- Licence watch: basic-memory (AGPL-3.0), nashsu/llm_wiki (GPL-3.0) and ByteRover (Elastic 2.0) are unsuitable to copy from for a permissive project with a managed version. ai-memory, Engram, memsearch, tigerless and lossless-claw are MIT; agentmemory's README notes Apache-2.0.

### Gaps
- EverOS, TencentDB, Engram, memsearch and basic-memory were read at README level only.
- No independent benchmark covers these tools side by side. agentmemory publishes a comparison it won, and says the samples informed its development — [README](https://github.com/rohitg00/agentmemory).

## 3. Append-only log plus hierarchical summaries

### Takeaway
A summary tree over an append-only log is the cheapest way to use an LLM at write time: amortised cost per message is constant however long the history gets, around 1.15 input and 0.15 output tokens per raw token with lossless-claw's defaults. It works for orientation and long-context tasks. It does not improve lookup of specific facts, so summaries must link back to the raw text.

### Cited Findings
- **LCM paper (Ehrlich and Blackman, Voltropy).** Every message is kept verbatim in an immutable store. Leaf summaries cover message spans; condensed summaries cover summaries, forming a DAG with links to the originals. If a summary fails to shrink the text, it escalates: normal prompt, then bullet points, then plain truncation to 512 tokens with no LLM — [arXiv 2605.04050](https://arxiv.org/html/2605.04050v1)
- [author] On OOLONG, their agent Volt averaged 74.8 against Claude Code's 70.3 (both Opus 4.6). Claude Code led at 8K and 16K; Volt led from 32K up (e.g. +51.3 vs +47.0 over raw at 1M). One benchmark split, no cost figures, some contamination found and excluded — [same](https://arxiv.org/html/2605.04050v1)
- **lossless-claw defaults.** 20,000-token leaf chunks to ~2,400 tokens; at least 4 summaries condense to ~2,000 tokens; 64 newest messages untouched; compaction at 75% of context; incremental depth 1. It also ships a spend guard of 24 summary calls per 10 minutes — [README](https://github.com/Martian-Engineering/lossless-claw)
- Operational costs of rewriting context: compaction breaks the provider's prompt cache. One user's turns went from $0.09 to $1.00 on OpenRouter — [issue #324, 8 Apr 2026](https://github.com/Martian-Engineering/lossless-claw/issues/324) [user report]
- Security: a prompt injection can survive summarisation and be re-inserted as a user message — [issue #71, 15 Mar 2026](https://github.com/Martian-Engineering/lossless-claw/issues/71) (the report's own assessment; current status not checked)
- **MemForest (NUS and Zero Gravity Labs; v4 Nov 2026).** Time-ordered trees per session, entity and scene, fan-out 3/8/10. A parent is regenerated **from its children, never from its own old text**, and dirty nodes are refreshed once per batch. Build was 4.7x faster than EverMemOS on LongMemEval-S and 8.8x on LoCoMo — [arXiv 2605.23986](https://arxiv.org/html/2605.23986) [author]
- The same paper reports that summary views added 36-91% to build time while **point-query accuracy was unchanged** against a no-view log variant — [same](https://arxiv.org/html/2605.23986) [author]
- **TiMem** builds segment -> session -> day -> week -> profile levels — [arXiv 2601.02845](https://arxiv.org/html/2601.02845) [snippet]
- **RAPTOR** is the 2024 ancestor for static documents; its repo has not changed since Sept 2024 — [repo](https://github.com/parthsarthi03/raptor)
- tigerless and TencentDB use the same idea for reading: open the one-line abstract first, then the file, then raw text — [tigerless README](https://github.com/tigerless-labs/agent-memory); [TencentDB README](https://github.com/TencentCloud/TencentDB-Agent-Memory)

### Inferences

**Amortised cost with lossless-claw defaults (our arithmetic; assumes unlimited depth).** Per raw token:

| Level | Input read | Output written |
|---|---|---|
| Leaf (20,000 -> 2,400) | 1.000 | 0.120 |
| Level 1 (4 x 2,400 -> 2,000, covers 80,000 raw) | 0.120 | 0.025 |
| Level 2 and up (4 x 2,000 -> 2,000), geometric sum | 0.033 | 0.008 |
| **Total** | **1.153** | **0.153** |

- Per 1M raw tokens: Haiku 5.5 batch 1.153 x $0.05 + 0.153 x $0.25 = **$0.096**; Sonnet 5.6 batch **$1.92**.
- Per 200-token message: about $0.00002 on Haiku batch.
- 300 sessions of 20k tokens a month (6M tokens): **about $0.58 a month** on Haiku batch, $11.50 on Sonnet batch.
- Depth grows slowly: a level-4 node covers 80k x 4^3 = 5.1M raw tokens, close to a month of the usage above.
- The leaf level is 87% of input and 78% of output, so savings come from dropping noise before the leaf (tool output, file bodies, images), not from tuning the tree.

**Compared with the alternatives.** The log-structured merge idea is the same as in databases: write once, merge in batches, rewrite each item O(log N) times at most. Here it is better than O(log N), because summaries shrink the data. A wiki rewrites pages in place on every source; a claude-mem style observer re-reads its own history on every event.

**For a user memory service,** calendar buckets (session -> day -> week -> month) are probably better than token buckets. They are stable under late arrivals from several platforms, give natural answers to "what was I doing in October", and let you rebuild one bucket when a session is deleted.

### Gaps
- No paper gives a dollar cost per message for a summary tree; the figures above are ours.
- LCM has no independent replication that we found, and it targets one long session rather than cross-platform user memory.

## 4. Raw transcript plus good search versus extracted facts

### Takeaway
Four 2026 papers using different methods find raw text with decent retrieval equal to or better than extracted facts on conversational recall, with no LLM cost at write time. Raw loses on deletion, cascading updates and broad synthesis. Repeated LLM rewriting of memory is actively harmful. The best-supported design keeps raw as the truth and adds a thin derived layer.

### Cited Findings

**For raw**
- Controlled 3x3 study on LoCoMo, same model and budget (accuracy %) — [arXiv 2603.02473, v2 Apr 2026](https://arxiv.org/html/2603.02473v2)

| Stored as | Vector | BM25 | Hybrid + rerank |
|---|---|---|---|
| Raw chunks (0 LLM calls at write) | 77.9 | 59.2 | **81.1** |
| Extracted facts | 72.2 | 49.4 | 77.3 |
| Session summaries | 70.1 | **62.7** | 73.3 |

- "Raw-RAG" (256-token windows, vector top 128, cross-encoder top 15) ranked first among memory systems in 6 of 7 settings, by 0.13 to 5.53 points. On BEAM-1M, adding ~1M tokens took 0.33 h against 3.25-26.95 h for others. Memory-management additions used 21.6-109.3M LLM tokens on 11 sources; Raw-RAG used none — [arXiv 2610.30755, 22 Oct 2026](https://arxiv.org/html/2610.30755v1)
- Mem0-style facts against simply putting everything in context (GPT-5-mini): LoCoMo 57.7 vs 92.9, LongMemEval 49.0 vs 82.4, PersonaMem v2 62.5 vs 69.8. But fact memory becomes cheaper after about 10 turns at 100k tokens — [arXiv 2603.04814](https://arxiv.org/html/2603.04814) (one older Mem0 configuration; Mem0 now claims much higher)
- "Storage Is Not Memory" reports verbatim-event baselines at 80-86% on LoCoMo against 61-65% for extraction systems, and plain BM25 at 81.6% on LongMemEval against Mem0's 66.0%. The authors sell this approach and give no within-system ablation — [arXiv 2605.04897](https://arxiv.org/html/2605.04897v1) [author]
- Letta: an agent with only file tools (grep, search, open, close) scored 74.0% on LoCoMo with GPT-4o mini, against Mem0's then-reported 68.5% — [Letta, 12 Aug 2025](https://www.letta.com/blog/benchmarking-ai-agent-memory) [snippet; page returned 403]

**What capture loses**
- ai-memory split its own score into parts on 470 LongMemEval-S questions: whole raw sessions with FTS found an evidence session in the top 5 for **97.2%**; its shipped zero-LLM session pages, which kept only 80-character titles, managed **66.2%**. Indexing the raw observations alongside brought it back to 95.1% — [decomposition, 12 Oct 2026](https://github.com/akitaonrails/ai-memory/blob/main/docs/benchmarks/longmemeval-s-decomposition-2026-10-12.md); [comparison doc](https://github.com/akitaonrails/ai-memory/blob/main/docs/comparison.md) [author, unusually candid]
- Plain grep on the same task: 88.7% any-hit, 72.1% for finding every needed session; BM25 96.2% and 84.7% — [agentmemory README, 28 Oct 2026](https://github.com/rohitg00/agentmemory) [author]. ai-memory's own grep run also gives 417/470 = 88.7% — [same decomposition](https://github.com/akitaonrails/ai-memory/blob/main/docs/benchmarks/longmemeval-s-decomposition-2026-10-12.md)

**Grep versus vectors**
- PwC tested 116 LongMemEval questions across four harnesses. With results shown inline, grep beat vector in all ten model-harness pairs. When results were written to files, vector won five of ten. The harness changed scores as much as the retriever did: Opus 4.6 with inline grep scored 93.1 in one harness and 76.7 in Claude Code — [arXiv 2605.15184, 14 May 2026](https://arxiv.org/html/2605.15184)
- The authors say this may not carry over to paraphrased evidence, documents or code — [same](https://arxiv.org/html/2605.15184)

**Against repeated consolidation**
- "Useful Memories Become Faulty When Continuously Updated by LLMs" (NeurIPS 2026): usefulness rises, then falls, sometimes below having no memory. WebShop success went 0.64 at 8 examples to 0.20 at 128, equal to the no-memory baseline. On a 19-problem ARC slice solved 100% without memory, accuracy fell to 52.6% by round 10. Agents keeping raw episodes doubled the accuracy of forced consolidation. Streaming updates lost about 17-38 points against consolidating the whole batch at once — [arXiv 2605.12978](https://arxiv.org/html/2605.12978) (these are task-skill memories, not user facts; the paper's 54% and 46% failure figures are not reconciled in the text)

**Where raw loses**
- On MEME, Raw-RAG scored 29 against 48 for the best system on deletion (DeepSeek reader), also trailed on cascading updates, and trailed 33.5 to 44.1 on long-range understanding in MemoryAgentBench — [arXiv 2610.30755](https://arxiv.org/html/2610.30755v1)
- MemForest (extracted facts plus trees) beat EverMemOS and Mem0 on LongMemEval-S, 81.8 vs 67.0 vs 50.2, so good extraction is not hopeless — [arXiv 2605.23986](https://arxiv.org/html/2605.23986) [author]

### Inferences
- The strongest consistent pattern: extraction **instead of** raw loses information; extraction **on top of** raw is where the useful gains are. Build in that order.
- BM25 alone is weak on LoCoMo (59%) but near-perfect at finding sessions in LongMemEval-S (96-97%). LongMemEval-S has only about 50 sessions per question, so it is nearly saturated and says little about finding one session in 5,000. Plan on hybrid search, and test at realistic scale.
- Session recall is not answer accuracy. Do not compare 96.6% recall with anyone's 90% QA score.
- "The agent can grep the files" needs a harness with file access. Chat apps such as ChatGPT or Muse will not have your folder, so a service must offer search over MCP and return raw passages inline.

### Gaps
- No study tests raw versus extracted on multi-platform, multi-year personal history. BEAM (1M-10M tokens) is the nearest.
- Independent cost-matched comparisons are missing: most papers fix the number of retrieved items, not tokens.

## 5. Many writers, duplicates, contradictions, deletion

### Takeaway
Files are excellent to read and poor to write concurrently. Every project that allowed several uncoordinated writers reports corruption or lost data; those that hold up use one writer process, a version check, or a database with real merges. Deletion is the least solved problem, because derived text outlives its source.

### Cited Findings

**Concurrent writes**
- MemPalace's tracking issue ties about 25 bug reports to one cause: the MCP server, per-session hooks and manual imports all write to a single-process ChromaDB. Results include crashes and silently purged writes — [issue #1963, 8 Jul 2026](https://github.com/MemPalace/mempalace/issues/1963)
- Hermes tells users not to point two agent processes at one home directory, because the writers compound each other's entries — [Hermes docs](https://github.com/NousResearch/hermes-agent/blob/main/apps/docs/content/en/user-guide/features/memory.md)
- basic-memory's main bug theme was file-watcher and sync correctness: N server processes made N racing watchers — [ai-memory's survey, May 2026](https://github.com/akitaonrails/ai-memory/blob/main/docs/issues-basic-memory.md) (competitor's write-up; may be fixed)
- Working answers: ai-memory sends all writes through one writer actor and claims a measured ceiling of ~700 writes/s — [README](https://github.com/akitaonrails/ai-memory), [architecture](https://github.com/akitaonrails/ai-memory/blob/main/docs/ARCHITECTURE.md) [author]. beads uses hash-based IDs and Dolt's cell-level merge; embedded mode is single writer, server mode allows many — [README](https://github.com/gastownhall/beads). claude-obsidian checks each file's hash before a transaction and stops on conflict — [README](https://github.com/AgriciDaniel/claude-obsidian)

**Duplicates and contradictions**

| Approach | Used by |
|---|---|
| Content hash skips identical input | [memsearch](https://github.com/zilliztech/memsearch), [nashsu/llm_wiki](https://github.com/nashsu/llm_wiki) |
| Stable topic key: same topic updates one record | [Engram](https://github.com/Gentleman-Programming/engram) |
| Exact-duplicate rejection plus a hard size cap that forces tidying | [Hermes](https://github.com/NousResearch/hermes-agent/blob/main/apps/docs/content/en/user-guide/features/memory.md) |
| Supersede, never overwrite: `valid_from` / `invalid_at`, "as of" queries | [tigerless](https://github.com/tigerless-labs/agent-memory), [ai-memory](https://github.com/akitaonrails/ai-memory/blob/main/docs/temporal.md) |
| Flag likely conflicts, let the agent or user judge | [Engram](https://github.com/Gentleman-Programming/engram), [ai-memory](https://github.com/akitaonrails/ai-memory) |

- ai-memory records only when it *learned* a fact, not when it was true, because dating facts would mean trusting an LLM — [temporal.md](https://github.com/akitaonrails/ai-memory/blob/main/docs/temporal.md)

**Deletion**
- OpenClaw's `memory forget` removes what chosen sessions produced and blocks re-indexing. It works only where a source session was recorded; it does not delete original transcripts or untracked agent edits, and selects sessions rather than facts — [provenance docs](https://github.com/openclaw/openclaw/blob/main/docs/concepts/memory-provenance.md)
- tigerless lets the unattended pass add and update, but deletions arrive only as proposals for the user — [README](https://github.com/tigerless-labs/agent-memory)
- ai-memory's explicit purge removes files, rows and timeline; ordinary ageing keeps the original in git — [temporal.md](https://github.com/akitaonrails/ai-memory/blob/main/docs/temporal.md), [README](https://github.com/akitaonrails/ai-memory)

**Trust**
- OpenClaw marks everything an agent writes after fetching network content in a turn as untrusted, and text cannot change its own origin — [memory architecture](https://github.com/openclaw/openclaw/blob/main/docs/concepts/memory-architecture.md)

### Inferences
- A service avoids most of these bugs by design. Clients append events with an idempotency key such as platform + session + message id; appends never conflict; one worker per user builds derived views. "Merging platforms" becomes sorting a log.
- Deletion works only if every derived line stores the ids of its sources. Then delete the event, drop the lines that cite it and rebuild the affected summary buckets. In-place page rewriting destroys that link.
- Git is a good export format and a poor live store for a multi-tenant service: history also keeps text the user asked to delete.

### Gaps
- No published test was found of several different agents writing one user's memory at the same time.
- The ~700 writes/s figure was not checked beyond the README.

## 6. What to take, and what fails at scale

### Takeaway
Take the append-only raw log, zero-LLM capture with hybrid search, a small capped profile, batched rollups with links to sources, and plain-text export. Avoid per-event LLM observers, model-maintained indexes, unbounded nightly "dreaming", and any shared folder with several writers.

### Cited Findings
Evidence is in sections 1-5; the key supports are repeated here.
- Raw at least matches extraction: [2603.02473](https://arxiv.org/html/2603.02473v2), [2610.30755](https://arxiv.org/html/2610.30755v1)
- Repeated rewriting degrades memory: [2605.12978](https://arxiv.org/html/2605.12978)
- Per-event LLM capture burned $581 for one user: [claude-mem #2643](https://github.com/thedotmack/claude-mem/issues/2643)
- Nightly consolidation removed from the most-starred agent: [OpenClaw #213463](https://github.com/openclaw/openclaw/issues/213463)
- Index rewriting silently lost pages: [llm_wiki #476](https://github.com/nashsu/llm_wiki/issues/476)

### Inferences

**Five ideas worth taking**
1. **Append-only raw event log as the only truth.** Everything else can be rebuilt. This settles merging, audit, deletion and re-processing with better models later. (LCM, tigerless, Hermes, Raw-RAG)
2. **Capture and search with no LLM by default.** Hooks or MCP write; BM25 plus embeddings search raw passages; a reranker is optional. Useful on day one at near-zero cost. (ai-memory, agentmemory, Raw-RAG)
3. **A small, hard-capped profile loaded once per session.** Roughly 1,000-1,500 tokens, frozen for the session to protect the prompt cache, edited by span and never rewritten whole. (Hermes, OpenClaw)
4. **Batched rollups by session and period, rebuilt from their children, each line citing source ids.** Constant cost per message, about $0.10 per million raw tokens on Haiku 5.5 batch. Run them after a session goes quiet, only if there is new material. (LCM, MemForest, TiMem)
5. **Supersede with validity dates and provenance, plus markdown export and import.** Keep old values, mark who said them, and let users carry a readable folder between platforms. (tigerless, ai-memory, OpenClaw's importers)

**Looks good in demos, fails at scale**
- **A wiki that rewrites 10-15 pages per source.** Delightful at 50 sources. At thousands the index is quadratic and mature vaults hit turn and output limits. Fine as an optional view for a chosen topic, not as the write path.
- **An observer agent on every tool call.** The best demo and the worst bill.
- **Dreaming with promotion scores.** Complex, hard to verify, and in the one audit published it promoted nothing. If kept, make it one batched call with a measured recall test.
- **Decorative structure** (palaces, rooms, compression dialects). It lowered MemPalace's score.
- **Markdown files as the live multi-writer store.** Good format, wrong database.
- **Loading everything into context.** Users report 50 KB of injected noise and switch memory off.

**Suggested acceptance tests for the design**
- LLM spend per user per month stays flat as history grows from 1 month to 5 years.
- Dropping all derived tables and rebuilding loses nothing.
- Deleting one session leaves no line derived from it.
- Two platforms writing at once produce the same state in any order.
- Search beats a plain BM25-over-raw baseline; if a new layer does not, remove it.

### Gaps
- The cost of hybrid search at multi-tenant scale (embedding storage, reranking) was not researched here.
- Evidence is drawn mostly from coding agents and benchmark chats. Consumer chat across ChatGPT, Claude, Muse and similar is untested in public.
