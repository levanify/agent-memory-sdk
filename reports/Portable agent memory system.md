# Own one memory across every agent

The best way to build a portable memory is to keep every conversation turn, unedited, in a Postgres database the person controls, and to search those turns well. A small brief loads at the start of each session, and the agent looks up anything else when it needs it. No model runs when a turn is saved. Several controlled comparisons find that good search over raw turns matches or beats model-extracted facts, at a tiny fraction of the write cost, though extraction still wins in some settings. By our estimate, the database, embeddings and optional daily distilling cost under ten US cents per user per month at 100,000 users in the first year, before app servers and backups. Automatic capture works in most coding agents, but ChatGPT, the Gemini app, Grok and Muse save only what the model chooses to save. No public study tests one person's memory written by several commercial assistants, so the central use case is unproven. A new memory engine is not justified on search quality or features. A small, permissively licensed ownership layer may be, if it beats Hindsight and a plain search baseline on real transcripts.

*Evidence was gathered on 23 and 24 December 2026. No engine was installed or run. Most 2026 papers cited are preprints, and many were run by the authors of the method they test. "Estimate" marks our own arithmetic.*

## Nine design decisions hold up, some better than others

| Decision | Verdict | Main qualification |
|---|---|---|
| Keep raw turns as the truth | Strong | Raw text does worse on deletion, chained updates and broad synthesis |
| Hybrid search over raw turns matches or beats extracted facts | Good, with exceptions | The best results used BM25 or a reranker, which stock Postgres lacks |
| No model on the write path | Strong on cost, good on accuracy | Very tight context budgets favour consolidated memory |
| Optional distilling in idle batches | Strong on cost | The quality gain for user memory is not shown |
| One dated, sourced fact per record, superseded and not overwritten | Moderate | The key test has 78 questions and vendor-linked authors |
| Small brief always loaded, plus recall on demand | Moderate | Injected memory can also do harm |
| Provenance and trust set by the server | Right direction | The defence studies are small and synthetic |
| Postgres only | Good at expected scale | Large-scale sizing is arithmetic, not a load test |
| Hooks where they exist, MCP elsewhere | Good, from documentation | No call rates have been measured in chat apps |

## ChatGPT and Claude both load a profile and search the rest

