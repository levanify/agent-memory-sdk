# Academic and benchmark evidence on long-term memory for LLM agents (2025 to December 2026)

Reading guide. Dates are first arXiv submission. Source labels used throughout:

- **[independent]**: no memory product being sold or promoted was found among the authors' systems.
- **[author-run]**: authors evaluate their own new method (normal in papers, but read as an upper bound).
- **[vendor]**: a company evaluates its own product or a benchmark it wrote.
- **[vendor-linked]**: some or all authors work for a memory or agent-infrastructure company, but the paper is a broader comparison. Treat as less than fully independent.

Most 2026 items are preprints that have not been peer reviewed. "LME" = LongMemEval, "KU" = knowledge update, "RAG" = retrieval over stored text with no LLM work at write time unless stated. Scores from different papers use different answer models, judges and prompts and must not be compared across bullets.

## Which benchmarks exist, what are their flaws and licences, and which should a cross-platform user memory use?

### Takeaway

Use BEAM (1M and 10M) as the main scale test, the cleaned LongMemEval as the comparability test, and a personalisation/harm test (PersonaMem-v2 plus MemSyco-Bench or PersistBench) as the third; keep LoCoMo secondary because of label errors, a small context and a non-commercial licence. No permissively licensed benchmark properly tests one user's memory across several assistant platforms, so a small in-house set is needed.

### Cited Findings

