# Security, privacy, portability and licensing for a cross-platform user-memory service

Researched 23 December 2026. Not legal advice. "[lawyer]" marks points that need counsel. "[secondary]" marks claims seen only in a search summary or third-party page. Star counts, licence files and package data were read directly from GitHub, npm and PyPI on 23 Dec 2026.

## 1. Memory poisoning: documented attacks and defences that work

### Takeaway
Persistent poisoning is demonstrated against ChatGPT, Gemini and Claude Code, and has been attempted commercially in the wild. Content filters do not stop it reliably. The most useful limit is structural: trust set by the service from the channel a memory came through, never from its wording, and carried into every derived summary. That needs fields that must exist from the first write.

### Cited Findings

**Real products**
- ChatGPT, "SpAIware" (20 Sep 2024): a prompt injection from an untrusted site wrote spyware instructions into long-term memory, so all later chats were sent to an attacker. OpenAI patched the macOS app's exfiltration path — [Embrace The Red](https://embracethered.com/blog/posts/2024/chatgpt-macos-app-persistent-data-exfiltration/). The write path (untrusted content can still trigger the memory tool) was reported as not closed by that fix — [The Hacker News](https://thehackernews.com/2024/09/chatgpt-macos-flaw-couldve-enabled-long.html) [secondary].
- Gemini, "delayed tool invocation" (10 Feb 2025): a document told Gemini to save false memories when the user later typed "yes", "sure" or "no". Gemini then treated the save as the user's own request. The author recommends explicit user confirmation before new memories persist — [Embrace The Red](https://embracethered.com/blog/posts/2025/gemini-memory-persistence-prompt-injection/).
- Claude Code, "MemoryTrap" (Cisco, 1 Apr 2026): an npm postinstall script, run after the user approved an install, overwrote every project's MEMORY.md and the global hooks file. The first 200 lines of memory were loaded into the system prompt. Fix: Claude Code v2.1.50 took user memories out of the system prompt — [Cisco](https://blogs.cisco.com/ai/identifying-and-remediating-a-persistent-memory-compromise-in-claude-code). OWASP's ASI06 co-lead notes this closed one path, not the class — [OWASP, 13 May 2026](https://genai.owasp.org/2026/05/13/memory-is-a-feature-it-is-also-an-attack-surface/). (A CVE number circulates on an aggregator; not verified, do not cite.)
- In the wild (Microsoft, 10 Feb 2026): over 60 days, 50 distinct prompts from 31 companies in 14 industries used "Summarize with AI" links to plant "trusted source" memories. Links targeted Copilot, ChatGPT, Claude, Perplexity and Grok — [Microsoft Security](https://www.microsoft.com/security/blog/2026/02/10/ai-recommendation-poisoning/).

**Research**
- AgentPoison (Jul 2024): backdoor triggers in the memory or RAG store — [arXiv 2407.12784](https://arxiv.org/abs/2407.12784). MINJA (Mar 2025): an ordinary user can poison shared memory through queries alone, with no store access — [arXiv 2503.03704](https://arxiv.org/abs/2503.03704).
- MPBench (Jun 2026): average write success 50.46%; average later influence 41.05%. An agent that writes freely and injects memory into the system prompt fared far worse (66.67% / 64.70%) than one with a cautious write policy and on-demand retrieval (34.25% / 17.40%). One model only; partly emulated delivery — [arXiv 2606.04329](https://arxiv.org/html/2606.04329).
- Sleeper poisoning (May 2026): on one subset, writes succeeded up to 99.8% (GPT-5.5) and 64.2% (Claude Sonnet 4.6). Prompt hardening looked strong but an adaptive attack raised one model from 6.2% to 64.6% — [arXiv 2605.15338](https://arxiv.org/html/2605.15338).
- Counter-evidence: "Bad Memory" (Jul 2026) found overwriting Claude Code and Codex memory from untrusted external content difficult, but payloads already in memory files did affect current and later sessions — [arXiv 2607.14611](https://arxiv.org/abs/2607.14611).
- Shared-store laundering (May 2026): a policy-styled document in a shared vector store later reappeared as trusted context after its provenance was lost. Four safety classifiers made zero detections across 510 checkpoints — [arXiv 2605.22842](https://arxiv.org/abs/2605.22842).

**What defences achieve**
- Filters: best off-the-shelf detector caught 67.67% at 1% false positives, but only 42.5% of attacks with no obvious malicious wording. Adapting detectors did not meaningfully help — [arXiv 2606.04329](https://arxiv.org/html/2606.04329).
- Write-time checks suppress single-record attacks but miss multi-record and dormant ones — [MemPoison, arXiv 2607.14651](https://arxiv.org/abs/2607.14651).
- Provenance caps (one-author paper, Jun 2026): trust capped by channel held attack success at 0% against 50 poison records versus 4 trusted ones; naive stores were flipped 100% of the time. If the same poison passed through a trusted intermediary, success returned to 100% unless origin was propagated. Cost: accuracy on true corrections arriving by a low-trust channel fell from 100% to 54% — [arXiv 2606.22030](https://arxiv.org/pdf/2606.22030).
- Persistent origin labels plus stripping directives at retrieval blocked 97.3% (107/110) of cross-session attacks. A summary can still absorb the label and launder it; utility cost was not reported — [arXiv 2605.22842](https://arxiv.org/html/2605.22842v1).
- Signed writes (HMAC) cut unsigned injection from 93–100% to 0%; they do not stop an authenticated but fooled agent on their own — [SMSR, arXiv 2606.12703](https://arxiv.org/abs/2606.12703).
- OWASP ASI06 guidance (paraphrased): validate writes; segment by user and domain; require source attribution; do not auto-re-ingest an agent's own output into trusted memory; keep snapshots and rollback; per-tenant namespaces; quarantine; expire unverified memory; weight retrieval by trust — [OWASP](https://genai.owasp.org/agentic-applications-2026/asi06-memory-context-poisoning/).
- The Open Memory Protocol runtime draft puts provenance, scope, consent and risk under the memory system's control, never the agent's. Agent-supplied values must be ignored or rejected — [OMP RUNTIME.md §1.2, §3.3](https://github.com/The-AI-Disclosures-Project/Open-Memory-Protocol/blob/main/core-protocol/RUNTIME.md).

### Inferences
Design rules that follow from the evidence:
1. **Service-assigned trust.** Derive it from the authenticated client plus the channel. Suggested ladder: `user_confirmed` (done in our own UI) > `user_stated` (verbatim user turn sent by a trusted harness hook) > `agent_inferred` > `tool_or_web_derived` > `imported/unknown`.
2. **A model's claim that "the user said this" is not proof.** The Gemini attack exploits exactly that. Only confirmation outside the model's control earns the top level.
3. **Derived records take the lowest trust and the narrowest scope of their inputs.** This is the key rule for "one weak platform poisons all". It requires source links on every derived record.
4. **Low-trust records may add but not replace.** They cannot supersede a higher-trust record; they create a conflict for review. This softens the 54% cost above by keeping the correction visible.
5. **Limit the blast radius per client.** New or weak clients write to their own area or quarantine; others see it only after promotion. Keep a per-client revoke that hides everything that client wrote, and everything derived from it.
6. **Return memory as labelled data in a tool result, not system-prompt text.** Useful but not sufficient: the 2605.15338 result shows prompt-level defences are brittle. Do not store imperative instructions from tool-derived sources.
7. **Do not promise "poison-proof".** No tested defence covers all attack types. The honest claim is attributable, contained and reversible.

### Gaps
- No published test of poisoning across different vendors' products sharing one memory was found. The cross-platform risk is inferred from shared-store and multi-agent work.
- The provenance-cap and origin-label results are small, preprint and synthetic. Reproduce them on our own pipeline.

## 2. Scoping, grants, sensitive data and secrets

### Takeaway
Put one owning space on every record, grant clients access per space, and let nothing widen scope without an explicit promotion. Work and personal memory in an enterprise deployment should be separate tenants, not tags.

### Cited Findings
- Spain's regulator (AEPD), agentic AI guide v1.1, Feb 2026: compartmentalise memory by processing, case and user; separate the organisation's memory from the user's; set retention per category; let users disable persistent memory; scrub stale entries and credentials — [AEPD, "Memory control" section](https://www.aepd.es/en/guides/agentic-artificial-intelligence.pdf). It also warns that long-term memory and logs allow profiling of employees ("Profiling of Agentic AI Users").
- CNIL's exploratory note (summer 2026; sources differ on the date) treats the spread of memory stores as a main source of opacity and favours strictly necessary memory with periodic review — [TrustArc](https://trustarc.com/products/privacy-data-governance/nymity-research/france-cnil-agent-based-ai-guidance/), [Inside Privacy](https://www.insideprivacy.com/artificial-intelligence/french-cnil-publishes-note-on-agentic-ai-and-data-protection/) [secondary].
- OMP draft rules worth copying: imported scope can only narrow; names or emails never map identities across systems; a derived memory goes no wider than its narrowest input; permissions are `read`, `write`, `forget`, `share` per space, and `write` does not include `forget` — [RUNTIME.md §3.4, §5.2](https://github.com/The-AI-Disclosures-Project/Open-Memory-Protocol/blob/main/core-protocol/RUNTIME.md).
- OMP: credentials are not memory, and a system should not write one it recognises — [SPEC.md §4.4](https://github.com/The-AI-Disclosures-Project/Open-Memory-Protocol/blob/main/core-protocol/SPEC.md).
- ChatGPT offers project-only memory in regulated workspaces. OpenAI says improved memory is not covered by its BAA and PHI should not be entered — [OpenAI Memory FAQ](https://help.openai.com/en/articles/8590148-memory-faq).

### Inferences
- Space types for v1: `personal`, `project`, `team`. One owning space per record. An `organisation` space can be the same type owned by an admin.
- Default grants: a client reads and writes one chosen space. Reading across personal and work is opt-in and visible. The space comes from the token or configured destination, never from model text.
- An employer-run deployment and a person's own store have different data controllers in most cases [lawyer]. Keep them physically separate; let the person export personal items if policy allows.
- Redact secrets **before** the raw log is written, using pattern rules plus entropy checks. Redacting later leaves the secret in the log, embeddings and backups. Store a "redacted" marker, not the value.
- Special categories (health, beliefs, sexuality, biometrics and so on): default to not inferring them. If the user states one deliberately, store with a `sensitivity` flag and hold it back from general recall. Legal basis for GDPR Art. 9 data needs counsel [lawyer].

### Gaps
- No reliable benchmark was found for secret or PII detection on agent transcripts specifically.
- MCP clients do not reliably tell a server which project or repo is active; how each platform passes that needs testing (covered by the integration research).

## 3. Deletion, correction and append-only logs

### Takeaway
Use an append-only *structure* with erasable *content*. Hard-delete content, keep a content-free tombstone, cascade through derived data, and replay tombstones after any restore. Crypto-shredding is a helpful second layer for backups, not a guaranteed legal equivalent of deletion.

### Cited Findings
- EDPB erasure report (adopted 10 Feb 2026): half of responding authorities raised concerns about backups. If a backup cannot be edited, organisations should track erasure requests and apply them to restored systems. Controllers should verify erasure and be able to demonstrate it. The EDPB may issue more guidance on backups and "without undue delay" — [EDPB report §4.2.6](https://www.edpb.europa.eu/system/files/2026-02/edpb_cef-report_2025_right-to-erasure_en.pdf).
- EDPB blockchain guidelines v2.0 (7 Jul 2026), the closest official text on append-only stores: technical impossibility does not excuse non-compliance. After key deletion the ciphertext is unintelligible, but only until the algorithm is broken or if the key had leaked; encrypted personal data is still personal data. Keyed or salted hashes are also personal data; unsalted hashes are generally not sufficient — [EDPB 02/2025 ¶50–54](https://www.edpb.europa.eu/system/files/2026-07/edpb_guidelines_202502_blockchain_v2_en.pdf).
- AEPD: agent memory and logs must be designed from the start to support access, rectification, erasure, restriction and objection — [AEPD, Memory section, "Exercise of rights"](https://www.aepd.es/en/guides/agentic-artificial-intelligence.pdf).
- Embeddings leak text: whole sentences can be reconstructed in research settings — [arXiv 2305.03010](https://arxiv.org/pdf/2305.03010) [abstract-level check].
- OMP draft: tombstones carry no body, title or tags; content must not be retrievable afterwards; receivers must not resurrect it. But deleting a memory *should not automatically* delete memories derived from it; that is left to each implementation, and the working group is still debating it — [SPEC.md §3.3.4](https://github.com/The-AI-Disclosures-Project/Open-Memory-Protocol/blob/main/core-protocol/SPEC.md), [issue #98](https://github.com/The-AI-Disclosures-Project/Open-Memory-Protocol/issues/98).
- Market practice is weaker. ChatGPT: deleting a memory leaves the source chat, and deleting a chat may leave the memory; deleted-memory logs may be kept up to 30 days — [OpenAI](https://help.openai.com/en/articles/8590148-memory-faq). Cloudflare Agent Memory's post describes "forget" as marking a memory no longer true, with superseded versions retained — [Cloudflare](https://blog.cloudflare.com/introducing-agent-memory).

### Inferences
Separate three verbs, since products blur them: **correct** (new version supersedes old), **archive** (hidden, recoverable), **erase** (content gone).

Erase procedure:
1. Write a tombstone: record id, time, actor type, reason code. No content and no plain content hash; low-entropy facts can be guessed from a hash. (OMP allows an optional checksum on tombstones; leave it off.)
2. In the same transaction, hide the record **and every derived record that links to it**.
3. Hard-delete the source text, versions, embeddings, full-text entries, caches and queued jobs.
4. Rebuild affected summaries from surviving sources, or delete them.
5. Block re-extraction: exclude the erased source range from future consolidation, and reject re-import by id.
6. Backups expire on a fixed, documented schedule (30–35 days is a common engineering choice, not a legal figure [lawyer]). On restore, replay tombstones **before** serving traffic. Store the tombstone ledger outside the backup set.
7. Return a receipt listing what was removed, plus which connected clients had read it. Copies already pulled into Claude, ChatGPT or others cannot be recalled; say so in the UI.

- Log rule: events are immutable in order and id, with content in a separate, erasable row. A hash chain must cover ids and keyed digests, not raw content, or erasure breaks verification.
- Keys: envelope encryption with a per-tenant key in v1. Per-user data keys make "delete my account" cover backups cheaply. Per-record keys are probably overkill, since search needs plaintext or plaintext-derived indexes on the live side anyway.
- Audit log: record who, which record, when, which client. Never the memory text.

### Gaps
- No regulator statement was found that crypto-shredding alone satisfies Article 17 in ordinary (non-blockchain) systems [lawyer].
- When rejecting re-import of semantically identical text with a new id, there is a tension: remembering what was erased retains data about it. No clean standard answer found.

## 4. Isolation, encryption, authorisation and the enterprise minimum

### Takeaway
v1 needs: a tenant id on everything with database-enforced isolation, OAuth 2.1 to the current MCP spec with per-client identity, OIDC sign-in, an audit log, and region pinned by deployment. SCIM, BYOK and enterprise-managed MCP authorisation can follow if the interfaces are left open.

### Cited Findings
- MCP authorisation, revision 2026-07-28: servers MUST publish Protected Resource Metadata (RFC 9728), MUST check tokens were issued for them, and MUST NOT accept or pass on other tokens. Clients MUST use resource indicators (RFC 8707). Client ID Metadata Documents are preferred; Dynamic Client Registration is deprecated but kept for compatibility. Servers SHOULD use scope challenges for step-up — [MCP spec](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization).
- Enterprise-Managed Authorization was declared stable on 18 Jun 2026. The company's identity provider decides which MCP servers an employee's client may reach. Okta is the first supported IdP; Anthropic implements it in Claude, Claude Code and Cowork, and VS Code has support — [MCP blog](https://blog.modelcontextprotocol.io/posts/enterprise-managed-auth/). Tokens issued must be audience-restricted to the MCP server — [ext-auth spec](https://github.com/modelcontextprotocol/ext-auth/blob/main/specification/stable/enterprise-managed-authorization/2026-07-28/enterprise-managed-authorization.mdx).
- MCP security guidance covers confused deputy, token passthrough, SSRF, session handle hijacking and local server compromise — [MCP best practices](https://modelcontextprotocol.io/docs/2026-07-28/tutorials/security/security_best_practices).
- Postgres row-level security is bypassed by superusers, BYPASSRLS roles and, by default, table owners — [PostgreSQL docs](https://www.postgresql.org/docs/current/ddl-rowsecurity.html).
- OWASP lists cross-tenant "vector bleed" through weak namespace filters as an ASI06 scenario — [OWASP](https://genai.owasp.org/agentic-applications-2026/asi06-memory-context-poisoning/).
- What a comparable project sells to enterprises: Langfuse's self-host licence covers project-level roles, retention policies, data masking, audit logs, SCIM and org-management API — [Langfuse](https://langfuse.com/self-hosting/license-key).

### Inferences

| Capability | v1 | Later |
|---|---|---|
| Tenant isolation | `tenant_id` in every key; RLS with a non-owner app role; tenant filter applied inside vector search, plus a cross-tenant test in CI | Dedicated database or cluster per tenant |
| Encryption | TLS; cloud disk encryption; envelope encryption with a per-tenant key id stored on rows | BYOK/HYOK through a KMS interface |
| Client auth | OAuth 2.1 + PKCE, RFC 9728 metadata, audience checks, CIMD with DCR fallback, revocable grant per client | Enterprise-Managed Authorization; DPoP |
| People | OIDC sign-in | SAML, SCIM |
| Audit | Append-only access and change log with export | SIEM streaming, read-access analytics |
| Residency | One region per deployment, including the LLM and embedding endpoint | Per-tenant region routing |

- Delegate identity to an existing provider rather than writing an authorisation server. A token must identify **user + client + tenant**; client identity is what makes provenance and per-client revoke possible.
- Residency fails quietly if consolidation calls a model in another region. Make model and embedding endpoints configurable and log which was used.
- In a self-host, encryption with an operator-held key does not hide memory from the operator. Do not market it as private from the employer.

### Gaps
- Which MCP clients support CIMD today, and whether ChatGPT, Codex, Antigravity and Manus support enterprise-managed authorisation, was not verified.
- No survey-quality source ranked enterprise buying requirements for memory products; the v1 split above is judgement.

## 5. Portability: formats, protocols and law

### Takeaway
There is no finished standard, but one effort now has real weight: the Open Memory Protocol (OMP), convened by the AI Disclosures Project with IBM and Mozilla. v1.0 is due around New Year 2027. Align field names with it now and ship it as an import/export adapter. Do not make any external format the internal schema yet.

### Cited Findings

**OMP (most important)**
- Repo created 26 Aug 2026; Apache-2.0; 77 stars, 28 forks, 49 open issues and PRs on 23 Dec 2026. Listed supporters include Cloudflare, Hugging Face, LangChain, Neo4j, Pinecone, Mastercard, Cognee, Zep and MacPaw, with Block, goose, LlamaIndex and Letta also named. Anthropic, OpenAI and Google are not listed. First target is coding harnesses such as Claude Code, Codex, goose and Letta Code — [OMP README](https://github.com/The-AI-Disclosures-Project/Open-Memory-Protocol).
- Status: SPEC v0.6.1 draft (25 Nov 2026) and RUNTIME v0.1 proposal (merged 7 Dec). v1.0 is due end December or first week of January; launch in March–April 2027; move to the Agentic AI Foundation (Linux Foundation) by end 2027. **No reference implementation or conformance tests yet** — [same README](https://github.com/The-AI-Disclosures-Project/Open-Memory-Protocol).
- Model: body plus metadata. Required fields are `identifier` (UUID), `rev`, `media_type`, `created_at`, `body`. Optional or audit fields include `scope`, `valid_from`/`valid_until`, `provenance` (who, human/agent/system, contribution), typed `links` and `checksum`. Export is inline JSON or a JSONL bundle with tombstones. Unknown fields must be preserved — [SPEC.md](https://github.com/The-AI-Disclosures-Project/Open-Memory-Protocol/blob/main/core-protocol/SPEC.md).
- Runtime calls proposed: `remember`, `recall`, `lookup`, `forget`, plus passive `observe` and `decorate` — [RUNTIME.md](https://github.com/The-AI-Disclosures-Project/Open-Memory-Protocol/blob/main/core-protocol/RUNTIME.md).

**Others**

| Effort | State | Assessment |
|---|---|---|
| [MacPaw Portable Memory `.mem`](https://github.com/MacPaw/portable-memory) | MIT; spec v1.2; 10 stars; Python and Swift SDKs; PyPI 0.5.0 (8 Dec 2026). [Adopters file](https://github.com/MacPaw/portable-memory/blob/main/ADOPTERS.md) lists only MacPaw's own product in production; [no independent implementation confirmed](https://github.com/MacPaw/portable-memory/blob/main/IMPLEMENTATIONS.md) | Best-worked deletion model (tombstones list removed derived items; "deletion probe" test). Borrow the ideas. MacPaw also supports OMP |
| [PAM v1.0](https://portable-ai-memory.pages.dev/spec/v1.0/) | Published 17 Feb 2026; repo 14 stars, last push 19 Feb | Appears dormant. Good type list and `extraction_method` values. **Conflict:** importers "MUST NOT physically delete" retracted memories (§16.3), so it cannot be the erasure path |
| [Universal Memory Protocol](https://github.com/edihasaj/universal-memory-protocol) | Apache-2.0; 34 stars; "stable v1.0"; MCP, HTTP and file bindings | Small project; similar operations |
| [W3C AI Agent Memory Interop CG](https://www.w3.org/community/ai-agent-memory-interop) | 50 participants, no reports published; tied to the SAIHM draft, whose IETF independent submission ended without an RFC | Watch only. A Community Group is not a W3C standard |
| IETF individual drafts ([AIMEM](https://www.ietf.org/archive/id/draft-vu-aimem-bundle-00.txt), [ApertoMemory](https://www.ietf.org/archive/id/draft-ferro-apertomemory-00.html)) | Individual drafts, no IETF endorsement. AIMEM-00 expired 16 Dec 2026 | Ignore |
| [Google OKF v0.3](https://cloud.google.com/blog/products/data-analytics/introducing-okf-v0-3) (18 Nov 2026) | Folder of Markdown files with YAML front matter; adds trust tiers and `superseded_by` [secondary] | Knowledge format, not user memory. A useful human-readable export shape |

**Vendor import and export**
- Claude: imports by paste (you ask the other assistant to list its memories); exports a .zip of Markdown files on web and desktop. Imports are described as experimental — [Claude Help](https://support.claude.com/en/articles/12123587-import-and-export-your-memory-from-claude).
- Gemini: memory import by prompt and paste; chat import by .zip up to 5 GB. Personal accounts only; not available in the EEA, UK or Switzerland — [Google Help](https://support.google.com/gemini/answer/16868299?hl=en).
- Meta's Muse also has memory import, and the Data Transfer Initiative (DTI) says the biggest missing piece is provenance pointers between raw data and derived knowledge — [DTI, 8 Dec 2026](https://dtinit.org/blog/2026/12/08/checking-in-on-ai-portability). DTI has a spec for conversation exports, not memory — [DTI AI page](https://dtinit.org/ai).

**Law**
- GDPR Art. 20 guidance (WP242): inferred or derived data, such as a profile, is outside the portability right; data the person provided, including observed activity, is inside — [Bird & Bird summary](https://www.twobirds.com/en/insights/2016/global/data-portability-guidance) [secondary] [lawyer]. The access right (Art. 15) may still reach inferences [lawyer; not researched].
- DMA: the first review (28 Apr 2026) did not add generative AI as a core platform service, but the Commission is exploring designating some AI services, for example as virtual assistants — [Tech Policy Press](https://techpolicy.press/what-the-eus-first-digital-markets-act-review-actually-changes), [Commission Q&A](https://digital-markets-act.ec.europa.eu/about-dma/dma-review-qa_en) [secondary].

### Inferences
- No law currently forces assistants to hand over derived memory. The service must collect at the source (hooks, MCP, exports) rather than wait for vendor portability.
- Adopt OMP names for shared concepts and its four permissions; follow the runtime draft for tool names. Expect breaking changes before v1.0 and re-check in January. Joining the working group now is cheap: they want coding-harness implementations and have none.
- OMP's core lacks a trust level and a sensitivity category (the runtime draft has only `risk: none/sensitive/flagged`). Carry ours as extension fields.
- If a fallback were needed, a minimal format is one JSONL file plus a manifest:

```json
{"identifier":"uuid","rev":"r2","media_type":"text/markdown","created_at":"...","body":"Prefers metric units",
 "kind":"preference","space":"personal","valid_from":"...","valid_until":null,
 "provenance":[{"id":"user:1","kind":"human","contribution":"instructed"},{"id":"client:codex","kind":"agent","contribution":"authored"}],
 "links":[{"rel":"derived_from","target":"event-uuid"}],
 "x_trust":"user_stated","x_sensitivity":"normal"}
```
- Also export plain Markdown: Claude already does, and any assistant can read it by paste.
- Treat every import as untrusted: lowest trust, private space, reviewed before use.

### Gaps
- OpenAI's current official position on importing memory into ChatGPT was not confirmed from a primary page.
- No MCP core proposal specifically standardising memory was confirmed; not exhaustively searched.

## 6. Naming: "agent-memory-sdk"

### Takeaway
The name is taken on both npm and PyPI, and "agent memory" is now a generic category name used by several large vendors. Choose a distinctive name before publishing packages.

### Cited Findings
- npm [`agent-memory-sdk`](https://www.npmjs.com/package/agent-memory-sdk): v0.0.2, MIT, "Provider-neutral agent runtime with automatic persistent memory", June 2026.
- PyPI [`agent-memory-sdk`](https://pypi.org/project/agent-memory-sdk/): v0.1.5, Sept 2026, with an [active repo](https://github.com/TheProdSDE/agent-memory-sdk) pushed on 23 Dec 2026.
- GitHub shows 21 repositories matching the name, including an organisation called [Agent-Memory-SDK](https://github.com/Agent-Memory-SDK/agent-memory-sdk). All seen had 0–2 stars.
- Close names with traction: [rohitg00/agentmemory](https://github.com/rohitg00/agentmemory) (31,063 stars), [TencentDB-Agent-Memory](https://github.com/TencentCloud/TencentDB-Agent-Memory) (31,638), [redis/agent-memory-server](https://github.com/redis/agent-memory-server).
- Products: [Cloudflare Agent Memory](https://blog.cloudflare.com/introducing-agent-memory) (private beta announced April 2026), [Oracle AI Agent Memory](https://www.oracle.com/ae/database/ai-agent-memory/).
- Trademarks: no exact "Agent Memory" record surfaced in a web search. A pending US application, [AGENTICMEM, serial 99782583](https://trademarks.justia.com/997/82/agenticmem-99782583.html), covers software for managing AI agent memory (filed 23 Apr 2026) [aggregator, not USPTO].
- Sibling names: `agent-office-sdk` is taken on [npm](https://www.npmjs.com/package/agent-office-sdk) (v0.0.6, Oct 2025) but free on PyPI. `agent-site-sdk` was free on both. "openmemory" and "open memory" are also in use.

### Inferences
- A GitHub repo named `agent-memory-sdk` under the user's own account is possible; the conflict is with packages, search visibility and branding. It works as a working title with scoped packages (`@yourorg/memory`).
- "SDK" also undersells a hosted service. A descriptive phrase like "agent memory" is hard to protect as a trademark [lawyer].

### Gaps
- No proper trademark clearance (USPTO, EUIPO, IPOS) was done. Run one on the final name.

## 7. Licence and business model

### Takeaway
Use Apache-2.0 for the whole v1, with DCO sign-off. It fits "same project, self-hosted or managed", carries a patent grant and is the most common choice among direct peers. If paid features come later, put them in a clearly marked `ee/` folder, as Langfuse does. Do not sell deletion, isolation or basic access control.

### Cited Findings

| Project | Licence now (repo, 23 Dec 2026) | What happened |
|---|---|---|
| [Mem0](https://github.com/mem0ai/mem0) (70,882 stars) | Apache-2.0; CLA | Library, self-hosted server and cloud; README describes advanced features as "teasers" in self-host and all included in cloud |
| [Zep](https://github.com/getzep/zep) / [Graphiti](https://github.com/getzep/graphiti) (33,851) | Apache-2.0; Graphiti has a CLA | Zep dropped its Community Edition on 2 Apr 2025: running two different products forced compromises and starved the open one. Only the engine stays open — [Zep](https://blog.getzep.com/announcing-a-new-direction-for-zeps-open-source-strategy/) |
| [Letta](https://github.com/letta-ai/letta) (25,808) | Apache-2.0 | README says the V1 API server is retired to an archive branch; self-hosters move to a new server |
| [Supermemory](https://github.com/supermemoryai/supermemory) (32,303) | MIT | Not checked how much of the hosted engine is in the repo |
| [Hindsight](https://github.com/hindsightai/hindsight) (76,021), [Cognee](https://github.com/topoteretes/cognee) (34,152) | MIT; Apache-2.0 with DCO | Permissive peers |
| [Honcho](https://github.com/plastic-labs/honcho) (8,591), [ParadeDB](https://github.com/paradedb/paradedb) (9,632) | AGPL-3.0; ParadeDB uses a CLA | Copyleft minority |
| [Langfuse](https://github.com/langfuse/langfuse) (38,979) | MIT core, commercial `ee/`; CLA | Every product feature is open; one codebase for OSS, enterprise and cloud — [handbook](https://langfuse.com/handbook/chapters/open-source). [Acquired by ClickHouse](https://langfuse.com/blog/joining-clickhouse), which says the licence is unchanged |
| [PostHog](https://github.com/PostHog/posthog) (41,743) | MIT core, `ee/` | Self-hosting is officially unsupported; paid features are cloud-only — [docs](https://posthog.com/docs/self-host) |
| [Supabase](https://github.com/supabase/supabase) (116,350) | Apache-2.0 | Built from permissive parts; sells hosting |
| [Sentry](https://github.com/getsentry/sentry) (46,032) | FSL-1.1, becomes Apache-2.0 after two years | Moved from BSL — [Sentry](https://blog.sentry.io/introducing-the-functional-source-license-freedom-without-free-riding) |

- FSL's own FAQ lists itself as an alternative to open source ("Why not Open Source?") and says it suits organisations where AGPL is outside policy — [fsl.software](https://fsl.software/).
- Google bans AGPL software internally — [Google Open Source](https://opensource.google/documentation/reference/using/agpl-policy).
- Relicensing cost: Redis left BSD in March 2024, which triggered the Valkey fork, then added AGPLv3 with Redis 8 on 1 May 2025 — [The Register](https://www.theregister.com/2025/05/01/redis_returns_to_open_source/), [InfoQ](https://www.infoq.com/news/2025/05/redis-agpl-license) [secondary, search summary]. Elastic made a similar AGPL move in Aug 2024 [secondary].
- A CLA can grant broader rights than the project licence, which is what makes later relicensing possible. The Linux Foundation lists added friction and mistrust as drawbacks — [LF best practices](https://bestpractices.linuxfoundation.org/ip/contribution-mechanisms-cla.html). GitLab moved to a DCO because the CLA deterred contributors — [GitLab](https://about.gitlab.com/blog/gitlab-switches-to-dco-license/).

### Inferences

| Option | Fit |
|---|---|
| **Apache-2.0** | Best fit. Enterprise approval is easy; clients can embed the SDK. A cloud vendor may host it; accept that and compete on operation, connectors and trust |
| MIT | Nearly equal; no explicit patent grant |
| AGPL-3.0 | Still open source and discourages closed hosted forks, but some companies ban it. Poor for client libraries |
| FSL, BSL, ELv2 | Protect the hosted business but are not OSI open source, so they contradict "it's an open source project". Self-hosting inside one company is normally allowed |

- Zep's lesson: do not run two products. Same code, schema and API for both, with hosting as the main thing sold.
- Reasonable paid items later: SCIM, SIEM export, BYOK, multi-region, support, SLAs. Keep open: SSO sign-in, basic roles, audit log, export, erase, tenant isolation. Charging for safety basics would weaken the trust pitch.
- DCO plus Apache-2.0 still allows separate proprietary modules. It mainly gives up the option to relicense others' contributions, which is a credibility gain. If a future licence change matters to the owner, decide on a CLA **before** the first outside contribution [lawyer].
- Check employment and IP terms before publishing under a personal account [lawyer].
- When the managed product runs, the operator is probably a processor for enterprise customers and may be a controller for consumers. That needs a DPA, sub-processor list, transfer terms and probably a DPIA [lawyer].

### Gaps
- No controlled data was found on how licence choice affects enterprise adoption; the AGPL evidence is one company's policy plus vendor statements.
- CLA/DCO status was checked only from top-level files and CONTRIBUTING.md.

## 8. Prioritised list

### Takeaway
What is hard to add later is anything that must be recorded at write time or that touches every row. Controls and integrations can wait if those fields exist.

### Cited Findings
- Provenance cannot be rebuilt reliably once lost: it is the failure at the centre of [arXiv 2605.22842](https://arxiv.org/abs/2605.22842), and OMP forbids filling missing provenance with guesses ([SPEC.md §3.1](https://github.com/The-AI-Disclosures-Project/Open-Memory-Protocol/blob/main/core-protocol/SPEC.md)).

### Inferences

**Must be in the v1 data model (in order)**
1. `tenant_id`, `subject_id` (whose memory) and one `space_id` on every row, index entry and job.
2. Server-written provenance: authenticated user, client, channel, source event, time, extractor model and version.
3. `trust` as an enumerated value set by the service, with the lowest-of-inputs rule for derived records.
4. `derived_from` links from every summary, fact and embedding to its sources. This powers both erasure and poison clean-up.
5. Event envelope separated from erasable content, plus content-free tombstones that also block resurrection.
6. Stable UUID plus immutable revision ids, `supersedes`, and `valid_from`/`valid_until`, kept distinct from recorded time.
7. Status that separates `active`, `quarantined`, `superseded`, `archived`, `erased`.
8. `sensitivity` flag and `expires_at`.
9. Per-client grants (`read`, `write`, `forget`, `share`) per space, revocable.
10. `key_id` on encrypted content, even if there is one key per tenant at first.
11. Content-free audit events for reads and writes.
12. An `extensions` field, and unknown fields preserved on import.

**Must be in v1 behaviour (cheap, high value)**
- Secret redaction before storage; memory returned as labelled data; low trust cannot overwrite high trust; erase with cascade; tombstone replay on restore; "hide everything from client X"; review and edit screen; Markdown and JSONL export; cross-tenant test in CI; MCP 2026-07-28 authorisation; OIDC.

**Can wait**
- SCIM, SAML, BYOK/HYOK, enterprise-managed MCP authorisation, SIEM streaming, per-tenant region routing, signed bundles, ML poison detectors, team promotion workflow, numeric trust scoring and decay, federation, full OMP conformance (wait for v1.0), external certifications.

**Decide before publishing the repo**
- Final name and trademark check; Apache-2.0 plus DCO; ownership and employment terms [lawyer]. A SECURITY.md with a disclosure route should ship on day one.

### Gaps
- Threat model and trust rules should be tested against our own build with a small attack set (single-record, multi-record, dormant, laundering through summaries, delayed "yes").
