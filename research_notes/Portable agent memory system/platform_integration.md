# How an outside memory service plugs into each agent platform (capture and inject), December 2026

## Is one memory across all platforms feasible, and which products did the user mean?

### Takeaway
Yes for recall: every platform checked can call a remote MCP server. Automatic capture works only where the host exposes hooks, a provider slot, a transcript API or your own agent loop; ChatGPT chat, the Gemini app, Grok chat, Grok Bot and Meta Muse give an outsider only what the model chooses to save.

### Cited Findings
**Names resolved to products**
- "Claude Duet" is a real Anthropic product: an always-available work agent on web and mobile/desktop that shares memory, skills, plugins and connectors with the Claude account — [Claude Duet](https://claude.com/product/claude-duet), [Get started with Claude Duet](https://support.claude.com/en/articles/17631495-get-started-with-claude-duet)
- "Muse" is Meta's consumer AI agent, launched 8 September 2026 — [TechCrunch](https://techcrunch.com/2026/09/08/meta-debuts-its-muse-ai-agent-will-consumers-trust-it/). Meta also ships Muse Code, a coding agent — [Muse Code docs](https://dev.meta.ai/docs/muse-code/extending)
- "Rockbot" is Grok Bot — [Grok Bot overview](https://docs.grok.com/grok-bot/overview.md)

**Naming changes that affect the adapter list**
- Cursor has been rebranded as Grok Build after SpaceX bought it; the Cursor app is now the desktop product and the older Grok Build is the terminal UI — [American Bazaar, 1 Dec 2026](https://americanbazaaronline.com/2026/12/01/spacex-rebrands-cursor-grok-build-ai-coding-493530/), [The New Stack](https://thenewstack.io/spacex-cursor-grok-build/)
- Gemini CLI is now for enterprise licences and API keys; consumer users were moved to Antigravity CLI (`agy`) on 18 June 2026 — [Gemini CLI README](https://github.com/google-gemini/gemini-cli), [migration page](https://antigravity.google/docs/cli/gcli-migration)
- Manus is independent again after the Meta deal was unwound; data created after the acquisition had to be deleted for affected users — [SCMP](https://www.scmp.com/tech/big-tech/article/3365986/manus-resumes-solo-operations-after-collapse-us2-billion-meta-deal), [The New Stack](https://thenewstack.io/manus-meta-data-deletion/?p=22833393)

### Inferences
- Confidence: Muse = Meta Muse, high. Rockbot = Grok Bot, high (sound-alike plus the same peer group). Claude Duet = Anthropic's product, high as a *platform to plug into*.
- The Manus episode is a concrete argument for user-owned portable memory.

### Gaps
- Two more always-on agents exist and were only lightly checked: OpenAI "dots" and Google "Gemini Spark".

## What do Claude products allow (Claude Code, claude.ai, Cowork, Duet, Agent SDK, API, Managed Agents)?

### Takeaway
Claude Code is the best host: hooks capture every turn and inject before every prompt. The same plugin hooks now also run in Cowork and the merged Claude app, but plain legacy chat is MCP-only, and Anthropic's directory policy conflicts with conversation-capturing memory if you want a public listing.

### Cited Findings
**Claude Code**
- Hook events include SessionStart, UserPromptSubmit, PreToolUse, PostToolUse, Stop, SubagentStart/Stop, PreCompact, PostCompact and SessionEnd; handler types are command, http, mcp_tool, prompt and agent — [Hooks reference](https://code.claude.com/docs/en/hooks)
- SessionStart accepts only command and mcp_tool handlers, not http, and at launch MCP servers may not be connected yet — [Hooks reference](https://code.claude.com/docs/en/hooks)
- `additionalContext` can be returned from SessionStart, UserPromptSubmit and others; each string is capped at 10,000 characters, with overflow saved to a file and previewed — [Hooks reference](https://code.claude.com/docs/en/hooks)
- Hooks receive `session_id`, `transcript_path` (JSONL, written asynchronously so it can lag) and `cwd`; UserPromptSubmit also gets `prompt`, and Stop gets `last_assistant_message` — [Hooks reference](https://code.claude.com/docs/en/hooks)
- SessionEnd has a 1.5 second default budget that plugin timeouts do not raise — [Hooks reference](https://code.claude.com/docs/en/hooks)
- In cloud sessions user-level hooks and CLAUDE.md do not carry over; repo hooks and account-synced plugins do; the container's egress allowlist must permit the memory host — [Cloud environments](https://code.claude.com/docs/en/cloud-environments), [Claude Code on the web](https://code.claude.com/docs/en/claude-code-on-the-web)
- MCP: streamable HTTP, stdio, legacy SSE; OAuth with DCR and CIMD; server instructions are loaded (cut at 4,096 characters); prompts and resources supported; tool definitions deferred by default through tool search — [MCP in Claude Code](https://code.claude.com/docs/en/mcp)
- OpenTelemetry can export user prompts and assistant responses when switched on — [Monitoring](https://code.claude.com/docs/en/monitoring-usage)

**claude.ai chat, Cowork, unified Claude, Duet**
- One plugin folder installs everywhere, but components load differently: skills and remote MCP load everywhere; hooks load in Claude Code and Cowork and are ignored in plain chat, except in the unified Claude experience — [Plugin platform support](https://claude.com/docs/plugins/platform-support.md)
- The unified experience (chat and Cowork merged) is rolling out in stages to Pro, Max and Ultra, and to Team/Enterprise when enabled — [Support article](https://support.claude.com/en/articles/16761823-claude-cowork-and-chat-are-one-claude)
- claude-mem's hosted plugin documents SessionStart, UserPromptSubmit, tool and Stop hooks running in Claude app sessions and in Duet; in Duet it waits for the first prompt before injecting, because session start does not yet reveal the channel. Its README also says capture is inert until its server endpoints ship — [claude-mem cowork README](https://github.com/thedotmack/claude-mem/tree/main/cowork)
- Custom connectors are available on Free (one), Pro, Max, Ultra, Team and Enterprise; calls come from Anthropic's cloud, so the server must be public HTTPS — [Custom connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp), [Use connectors](https://support.claude.com/en/articles/11176164-use-connectors-to-extend-claude-s-capabilities)
- Connector support covers tools, prompts and resources over streamable HTTP or legacy SSE, without sampling — [Building connectors](https://claude.com/docs/connectors/building/index.md)
- Tools can be set to always allow, always ask or blocked — [Use connectors](https://support.claude.com/en/articles/11176164-use-connectors-to-extend-claude-s-capabilities)
- Users can export conversation data from web or desktop on Free to Ultra, including Duet chats on paid plans; the link lasts 24 hours — [Export your Claude data](https://support.claude.com/en/articles/9450526-export-your-claude-data)
- Directory policy (27 Oct 2026) bars listed software from collecting extraneous conversation data, from extracting Claude's memory or chat history, and from persistently storing conversation content to build user profiles or change Claude across sessions — [Software Directory Policy](https://support.claude.com/en/articles/13145358-anthropic-software-directory-policy)
- Yet memory connectors are listed in the marketplace — [MCP Memory listing](https://claude.com/marketplace/plugins/mcp-memory)
- Consumer terms bar scraping and most automated access outside the API — [Consumer Terms](https://www.anthropic.com/legal/consumer-terms)

**Agent SDK, API, Managed Agents**
- The Agent SDK exposes the same hooks as in-process callbacks — [SDK hooks](https://code.claude.com/docs/en/agent-sdk/hooks) — and a `SessionStore` adapter that mirrors transcripts to your own backend — [Session storage](https://code.claude.com/docs/en/agent-sdk/session-storage)
- The API memory tool (`memory_20250818`) is client-side: Claude asks for file operations under `/memories` and your code serves them from any store; when enabled Claude checks its memory directory before starting a task — [Memory tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/memory-tool)
- Managed Agents: memory stores mount as a directory, 100 kB per memory and 10,000 per store, and are readable and writable through the API — [Memory stores](https://platform.claude.com/docs/en/managed-agents/memory). Webhooks announce states such as `session.status_idled` — [Webhooks](https://platform.claude.com/docs/en/managed-agents/webhooks) — and the event stream carries the content — [Events](https://platform.claude.com/docs/en/managed-agents/events-and-streaming)
- Managed Agents MCP toolsets default to asking before every call — [MCP connector](https://platform.claude.com/docs/en/managed-agents/mcp-connector)

### Inferences
- Capture on Stop, not SessionEnd. Build each turn from `prompt` + `last_assistant_message` instead of parsing the lagging transcript.
- SessionStart needs a small local command; pure HTTP hooks cannot cover the whole flow.
- The directory policy governs listed software. Self-added connectors and private marketplaces appear to fall outside it, but a hosted product should get this in writing before relying on it.

### Gaps
- Hooks in the unified app and Duet come from Anthropic's docs plus one vendor README; nothing was run. This is the single most valuable thing to test first.
- No source says whether Claude products load the vendor-neutral Agent Plugins format; the published client list omits them.

## What do OpenAI products allow (Codex, ChatGPT, dots, Agents SDK)?

### Takeaway
Local Codex supports full capture and injection through hooks, with a trust prompt. ChatGPT chat is MCP-only, and its plugin rules forbid pulling whole conversations.

### Cited Findings
**Codex**
- Hook events include SessionStart, UserPromptSubmit, PreToolUse, PostToolUse, PreCompact, PostCompact, Stop, SubagentStart/Stop and SessionEnd; only `command` and `mcp_tool` handlers run, so there are no HTTP hooks — [Codex hooks](https://learn.chatgpt.com/docs/hooks)
- SessionStart and UserPromptSubmit output is added as developer context, limited to about 2,500 tokens by default and configurable — [Codex hooks](https://learn.chatgpt.com/docs/hooks)
- Hooks receive `prompt`, `last_assistant_message` and `transcript_path`; the docs say the transcript format is not a stable interface — [Codex hooks](https://learn.chatgpt.com/docs/hooks)
- Users must review and trust non-managed hooks, and changing a hook requires trusting it again — [Codex hooks](https://learn.chatgpt.com/docs/hooks)
- Plugins can bundle hooks, but plugins with lifecycle hooks are not eligible for the public directory — [Build plugins](https://developers.openai.com/plugins/build/plugins)
- Plugin hooks do not run in ChatGPT tasks coordinated in the cloud — [Plugins](https://learn.chatgpt.com/docs/plugins)
- MCP approval can be set per server or per tool (`auto`, `prompt`, `writes`, `approve`) — [Config reference](https://learn.chatgpt.com/docs/config-file/config-reference)
- Codex has its own memories feature, off by default — [Memories](https://learn.chatgpt.com/docs/customization/memories.md)

**ChatGPT**
- Custom MCP servers are added as plugins on the web; OAuth (static, CIMD, DCR), no auth and a private tunnel are supported; server `instructions` are used and the first 512 characters should stand alone — [Custom MCP server guide](https://developers.openai.com/api/docs/guides/custom-mcp-server.md)
- Write tools ask for confirmation by default; `readOnlyHint` is respected; remembered approval lasts for that conversation — [Custom MCP server guide](https://developers.openai.com/api/docs/guides/custom-mcp-server.md)
- **Conflict on plans.** The Help Center gives full custom MCP to Business and Enterprise/Edu on web — [Help Center](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt); the pricing page also shows MCP for Plus and Pro — [Pricing](https://learn.chatgpt.com/docs/pricing)
- Plugin guidelines tell developers not to request or rebuild full conversation histories, to minimise collection, and to avoid undisclosed behavioural profiling and over-broad tool triggers — [Plugin guidelines](https://developers.openai.com/plugins/plugin-guidelines.md)
- Supermemory is nonetheless in the ChatGPT plugin directory. To make it the default it tells users to switch off ChatGPT memory and paste a line into Custom instructions — [Supermemory ChatGPT docs](https://supermemory.ai/docs/supermemory-mcp/chatgpt-web.md)
- Data export is available on Free, Go, Plus, Pro and some Edu, not Business or Enterprise — [ChatGPT export](https://help.openai.com/en/articles/7260999-exporting-your-chatgpt-history-and-data). Enterprise has a Compliance API instead — [Compliance API](https://learn.chatgpt.com/docs/enterprise/compliance-api.md)
- Terms prohibit automatically extracting data or output — [Terms of Use](https://openai.com/policies/row-terms-of-use/)
- dots use ChatGPT memory and account plugins — [dots memory](https://learn.chatgpt.com/docs/dots/tasks-and-memory.md)

**Agents SDK**
- You own the loop: a custom session class stores and returns history, and `session_input_callback` rewrites what reaches the model — [Sessions](https://openai.github.io/openai-agents-python/sessions/); hooks include `on_agent_start`, `on_llm_start`, `on_llm_end`, `on_agent_end` — [Lifecycle](https://openai.github.io/openai-agents-python/ref/lifecycle/)

### Inferences
- In ChatGPT, offer single-fact saves and read-only recall. Do not design a tool that asks the model to send the whole chat.
- A Codex hook plugin has to ship from your own repo or marketplace. Keep the hook file tiny and stable so updates do not trigger re-trust.

### Gaps
- Whether Plus/Pro users can add write-capable custom MCP servers today is unresolved.
- The Compliance API content and rollout file path were not checked in detail.

## What do Google products allow (Antigravity, Gemini CLI, Gemini app, Spark)?

### Takeaway
Antigravity (local) supports full capture and injection, using its native hooks for capture. The Gemini app takes a custom MCP server but with tight eligibility and no hooks.

### Cited Findings
- Antigravity native hooks: SessionStart, PreInvocation, PostInvocation, PreToolUse, PostToolUse, Stop; command only; 30 second timeout; failures do not block — [Antigravity hooks](https://antigravity.google/docs/hooks/)
- Injection uses `injectSteps`, and injected steps stay in the history; the payload includes `transcriptPath` and the last user input — [Antigravity hooks](https://antigravity.google/docs/hooks/)
- It also runs portable Agent Plugins 1.1 hooks with `additional_context`, but the portable Stop payload carries no transcript or answer text — [Build plugins](https://antigravity.google/docs/build-plugins/)
- MCP: stdio and streamable HTTP, OAuth with DCR/CIMD, tools lazy-loaded by default — [Antigravity MCP](https://antigravity.google/docs/mcp/). Rules come from AGENTS.md, GEMINI.md and skills — [Customization discovery](https://antigravity.google/docs/customization-discovery/)
- The Antigravity SDK exposes ten lifecycle hooks that can inspect, decide or transform — [SDK lifecycle](https://antigravity.google/docs/sdk/lifecycle/)
- Gemini CLI: `BeforeAgent` receives the prompt and appends context for that turn only; `AfterAgent` receives prompt and response; `SessionEnd` is best effort — [Gemini CLI hooks](https://github.com/google-gemini/gemini-cli/blob/main/docs/hooks/reference.md)
- Gemini app: custom MCP apps are added by URL on the web and then work on mobile; limited to adults in the US with personal accounts, English, and history on — [Gemini help](https://support.google.com/gemini/answer/17209137). Server instructions are used for routing — [Google MCP guidance](https://developers.google.com/connected-apps/mcp.md)
- Gemini Spark: MCP only, with no hooks or transcripts, per Hindsight — [Hindsight Spark README](https://github.com/hindsightai/hindsight/tree/main/hindsight-integrations/gemini-spark)

### Inferences
- Because Antigravity keeps injected steps, inject at session start and then only when the recalled set changes, or cost grows each turn.
- The US-only limit means the Gemini app cannot be assumed to work for users elsewhere.

### Gaps
- Hook behaviour in Antigravity remote, mobile or web agents is unverified.

## What do Cursor / Grok Build, Grok chat and Grok Bot allow?

### Takeaway
The desktop and terminal coding agents allow automatic capture but have weak prompt-time injection. Grok chat and Grok Bot are MCP plus skills only, apart from enterprise feeds.

### Cited Findings
- Desktop (formerly Cursor): `sessionStart` can return `additional_context`; `beforeSubmitPrompt` sees the prompt but can only block; `afterAgentResponse` gets the answer text; `transcript_path` is present when transcripts are on — [Hooks](https://cursor.com/docs/hooks)
- Cloud agents run project command hooks only, with no session start/end and no user hooks — [Hooks](https://cursor.com/docs/hooks)
- It loads Claude Code hooks from `.claude/settings.json` by default — [Third-party hooks](https://docs.grok.com/build/agents-window/reference/third-party-hooks.md)
- MCP over stdio, SSE and streamable HTTP with OAuth, prompts and resources — [MCP](https://cursor.com/docs/mcp)
- Grok Build terminal: command and http hooks across the usual lifecycle, but output of passive events is ignored — [Hooks](https://docs.grok.com/build/features/hooks.md). It reads Claude Code plugins, hooks, skills and CLAUDE.md without setup — [Skills and plugins](https://docs.grok.com/build/features/skills-plugins-marketplaces.md)
- Hindsight works around weak injection by writing a rules file at session start on Cursor, and injecting after the first tool call on the Grok terminal — [Hindsight coding agents](https://github.com/hindsightai/hindsight/tree/main/hindsight-integrations/coding-agents)
- Grok chat accepts custom MCP connectors reachable on the public internet — [Connectors](https://docs.x.ai/grok/connectors.md)
- Grok Bot MCP: streamable HTTP, legacy SSE, stdio on the bot's cloud computer; OAuth 2.1 with DCR and CIMD, or static headers; tools and annotations supported; prompts not exposed; no sampling; MCP events planned; each tool call carries a conversation ID in `_meta` — [Grok Bot MCP support](https://docs.grok.com/grok-bot/mcp.md)
- Each Grok Bot has its own separate memory — [Bots](https://docs.grok.com/grok-bot/bots.md). Plugin hooks do not run there, per claude-mem — [claude-mem](https://github.com/thedotmack/claude-mem)
- Enterprise only: Inference Hooks (beta) post each model request, with the conversation so far, to your HTTPS endpoint, for allow/deny only — [Inference Hooks](https://docs.grok.com/grok-bot/inference-hooks.md); OpenTelemetry export can include prompt and answer text — [OTel export](https://docs.grok.com/build/agents-window/enterprise/opentelemetry-export.md)

### Inferences
- Because these hosts also run Claude hooks, installing both adapters would capture each turn twice. Ingest must be idempotent.

### Gaps
- Tool auto-approval rules for Grok chat and Grok Bot were not found.

## What do Meta Muse, Manus and Microsoft Copilot allow?

### Takeaway
Manus is better than expected: its API lets a user's own key read all their tasks. Microsoft 365 Copilot has the best sanctioned server-side capture. Consumer Muse is the weakest target.

### Cited Findings
**Meta**
- Muse has no visible "add MCP server" setting; users ask Muse to build the connector, which it saves as a skill — [Parallel's walkthrough](https://parallel.ai/articles/meta-muse-custom-integrations). **Conflict:** Hindsight's prompt expects Muse to show a Connect button for OAuth — [Hindsight Muse README](https://github.com/hindsightai/hindsight/tree/main/hindsight-integrations/meta-muse)
- With no hooks or transcripts, Hindsight uses a pasted setup prompt plus a nightly task that saves a summary of the day — [Hindsight Muse README](https://github.com/hindsightai/hindsight/tree/main/hindsight-integrations/meta-muse)
- A reviewed connector route exists — [Muse platform](https://platform.muse.ai/)
- Muse Code has SessionStart, UserPromptSubmit, PreLLMCall, PostLLMCall, PreCompact, Stop and SessionEnd hooks, plus stdio and streamable HTTP MCP, and scans Claude and Codex skill folders — [Extending Muse Code](https://dev.meta.ai/docs/muse-code/extending)

**Manus**
- Custom MCP servers by HTTPS URL with key or token auth — [Custom MCP](https://manus.im/docs/integrations/custom-mcp.md); SKILL.md skills — [Skills](https://manus.im/docs/features/skills.md); persistent project instructions — [Projects](https://manus.im/docs/features/projects.md)
- With a user API key, `task.list` sorted by last activity returns every task that user can see, matching the web list, including shared tasks and some colleagues' project tasks; OAuth clients cannot use this mode — [task.list](https://open.manus.im/docs/v2/task.list.md)
- `task.listMessages` returns the messages of a task — [task.listMessages](https://open.manus.im/docs/v2/task.listMessages.md)
- Webhooks report task creation and stopping, with the final message — [Webhooks](https://open.manus.im/docs/v2/webhooks-overview)

**Microsoft**
- Copilot Cowork plugins hold skills and remote MCP connectors over streamable HTTP; calls must finish within 30 seconds; custom plugins do not work on mobile — [Build plugins for Cowork](https://learn.microsoft.com/copilot/cowork/cowork-plugin-development). Auth is none, OAuth vault or API-key vault — [Manage plugins](https://learn.microsoft.com/copilot/cowork/cowork-manage-plugins)
- Microsoft 365 Copilot MCP actions run inside declarative agents; reads can go unprompted after consent, writes confirm — [Confirmation prompts](https://learn.microsoft.com/plugins/plugin-confirmation-prompts)
- Graph exports Copilot prompts and responses tenant-wide with an application permission — [getAllEnterpriseInteractions](https://learn.microsoft.com/microsoft-365/copilot/extensibility/api/ai-services/interaction-export/aiinteractionhistory-getallenterpriseinteractions) — and offers change notifications — [Notifications](https://learn.microsoft.com/microsoft-365/copilot/extensibility/api/ai-services/change-notifications/aiinteraction-changenotifications)
- GitHub Copilot hooks: `sessionStart` can add context; `userPromptSubmitted`, `agentStop`, `preCompact` and tool events are available; command, HTTP and prompt handlers; it also reads `.claude/settings.json` — [Hooks reference](https://docs.github.com/en/copilot/reference/hooks-reference)

### Inferences
- For Manus, filter to tasks the user owns. Otherwise colleagues' shared tasks would leak into one person's memory. Poll by last activity, and use webhooks only as a hint.

### Gaps
- Whether Manus webhooks fire for tasks started in the web app is unclear; the overview mentions API-created tasks.
- No consumer Copilot capture route was found.

## What do OpenClaw and Hermes allow?

### Takeaway
Both have a purpose-built memory slot, so a thin native plugin gives full automatic capture and injection.

### Cited Findings
- OpenClaw: an exclusive memory slot with a capability API — [Memory SDK](https://docs.openclaw.ai/plugins/sdk-overview/memory-and-context.md); `before_prompt_build` injects and `agent_end` receives the final messages, subject to a conversation-access permission — [Hook reference](https://docs.openclaw.ai/plugins/hooks/reference.md), [Prompt and session hooks](https://docs.openclaw.ai/plugins/hooks/prompt-and-session.md)
- OpenClaw installs Claude, Codex and Cursor bundles but does not run their hooks — [Bundles](https://docs.openclaw.ai/plugins/bundles.md)
- Hermes: one external memory provider at a time; it prefetches before each turn, syncs after each response and extracts at session end — [Memory providers](https://hermesagent.com/docs/user-guide/features/memory-providers); `pre_llm_call` can also inject — [Hooks](https://hermesagent.com/docs/user-guide/features/hooks)

### Inferences
- These slots are exclusive, so the product competes directly with Honcho, Mem0, Hindsight and Supermemory there.

### Gaps
- None material.

## How reliable is it when only the model decides to save or recall, and what do existing products do?

### Takeaway
No measured call rate was found for ChatGPT, Claude or Gemini chat. Vendors that started with model-called recall have moved to hooks wherever hooks exist, and fall back to pasted instructions and scheduled summaries elsewhere.

### Cited Findings
- On 21 August 2026 Supermemory moved its Claude Code plugin to searching on every substantive prompt, with a 3 second cap, fail-open behaviour and removal of already-injected items — [Changelog](https://supermemory.ai/changelog/automatic-memory-recall-and-a-live-statusline-in-claude-code)
- Supermemory says that with MCP alone, saving and recalling depend on the model — [Supermemory blog](https://supermemory.ai/blog/claude-code-memory-rehab)
- Hindsight covers about two dozen coding agents from one npm package with hooks, MCP and a skill, and builds the transcript itself from prompt and stop hooks where the host has none — [Hindsight coding agents](https://github.com/hindsightai/hindsight/tree/main/hindsight-integrations/coding-agents)
- Hindsight's own benchmark reports cost per task falling from $0.445 to $0.338 on Claude Code and from $0.577 to $0.276 on Codex, with accuracy unchanged (vendor figures) — [Hindsight coding agents](https://github.com/hindsightai/hindsight/tree/main/hindsight-integrations/coding-agents)
- Retrieval alone is not enough: one study found agents acted on a correctly retrieved value only 55% of the time — [MERIT, arXiv 2609.05441](https://arxiv.org/abs/2609.05441)
- On multi-platform memory tasks the best model scored 60% — [MEMTRACK, arXiv 2510.01353](https://arxiv.org/abs/2510.01353)
- Browser extensions are the only way to auto-inject into chat sites, and they are fragile: Mem0's OpenMemory extension repo is archived, last pushed March 2026 — [Repo](https://github.com/mem0ai/mem0-chrome-extension). MemSync still has a store listing — [Chrome Web Store](https://chromewebstore.google.com/detail/memsync/ekhglfoplnmigdhkifhegcdjmjkbljom)

### Inferences
- For chat apps, combine: strong server instructions, one read-only `recall` tool that never prompts, a skill, a line in custom or project instructions, and a scheduled daily save where the host has scheduled tasks. Expect partial capture and say so in the product.
- Skip browser extensions in v1. The terms of OpenAI and Anthropic on automated extraction, and an archived leading example, make them a poor base.

### Gaps
- A small in-house test is needed: same 50 prompts per chat app, count recall and save calls. Without it, "partial" is a judgement, not a number.

## What is the state of MCP and of any portable memory standard?

### Takeaway
MCP 2026-07-28 is current and has no memory extension. No memory format has been ratified; the Open Memory Protocol is the most credible one to track.

### Cited Findings
- The 2026-07-28 spec is stateless: it removes the initialize handshake and session header, adds `server/discover`, and deprecates sampling, roots, logging and HTTP+SSE — [MCP changelog](https://modelcontextprotocol.io/specification/2026-07-28/changelog.md)
- Extensions include MCP Apps, Tasks, Skills over MCP and Events — [Extensions](https://modelcontextprotocol.io/extensions/overview.md)
- A memory extension proposal was closed on 20 November 2026 with advice to start from a working group — [Issue 3564](https://github.com/modelcontextprotocol/modelcontextprotocol/issues/3564)
- Open Memory Protocol: remember/recall/forget calls plus import and export with provenance, still working towards 1.0, with contributors across the memory and data industry — [OMP repo](https://github.com/The-AI-Disclosures-Project/Open-Memory-Protocol)
- Others: a W3C community group — [W3C](https://www.w3.org/community/ai-agent-memory-interop); an individual IETF draft — [IETF draft](https://www.ietf.org/archive/id/draft-vu-aimem-bundle-00.html); PAM — [PAM](https://github.com/portable-ai-memory/portable-ai-memory); MIF — [MIF](https://github.com/varun29ankuS/mif-spec)
- Packaging is further along. Agent Plugins bundles skills, MCP and hooks; 1.1.0 adds portable SessionStart, UserPromptSubmit, tool and Stop hooks — [Agent Plugins](https://agent-plugins.org), [spec](https://github.com/agentplugins/agent-plugins-spec)
- Its published client list shows hooks support for Cursor, GitHub Copilot, ChatGPT & Codex, Kiro and Antigravity, and skills plus MCP only for VS Code, Hermes and Grok Bot; Claude is not on it — [Client list source](https://github.com/agentplugins/agent-plugins-site/blob/main/lib/compatible-clients.ts)
- Agent Skills (SKILL.md) is the widest-supported format — [Agent Skills](https://agentskills.io)

### Inferences
- Without sampling, the memory server cannot borrow the host's model. Extraction needs its own LLM budget, which is the main cost lever.
- Support both the 2025-11-25 and 2026-07-28 MCP versions during the transition; hosts differ.
- Treat export as a product feature now (plain JSONL/Markdown with provenance) and map to OMP when it reaches 1.0.

### Gaps
- OMP adoption in shipped products was not verified.

## What does it cost in tokens, and how is it kept small?

### Takeaway
Tool definitions are a real but controllable cost: ship two to four tools and let hooks do the injection.

### Cited Findings
- Anthropic's example of five servers and 58 tools uses about 55,000 tokens before any work, or roughly 950 per tool on average — [Advanced tool use](https://www.anthropic.com/engineering/advanced-tool-use)
- Tool search typically cuts that by over 85%, loading three to five tools per request — [Tool search](https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool)
- Claude Code defers tools by default and Antigravity lazy-loads them — [Claude Code MCP](https://code.claude.com/docs/en/mcp), [Antigravity MCP](https://antigravity.google/docs/mcp/)
- The 2026-07-28 spec asks for a deterministic tool order so hosts can cache prompts — [MCP changelog](https://modelcontextprotocol.io/specification/2026-07-28/changelog.md)

### Inferences
- The 950 average is my division, and those are large third-party tools. Three terse memory tools should cost well under that each, but measure it.
- Budget: a 300 to 800 token profile at session start, then up to about 500 tokens per prompt, only when relevant and not already injected. Both fit every documented cap (10,000 characters in Claude Code, about 2,500 tokens in Codex). These budgets are my proposal, not sourced.
- Injecting beside the user prompt keeps the cached system prefix intact; rewriting an always-loaded rules file each turn does not.

### Gaps
- No measured token count for a memory server's own tools.

## Integration matrix and recommended minimal set of adapters

### Takeaway
Build one remote MCP server, one hook client with small per-host mappers, one skill, and two native plugins. That covers every named platform, with full automation on roughly half and honest partial coverage on the rest.

### Cited Findings
Sources for each row are in the sections above. Reliability is a judgement from documented behaviour; nothing was run.

| Platform | Capture route | Injection route | Capture reliability | Injection reliability |
|---|---|---|---|---|
| Claude Code (local) | Stop + UserPromptSubmit hooks; transcript for backfill | SessionStart + UserPromptSubmit | High | High |
| Claude Code (cloud) | Same, through repo or synced plugin; allow egress | Same | Medium-high | Medium-high |
| Cowork / unified Claude app | Plugin hooks | Plugin hooks + connector | Medium-high, untested | Medium-high, untested |
| Claude Duet | Plugin hooks (vendor report) | Hooks after first prompt + connector | Medium, untested | Medium, untested |
| claude.ai legacy chat | Model calls `remember`; manual export | Model calls `recall` | Low | Medium-low |
| Claude Agent SDK | Hooks or SessionStore | Hooks / system prompt | High | High |
| Claude API | Your loop | Your loop or memory tool | High | High |
| Claude Managed Agents | Webhook, then read events | Memory store, MCP | High | Medium-high |
| Codex local (CLI, IDE, desktop) | Stop + prompt hooks (after trust) | SessionStart + UserPromptSubmit | High | High |
| Codex / ChatGPT cloud tasks | Admin-set MCP hooks in limited enterprise cases | MCP, AGENTS.md | Low | Medium-low |
| ChatGPT chat | Model calls `remember` (user confirms); export; Enterprise Compliance API | Model calls `recall`; custom instructions | Low | Medium-low |
| OpenAI Agents SDK | Custom session or hooks | Input callback / instructions | High | High |
| Antigravity local | Native Stop hook + transcript | injectSteps | High | High |
| Gemini CLI (enterprise) | AfterAgent | SessionStart + BeforeAgent | High | High |
| Gemini app / Spark | Model calls tool (app is US-only) | Model calls tool | Low | Medium-low |
| Cursor / Grok Build desktop | beforeSubmitPrompt + afterAgentResponse | sessionStart or rules file, MCP | High | Medium |
| Cursor cloud agents | Project hooks only | MCP, rules | Medium | Medium-low |
| Grok Build terminal | Stop + prompt hooks | After first tool call, MCP | High | Medium-low |
| Grok chat | Model calls tool | Model calls tool | Low | Medium-low |
| Grok Bot | Model calls tool + nightly save; Enterprise inference hooks | MCP + skill | Low (Enterprise high) | Medium-low |
| Meta Muse | Model calls tool + nightly save | User-built connector | Low | Low |
| Muse Code | Stop / PostLLMCall hooks | SessionStart, prompt hooks | High | High |
| Manus | Poll task API with user key | MCP, skill, project instructions | High (delayed) | Medium |
| Microsoft 365 Copilot | Graph export / notifications (admin) | MCP in agent or Cowork plugin | High with admin | Medium-low |
| GitHub Copilot | Hooks | sessionStart, MCP, instructions | High | Medium |
| OpenClaw | `agent_end` | `before_prompt_build` | High | High |
| Hermes | Memory provider | Memory provider | High | High |

### Inferences
**Recommended adapters, in build order**
1. **Remote MCP server.** Streamable HTTP, public HTTPS, OAuth 2.1 with DCR and CIMD, plus static token for hosts that need it. Three tools: `recall` (marked read-only), `remember`, `forget`. Instructions whose first 512 characters stand alone. Reaches every platform.
2. **One hook client.** A single small binary or script: read stdin, map to one `Turn` record, post it, print context. Events: SessionStart, UserPromptSubmit, Stop, PreCompact. Hard timeout of 2 to 3 seconds, fail open, local retry queue. Per-host mappers for Claude, Codex, Antigravity, Cursor/Grok, Copilot, Gemini CLI and Muse Code. Ship several manifests from one repo.
3. **One skill plus a short instruction snippet and a paste-in setup prompt**, for hosts without hooks.
4. **Native plugins for OpenClaw and Hermes.**
5. **REST and a thin SDK**: `ingest(turns)` and `context(query)`, for own-loop agents.
6. **Importers and pollers**: ChatGPT and Claude export files, Manus task polling, then Graph and Compliance API for enterprise self-hosters.

For v1, do 1 to 3 on Claude Code, Codex, Antigravity and Claude Duet, plus MCP-only on ChatGPT, Grok Bot, Manus and Muse.

**Rules the core must follow**
- Key each turn on (user, platform, session, turn) and make ingest idempotent. Grok products run Claude hooks too, and import can overlap live capture.
- Never capture the memory tools' own output or injected context, or memories will feed on themselves.
- Store source platform and time on every memory, scrub secrets on the client, and give per-platform off switches.
- Treat recalled memory as data, not instructions. One poisoned platform would otherwise reach all the others.
- Self-hosted servers on a private network cannot be reached by cloud chat apps without a public endpoint or the vendor's tunnel.

### Gaps
**Test before committing to the design**
- Do plugin hooks fire in the unified Claude app and Duet on web and mobile, and can they reach your host?
- How often do ChatGPT, Gemini, Grok Bot and Muse actually call `recall` and `remember`?
- Will Anthropic and OpenAI accept a listed plugin that stores conversation content? Ask both in writing.
- Can ChatGPT Plus/Pro users add a write-capable custom MCP server?