**LoCoMo**
- 10 long conversations with 1,540 commonly scored questions plus 446 adversarial ones that most evaluations skip; [paper, 2024-02](https://arxiv.org/abs/2402.17753), counts in the [independent audit](https://github.com/dial481/locomo-audit).
- Licence is CC BY-NC 4.0, i.e. non-commercial ([licence file](https://raw.githubusercontent.com/snap-research/locomo/main/LICENSE.txt)).
- A whole conversation is only about 23.6k tokens, so it fits in any modern context ([2609.34227, 2026-09-28](https://arxiv.org/abs/2609.34227)).
- [independent] The audit found 99 of 1,540 gold answers wrong (6.4%), giving a ceiling of about 93.6%; the common LLM judge accepted 62.81% of deliberately vague but on-topic wrong answers; one system's published 92.32% was reproduced by a third party at 38.38% ([locomo-audit](https://github.com/dial481/locomo-audit)).
- [vendor, but releases all verdicts] Changing only the judge moved a score by up to 7.2 points and changing only the answer prompt by up to 9.3; with GPT-4.1-mini the vendor's system tied full context, 83.2 vs 83.1 ([2611.19199, 2026-11-14](https://arxiv.org/abs/2611.19199)).

**LongMemEval**
- 500 questions over information extraction, multi-session, temporal, knowledge update and abstention. S is about 115k tokens per question; M is 500 sessions, about 1.5M tokens ([2410.10813, ICLR 2025](https://arxiv.org/abs/2410.10813)).
- MIT licence for [code](https://github.com/xiaowu0162/LongMemEval) and the [cleaned dataset](https://huggingface.co/datasets/xiaowu0162/longmemeval-cleaned).
- S is near saturation: [issue tracker](https://github.com/xiaowu0162/LongMemEval/issues) submissions self-report 94 to 98.6% (unverified), and the same tracker has open reports of wrong gold answers and lenient temporal grading.
- The official KU grading accepts an answer that gives the old value alongside the new one, by design, so it cannot detect a system that fails to retire stale facts ([2612.15556](https://arxiv.org/abs/2612.15556)).

**LongMemEval-V2** (not user memory)
- 451 questions over web-agent trajectories, up to 115M tokens; Apache-2.0; tests environment experience such as workflows and gotchas. File store plus coding agent 72.5%, off-the-shelf Codex 69.3% at about 182 s per query, best RAG 48.5% ([2605.12493, 2026-05-12](https://arxiv.org/abs/2605.12493)) [author-run].

**BEAM**
- 100 conversations, 2,000 human-validated questions, at 128K, 500K, 1M and 10M tokens; covers ten abilities including contradiction, event ordering, abstention, instruction and preference following. Conversations are LLM-synthetic ([2510.27246, 2025-10-31, ICLR 2026](https://arxiv.org/abs/2510.27246)).
- Code MIT, data CC BY-SA 4.0 ([dataset](https://huggingface.co/datasets/Mohammadta/BEAM)).
- No model tested could hold the 10M setting; at 10M the authors' averages were about 0.10 to 0.13 for truncated context and 0.21 to 0.25 for simple RAG; their own memory+scratchpad design was better than RAG in some 10M cells and worse in one (Gemini 2 Flash 0.192 vs 0.216) ([2510.27246](https://arxiv.org/abs/2510.27246)).
- The released judge needed fixing (question missing from the judge prompt, abstention handling) ([2610.24671, 2026-10-17](https://arxiv.org/abs/2610.24671)).

**MemoryAgentBench**
- Tests accurate retrieval, test-time learning, long-range understanding and selective forgetting; MIT ([2507.05257, 2025-07, ICLR 2026](https://arxiv.org/abs/2507.05257)).
- [independent] With GPT-4o-mini, overall: BM25 41.5, long context 42.2, HippoRAG-v2 41.6, MemGPT 28.3, MIRIX 26.2, Zep 24.0, GraphRAG 23.4, Mem0 21.1, Cognee 20.6 ([same paper](https://arxiv.org/abs/2507.05257)).

**MemoryArena**
- Interdependent multi-session agent tasks; systems near the ceiling on LoCoMo do poorly. External memory or RAG "does not consistently outperform" full history, and RAG decays more slowly than consolidated memory where exact reuse matters ([2602.16313, 2026-02-18](https://arxiv.org/abs/2602.16313)) [independent].

**PersonaMem family**
- v1: 180+ histories, evolving preferences, frontier models around 50%; MIT ([2504.14225, 2025-04](https://arxiv.org/abs/2504.14225)).
- v2: 1,000 interactions, 20,000+ mostly implicit preferences; frontier 37 to 48%; CC BY 4.0. A trained 2k-token readable memory reached 55% with 16x fewer tokens [author-run] ([2512.06688, 2025-12](https://arxiv.org/abs/2512.06688)). A later paper found one question category's 509 development gold turns essentially absent from the 32k histories it ingested ([2612.25039](https://arxiv.org/abs/2612.25039)).
- v3: six connected surfaces (three social apps, chatbot, AI companion, calendar), so the closest match to cross-platform memory; includes when to hold back. Best score 53.7% (Claude Code with Opus 4.8), GPT-5.5 long context 53.4% at about 416k tokens per query, while text memory and Mem0 use about 3k to 5k tokens, stay competitive on broad preferences but lose exact details. Authors include Meta staff ([2608.21381, 2026](https://arxiv.org/abs/2608.21381)). Dataset is CC BY-NC 4.0 ([dataset](https://huggingface.co/datasets/bowen-upenn/PersonaMem-v3)).

**DolphinBench** [vendor: Mem0]
- 600 action tasks verified to pass with memory and fail without; must report cost and latency; Apache-2.0 ([2609.24971, 2026-09-21](https://arxiv.org/abs/2609.24971)).
- Hermes agent with GPT-5.6 Luna: built-in memory 65.67% at $61.48; Mem0 70.67% at $96.21; Hindsight 69.50% at $84.65; Honcho 68.50% at $142.85; Supermemory 59.17% at $345.64. Rankings change with harness and model: with Claude Code and Sonnet 5, Honcho led at 35.83% ([same paper](https://arxiv.org/abs/2609.24971)).

**MEMTRACK** (closest work-tool analogue)
- 47 interleaved Slack/Linear/Git timelines with conflicts. GPT-5 scored 0.601 without a memory tool, 0.610 with Mem0, 0.601 with Zep ([2510.01353, 2025-10](https://arxiv.org/abs/2510.01353)).

**Harm and forgetting tests**
- MemSyco-Bench: five tasks on when and how to use memory; MIT ([2607.01071](https://arxiv.org/abs/2607.01071)). PersistBench: 500 samples on leakage, sycophancy and beneficial use ([2602.01146, ICML 2026](https://arxiv.org/abs/2602.01146)). OP-Bench: 1,700 over-personalisation instances ([2601.13722](https://arxiv.org/abs/2601.13722)).
- Staleness: STALE, best model 55.2% on implicit conflicts ([2605.06527](https://arxiv.org/abs/2605.06527)); Memora penalises use of obsolete memory ([2604.20006](https://arxiv.org/abs/2604.20006)).
- Forgetting: no system honoured more than 1.5% of explicit forget requests end to end in Bemula ([2610.18052, 2026-10-13](https://arxiv.org/abs/2610.18052)).

### Inferences

Recommended set, in order:

| Role | Benchmark | Why | Licence | Handling |
|---|---|---|---|---|
| Scale and breadth | BEAM 1M and 10M | Does not fit in context at 10M; covers contradiction, abstention, preferences | Code MIT, data CC BY-SA 4.0 | Use a fixed judge; share-alike applies to redistributed derivatives |
| Comparability and regression | LongMemEval cleaned, S and M | Best known, permissive | MIT | Report retrieval recall; split KU into "current value" and "previous value" and fail stale answers; S alone proves little |
| Personalisation and harm | PersonaMem-v2, plus MemSyco-Bench | Implicit preferences, and whether memory hurts | CC BY 4.0; MIT | Always include a no-memory arm |
| Action and cost (optional) | DolphinBench | Measures whether an agent acts correctly, with dollars | Apache-2.0 | State that Mem0 wrote it |
| Secondary only | LoCoMo | Everyone reports it | CC BY-NC 4.0 | Needs legal check for commercial use; differences of a few points are noise |

The in-house set should cover what nothing public covers: the same user on several platforms, duplicated or replayed sessions, conflicting facts from two platforms, "what did I tell X", and forget requests that must propagate.

### Gaps

- PersonaMem-v3 fits the use case best but is non-commercial; whether internal evaluation by a company counts as commercial use needs legal advice.
- MemoryArena's Hugging Face dataset showed no licence tag, and OP-Bench and Bemula repositories showed no licence, when checked in December 2026. A `guangzhaohe/PersistBench` repository is tagged MIT on GitHub, but it was not confirmed as the official one.
- BEAM and LongMemEval histories are synthetic. No benchmark found uses consented real assistant logs from several platforms.

## How strong are the simple baselines (full context, BM25 or hybrid RAG over raw turns, files plus grep), and at what cost?

### Takeaway

Retrieval over raw turns matches or beats most LLM-built memory systems in several independent controlled comparisons, with zero LLM calls at write time. The main exceptions are very tight context budgets, weak answer models, abstention, and evidence spread far apart.

### Cited Findings

**Controlled comparisons**
- [independent] Six memory systems versus raw-turn RAG with the same reader, on LME-S / BEAM-100K: raw RAG 78.0 / 56.0; LightMem 64.0 / 51.5; HyperMem 61.8 / 40.1; Mem0 57.0 / 42.7; MemoryBank 56.2 / 53.9; A-Mem 47.4 / 33.5; SimpleMem 46.4 / 29.0; full context truncated at 100K 22.2 / 24.4. The reader was a 30B open model. Memory systems did better on abstention (76.7 vs 70.0 on LME; 76.2 vs 61.2 on BEAM), with tiny readers and at the tightest budgets ([2610.24671, 2026-10-17](https://arxiv.org/abs/2610.24671)).
- [independent, single author] LME-S with GPT-4o-mini: verbatim RAG 47.2 (small embedder) or 53.4 (better embedder), full context 49.8, self-written notes 42.0. On 88 matched questions Mem0 72.7 vs RAG 73.9 (p=1.0). Full context was better on KU, 71.8 vs 62.8. Model choice flips the order: Gemini did 14 points better with full context, while Sonnet did about 31 points better with RAG ([2606.29914, 2026-06-29](https://arxiv.org/abs/2606.29914)).
- [author-run] Dense retrieval plus reranking over raw text came first among memory systems in six of seven benchmark-model settings, by 0.13 to 5.53 points. Full context still beat it by 19.98 points in one setting (MEME with DeepSeek-V4-Flash). Adding atomic facts, summaries or graph expansion lowered the MemoryAgentBench total by 19.62, 5.81 and 5.78 points ([2610.30755, 2026-10-22](https://arxiv.org/abs/2610.30755)).
- [author-run, pre-registered] At about 260 tokens, raw turns plus one rerank call scored 77.0% vs 77.5% for extracted facts on LoCoMo (non-inferior within a 5-point margin). With a generous budget extraction did best, 82.4% at 1,238 tokens vs 77.6% for raw, though a post-hoc wider raw setting reached 81.5% at 2,000 tokens ([2609.34227, 2026-09-28](https://arxiv.org/abs/2609.34227)).
- [independent, very small: one conversation, 152 questions, one run] With Opus 5.5: full context 95, BM25 90, Mem0 95, Zep 87, file-reading coding agents 97 to 99. With GPT-4o-mini: Mem0 78, full context 74, BM25 74, Zep 43 ([2610.29823, 2026-10-21](https://arxiv.org/abs/2610.29823)).
- [independent] In group chats, BM25 at 43.2% beat four of five memory systems, with zero ingest cost ([2605.14498, 2026-05-14](https://arxiv.org/abs/2605.14498)).

**Files and agentic search**
- [vendor: Letta] An agent with grep, file search and open/close tools reached 74.0% on LoCoMo with GPT-4o mini, against 68.5% that Mem0 reported for its graph variant ([Letta blog, 2025-08-12](https://www.letta.com/blog/benchmarking-ai-agent-memory)). The page refused automated access; figures come from search extracts.
- [author-run] An agent that drives BM25 over raw logs, with session-aware fusion, neighbouring turns and time filters, scored 58.2 on six MemoryAgentBench tasks vs 48.8 for one-shot BM25 and 53.2 for HippoRAG2. It scored 93.2 on LME-S and 89.3 on a 15-question sample of LME-M ([2608.12888, 2026-08-13](https://arxiv.org/abs/2608.12888)).
- That gain costs latency: about 41 to 144 s and 70K to 99K tokens per question for the full method, against about 15 s and 10K tokens for a single search ([same paper, Table 11](https://arxiv.org/abs/2608.12888)).

**Counter-evidence**
- [vendor-linked: two of the authors are at MemTensor, maker of MemOS, which is one of the systems tested] Across 12 systems and 11 datasets no single design wins; embedding RAG fell from 37.1 to 7.4 F1 on LoCoMo as the distance between pieces of evidence grew, while graph and consolidated systems held up better ([2606.24775, 2026-06-23](https://arxiv.org/abs/2606.24775)).
- [author-run] A fixed-size saved state and raw retrieval complement each other: on LME-S with GPT-4.1-mini, a 4 KB ledger alone 0.450, retrieval alone 0.418, both 0.642, full history 0.662 ([2610.31303](https://arxiv.org/abs/2610.31303)).

### Inferences

- The very low full-context scores in the six-system study probably reflect truncation and a mid-sized reader, so they should not be read as "full context is bad".
- Any claim that a memory system "beats RAG" should be tested against raw turns with a good embedder, hybrid search and the same token budget. Weak baselines explain many published gains.
- The ledger-plus-retrieval result supports a small always-present profile alongside raw search, not one instead of the other.

### Gaps

- Full context is still best for some strong models when history fits. The crossover point shifts with each model release, so it must be re-measured.
- Few independent results exist beyond 1M tokens per user.

## Which memory design choices are supported by evidence?

### Takeaway

Retrieval quality moves accuracy far more than what is written. Raw text should stay the source of truth. Reranking helps only when few items fit, and graphs, hierarchies and parametric memory have weak or mixed support for user memory.

### Cited Findings

**Raw turns vs facts vs summaries**
- [independent] On LoCoMo with GPT-5-mini, raw chunks scored 77.9 (cosine), 59.2 (BM25) and 81.1 (hybrid plus LLM rerank); extracted facts 72.2 / 49.4 / 77.3; summaries 70.1 / 62.7 / 73.3. Retrieval method spanned 14 to 23 points, write strategy 3 to 8 ([2603.02473, 2026-03-02](https://arxiv.org/abs/2603.02473)).
- [author-run] Verbatim chunks beat LLM-extracted artifacts in the same pipeline, 43.9 vs 28.0 on LoCoMo and 67.4 vs 45.4 on LME-S. Without the reranker the gap shrank to 4.6 points, and verbatim abstained less often ([2601.00821, 2025-12-23](https://arxiv.org/abs/2601.00821)).
- [author-run] In automatically evolved designs, removing raw rounds cut LoCoMo from 75.90 to 63.73 and LME from 77.00 to 70.50 ([2611.17068, 2026-11-12](https://arxiv.org/abs/2611.17068)).
- The original LongMemEval paper found that replacing turns with extracted facts hurts overall but helps multi-session questions, and that facts work well as extra index keys pointing to the source ([2410.10813](https://arxiv.org/abs/2410.10813)).
- Atomic facts win in some cases: on rule application a fact store scored 80% vs 35% for a raw-block design, while the raw-block design won on procedural patterns, 88 vs 55. Showing standing rules at the top of the context raised the raw-block design from 52.6 to 94.7 with no storage change ([2611.22179](https://arxiv.org/abs/2611.22179)) [author-run].

**Write-time vs read-time LLM work**
- When cost is an explicit objective, automated design search shifts LLM work from write time to query time ([2611.17068](https://arxiv.org/abs/2611.17068)) [author-run].
- Consolidation beats keeping raw records only when the budget is too small for the raw evidence, by up to 48% under tight budgets on LME; retention is preferable under loose budgets, and the pattern repeats on LoCoMo ([2607.17545, 2026-07-20](https://arxiv.org/abs/2607.17545)) [author-run].

**Hybrid vs vector, and reranking**
- Hybrid plus LLM rerank cut retrieval failures from 35.3% to 11.4%; retrieval precision correlated with accuracy at r=0.98 ([2603.02473](https://arxiv.org/abs/2603.02473)) [independent].
- KU accuracy moved about 38 points between BM25-only and cosine-only retrieval ([2611.22179](https://arxiv.org/abs/2611.22179)) [author-run].
- Rerank gain fell from 17.4 points at 3 items to 1.5 at 20 on LoCoMo, and from 9.1 to 1.1 on LME. It also lowered correct abstention (63.3 vs 70.0 at 20 items) ([2609.34227](https://arxiv.org/abs/2609.34227)) [author-run].

**Graphs**
- [independent] A flat index with raw sessions plus summary, fact and keyword keys was strong (Recall@5 0.938 on S, 0.769 on M). A similarity graph was worse than flat (0.842 vs 0.905). A description-rich entity graph that returned source sessions helped, especially at M scale (QA 0.754 vs 0.638), but gave almost nothing with a weak builder and was worse when it returned only keys ([2601.01280, 2026-01-03, ACL 2026](https://arxiv.org/abs/2601.01280)).
- [vendor-linked, same MemTensor co-authored study] Mem0's graph variant gave no material gain over its default, F1 6.5 vs 6.2 on LoCoMo and 8.3 vs 9.3 on LME ([2606.24775](https://arxiv.org/abs/2606.24775)).

**Temporal and bi-temporal**
- [author-run] A bi-temporal store with facts plus raw chunks scored 83.6% vs 73.2% for full context on LME-S at 9.6k vs 79k tokens. Facts alone lost recall. Its write path makes no LLM call; extraction runs asynchronously ([2606.09900, 2026-06-05](https://arxiv.org/abs/2606.09900)). The paper does not isolate how much of the gain is due to bi-temporality.
- [author-run] Stating dates and validity clearly in the prompt raised temporal reasoning from 0.496 to 0.881 on unchanged graphs ([2608.24921](https://arxiv.org/abs/2608.24921)).

**Sleep-time compute, dreaming, hierarchy**
- [vendor: Letta] Offline preprocessing cut test-time compute about 5x at equal accuracy and cost per query about 2.5x when spread over related queries. The tasks were mathematics, not user memory ([2504.13171, 2025-04-17](https://arxiv.org/abs/2504.13171)).
- [author-run] A "dreaming" pass added 4.5 F1 on LoCoMo ([2609.34545](https://arxiv.org/abs/2609.34545)).
- [vendor-linked, same MemTensor co-authored study] Reflection did not help, conservative merging was marginally better (23.5 vs 23.2), delayed flushing worse (20.6), and local maintenance was cheaper than global reorganisation ([2606.24775](https://arxiv.org/abs/2606.24775)).

**Parametric and latent memory**
- LoRA-style parametric memory scored 0.162 against 0.845 for session-level RAG in one setting; the authors are linked to a memory vendor ([2607.12893, 2026-07-14](https://arxiv.org/abs/2607.12893)).
- One paper reports gains of 1 to 45 points for parametric memory on 2 to 7B open models ([2611.20759, 2026-11-16](https://arxiv.org/abs/2611.20759)) [author-run].

### Inferences

- Parametric memory cannot travel between closed platforms, since it needs weight access. That alone rules it out here, whatever its accuracy.
- Derived facts and summaries are best used as index keys and compact views that link to raw turns.
- "Hybrid" is well supported, but BM25 alone is unreliable on paraphrased chat (59.2 vs 77.9 above) and strong when an agent can reformulate queries.

### Gaps

- Hierarchical summaries: only small gains seen, and no clean user-memory ablation.
- Bi-temporal storage: no independent ablation found that isolates it.
- Sleep-time compute for real user memory: no independent evidence.

## Does LLM-consolidated memory degrade over repeated rewrites?

### Takeaway

Yes for procedural and task memory, with a strong recent study. For user facts the evidence points the same way but is thinner.

### Cited Findings

- [independent] Usefulness rises then falls with continued consolidation, sometimes below the no-memory level. On 19 ARC problems GPT-5.4 could already solve, streaming consolidation of correct solutions cut accuracy from 100% to about 53% by round ten, while a single one-shot consolidation kept 94.7%. The abstract and body word this figure inconsistently ("fails on 54%" vs falls to 54%) ([2605.12978, 2026-05-13, revised 2026-08-29](https://arxiv.org/abs/2605.12978)).
- Same study: from peak to step 400, GPT-5.5 fell 80 to 68, Sonnet 5 58 to 48, GLM 5.2 44 to 22, DeepSeek V4 Pro 40 to 18. All seven frameworks tested, including LangMem, Mem0 and Letta, degraded in at least one setting. Keeping episodes only matched or beat consolidation ([same](https://arxiv.org/abs/2605.12978)).
- [vendor-linked: single author at Vrin] User-fact evidence: replacing full context with bounded, self-rewritten notes on 78 LME knowledge-update questions cut accuracy from 82 to 63 (GPT-4.1-mini), 91 to 64 (GPT-4.1) and 92 to 77 (GPT-5.4). Going from 2 to 48 sessions cut accuracy from 68% to 28%, and 24x more memory did not recover it (25 questions) ([2606.27472, 2026-06-25](https://arxiv.org/abs/2606.27472)).
- LLM edits to Mem0 entries that hold several facts broke down after three updates with default prompts ([2612.33038, 2026-12-20](https://arxiv.org/abs/2612.33038)).

### Inferences

- If a summary or profile is needed, rebuild it from raw turns rather than from its own previous version, version it, and keep links to sources.
- Store one fact per record, so an update never rewrites unrelated facts.

### Gaps

- No long-run study (months, thousands of updates) on real user profiles was found.
- Rebuild-from-raw is supported by the one-shot versus streaming gap, but was not tested directly on user profiles.

## What works for knowledge updates and conflict resolution?

### Takeaway

Keep the history, mark what is currently valid, and choose at read time based on what the question asks. Overwriting loses history, and appending without validity marks loses the current value. Multi-step conflict reasoning remains largely unsolved.

### Cited Findings

- [vendor-linked: authors work at Mnemoverse, a competing memory product; they disclose this and publish no scores for it] On 78 paired KU questions, keeping both newest-first scored 78.2% and invalidating the old value 80.8% (p=0.83). The tie hides opposite effects: invalidation won on current-value questions, 59 vs 48 of 61, and lost on previous-value questions, 4 vs 13 of 17 ([2612.15556](https://arxiv.org/abs/2612.15556)).
- Same source review: none of Mem0, Graphiti, Letta, GraphRAG, Cognee or LangMem publishes a false-merge rate, and merges cannot be undone from the store ([2612.15556](https://arxiv.org/abs/2612.15556)).
- **Conflict in the evidence on update operations.** One audit found that UPDATE and DELETE were only 4.39% and 2.46% of Mem0's write decisions, and an add-only policy scored slightly higher, 69.42 vs 67.36 on LoCoMo ([2610.30755](https://arxiv.org/abs/2610.30755)). Another ablation found update operations raised QA from 0.4785 to 0.5861 over add-only on HaluMem ([2601.01280](https://arxiv.org/abs/2601.01280)). LoCoMo has no KU category, which may explain the difference.
- MemoryAgentBench, single-step conflicts where the later fact wins: GPT-5-mini long context 78, GPT-4o 60, HippoRAG-v2 54, BM25 48, Mem0 18, Zep 7. Multi-step: everything at 7 or below except GPT-5-mini at 28 ([2507.05257](https://arxiv.org/abs/2507.05257)) [independent].
- [author-run, own synthetic benchmark] Preserving conflicts at write and resolving at read gave abstention F1 0.924 vs 0.802 or lower, and entity resolution 0.800 vs 0.40 or lower; plain retention and currency were near saturated for all competent systems ([2611.15729, 2026-11-11](https://arxiv.org/abs/2611.15729)).
- [author-run] Conflict-preserving merges (CRDT style) tied on accuracy but surfaced contradictions and abstained better ([2607.05844](https://arxiv.org/abs/2607.05844)).
- External memory often increased use of outdated memories: on DeepSeek-V4-Flash, 41.42% with Mem0 and 48.57% with LightMem vs 16.34% with the full dialogue ([2607.01071](https://arxiv.org/abs/2607.01071)) [independent].

### Inferences

- Default reads should return the current value and expose the superseded one only when the query is about the past or when two sources truly disagree.
- Similar names or attributes should not be merged automatically. Link them, record why, and allow the link to be undone.

### Gaps

- The invalidation result rests on 78 questions from one benchmark, run by authors at a memory vendor.
- Implicit conflicts, where a new fact quietly makes an old one false, remain hard: best model 55.2% ([2605.06527](https://arxiv.org/abs/2605.06527)).

## What do cost-aware evaluations show (tokens per write, per query, latency)?

### Takeaway

LLM extraction on every write costs tens to thousands of times more than storing and embedding raw turns, and pays back only when one history is queried hundreds of times.

### Cited Findings

Build cost for one LME-S history of about 115k tokens, all from one [independent] study ([2610.24671](https://arxiv.org/abs/2610.24671)):

| Method | LLM calls | Tokens | Build time |
|---|---|---|---|
| Raw-turn RAG | 0 | 0 | not reported here |
| SimpleMem | 33.6 | 297.7k | 24.4 min |
| MemoryBank | 47.8 | 134.1k | 8.3 min |
| LightMem | 108.6 | 113.9k | 6.2 min |
| HyperMem | 363.5 | 1.80M | 87.9 min |
| Mem0 | 417.6 | 697.6k | 41.7 min |
| A-Mem | 987.7 | 2.72M | 215 min |

- Per query in the same study: raw RAG 1.8k tokens and 1.1 s; Mem0 7.0k tokens; SimpleMem 14.5k and 9.1 s; full context 95.7k and 8.7 s ([2610.24671](https://arxiv.org/abs/2610.24671)).
- [author-run] Write cost per 1,000 turns: raw storage $0.00061, LLM extraction $1.865 (about 3,000x), Mem0 $1.321. Per query on LME, raw plus rerank cost $0.00058 vs $0.0169 for full context, with accuracy of 66.8 vs 63.0 ([2609.34227](https://arxiv.org/abs/2609.34227)).
- [independent, single author] Per LME instance: RAG about $0.01 and 60 s; self-written notes $0.34 and 90 min; Mem0 $0.50 or more and about 120 min ([2606.29914](https://arxiv.org/abs/2606.29914)).
- [independent, tiny] With Opus 5.5 as the writer, building Mem0 for one conversation cost $25.88, more than answering all 152 questions with full context ($17.84). Payback came after 372 to 596 questions. A weak writer also capped a strong reader: a Zep graph built by GPT-4o-mini scored 43 to 45 whatever model read it ([2610.29823](https://arxiv.org/abs/2610.29823)).
- [author-run] On a 10-episode, 110-question slice, total ingest plus search time was about 306 s for raw RAG vs 1,562 to 9,301 s for five memory systems ([2610.30755](https://arxiv.org/abs/2610.30755)).
- [vendor-linked, same MemTensor co-authored study] Amortised time per query ranged from 3.7 s (LightMem) to 155 s (Zep) in a 12-system study ([2606.24775](https://arxiv.org/abs/2606.24775)).

### Inferences

- User memory is written far more often than it is read: most turns are never recalled. That makes write cost the main cost driver, and favours cheap capture plus batched, optional extraction.
- Prices change quickly; calls and tokens per write are the more durable measures to publish.

### Gaps

- The claim that writes dominate reads in real use is an assumption. No public usage data was found.
- Few studies price prompt caching, which lowers full-context cost.
- No published figures for storage and index cost at millions of users.

## What is known about shared memory with several agents writing for one user (provenance, merging, safety)?

### Takeaway

Evidence is thin and mostly synthetic or vendor-run. It supports idempotent capture, provenance on every record and scoped access, but does not yet show which merge policy is best.

### Cited Findings

- [author-run] Agent harnesses replay, retry and merge messages, so capture needs an explicit rule for what counts as one occurrence, or retries and undos appear as duplicates ([2612.25039](https://arxiv.org/abs/2612.25039)).
- [vendor] Four failure types in a multi-agent store: leakage, stale propagation, persistent contradictions and lost provenance. A synchronous near-duplicate gate rejected contradictory writes before the contradiction detector could see them; when both were admitted, 90 of 90 were classified correctly ([2606.24535, 2026-06-23](https://arxiv.org/abs/2606.24535)).
- [independent] Delegating to sub-agents raised retrieval of both conflicting claims from 50.2% to 68.7% but lowered detection of the conflict from 16.2% to 13.2%; workers reported both claims only 35.2% of the time ([2611.22245, 2026-11-17](https://arxiv.org/abs/2611.22245)).
- [independent] In multi-person shared memory, no method combined high utility, access control and forgetting. Policy-aware retrieval cut leaks but often lowered utility, and even full context sometimes failed more than 20% of access or forgetting checks ([2606.18829, 2026-06-17](https://arxiv.org/abs/2606.18829), MIT).
- [author-run] Scoping memory by pair, user, agent and global gave 16 points over no memory and 5 over one global pool, with leakage of 0.02% or less ([2611.10439](https://arxiv.org/abs/2611.10439)).
- [author-run, single author at a company] Poisoning: 1.2% poisoned entries cut LME accuracy from 0.850 to 0.300. Content screening rejected none of 360, and simple provenance weighting had no good setting; the authors suggest capping how much of the result untrusted sources can occupy ([2608.21230, 2026-08-21](https://arxiv.org/abs/2608.21230)).

### Inferences

- Each record needs at least: source platform, agent, session, message id, speaker, event time and ingest time, plus a stable idempotency key.
- Exact duplicates can be dropped safely. Near duplicates should be linked, since a contradiction often looks like a near duplicate.
- One compromised platform can affect every other one. Platform trust should limit reach, not only ranking.

### Gaps

- No independent controlled study was found of one user's memory written by several different commercial assistants.
- No evidence on how users want conflicts between platforms handled.

## How much harm comes from over-personalisation, sycophancy and irrelevant memory?

### Takeaway

The harm is real, repeatedly measured and sometimes larger than the recall gain. Known fixes trade off against useful personalisation, so abstaining from injection must be measured as a feature in its own right.

### Cited Findings

- [independent] Adding memory lowered over-personalisation scores by 26.2 to 61.1% relative to no memory. Plain RAG was mildest (26 to 37%), Mem0 43 to 47% ([2601.13722, 2026-01-20](https://arxiv.org/abs/2601.13722)).
- [independent] Across 18 models, median failure was 53% for cross-domain leakage and above 90% for memory-induced sycophancy. Samples were adversarially selected and any one of three generations failing counts, so these are not natural rates ([2602.01146, ICML 2026](https://arxiv.org/abs/2602.01146)).
- Same study, on fixes: raising the similarity threshold cut leakage from 50% to 0% and sycophancy from 88% to 14%, but raised failures to use helpful memory from 20% to 97%. LLM filtering cut leakage from 50% to 31%, raised helpful-memory failures from 19% to 27% and left sycophancy nearly unchanged ([2602.01146](https://arxiv.org/abs/2602.01146)).
- [independent] Memory raised sycophancy by up to 40% over having the same content in context. Extracting only from user turns was the main cause: including assistant turns cut moral sycophancy from 41.0% to 20.3% while recall held (73.6 to 75.2) ([2606.10949, 2026-06-09](https://arxiv.org/abs/2606.10949)).
- [independent] On objective facts, every memory setting lowered accuracy: Qwen3-8B from 49.1 to between 26.0 and 36.0; DeepSeek-V4-Flash from 74.3 to between 56.3 and 63.4. For Mem0, A-Mem and LightMem, 61 to 62% of errors came after the right memory had been retrieved. On contextual scope, Mem0 fell to 28.0 against 79.0 with the full dialogue ([2607.01071](https://arxiv.org/abs/2607.01071)).
- Partitioning memory by domain cut leakage by 8.8% on average ([2608.08300, 2026-08-08](https://arxiv.org/abs/2608.08300)) [author-run].
- Admission control cut pooled failures by 6.7 to 8.8 points but hurt personalisation; simple query gating had no significant effect ([2610.11188](https://arxiv.org/abs/2610.11188)).
- The effect depends on the model: compact text memory lowered GPT-5.5's restraint score from 75.4 to 71.0, but improved Gemini-3.5-Flash's ([2608.21381](https://arxiv.org/abs/2608.21381)).

### Inferences

- Compact profiles strip the context that shows where a fact applies. Keeping scope, speaker and a source link with each item is a reasonable mitigation, though only partly tested.
- Opinions should be stored as "the user said they believe X on date Y", never as facts.
- Offering memory as a tool the agent calls, with only a small profile always injected, should limit exposure. This is a design inference, not a measured result.

### Gaps

- No natural-rate measurement from real usage.
- No fix found cuts sycophancy and leakage without some loss of useful personalisation.

## Which design conclusions does the evidence support, ranked, with confidence?

### Takeaway

Build an append-only store of raw, dated, attributed turns with very good hybrid retrieval, add a small typed profile and optional derived facts that always link back to source, and evaluate it against plain RAG, full context and no memory with cost reported.

### Cited Findings

Ranked by strength of support multiplied by effect per unit of cost.

1. **Keep raw turns as the immutable source of truth; derived memory adds to them and never replaces them.** Confidence: high. Support: [2610.24671](https://arxiv.org/abs/2610.24671), [2603.02473](https://arxiv.org/abs/2603.02473), [2601.00821](https://arxiv.org/abs/2601.00821), [2611.17068](https://arxiv.org/abs/2611.17068).
2. **Make zero LLM calls on the hot write path; run extraction asynchronously, in batches, and make it optional.** Confidence: high on cost, medium-high on accuracy parity. Support: [2609.34227](https://arxiv.org/abs/2609.34227), [2610.24671](https://arxiv.org/abs/2610.24671), [2610.29823](https://arxiv.org/abs/2610.29823).
3. **Spend effort on retrieval first: lexical plus dense, a good embedder, neighbouring turns and whole-session return.** Confidence: high. Support: [2603.02473](https://arxiv.org/abs/2603.02473), [2601.01280](https://arxiv.org/abs/2601.01280), [2608.12888](https://arxiv.org/abs/2608.12888).
4. **Never repeatedly rewrite a summary from itself; rebuild from raw, version it, one fact per record.** Confidence: high for procedural memory, medium for user facts. Support: [2605.12978](https://arxiv.org/abs/2605.12978), [2606.27472](https://arxiv.org/abs/2606.27472), [2612.33038](https://arxiv.org/abs/2612.33038).
5. **Supersede, do not delete: validity dates plus history, resolved at read time by what the question asks.** (User-requested erasure is different and must be a real delete.) Confidence: medium-high. Support: [2612.15556](https://arxiv.org/abs/2612.15556), [2611.15729](https://arxiv.org/abs/2611.15729).
6. **Treat not injecting as a feature: small profile, domain scopes, and a no-memory comparison in every test.** Confidence: high that the harm exists, medium on the fixes. Support: [2602.01146](https://arxiv.org/abs/2602.01146), [2601.13722](https://arxiv.org/abs/2601.13722), [2607.01071](https://arxiv.org/abs/2607.01071).
7. **Add a small, always-visible block of standing rules and stable facts next to retrieval.** Confidence: medium. Support: [2611.22179](https://arxiv.org/abs/2611.22179), [2610.31303](https://arxiv.org/abs/2610.31303).
8. **Capture both user and assistant turns, and label opinions as opinions.** Confidence: medium. Support: [2606.10949](https://arxiv.org/abs/2606.10949), [2606.24775](https://arxiv.org/abs/2606.24775).
9. **Rerank only when few items fit; skip it at generous budgets.** Confidence: medium-high, mostly one pre-registered study. Support: [2609.34227](https://arxiv.org/abs/2609.34227).
10. **Offer two read modes: one fast hybrid search by default, and search tools that a strong agent can drive for hard questions.** Confidence: medium-high on accuracy, with much higher latency and tokens. Support: [2608.12888](https://arxiv.org/abs/2608.12888), [2605.12493](https://arxiv.org/abs/2605.12493).
11. **For several writers: idempotent ingest, provenance on every record, link rather than merge near duplicates, reversible merges, caps on untrusted sources.** Confidence: medium, evidence thin. Support: [2612.25039](https://arxiv.org/abs/2612.25039), [2606.24535](https://arxiv.org/abs/2606.24535), [2608.21230](https://arxiv.org/abs/2608.21230), [2612.15556](https://arxiv.org/abs/2612.15556).
12. **Do not ship a graph by default; consider an entity index later that returns source sessions.** Confidence: medium. Support: [2601.01280](https://arxiv.org/abs/2601.01280), [2606.24775](https://arxiv.org/abs/2606.24775), [2610.30755](https://arxiv.org/abs/2610.30755).
13. **Avoid parametric memory.** Confidence: medium-high for this use, mainly because it is not portable. Support: [2607.12893](https://arxiv.org/abs/2607.12893).

### Inferences

Evaluation protocol that would be credible given the flaws above:

- Always run four arms: no memory, full context (where it fits), raw-turn hybrid RAG, and the product. Use the same reader, judge, prompt and token budget.
- Use at least two reader families, because the ordering flips between models ([2606.29914](https://arxiv.org/abs/2606.29914)).
- Report LLM calls, tokens and dollars per 1,000 turns written, tokens and dollars per query, and p50/p95 latency for both.
- Report abstention, stale-answer rate and harm next to accuracy, never one blended number.
- Use paired tests and confidence intervals, hold out a tuning split, check a sample of judge verdicts by hand, and publish per-question logs.
- Decide in advance what would justify adding extraction or a graph: for example, a paired gain over raw RAG at equal token budget that is worth its write cost.

### Gaps

- Conclusions 1 to 3 rest mostly on LoCoMo and LongMemEval, which are synthetic, heavily reused and small. They should be re-tested on BEAM 10M and on real logs.
- The largest unknown for this product, how one user's memory behaves when several commercial assistants write to it, has no solid public evidence.
- Many 2026 systems report LME-S scores above 90%, but those found here were run by their own authors and not independently reproduced.
