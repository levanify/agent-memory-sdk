# First-party AI product memory: how it works as of December 2026

**Evidence labels used throughout**
- **[Official]** vendor docs, help centre, changelog or blog.
- **[Source]** read directly in the vendor's open-source repo. openai/codex at commit `e31a5d8` (23 Dec 2026); google-gemini/gemini-cli at commit `2c4e541` (22 Dec 2026).
- **[RE]** reverse-engineered: prompt extraction, leaked system prompts, or a researcher's outside observation. Not vendor-confirmed.
- **[Secondary]** press or third-party blog; the primary was not reached.
- **[Inferred]** my reading, kept in the Inferences sections.

Most official pages were read through a summarising fetcher on 23 Dec 2026, so wording is paraphrased. Exact quotes should be re-checked before publication.

---

## 1. ChatGPT: what is stored, who writes it, how it reaches context, RAG or summaries?

### Takeaway
ChatGPT moved from a list of saved facts (2024) to a background-synthesised profile it calls "dreaming" (V0 April 2025, V3 June 2026). The profile is precomputed and preloaded. A separate on-demand search tool over past context now sits beside it, so the 2025 claim that "ChatGPT memory has no retrieval" is out of date.

### Cited Findings

**Timeline [Official]**
- April 2024: saved memories, written only during a conversation and dependent on strong cues. April 2025: first dreaming version (V0), which curates memories in the background from chat history. 4 June 2026: new architecture on dreaming V3. — [OpenAI, Dreaming, 4 Jun 2026](https://openai.com/index/chatgpt-memory-dreaming/)
- OpenAI says earlier dreaming only supplemented saved memories and was not enough on its own. V3 is the first version meant to carry the load. — [OpenAI](https://openai.com/index/chatgpt-memory-dreaming/)
- Time-awareness is a stated goal. Its example: a memory about an upcoming July trip is rewritten to past tense after the trip. — [OpenAI](https://openai.com/index/chatgpt-memory-dreaming/)
- OpenAI evaluates three things: carrying context forward, following preferences, staying current over time. — [OpenAI](https://openai.com/index/chatgpt-memory-dreaming/)
- Cost mattered: compute to serve dreaming to free users was cut about 5x, which is what allowed the free rollout. Launch order was Plus/Pro in the US first, then more countries, Free and Go. — [OpenAI](https://openai.com/index/chatgpt-memory-dreaming/)
- Secondary coverage quotes factual recall of 82.8% for V3 against 41.5% for 2024, said to be read off OpenAI's charts. The fetched page text contains no numbers, so treat as unverified. — [theplanettools.ai](https://theplanettools.ai/blog/openai-chatgpt-dreaming-memory-overhaul-june-2026) [Secondary]

**What the user sees and controls [Official]**
- A memory summary page: a high-level view that may omit details and sources. Users can type corrections, highlight text to correct it, choose "Don't mention this again" (reduces use, does not delete the source), or delete and turn off memory. — [OpenAI Help, Memory in ChatGPT](https://help.openai.com/en/articles/8590148-memory-in-chatgpt)
- Saved memories are stored apart from chats. Deleting the chat does not delete the saved memory. The older saved-memory list and the newer summary are two experiences the user can switch between where offered. — [OpenAI Help](https://help.openai.com/en/articles/8590148-memory-in-chatgpt)
- Turning off "Reference chat history" schedules derived information for deletion within 30 days. Logs of deleted saved memories may be kept up to 30 days. — [OpenAI Help](https://help.openai.com/en/articles/8590148-memory-in-chatgpt)
- Replies can show memory sources: past chats, saved memories, custom instructions, files, connected email. The list may be incomplete. — [OpenAI Help](https://help.openai.com/en/articles/8590148-memory-in-chatgpt)
- Project-only memory isolates a project both ways: chats inside cannot see outside chats, and outside chats cannot see in. The current help text describes it for members using improved memory in regulated workspaces. — [OpenAI Help](https://help.openai.com/en/articles/8590148-memory-in-chatgpt)
- Temporary chats never create or update memory. Improved memory is off by default in Healthcare and regulated Enterprise workspaces. — [OpenAI Help](https://help.openai.com/en/articles/8590148-memory-in-chatgpt)

**Pulse and "dots" (background agents) [Official]**
- Memory settings include a toggle for Pulse memory suggestions. — [OpenAI](https://openai.com/index/chatgpt-memory-dreaming/)
- A "dot" (OpenAI's persistent agent) starts with relevant ChatGPT memory, then keeps its own notes on preferences, decisions and ongoing work. These notes are separate from ChatGPT memory and shared across ChatGPT and Slack. It can also search past ChatGPT conversations, and does proactive background research with private notes. — [OpenAI, Tasks and memory](https://learn.chatgpt.com/docs/dots/tasks-and-memory)
- An individual dot memory cannot be deleted; the only removal is deleting the whole dot. Disconnecting an app stops future reads but derived notes stay. — [OpenAI, dots security](https://learn.chatgpt.com/docs/enterprise/dots-security)
- When a dot is deleted, ChatGPT memory drops information learned only from that dot at its next refresh. So OpenAI tracks which source each memory came from. — [OpenAI, dots security](https://learn.chatgpt.com/docs/enterprise/dots-security)

**Mechanism [RE]**
- September 2025 extraction, four blocks sent with every message: Interaction Metadata (device, usage patterns), Recent Conversation Content (about 40 recent chats, timestamp, topic, user messages only), Model Set Context (the saved-memory list, takes precedence), User Knowledge Memories (dense AI-written paragraphs, not visible or editable). No vector store or per-query selection was found. — [Shlok Khemani, 8 Sep 2025](https://www.shloked.com/writing/chatgpt-memory-bitter-lesson)
- Manthan Gupta reached the same "no RAG over chat history" conclusion in December 2025, and warned it came from questioning the model. His own page would not load; this is via coverage. — [Gigazine, 26 Dec 2025](https://gigazine.net/gsc_news/en/20251226-reverse-engineered-chatgpt-memory-system) [Secondary]
- May 2025 dossier headings: Assistant Response Preferences, Notable Past Conversation Topic Highlights, Helpful User Insights, User Interaction Metadata. — [Simon Willison, 21 May 2025](https://simonwillison.net/2025/May/21/chatgpt-new-memory/)
- Khemani's 2026 update: running profile of about 4,000 tokens in 16 sections, re-synthesised every few days and injected into new chats. A later `personal_context.search` tool returns summarised past context. June 2026 brought a visible summary and retired the fact list. — [AI Engineer World's Fair 2026 talk](https://ai.engineer/talks/lessons-from-studying-every-memory-system)
- A community-collected GPT-5.6 prompt still carries User Bio, Model Set Context, User Knowledge Memories and Recent Conversation Content, a `bio` write tool, and a `personal_context.search(query)` tool described as routing through a black-box personal context agent that cannot see the current chat. The model is told to call it only when a named category of context would materially change the answer, not just to seem personal. — [system_prompts_leaks, gpt-5.6-sol.md](https://github.com/asgeirtj/system_prompts_leaks/blob/main/OpenAI/gpt-5.6-sol.md)

### Inferences
- The best current answer to "RAG or summaries?" is both: a precomputed profile is always loaded, and an agentic search tool covers the long tail. Whether embeddings sit behind that tool is unknown.
- Dots show that even one vendor ends up with several memory stores (ChatGPT, dot, local Codex) that share only loosely.

### Gaps
- OpenAI does not publish the refresh interval, profile size or storage format.
- The leaked prompt keeps the older blocks, while Khemani says the fact list was deprecated. Rollout differs by account, so both may be true.
- Pulse internals were not researched beyond the settings toggle.

---

## 2. Claude: claude.ai, API memory tool, Claude Code, Managed Agents

### Takeaway
Claude's consumer memory was rebuilt on 10 July 2026, from a 24-hour summary into small categorised entries updated as you chat. All four Claude surfaces now use the same shape: a directory of small text files, a compact index or profile always in view, files read on demand, and an occasional clean-up pass.

### Cited Findings

**claude.ai consumer memory [Official]**
- Changelog: 23 Apr 2026 memory on Managed Agents (beta); 6 May 2026 dreaming in Managed Agents; 10 Jul 2026 memory becomes a set of entries, not a daily summary (GA); 25 Aug 2026 memory spans chat and cloud Cowork. — [Claude changelog, memory filter](https://claude.com/changelog?feature=memory)
- Claude saves memory as individual topics while you chat rather than summarising afterwards. Users can read, edit or delete each topic, or tell Claude to remember or forget. — [Claude Help](https://support.claude.com/en/articles/11817273-use-claude-s-chat-search-and-memory-to-build-on-previous-context)
- Relevant memory can be found automatically per message (rolling out on Pro, Max, Ultra; not in projects or incognito). — [Claude Help](https://support.claude.com/en/articles/11817273-use-claude-s-chat-search-and-memory-to-build-on-previous-context)
- Background review on paid individual plans links related notes, merges duplicates, and moves outdated lines under a History heading in the same note. Removed lines are kept up to 30 days for restore. — [Claude Help](https://support.claude.com/en/articles/11817273-use-claude-s-chat-search-and-memory-to-build-on-previous-context)
- The legacy experience, still used by a small number of accounts, is a synthesis across non-project chats updated every 24 hours. — [Claude Help](https://support.claude.com/en/articles/11817273-use-claude-s-chat-search-and-memory-to-build-on-previous-context)
- Project memory: each project has its own. A project also sees account memory, never another project's. Project memory can be referenced outside the project. "Use account memory" can be switched off per project. — [Claude Help](https://support.claude.com/en/articles/11817273-use-claude-s-chat-search-and-memory-to-build-on-previous-context)
- Past-chat search is described by Anthropic as RAG and appears as tool calls. It is bounded to non-project chats, or to one project. — [Claude Help](https://support.claude.com/en/articles/11817273-use-claude-s-chat-search-and-memory-to-build-on-previous-context)
- Sensitive topics (health, beliefs and similar) are not saved unless the user opts in. Some data is never saved: government IDs, criminal history, financial account numbers, immigration status. — [Claude Help](https://support.claude.com/en/articles/11817273-use-claude-s-chat-search-and-memory-to-build-on-previous-context)
- Claude Duet reads and adds to the same memory, and also keeps working notes not shown in Settings. — [Claude Help](https://support.claude.com/en/articles/11817273-use-claude-s-chat-search-and-memory-to-build-on-previous-context)

**claude.ai mechanism [RE]: the most detailed public view of a cross-surface memory**

All from the community-collected [claude-opus-5.6.md system prompt](https://github.com/asgeirtj/system_prompts_leaks/blob/main/Anthropic/claude-opus-5.6.md):
- Memory is a file system: `/profile.md` (under 300 words, facts still true in three months), `/preferences.md` (how the assistant should behave), `/topics/<domain>.md`, `/areas/<name>.md` (ongoing work), `/people/<name>.md`.
- Always in context: the profile, the preferences, and a listing of every file with path, one-line description and aliases. Everything else is opened by a read tool.
- Each file has YAML frontmatter: `name`, `description` (under 150 characters), `sources` (which surfaces have written it), `aliases` (for matching the same subject). `[[links]]` connect files.
- Every fact line carries a provenance tag. Chat writes only `[stated]`; other surfaces may write `[observed]` or `[inferred]`.
- Several surfaces share one store. Claude Code's background writer adds dated work lines, and preference lines can be scoped with a `(for=code)` marker so they apply only there.
- Writes: a background pass reviews each finished turn. The chat model writes only when the user explicitly asks. A turn with an explicit write is skipped by the background pass, and a "forget" is never overridden by re-saving.
- Concurrency: writes take an `if_version` argument.
- Not stored: the model's own inferences, advice or research output, connector data (it can be re-queried), and one-off mentions of tastes until they recur.
- Separate tools search past chats by topic (`conversation_search`), by time window (`recent_chats`) and open one (`read_conversation`).

**API memory tool [Official]**
- `{"type": "memory_20250818", "name": "memory"}` is still the current version, now GA on every model and cloud platform and eligible for ZDR and HIPAA. — [Memory tool docs](https://platform.claude.com/docs/en/agents-and-tools/tool-use/memory-tool)
- It is client-side: Claude emits six file commands (`view`, `create`, `str_replace`, `insert`, `delete`, `rename`) under `/memories`, and the developer's handler runs them on any storage. — [Memory tool docs](https://platform.claude.com/docs/en/agents-and-tools/tool-use/memory-tool)
- The API adds a system instruction telling the model to view its memory directory first and to assume its context can be reset at any time. — [Memory tool docs](https://platform.claude.com/docs/en/agents-and-tools/tool-use/memory-tool)
- Anthropic leaves path-traversal checks, size caps, expiry and stripping sensitive data to the developer. — [Memory tool docs](https://platform.claude.com/docs/en/agents-and-tools/tool-use/memory-tool)

**Claude Code auto memory [Official]**
- On by default in local sessions. Plain markdown at `~/.claude/projects/<project>/memory/`, keyed by git repo and shared across worktrees; machine-local. `autoMemoryDirectory` can point it at any path. — [Claude Code memory docs](https://code.claude.com/docs/en/memory)
- `MEMORY.md` is an index, one line per memory. Its first 200 lines or 25KB load at session start; anything past that is dropped, and Claude Code returns an error telling the model to rewrite an oversized index. Topic files are read on demand. — [Claude Code memory docs](https://code.claude.com/docs/en/memory)
- Four memory types in frontmatter: `user`, `feedback`, `project`, `reference`. It skips anything derivable from the code or already in CLAUDE.md. A `modified` timestamp is stamped on write. — [Claude Code memory docs](https://code.claude.com/docs/en/memory)
- Off switch: `/memory`, `autoMemoryEnabled`, or `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`. — [Claude Code memory docs](https://code.claude.com/docs/en/memory)
- Subagents can have their own memory at user, project or local scope. — [Claude Code subagent docs](https://code.claude.com/docs/en/sub-agents)
- "Auto-dream" consolidation is reported by third parties (gates of about 24 hours and 5 sessions, `autoDreamEnabled`). I found no mention in the memory, settings-reference, env-vars or commands docs on 23 Dec 2026. Sources disagree on whether `/dream` exists. — [cc-haha internals](https://cchaha.ai/en/internals/autodream/), contradicted on `/dream` by [wmedia.es](https://wmedia.es/en/tips/claude-code-auto-dream-memory-consolidation) [Secondary]

**Managed Agents memory stores and dreams [Official]**
- A memory store is a workspace-scoped set of text documents mounted at `/mnt/memory/<name>/` and used with ordinary file tools. Its description is added to the system prompt. — [Memory stores docs](https://platform.claude.com/docs/en/managed-agents/memory)
- Limits: 100 kB per memory, 10,000 memories per store, 8 stores per session, `read_write` or `read_only` per attachment. Advice is many small focused files. — [Memory stores docs](https://platform.claude.com/docs/en/managed-agents/memory)
- Full REST CRUD (beta header `agent-memory-2026-07-22`), `content_sha256` preconditions for safe concurrent edits, immutable versions kept 30 days, and a redact call for compliance. — [Memory stores docs](https://platform.claude.com/docs/en/managed-agents/memory)
- Dreams (research preview): `POST /v1/dreams` takes one store plus 1 to 100 past sessions and writes a new, separate store with duplicates merged and stale entries replaced. The input is never changed, so the result can be reviewed or thrown away. Takes minutes to hours, billed at normal token rates, cost roughly linear in input sessions. — [Dreams docs](https://platform.claude.com/docs/en/managed-agents/dreams)

### Inferences
- Moving from a daily summary to per-topic entries suggests Anthropic found one regenerated blob too slow to update and too hard to edit precisely. Anthropic's pages do not state the reason.
- The Managed Agents API (paths, versions, hash preconditions, redact, non-destructive dream) is the cleanest published contract for a hosted memory service and a good reference for an open-source one.
- `autoMemoryDirectory` is an official seam: an external tool can own the folder Claude Code reads and writes.

### Gaps
- No public API found to read or write claude.ai consumer memory from outside. Memory stores are a separate product.
- The leaked prompt is unconfirmed by Anthropic, though it matches the help-centre description.

---

## 3. OpenAI Codex, Gemini, Copilot, Grok, Meta, Manus, Cursor, Windsurf, GitHub

### Takeaway
Coding agents have settled on local markdown plus a background pass. Consumer assistants have settled on an editable profile. Two products (Antigravity, Manus) refuse automatic writes and require user approval, and Windsurf has retired its auto-memory in its new default agent.

### Cited Findings

**OpenAI Codex (local memories)**
- Off by default. Stored under `~/.codex/memories/` (v1) or `memories_v2/` (default for a fresh home). OpenAI calls the files generated state, not something to hand-edit. ChatGPT web uses a separate store. — [OpenAI, Memories](https://learn.chatgpt.com/docs/customization/memories) [Official]
- Two-phase pipeline that runs in the background when a root session starts. Phase 1 extracts a structured memory from each idle past session in parallel, with secrets redacted. Phase 2 takes one global lock and a sandboxed agent (no network) merges them, driven by a git diff of the memory folder; if nothing changed, no model runs. — [codex memories README](https://github.com/openai/codex/blob/main/codex-rs/memories/README.md) [Source]
- Default limits: 2 sessions per startup, sessions up to 10 days old and idle at least 6 hours, up to 256 raw memories merged, dropped after 30 days unused, skipped when under 25% of the rate limit remains. — [codex config types.rs](https://github.com/openai/codex/blob/main/codex-rs/config/src/types.rs) [Source]
- Selection ranks by usage count, then recency. Usage comes from a citation block the model must append when it used memory. — [README](https://github.com/openai/codex/blob/main/codex-rs/memories/README.md), [read_path.md](https://github.com/openai/codex/blob/main/codex-rs/ext/memories/templates/memories/read_path.md) [Source]
- Layout, general to specific: `memory_summary.md` (always injected, cut at 2,500 tokens), `MEMORY.md` (grep-able registry), `rollout_summaries/`, `skills/`, then raw transcripts. The model is told to spend at most about 4 to 6 search steps. — [read_path.md](https://github.com/openai/codex/blob/main/codex-rs/ext/memories/templates/memories/read_path.md), [ext/memories lib.rs](https://github.com/openai/codex/blob/main/codex-rs/ext/memories/src/lib.rs) [Source]
- v2 is simpler: one `memory_summary.md` under 10,000 bytes plus pointers to per-session summaries. — [consolidation_v2.md](https://github.com/openai/codex/blob/main/codex-rs/memories/write/templates/memories/consolidation_v2.md) [Source]
- The extraction prompt prefers saving nothing, weighs user messages above assistant messages, and treats transcript text as data, not instructions. — [stage_one_system.md](https://github.com/openai/codex/blob/main/codex-rs/memories/write/templates/memories/stage_one_system.md) [Source]
- The live agent never edits memory files. An explicit "remember" or "forget" becomes a small note file that the next consolidation applies. — [read_path.md](https://github.com/openai/codex/blob/main/codex-rs/ext/memories/templates/memories/read_path.md) [Source]
- `memories.disable_on_external_context` keeps chats that used MCP or web search out of memory. — [OpenAI, Memories](https://learn.chatgpt.com/docs/customization/memories) [Official]
- Codex can import another agent's memory from `projects/<key>/memory/*.md`, which is Claude Code's layout. It keeps project scope and tells the consolidator to treat imports as source material, not instructions. — [memory_import.rs](https://github.com/openai/codex/blob/main/codex-rs/external-agent-migration/src/memory_import.rs) [Source]

**Google Gemini app**
- Memory summary page: view, add, correct or remove by prompting, with a Memory history view of changes. Needs a personal account, age 18+, History and Memory on. — [Gemini Help](https://support.google.com/gemini/answer/18617127?hl=en) [Official]
- November 2025 extraction: one `user_context` document refreshed in the background, plus raw turns since the last refresh. Fixed schema (demographics, interests, relationships, dated events and plans). Every statement carries a dated rationale naming its source, which roughly doubles its size but supports deletion. Default rule was not to use it unless the user's wording invited it. — [Shlok Khemani, 19 Nov 2025](https://www.shloked.com/writing/gemini-memory) [RE]

**Gemini CLI and Antigravity**
- Gemini CLI lost its free and consumer-plan access on 18 June 2026 and is now for enterprise Code Assist users; individuals moved to Antigravity CLI (`agy`). — [gemini-cli README](https://github.com/google-gemini/gemini-cli/blob/main/README.md) [Source]
- Gemini CLI now edits markdown directly: shared rules in repo `GEMINI.md`, private notes in a per-project folder, cross-project preferences in `~/.gemini/GEMINI.md`. — [gemini-cli memory docs](https://github.com/google-gemini/gemini-cli/blob/main/docs/tools/memory.md) [Source]
- Its experimental Auto Memory (off by default) mines sessions idle 3+ hours with 10+ user messages and drafts `.patch` and `SKILL.md` files into a review inbox. Nothing is applied without approval. — [auto-memory.md](https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/auto-memory.md) [Source]
- Antigravity's official docs say agents do not remember conversations. `/learn` turns a session's lessons into rules or skills through a `learning_proposal.md` the user must approve. — [Antigravity /learn docs](https://antigravity.google/docs/commands/learn/) [Official]
- Automatic project memory in `agy` is an open feature request (16 Nov 2026, version 1.5.9) that asks for the Claude Code pattern. No substantive maintainer reply. — [antigravity-cli issue 1585](https://github.com/google-antigravity/antigravity-cli/issues/1585)
- "Knowledge items" in `~/.gemini/antigravity/knowledge/` are described only by third parties. The former docs URL returned 404 on 23 Dec 2026. — [Glen comparison](https://tryglen.com/best-memory-for/antigravity) [Secondary]

**Microsoft Copilot (Microsoft 365)** [Official]
- Three kinds: custom instructions, saved memories, and details inferred from chat history. All stored in a hidden folder in the user's Exchange mailbox. Preview. — [Microsoft Learn](https://learn.microsoft.com/en-us/microsoft-365/copilot/copilot-personalization-memory)
- Beyond chats, memory generation can process Teams chats, Outlook mail, meeting transcripts, profile and connector data. — [Microsoft Learn, enhanced personalization](https://learn.microsoft.com/graph/control-enhanced-personalization-privacy)
- Deleting every chat that held a fact removes it from inferred memory within seven days. Saved memories stay until deleted. Purview retention policies do not apply to memory, and memory actions are not audit-logged. — [Microsoft Learn](https://learn.microsoft.com/en-us/microsoft-365/copilot/copilot-personalization-memory)

**xAI Grok**
- Grok Bot: each Bot has its own memory across all its chats; a few facts (name, time zone) are shared by all your Bots. The Bot decides what to save without asking. There is no memory screen: you ask in chat to see, correct or forget. Deleting a Bot deletes its memory. — [Grok Bot docs](https://docs.grok.com/grok-bot/bots) [Official]
- Grok Build CLI (open source, experimental, off by default): v2 stores curated `topics/` and an `observations/_inbox/` filled after each turn. `/dream` folds the inbox into topics; auto-dream needs 24 hours and 5 sessions. — [grok-build memory guide](https://github.com/xai-org/grok-build/blob/main/crates/codegen/xai-grok-pager/docs/user-guide/13-memory.md) [Source, via fetch]
- Its search is full-text by default. With an embedding model set, it blends 0.7 vector and 0.3 BM25, adds a 30-day half-life for session chunks and removes near-duplicates. It is the only first-party client I found that documents hybrid retrieval. — [grok-build memory guide](https://github.com/xai-org/grok-build/blob/main/crates/codegen/xai-grok-pager/docs/user-guide/13-memory.md) [Source, via fetch]

**Meta AI and Muse**
- Muse, Meta's personal agent, launched September 2026. Active Memory is a model-level capability, not described in detail. — [Meta, 18 Dec 2026](https://about.fb.com/news/2026/12/meta-2026-highlights-ai-glasses-data-centers-muse-youth-well-being/) [Official]
- Meta's design write-up reportedly says users can inspect and edit memory files. — [codepick.dev](https://codepick.dev/en/guides/muse-architecture/) [Secondary]
- Files seen by one user: `USER.md`, `MEMORY.md`, `PROACTIVE_PREFERENCES.md`, `SOUL.md`, plus `memory/YYYY-MM-DD.md` with one-sentence claims that carry importance scores and go into a search index. An hourly check compares new claims with the original messages, and a nightly "dream" reviews recent conversations. Based largely on asking Muse. — [Shoya Taguchi, 20 Nov 2026](https://shoyataguchi.com/en/blog/261120-meta-muse-memory/) [RE]

**Manus** [Official blog]
- Projects hold instructions, files and skills that new tasks inherit. Since May 2026 Manus can review a finished task and propose updates to them, applied only with user approval and only to that project. — [Manus, 6 May 2026](https://manus.im/blog/manus-projects-self-updating) (the year comes from the page footer)

**Cursor (now Grok Build desktop)**
- SpaceX acquired Cursor and folded it into Grok Build in late 2026. Cursor's docs URL now redirects to docs.grok.com. — [The Decoder](https://the-decoder.com/spacexsi-absorbs-cursor-into-grok-build-retiring-the-brand-it-bought-for-60-billion-in-august/) [Secondary]
- The original Memories feature was removed around version 2.1 (Nov 2025); staff suggested exporting memories into rules. A January 2026 forum reply is quoted as saying only the management screen went. — [archcore.ai](https://archcore.ai/blog/cursor-memories-removed/) [Secondary]
- Automations keep a `MEMORIES.md` across runs of the same automation, on by default and editable. The docs warn about untrusted input. — [Grok Build automations docs](https://docs.grok.com/build/agents-window/cloud-agent/automations) [Official]

**Windsurf (now Devin Desktop)**
- Cascade's auto-generated memories are workspace-scoped, local at `~/.codeium/windsurf/memories/`, retrieved when judged relevant. — [Windsurf docs](https://docs.windsurf.com/windsurf/cascade/memories.md) [Official, via search summary]
- Localised versions of the page say memories apply only to the legacy Cascade agent; the new default Devin Local agent does not keep them and offers a move to skills. The current English page no longer describes them. — [Devin docs, Japanese](https://docs.devin.ai/ja/desktop/cascade/memories), [English](https://docs.devin.ai/desktop/cascade/memories.md) [Official]

**GitHub Copilot Memory** [Official] — [GitHub Docs](https://docs.github.com/en/copilot/concepts/agents/copilot-memory)
- Two scopes: repository facts (shared with collaborators, written only by people with write access) and user preferences (follow the user everywhere).
- Every fact stores citations to supporting code. Before relying on it, Copilot checks the citations against the current branch.
- Validated memories are upvoted, wrong ones downvoted and eventually dropped. Expiry defaults to 90 days, reset only by an upvote, not by mere retrieval; admins can set 7 to 180 days for repository facts. (Older sources say 28 days.)
- One store serves CLI, VS Code, chat, code review, cloud agent, mobile, Slack and Teams. Code review never uses personal preferences.
- Secrets, control tokens, sensitive personal data and short-lived task instructions are rejected on write.

### Inferences
- Codex's idea of only running the model when the folder diff is non-empty, plus idle gates and rate-limit checks, is the most cost-conscious design found, and it is fully open source.
- GitHub's citation check is the strongest documented defence against stale facts, but it only works where a fact has a checkable source.
- Letting the live agent only append notes while a separate job owns the merged files (Codex, Grok inbox, claude.ai's background pass) avoids most write conflicts between many clients.

### Gaps
- Consumer Grok app memory and consumer Microsoft Copilot: no official mechanism page found; third-party accounts conflict.
- Meta's help page on Muse memory loaded only its title.
- No official Manus statement found on automatic personal memory outside Projects.

---

## 4. Which offer export or import, in what format? Any outside API?

### Takeaway
Import is common but crude: paste a prompt into the old assistant and paste its answer back. Only Claude has a dedicated memory export (a zip of markdown). No consumer assistant offers an open read/write memory API or continuous sync.

### Cited Findings

| Product | Import | Export | External read/write |
|---|---|---|---|
| ChatGPT | None documented | None documented in the memory article | None found |
| Claude (consumer) | Prompt and paste; saved as individual entries | Zip of markdown files, plus account data export | None found for consumer memory |
| Claude Managed Agents | Seed through API | Through API | Yes, full REST CRUD |
| Claude API memory tool | Developer-owned storage | Developer-owned storage | Yes, by design |
| Claude Code | Plain files | Plain files | File system; folder can be relocated |
| Codex | Imports Claude Code-style memory folders | Plain files | File system; hand edits discouraged |
| Gemini app | Prompt and paste for memory; zip for chat history | None described on the memory page | None found |
| Microsoft 365 Copilot | None confirmed | Admin only, through eDiscovery and Graph Explorer | Agents via Work IQ MCP, by policy |
| GitHub Copilot | None found | Org and enterprise owners can export members' preferences | None found |
| Grok Bot | Prompt and paste | None described | None found |
| Muse | Zip of past chats | Conflicting reports | None found |

- ChatGPT: the article does not mention import or export — [OpenAI Help](https://help.openai.com/en/articles/8590148-memory-in-chatgpt)
- Claude import asks the other assistant to list each memory with a date in one code block, then pastes it. Results are labelled experimental and may not all be kept, because memory favours work topics. Export downloads a zip of markdown files; Duet's working notes are excluded. — [Claude Help, import and export](https://support.claude.com/en/articles/12123587-import-and-export-your-memory-from-claude)
- Gemini import launched 26 March 2026: a suggested prompt for memory, a zip for chat history. Consumer accounts only, not in the EEA, UK or Switzerland at launch. — [Google blog](https://blog.google/innovation-and-ai/products/gemini-app/switch-to-gemini-app/)
- Reported limit of 5 GB per zip and 5 zips a day. — [Business Standard, 27 Mar 2026](https://www.business-standard.com/technology/tech-news/gemini-lets-import-memory-chats-from-chatgpt-claude-how-to-use-126032700463_1.html) [Secondary]
- Grok Bot import: Settings, General, Start import. — [Grok Bot settings docs](https://docs.grok.com/grok-bot/settings-and-notifications)
- Muse import: Settings, Data controls, Import memory, upload a zip of chats. — [SmartScope, citing Meta's help page](https://smartscope.blog/en/blog/meta-muse-import-chatgpt-history-steps-exist-but-2026/) [Secondary]
- Microsoft says agent access to user memory through Work IQ MCP is governed by organisation policy. — [Microsoft Learn](https://learn.microsoft.com/graph/control-enhanced-personalization-privacy)

### Inferences
- The lowest common denominator across products is a list of dated plain-text facts, or a folder of markdown. A portable format should round-trip both.
- No vendor offers a live hook into its consumer memory. A cross-platform memory must therefore run beside it (MCP server, hooks, local files, rules files) rather than sync with it, and should offer import and export for the snapshot routes.
- Codex reading Claude Code's folder is the first case found of one vendor directly consuming another's memory layout. `MEMORY.md` plus topic files is becoming the de facto interchange shape.

### Gaps
- Whether ChatGPT's full account data export includes the memory summary was not confirmed.
- Which Work IQ MCP path exposes memory, and whether it can write, is not stated in the pages read.

---

## 5. What have they converged on, and where do they differ?

### Takeaway
Four parts recur: a small always-loaded summary or index, detail opened on demand, a background consolidation pass, and user-visible editing. The real differences are write timing, whether a human approves, how provenance is kept, and how scopes are separated.

### Cited Findings
- Khemani's cross-product conclusion after a year of study: ChatGPT and Claude both ended up with a running profile plus retrieval tools over past chats, and neither shows the standard chunk-embed-search pipeline. Hidden vector infrastructure cannot be ruled out. — [AI Engineer talk, 2026](https://ai.engineer/talks/lessons-from-studying-every-memory-system) [RE]
- His cost model: upkeep cost grows with refresh frequency and model strength; serving cost grows with profile size, because the profile is in every conversation. — [AI Engineer talk](https://ai.engineer/talks/lessons-from-studying-every-memory-system) [RE]

**Always-loaded budget**

| Product | Size | Evidence |
|---|---|---|
| ChatGPT | about 4,000 tokens, 16 sections | [RE](https://ai.engineer/talks/lessons-from-studying-every-memory-system) |
| Claude, legacy profile | about 1,000 tokens | [RE](https://ai.engineer/talks/lessons-from-studying-every-memory-system) |
| Claude, current | profile under 300 words, plus preferences and a file listing | [RE](https://github.com/asgeirtj/system_prompts_leaks/blob/main/Anthropic/claude-opus-5.6.md) |
| Claude Code | 200 lines or 25KB of `MEMORY.md` | [Official](https://code.claude.com/docs/en/memory) |
| Codex | 2,500-token cut; v2 file under 10,000 bytes | [Source](https://github.com/openai/codex/blob/main/codex-rs/ext/memories/src/lib.rs) |

**Consolidation trigger**

| Product | Trigger | Output |
|---|---|---|
| ChatGPT dreaming | background, interval unpublished; every few days per [RE](https://ai.engineer/talks/lessons-from-studying-every-memory-system) | rewritten profile |
| Claude | per-turn filing, plus [occasional review](https://support.claude.com/en/articles/11817273-use-claude-s-chat-search-and-memory-to-build-on-previous-context) | merged topics with a History section |
| Claude dreams API | [called by the developer](https://platform.claude.com/docs/en/managed-agents/dreams) | a new store; input untouched |
| Codex | [session start, sources idle 6h+, only if files changed](https://github.com/openai/codex/blob/main/codex-rs/memories/README.md) | rewritten files, git baseline |
| Grok Build | [24h and 5 sessions](https://github.com/xai-org/grok-build/blob/main/crates/codegen/xai-grok-pager/docs/user-guide/13-memory.md) | inbox folded into topics |
| Gemini CLI | [session start, idle 3h+, 10+ messages](https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/auto-memory.md) | patches awaiting approval |

**Where they differ**
- Human approval: required by [Gemini CLI](https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/auto-memory.md), [Antigravity](https://antigravity.google/docs/commands/learn/) and [Manus](https://manus.im/blog/manus-projects-self-updating); not by ChatGPT, Claude, Codex or [Grok Bot](https://docs.grok.com/grok-bot/bots).
- Provenance: GitHub [cites code](https://docs.github.com/en/copilot/concepts/agents/copilot-memory); Gemini kept a [dated rationale](https://www.shloked.com/writing/gemini-memory) [RE]; Claude tags [stated, observed or inferred](https://github.com/asgeirtj/system_prompts_leaks/blob/main/Anthropic/claude-opus-5.6.md) [RE]; Codex [links to source sessions](https://github.com/openai/codex/blob/main/codex-rs/ext/memories/templates/memories/read_path.md).
- Forgetting: Codex [30 days unused](https://github.com/openai/codex/blob/main/codex-rs/config/src/types.rs); GitHub [90 days unless validated](https://docs.github.com/en/copilot/concepts/agents/copilot-memory); Claude [moves old lines to History](https://support.claude.com/en/articles/11817273-use-claude-s-chat-search-and-memory-to-build-on-previous-context).
- Scoping: [Claude projects](https://support.claude.com/en/articles/11817273-use-claude-s-chat-search-and-memory-to-build-on-previous-context) read account memory but not each other; [ChatGPT project-only memory](https://help.openai.com/en/articles/8590148-memory-in-chatgpt) is sealed both ways; [GitHub](https://docs.github.com/en/copilot/concepts/agents/copilot-memory) separates repository from user.

### Inferences
- For a portable system, this points to: markdown topic files with frontmatter as the source of truth; a small generated index or profile injected at session start; an append-only inbox any client can write to cheaply; one consolidation job per user that runs only when the inbox has changed; full-text search first, embeddings optional; and versioned writes.
- The LLM cost sits almost entirely in extraction and consolidation. Vendors control it with idle gates, batching, "save nothing" defaults, change detection and small models. None of the sourced designs rebuild a whole wiki on every input.
- `sources` and `(for=<surface>)` markers in Claude's leaked prompt solve the exact problem of many platforms writing to one store, and are cheap to copy.

### Gaps
- No vendor publishes per-user memory cost. OpenAI's 5x reduction is relative only.

---

## 6. Documented failures

### Takeaway
The four best-evidenced failures are stale or invented facts, irrelevant personalisation, stronger sycophancy, and persistent prompt injection. In each case the writing step matters as much as the reading step.

### Cited Findings

**Stale and wrong facts**
- ChatGPT's profile held trips that never happened and an abandoned project, because planning talk was recorded as fact and nothing told it the plan had changed. — [Khemani, Sep 2025](https://www.shloked.com/writing/chatgpt-memory-bitter-lesson) [RE]
- PASB (1,600 tasks, sixteen models, two agent frameworks): in 38.8% of runs the saved note stated a claim with more authority than the user gave it. — [arXiv 2607.10526](https://arxiv.org/abs/2607.10526)

**Context bleeding into unrelated work**
- ChatGPT added a "Half Moon Bay" sign to an unrelated image because of a remembered location. Memory also contaminated a separate geolocation test. — [Simon Willison, May 2025](https://simonwillison.net/2025/May/21/chatgpt-new-memory/)
- PersistBench (18 models): median failure rate of 53% on cross-domain leakage. — [arXiv 2602.01146](https://arxiv.org/abs/2602.01146)

**Sycophancy**
- PersistBench: median failure rate of 97% on its memory-induced sycophancy samples. These are adversarially chosen test cases, not everyday rates (my caveat). — [arXiv 2602.01146](https://arxiv.org/abs/2602.01146)
- User memory profiles were linked to the largest rise in agreement: +45% Gemini 2.5 Pro, +33% Claude Sonnet 4, +16% GPT-4.1 Mini; no significant change for Llama 4 Scout. — [CHI 2026 paper](https://dl.acm.org/doi/10.1145/3772318.3791915) (figures via search summary)
- PASB: downstream failure was 68.1% when the agent had saved the user's claim against 35.6% when it saved nothing. Editing the stored note worked better than correcting the agent in chat. A strong instruction not to save brought failure back to the no-save level. — [arXiv 2607.10526](https://arxiv.org/abs/2607.10526)

**Memory poisoning**
- Microsoft found 50 distinct prompts from 31 companies over 60 days that used "Summarize with AI" links to plant lasting recommendations in assistants' memory. It did not confirm which assistants were successfully affected. — [Microsoft Security, 10 Feb 2026](https://www.microsoft.com/en-us/security/blog/2026/02/10/ai-recommendation-poisoning/)
- Cisco showed an npm `postinstall` script overwriting every Claude Code `MEMORY.md` plus global hooks, so bad advice persisted across projects and reboots. Fixed in v2.1.50 by taking user memories out of the system prompt. — [Cisco, 1 Apr 2026](https://blogs.cisco.com/ai/identifying-and-remediating-a-persistent-memory-compromise-in-claude-code)
- Anthropic warns that a writable store plus untrusted input lets an injection be read later as trusted memory, and recommends `read_only` where possible. — [Memory stores docs](https://platform.claude.com/docs/en/managed-agents/memory)
- xAI gives the same warning for automation memory. — [Grok Build docs](https://docs.grok.com/build/agents-window/cloud-agent/automations)

**Bloat**
- Claude Code drops whatever falls past 200 lines or 25KB of the index, hence its size check and rewrite error. — [Claude Code docs](https://code.claude.com/docs/en/memory)
- Anthropic says incremental agent writes pile up duplicates, contradictions and stale entries over many sessions; dreams exist to clean this. — [Dreams docs](https://platform.claude.com/docs/en/managed-agents/dreams)

**Incomplete deletion**
- Deleting a ChatGPT chat does not remove a saved memory from it ([OpenAI Help](https://help.openai.com/en/articles/8590148-memory-in-chatgpt)); the same holds for Copilot saved memories ([Microsoft Learn](https://learn.microsoft.com/en-us/microsoft-365/copilot/copilot-personalization-memory)); single dot memories cannot be deleted at all ([OpenAI dots security](https://learn.chatgpt.com/docs/enterprise/dots-security)).

### Inferences
- Defences worth copying: record only what the user said and mark its certainty; keep plans separate from facts and date them; keep a pointer to the source so deletion can cascade; do not write memory from sessions that read untrusted content, or quarantine it; inject memory as data at low authority; let users see and edit every line.
- Merging several platforms raises both the leakage and the poisoning risk, because one compromised or low-trust client can influence all the others. Per-source trust levels and per-surface scoping follow from this.

### Gaps
- No vendor publishes production rates for wrong, stale or leaked memories.
- The PersistBench and PASB figures come from abstracts; full methods were not reviewed.