**ChatGPT now combines a precomputed profile with a search tool.** It began in April 2024 with saved facts, added background curation of chat history in April 2025, and moved to a new "dreaming" architecture in June 2026 ([OpenAI](https://openai.com/index/chatgpt-memory-dreaming/)). OpenAI publishes no profile size, refresh interval or storage format. One outside researcher, unconfirmed by OpenAI, describes a profile of about 4,000 tokens in 16 sections, rebuilt every few days, with a later tool that searches past context ([Khemani, 2026](https://ai.engineer/talks/lessons-from-studying-every-memory-system)). The 2025 finding that ChatGPT uses no retrieval is therefore out of date.

**Claude moved from a daily summary to small topic entries in July 2026** ([Claude changelog](https://claude.com/changelog?feature=memory)). It saves topics during the chat, and users can read, edit or delete each one. A background review merges duplicates and moves outdated lines under a History heading. A separate search covers past chats ([Claude Help](https://support.claude.com/en/articles/11817273-use-claude-s-chat-search-and-memory-to-build-on-previous-context)). A leaked prompt, unconfirmed by Anthropic, describes a folder of text files with a short profile always in view. Each fact is tagged as stated, observed or inferred, and each file lists which Claude products wrote to it ([prompt collection](https://github.com/asgeirtj/system_prompts_leaks/blob/main/Anthropic/claude-opus-5.6.md)). Claude Code uses the same shape on disk: an index whose first 200 lines or 25KB load at session start, with topic files read on demand ([Claude Code docs](https://code.claude.com/docs/en/memory)).

Codex offers the most careful open example of cost control. It reads only idle sessions, stops when the user's rate limit is low, and runs no merging model if the memory folder has not changed ([Codex source](https://github.com/openai/codex/blob/main/codex-rs/memories/README.md)). OpenClaw and Hermes, two very popular open agents, also ended up with small always-loaded files plus search over everything else ([OpenClaw](https://github.com/openclaw/openclaw/blob/main/docs/concepts/memory.md), [Hermes](https://github.com/NousResearch/hermes-agent/blob/main/apps/docs/content/en/user-guide/features/memory.md)). OpenClaw removed its nightly dreaming in December after an audit of one workspace found no recorded promotions in 30 nights ([issue 213463](https://github.com/openclaw/openclaw/issues/213463)). Bugs explain part of that result.

**No vendor lets an outside service read and write its consumer memory.** Claude exports a zip of Markdown files and imports by pasted text ([Claude Help](https://support.claude.com/en/articles/12123587-import-and-export-your-memory-from-claude)). Gemini also imports by pasted text, for personal accounts outside the EEA, UK and Switzerland ([Google Help](https://support.google.com/gemini/answer/16868299?hl=en)). A portable memory must therefore run beside the vendors' own memories, not sync with them.

## Raw turns with good search match most extracted memories

**The clearest controlled study favours raw text.** On the LoCoMo benchmark, with the same model and budget, raw chunks scored 81.1% with hybrid search and reranking. Extracted facts scored 77.3% and session summaries 73.3%. The search method moved scores by 14 to 23 points, while the choice of what to store moved them by only 3 to 8 ([arXiv 2603.02473](https://arxiv.org/html/2603.02473v2)). A second independent study compared raw-turn search with six memory systems. Raw search scored 78.0 on LongMemEval-S, against 64.0 for the best memory system and 57.0 for Mem0 ([arXiv 2610.24671](https://arxiv.org/abs/2610.24671)).

The exceptions matter. In one pre-registered but author-run study, extraction did best when given a larger context budget, at 82.4% against 77.6% for raw turns. A wider raw setting, tried afterwards, reached 81.5% ([arXiv 2609.34227](https://arxiv.org/abs/2609.34227)). Memory systems were better at declining to answer when the evidence was missing ([arXiv 2610.24671](https://arxiv.org/abs/2610.24671)). Raw search scored 29 against 48 for the best system on deletion tasks ([arXiv 2610.30755](https://arxiv.org/html/2610.30755v1)). It also weakened sharply as related evidence sat further apart, in a study with two authors from a memory vendor ([arXiv 2606.24775](https://arxiv.org/abs/2606.24775)). Putting the full history in context still wins for some strong models when it fits. Raw search is the baseline to beat, not a guaranteed winner.

**One design detail needs care: embed the raw turns, not only the distilled facts.** In the first study, keyword search alone over raw chunks scored 59.2%, against 77.9% for vectors and 81.1% for the hybrid ([arXiv 2603.02473](https://arxiv.org/html/2603.02473v2)). A design that gives raw turns only full-text search would lose the advantage this evidence supports. Postgres's built-in ranking also ignores how rare a word is across the collection ([PostgreSQL docs](https://www.postgresql.org/docs/current/textsearch-controls.html)), so published BM25 results do not transfer to it directly. Reranking can be left out if the search returns enough items: its gain fell from 17.4 points at 3 items to 1.5 at 20 ([arXiv 2609.34227](https://arxiv.org/abs/2609.34227)). No study in our notes tests stock Postgres text search plus vectors without a reranker. That combination needs its own evaluation.

**Repeated rewriting damages memory.** In one independent study, a model that kept consolidating its own correct solutions fell from 100% to about 53% on problems it could already solve. A single pass over the same material kept 94.7% ([arXiv 2605.12978](https://arxiv.org/abs/2605.12978)). Those were task skills. A smaller vendor-linked study of user facts points the same way: replacing full context with self-rewritten notes cut accuracy from 92 to 77 on the strongest model tested ([arXiv 2606.27472](https://arxiv.org/abs/2606.27472)). Entries holding several facts broke down after three model edits ([arXiv 2612.33038](https://arxiv.org/abs/2612.33038)). Summaries should be rebuilt from raw turns, never from their own previous version, and each record should hold one fact.

**Superseding beats overwriting, but on thin evidence.** One test compared marking old values invalid with keeping everything newest-first. Overall they tied. Invalidating won on questions about the current value, 59 to 48 out of 61, and lost on questions about the past, 4 to 13 out of 17 ([arXiv 2612.15556](https://arxiv.org/abs/2612.15556)). So keep both with dates, return the current value by default, and show the old one when the question is about the past.

### Memory can make answers worse

Across 18 models, a median of 53% of adversarially chosen tests leaked memory into unrelated topics, and over 90% showed memory-driven flattery. Raising the match threshold removed the leakage but made the system miss helpful memories 97% of the time ([arXiv 2602.01146](https://arxiv.org/abs/2602.01146)). These are stress tests, not everyday rates. They argue for a small brief and on-demand recall, though that fix has not been measured. A small profile and raw search do complement each other: in one author-run test they scored 0.450 and 0.418 alone and 0.642 together ([arXiv 2610.31303](https://arxiv.org/abs/2610.31303)). Assistant turns are worth keeping too. Including them cut one form of flattery from 41.0% to 20.3% while recall held ([arXiv 2606.10949](https://arxiv.org/abs/2606.10949)).

### Public benchmarks cannot settle this choice

LoCoMo has 99 wrong answers among 1,540 questions, and its usual model judge accepted 63% of deliberately vague wrong answers ([audit](https://github.com/dial481/locomo-audit)). LongMemEval-S is close to saturated, and its grading accepts an answer that gives the old value beside the new one ([arXiv 2612.15556](https://arxiv.org/abs/2612.15556)). BEAM is the better scale test because its largest setting, 10 million tokens, fits in no model tested ([arXiv 2510.27246](https://arxiv.org/abs/2510.27246)). PersonaMem-v3 comes closest to cross-platform memory, with six connected surfaces and a best score of only 53.7% ([arXiv 2608.21381](https://arxiv.org/abs/2608.21381)), but its data licence is non-commercial ([dataset](https://huggingface.co/datasets/bowen-upenn/PersonaMem-v3)). A credible test compares no memory, full context, raw search and the product at one token budget.

## An LLM-written wiki pays for reading at every write

**Karpathy's wiki pattern moves work from questions to saves.** An agent reads each source, writes a summary page, updates an index and revises related pages, often 10 to 15 for one source. He says index-first navigation works at about 100 sources and hundreds of pages, and gives no cost figures ([gist](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f)). The best public data point is one user's log. In a vault of about 300 sources, filing a single 16 KB source used 107,819 tokens and 61 tool calls. Three such runs stopped silently at a turn limit ([issue 119](https://github.com/AgriciDaniel/claude-obsidian/issues/119)). That is roughly 20 times the size of the source. At [December 2026 prices](https://platform.claude.com/docs/en/about-claude/pricing) we estimate about $0.035 for such a run on Claude Haiku 5.5 and $0.55 on Sonnet 5.6.

The index gets longer with every source, so the total cost of reading it on each save grows with the square of the number of sources. When the model must rewrite the whole index, it eventually hits its output limit. One project then dropped index and entity pages with no error ([issue 476](https://github.com/nashsu/llm_wiki/issues/476)). Running a model on every event has the same flaw. One claude-mem user logged 649 million tokens, worth about $581, because the observer kept re-reading its own history ([issue 2643](https://github.com/thedotmack/claude-mem/issues/2643)).

**The wiki's quality is not the problem.** In one small independent index, a self-kept wiki tied for first at 97.1, at about twice the cost per question of the memory products ([Verging Labs](https://verginglabs.com/)). For code repositories, a wiki plus the source beat the source alone, but the wiki alone did much worse ([LangChain](https://langchain.com/blog/evaluating-openwiki-with-wikibench)). A wiki is a good optional view of a chosen topic and a poor way to save every session.

The table shows estimated monthly model cost per user. It assumes 400 useful tokens per turn, tool output removed, and Haiku 5.5 prices.

| Strategy | 50 turns a day | 200 turns a day |
|---|---|---|
| Embed raw turns only | $0.012 | $0.048 |
| Distil once a day, batch price | $0.044 | $0.177 |
| Distil every session | $0.116 | $0.465 |
| Model call on every message | $0.78 | $3.12 |
| LLM wiki | $0.90 | $3.59 |

Only the daily row uses the half-price batch rate. At equal prices the wiki costs about 10 times as much as daily distilling, not 20. The wiki row also assumes a leaner process than the run logged above. Keeping raw tool output would raise the daily figure about tenfold, so **removing tool output before distilling saves more than choosing a cheaper small model**.

A study by one method's authors shows the same gap for ordinary extraction: $0.00061 to store 1,000 raw turns against $1.865 to extract from them ([arXiv 2609.34227](https://arxiv.org/abs/2609.34227)). We assume people save far more turns than they ever look up. No public usage data confirms that.

## Hooks capture coding agents, and chat apps stay partial

**One remote MCP server reaches nearly every platform, but reach is not capture.** MCP lets a model call an outside tool, but the model must decide to do so. Hooks run automatically at fixed points in a session. We found no measured call rate for ChatGPT, Claude or Gemini chat. The ratings below are judgements from documentation, and nothing was run.

| Platform | How to capture | How to recall | Expected capture |
|---|---|---|---|
| Claude Code | [Hooks](https://code.claude.com/docs/en/hooks) | Hooks and MCP | High |
| Claude Cowork and the merged Claude app | [Plugin hooks](https://claude.com/docs/plugins/platform-support.md) | Hooks and connector | Medium to high, untested |
| Claude Duet | Plugin hooks, per [one vendor](https://github.com/thedotmack/claude-mem/tree/main/cowork) | Hooks and connector | Medium, untested |
| Older Claude chat | MCP, or manual export | MCP | Low |
| Codex on a computer | [Hooks, after the user trusts them](https://learn.chatgpt.com/docs/hooks) | Hooks and MCP | High |
| ChatGPT chat | [MCP; saves ask for confirmation](https://developers.openai.com/api/docs/guides/custom-mcp-server.md) | MCP | Low |
| Antigravity, local | [Hooks](https://antigravity.google/docs/hooks/) | Hooks and MCP | High |
| Gemini app | [MCP, for adults in the US, in English](https://support.google.com/gemini/answer/17209137) | MCP | Low |
| Grok Build desktop (formerly Cursor) | [Hooks](https://cursor.com/docs/hooks) | Session start, MCP | High |
| Grok chat and Grok Bot | [MCP](https://docs.grok.com/grok-bot/mcp.md) | MCP | Low |
| Manus | [Poll its task API with the user's key](https://open.manus.im/docs/v2/task.list.md) | MCP | High, delayed |
| Meta Muse | A connector the user asks Muse to build | Same | Low |
| OpenClaw and Hermes | [Native](https://docs.openclaw.ai/plugins/hooks/reference.md) [memory plugins](https://hermesagent.com/docs/user-guide/features/memory-providers) | Same | High |

Two entries rest on conflicting sources. OpenAI's Help Center offers full custom MCP to business and education plans ([Help Center](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)), while its pricing page also shows MCP for Plus and Pro ([pricing](https://learn.chatgpt.com/docs/pricing)). For Muse, one walkthrough found no setting for adding a server ([Parallel](https://parallel.ai/articles/meta-muse-custom-integrations)), while Hindsight's guide expects a Connect button ([Hindsight](https://github.com/hindsightai/hindsight/tree/main/hindsight-integrations/meta-muse)).

**Platform rules are a real risk for a managed product.** Anthropic's directory policy bars listed software from storing conversation content to build user profiles or change Claude across sessions ([policy](https://support.claude.com/en/articles/13145358-anthropic-software-directory-policy)). OpenAI tells plugin developers not to rebuild full chat histories ([guidelines](https://developers.openai.com/plugins/plugin-guidelines.md)), and plugins with lifecycle hooks cannot join its public directory ([build guide](https://developers.openai.com/plugins/build/plugins)). Memory products are nonetheless listed on both ([Claude marketplace](https://claude.com/marketplace/plugins/mcp-memory), [Supermemory](https://supermemory.ai/docs/supermemory-mcp/chatgpt-web.md)). Privately added connectors appear to fall outside the Claude policy. A hosted service should get that in writing.

### Merging without getting in the agent's way

Merging is simple if each platform only adds turns to a log. Give every turn a key made from its platform, session and message, and ignore repeats. Grok Build loads Claude Code hooks by default ([docs](https://docs.grok.com/build/agents-window/reference/third-party-hooks.md)), so installing both adapters would record each turn twice. Drop exact duplicates, but link near duplicates, because a contradiction often looks like one. In a vendor's own system, a duplicate filter rejected contradictory facts before its conflict detector could see them ([arXiv 2606.24535](https://arxiv.org/abs/2606.24535)).

The hook should write to a small local queue, send in the background and give up quietly when the server is slow. Capture should happen when a turn ends, because Claude Code gives session-end hooks only 1.5 seconds ([hooks reference](https://code.claude.com/docs/en/hooks)). The capture step must skip the memory tool's own output, or memories will feed on themselves. The brief should load once and stay fixed for the session, because changing earlier text invalidates the provider's prompt cache from that point on ([Anthropic](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)).

## One Postgres is enough until the hundreds of thousands

**Personal memory is many small searches, which suits Postgres.** An exact scan of one user's vectors has perfect recall, while a shared approximate index can miss most of a small user's results. An independent benchmark measured recall of 0.08 to 0.54 for users with 10 to 100 rows on such an index. An ordinary index on the user gave 1.00 at every size, within 5.4 ms at 10,000 rows ([benchmark](https://github.com/atokim4/pgvector-tenant-recall)). A laptop test for this project, with larger vectors, took about 14 to 24 ms at 10,000 rows and 73 to 122 ms at 50,000. It used random vectors, so it measured speed and not search quality.

At 50 turns a day a user adds about 18,000 turns a year. At one vector per turn, that stays under 50,000 for more than two years. After that, shorter vectors or a per-user index can take over.

**Portability limits which extensions can be required.** No true BM25 extension is listed on [Amazon RDS](https://docs.aws.amazon.com/AmazonRDS/latest/PostgreSQLReleaseNotes/postgresql-extensions.html), [Aurora](https://docs.aws.amazon.com/AmazonRDS/latest/AuroraPostgreSQLReleaseNotes/AuroraPostgreSQL.Extensions.html) or [Azure Database for PostgreSQL](https://learn.microsoft.com/en-us/azure/postgresql/extensions/concepts-extensions-versions). Combining keyword and vector results by rank lets BM25 be added later without other changes. Row-level security, Postgres's per-user row filter, needs care as well. In the laptop test it stopped the text index from being used, and a 100,000-row search went from about 9 ms to 120 ms. One reviewed search function with the user check inside avoided this. Keep row-level security as a safety net, applied to a role that does not own the tables, because owners bypass it by default ([PostgreSQL docs](https://www.postgresql.org/docs/current/ddl-rowsecurity.html)).

A graph database is not worth its cost at first. A simple similarity graph did worse than a flat index in one independent study. An entity graph that returned the source sessions did help on long histories, 0.754 against 0.638, but gained almost nothing when a weak model built it ([arXiv 2601.01280](https://arxiv.org/abs/2601.01280)).

**The database is cheap, and injected text is not.** From [AWS list prices](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonRDS/current/us-east-1/index.csv) we estimate about $1,810 a month for the database at 100,000 users, or $0.018 each, if only 90 days of turns stay in Postgres. Daily distilling brings that to about $0.06. Keeping a full year of turns and embedding them all raises it to about $0.09, and each further year adds nearly $0.02 in storage. App servers, backups, network, support and any larger database instance are extra. We expect to split the database by customer at roughly 300,000 to 500,000 active users. None of this has been load-tested. By comparison, a fixed 1,500-token brief costs the host agent about $0.07 per long session on a large model, or $5 a month at 75 sessions. That assumes cache prices of $5 to write and $0.20 to read per million tokens.

**Self-hosted and managed should be the same product.** One container and one Postgres can serve a laptop, a company cloud and the hosted version. Zep dropped its community edition because running two different products forced compromises ([Zep](https://blog.getzep.com/announcing-a-new-direction-for-zeps-open-source-strategy/)). Honcho's docs say its cloud runs the same open server ([docs](https://github.com/plastic-labs/honcho/blob/main/docs/v3/contributing/self-hosting.mdx)). Cloud chat apps can only call a server with a public address, so a private self-hosted install needs a public endpoint or a vendor tunnel to serve them.

## Shared memory spreads poison unless the server sets trust

**A shared memory lets one weak platform mislead all the others.** Microsoft found 50 prompts from 31 companies trying to plant lasting recommendations in assistants through "Summarize with AI" links, without confirming which succeeded ([Microsoft](https://www.microsoft.com/en-us/security/blog/2026/02/10/ai-recommendation-poisoning/)). A researcher made Gemini store false memories when the user later typed an ordinary "yes" ([Embrace The Red](https://embracethered.com/blog/posts/2025/gemini-memory-persistence-prompt-injection/)). A model's claim that "the user said this" is therefore not proof.

Filters do not solve this. The best detector in one study caught 67.67% of attacks, and only 42.5% of those without obvious malicious wording ([arXiv 2606.04329](https://arxiv.org/html/2606.04329)). Limiting trust by the channel a memory came through held attacks at 0% in a one-author study, while naive stores were flipped every time. The price was that accuracy on true corrections from low-trust channels fell from 100% to 54%. Attacks also returned to 100% when poison passed through a trusted step that lost its origin ([arXiv 2606.22030](https://arxiv.org/pdf/2606.22030)).

This supports four rules. The server, not the agent, records the user, client, channel and time. A derived fact takes the lowest trust and narrowest scope of its sources. A low-trust record can raise a conflict but cannot replace a trusted one. Recalled memory reaches the agent as labelled data, never as system instructions. The honest promise is memory that can be traced and undone, not memory that is poison-proof.

**"Never overwrite" must not mean "never delete".** Europe's data protection board says technical impossibility does not excuse failing to erase, and that encrypted personal data is still personal data ([EDPB](https://www.edpb.europa.eu/system/files/2026-07/edpb_guidelines_202502_blockchain_v2_en.pdf)). The log needs a permanent order but erasable content. Erasing a turn should remove its text, vectors and every fact derived from it, and leave a marker without content that stops it coming back from a backup or import. Links from each fact to its sources make that possible, and they are hard to rebuild if they were not saved from the start. The field is weak here: in one benchmark no system honoured more than 1.5% of forget requests end to end ([arXiv 2610.18052](https://arxiv.org/abs/2610.18052)). Text an outside assistant has already read cannot be recalled.

Other basics belong in the first version. Secrets should be removed before a turn is stored. Work and personal memory should be separate stores. Each client needs its own revocable grant, using the current MCP authorisation rules ([MCP spec](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization)). Apache-2.0 is the best licence fit because it is permissive and includes a patent grant. Some companies, including Google, ban AGPL software ([Google](https://opensource.google/documentation/reference/using/agpl-policy)).

No portable memory format is finished. The Open Memory Protocol is the strongest effort, but it is still a draft, has no reference implementation, and does not list Anthropic, OpenAI or Google as supporters ([OMP](https://github.com/The-AI-Disclosures-Project/Open-Memory-Protocol)). Export plain Markdown and JSON lines now, and map to that format when it settles.

## A new engine is not justified, but a thin layer may be

**Most of this brief already exists.**

| Engine | Licence | Self-hosted storage | Model use on write | Main limit for this brief |
|---|---|---|---|---|
| [Hindsight](https://github.com/hindsightai/hindsight) | MIT | Postgres | Batched; a no-model mode exists | Very large codebase; coding agents default to one memory per repository |
| [Honcho](https://github.com/plastic-labs/honcho) | AGPL-3.0 | Postgres, optional Redis | Batched in the background | Licence; open bugs on deletion and duplicates |
| [Mem0](https://github.com/mem0ai/mem0) | Apache-2.0 | Postgres or others | One call per save | [Time handling, consolidation and export are paid-only](https://docs.mem0.ai/platform/platform-vs-oss) |
| [Supermemory](https://github.com/supermemoryai/supermemory) | MIT repo, [closed server](https://github.com/supermemoryai/supermemory/blob/main/apps/docs/self-hosting/overview.mdx) | One binary | Not established | Cannot be audited or forked; 10,000-document cap |
| [Graphiti](https://github.com/getzep/graphiti) | Apache-2.0 | Graph database | Several steps per episode | A framework, not a memory service |
| [EverOS](https://github.com/EverMind-AI/EverOS) | Apache-2.0 | Markdown, SQLite, LanceDB | Several calls per episode | [No built-in authentication](https://github.com/EverMind-AI/EverOS/blob/main/docs/api.md) |
| [ai-memory](https://github.com/akitaonrails/ai-memory) | MIT | Git-backed Markdown | None by default | Not Postgres; managed service and tenant isolation not checked |

Independent tests do not agree on a winner. Mem0 scored 95.8 in one index ([Verging Labs](https://verginglabs.com/)) and 41.5% in a test of changing facts, below a naive search baseline at 68.3% ([arXiv 2609.30558](https://arxiv.org/html/2609.30558)). Gains over built-in memory are modest. In a benchmark written by Mem0, one agent passed 65.7% of tasks with its own memory and 68.5% to 70.7% with Hindsight, Mem0 or Honcho, at 38% to 132% higher total cost ([arXiv 2609.24971](https://arxiv.org/html/2609.24971)).

**The case against building is strong.** Hindsight is MIT, runs on Postgres, connects to more than 60 tools and stores raw session turns that are searchable without a model. ai-memory shares much of this design's philosophy: no model by default, old facts superseded and not lost, and support for about 40 agents.

**The remaining gap is narrow but real.** Hindsight deletes raw session turns after seven days by default ([sessions docs](https://github.com/hindsightai/hindsight/blob/main/hindsight-docs/docs/developer/sessions.mdx)), the opposite of raw turns as lasting truth. Its self-hosted server has no built-in OAuth sign-in of the kind cloud apps such as claude.ai require, and relies on a separate proxy ([OAuth proxy](https://github.com/hindsightai/hindsight/tree/main/hindsight-integrations/cloudflare-oauth-proxy)). It has an open request for finer access control ([issue 2235](https://github.com/hindsightai/hindsight/issues/2235)). We found no project that clearly combines a permissive licence, one memory per person by default, built-in sign-in for cloud apps, deletion that reaches derived facts, and a codebase small enough to audit. Hindsight could close most of this quickly.

The lowest-risk path is to build the connectors, identity, deletion and export layer with Hindsight as a replaceable backend. Writing a small Postgres core instead is reasonable only if low cost, permanent raw turns and easy auditing are firm requirements. That choice should come with a stopping rule: test it against Hindsight and plain raw search on real transcripts, and stop if it does not clearly win on cost or on handling corrections.

## Conclusion

The useful shift is from asking what a memory system should extract to asking what it must never lose. Models, prompts and search methods will keep changing, and a better one can be run again over old turns. A missing source, date, owner or deletion link cannot be recreated reliably. The engineering effort belongs there, with the clever parts optional and replaceable.

Three unknowns decide whether this project is worth continuing, and all three are cheap to test: how often chat apps call the save and recall tools, whether plugin hooks fire in the merged Claude app and in Duet, and whether stock Postgres search over embedded raw turns holds up on real multi-platform history. If chat apps rarely call the tools, "one memory across every agent" will in practice mean one memory across coding agents, with partial help elsewhere. The product should say so.
