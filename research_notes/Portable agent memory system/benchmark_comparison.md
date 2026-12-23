# Benchmark comparison: published scores, runnable rivals and techniques (read 24 December 2026)

Reading guide. Source labels:

- **[independent]**: no product of the authors is being compared.
- **[author-run]**: authors evaluate their own method.
- **[vendor]**: a project or company evaluates its own product.
- **[rival]**: a project evaluates other projects next to its own. Treat as less than independent.
- **[secondary]**: read in another project's compilation, not in the original source.
- **[snippet only]**: seen only in search results, not on the page itself.

These notes were written before the work on version 0.2.0. The agent-memory rows are version 0.1.0. MemPalace and agentmemory were run afterwards; those results are in [evals](../../evals/README.md). Nothing else here was reproduced. "LME-S" is LongMemEval-S, "LME-M" is LongMemEval-M, "strict" is recall_all.

## How to read a LongMemEval retrieval score

### Takeaway

Two numbers are published under the same name "R@5". One asks for any gold session in the top five, the other for all of them. They differ by about 10 points for the same run. Compare strict with strict, on the same 470 questions.

### Cited Findings

- **any@k** (hit@k): at least one gold session in the top k. **strict@k** (recall_all@k): every gold session in the top k. **coverage@k**: the fraction of gold sessions in the top k.
- The official scorer prints recall_all and ndcg_any, and leaves out the 30 abstention questions, so n = 470 ([print_retrieval_metrics.py](https://github.com/xiaowu0162/LongMemEval/blob/main/src/evaluation/print_retrieval_metrics.py)).
- Strict@5 cannot reach 100%: three questions have six gold sessions, so the ceiling is 467/470 = 99.4% ([Uteke comparison notes, read by its authors 2026-11-27](https://github.com/codecoradev/uteke/blob/HEAD/benchmarks/longmemeval/COMPARISON.md)).
- The cleaned file `longmemeval_s_cleaned.json` has sha256 `d6f21ea9d60a0d56f34a05b609c79c88a451d2ae03597821ea3d5a9678c3a442` ([agentmemory evaluation guide](https://github.com/rohitg00/agentmemory/blob/main/eval/README.md)). One project ran grep and whole-session full-text search on both the original and cleaned files and got the same scores ([ai-memory decomposition, 2026-10-12](https://github.com/akitaonrails/ai-memory/blob/HEAD/docs/benchmarks/longmemeval-s-decomposition-2026-10-12.md)).
- Traps in the data:
  - Gold session ids start with `answer_`. If ids are shown to a reader or a reranker, they leak the answer. One project withdrew an end-to-end score for this reason ([gbrain-evals comparison notes](https://github.com/garrytan/gbrain-evals/blob/main/docs/comparison-systems.md)).
  - 13 questions repeat a session id with identical text and different dates ([agentmemory guide](https://github.com/rohitg00/agentmemory/blob/main/eval/README.md)).
- Tables 3 and 4 of the LongMemEval paper are on the M split (500 sessions per question), so they are not LME-S baselines. The split of Table 9 is not stated ([2410.10813v2](https://arxiv.org/abs/2410.10813)).

### Gaps

- No independent party was found that ran several memory products on LME-S retrieval with one harness and strict@5.

## Retrieval scores on LongMemEval-S (no answer model)

### Takeaway

Well-built keyword search over whole sessions already scores 96 to 97% any@5 and 85 to 87% strict@5. The best published result with only local models is about 88 to 89% strict. Scores of 93 to 96% strict were found only with paid embeddings, with or without a paid reranker.

### Cited Findings

Cleaned data and 470 questions unless noted. Percentages.

| System and mode | any@5 | strict@5 | Other | Indexed text | Paid or LLM call | Run by, date |
|---|---|---|---|---|---|---|
| agent-memory 0.1.0, BM25 only | 97.2 | 86.0 (404) | any@1 86.0, any@10 98.9, strict@10 91.7 | user and assistant turn pairs | none | this project, 2026-12-24, [results](../../evals/results.txt) |
| Postgres `ts_rank_cd`, OR query | 93.4 | 76.2 | strict@10 89.8 | same | none | this project, 2026-12-24 |
| [gbrain](https://github.com/garrytan/gbrain/blob/HEAD/docs/eval-bench.md) 0.48.4.0, OpenAI 3-large + Voyage rerank-2.5 | 99.8 | 95.5 (449) | later recount with hidden ids: 470 and 451 | top five chunks mapped to sessions | embeddings and reranker | vendor, 2026-09-06; [recount 2026-10-04](https://github.com/garrytan/gbrain-evals/blob/main/docs/benchmarks/2026-10-04-longmemeval-opaque-followups.md) |
| gbrain 0.48.4.0, no reranker | 98.7 | 93.4 (439) | recount 463 and 434 | same | embeddings | same |
| [MemPalace](https://github.com/MemPalace/mempalace/blob/HEAD/benchmarks/BENCHMARKS.md) hybrid v4 + LLM rerank | 99.4 (467) | 90.0 (423) | 496/500 with abstention questions | user turns only, one document per session | LLM rerank | vendor files, 2026-04-14; strict is a [rival recount](https://github.com/codecoradev/uteke/blob/HEAD/benchmarks/longmemeval/COMPARISON.md) |
| MemPalace hybrid v4, held-out subset | 98.3 (417/424) | 88.7 (376/424) | | same | none | vendor files, 2026-04-14; [rival recount](https://github.com/garrytan/gbrain-evals/blob/main/docs/comparison-systems.md) |
| [Uteke](https://github.com/codecoradev/uteke/blob/HEAD/benchmarks/longmemeval/RESULTS.md) 0.24.0, EmbeddingGemma-300M + FTS5 | 98.3 (462) | 87.9 (413) | coverage@5 94.5; strict@10 95.2 on all 500 | whole sessions | none | vendor, 2026-11-17 |
| ContextFit + OpenAI embeddings | 98.3 | 87.5 (411) | token-only mode 96.8 and 84.3 | own harness | embeddings | vendor [[secondary]](https://github.com/garrytan/gbrain-evals/blob/main/docs/comparison-systems.md) |
| [agentmemory](https://github.com/rohitg00/agentmemory/blob/main/docs/benchmarks/2026-12-15-retrieval.md) 0.9.37 candidate, BM25 component | not stated | 87.0 (409) | 0.9.36: 86.0 (404) | whole sessions, both roles | none | vendor, 2026-12-15 |
| SQLite FTS5, Porter, OR query | not stated | 85.1 (400) | | same | none | same |
| MemPalace raw, all-MiniLM-L6-v2 | 96.6 (454) | 85.7 (403) | any@10 98.2 and NDCG@10 0.889 on 500 | user turns only | none | vendor files, 2026-04-14; two rival recounts agree on 403 |
| [agentmemory](https://github.com/rohitg00/agentmemory/blob/main/docs/benchmarks/2026-10-28-retrieval-evaluation.md) 0.9.31, BM25 component | 96.2 (452) | 84.7 (398) | grep baseline 88.7 and 72.1 | whole sessions | none | vendor, 2026-10-28 |
| [YourMemory](https://github.com/sachitrafa/YourMemory/blob/HEAD/BENCHMARKS.md), BM25 + mpnet + graph | 95.8 | 84.8 | n = 500 | user turns only | none | author, 2026-04-28 |
| [open-memex](https://unpkg.com/open-memex@0.14.0/docs/retrieval-ablation-study.md), SQLite FTS5 | 97.0 | not published | any@1 86.0, any@10 98.3, MRR 0.909 | whole sessions, both roles | none | author, 2026-10-07 |
| [ai-memory](https://github.com/akitaonrails/ai-memory/blob/HEAD/docs/benchmarks/longmemeval-s-3.8.1-release.md) 3.8.1, full capture pipeline | 95.3 | not published | any@1 85.1, any@10 97.0, coverage@5 89.4 | captured observations, original dataset | none | vendor, 2026-12-23 |
| ai-memory 3.8.1 + local MiniLM | 94.3 | not published | any@1 76.6, any@10 97.7 | same | none | same |
| ai-memory, whole raw sessions only | 97.2 | not published | any@1 88.5, coverage@5 92.2 | whole sessions | none | [vendor, 2026-10-12](https://github.com/akitaonrails/ai-memory/blob/HEAD/docs/benchmarks/longmemeval-s-decomposition-2026-10-12.md) |
| [MentisDB](https://cloudllm-ai.github.io/mentisdb/longmemeval-benchmark.html) 0.8.0, BM25 + MiniLM | 65.0 | not defined | R@10 72.2 | turns | none | vendor, 2026-04-08; the page does not say any or all, and its data sizes do not match LME-S |

Plain models and rerankers on LME-S:

| Method | Result | Protocol | Source |
|---|---|---|---|
| BM25 | R@5 90.9, R@10 94.6, 0.36 ms per query | cleaned, 500 questions, one index per question, any-style | [AgentIR, Table 9, 2026-05-26](https://arxiv.org/abs/2605.25092) [author-run] |
| bge-small-en-v1.5 (33M, 384 dimensions) | R@5 88.6, R@10 94.6, about 52 ms CPU query encoding | same | same |
| BM25 + bge-small by reciprocal rank fusion (RRF) | R@5 92.9, R@10 97.7 | same | same |
| BM25 | R@5 94.8, NDCG@5 0.916 | 150-question harder subset | [2606.04194, Table 8, 2026-06-02](https://arxiv.org/abs/2606.04194) [author-run] |
| MiniLM, mean session vector | R@5 92.0 | same | same |
| MiniLM, best turn per session | R@5 95.3 | same | same |
| BM25 + best turn | R@5 95.9, not significantly above BM25 | same | same |
| MPNet | R@10 90.5, MRR 0.783 | "Clean500", single run | [ConvMemory, 2026-05-28](https://arxiv.org/abs/2605.28062) [author-run] |
| + bge-reranker-large | R@10 88.1, MRR 0.857 | same | same |
| + mxbai-rerank-large-v1 | R@10 98.4, MRR 0.932, 0.6 to 1.1 s on a GPU | same | same |

Head-to-head run by a competitor [rival], through each product's own path, strict@10 on a 100-question slice of LME-S, October 2026 ([scoreboard](https://github.com/garrytan/gbrain-evals/blob/main/docs/benchmarks/2026-10-06-scoreboard/scoreboard.md), [label map](https://github.com/garrytan/gbrain-evals/blob/main/docs/comparison-systems.md)): gbrain defaults 100.0, a Markdown knowledge base 99.0, plain Postgres full-text plus pgvector with RRF 96.9, MemPalace 3.10.0 raw 87.5. gbrain was developed on this dataset. Mem0, Hindsight, Cognee and Graphiti were not run on LME-S here.

LMEB ([2603.12572v7, Table 21, first posted March 2026](https://arxiv.org/abs/2603.12572)) [independent] tests embedding models on the harder cleaned LME-M (237,655 session documents, all questions share one corpus) and on LoCoMo turns. NDCG@10:

| Model | Size | Dimensions | LME-M | LoCoMo |
|---|---|---|---|---|
| bge-small-en-v1.5 | 33M | 384 | 60.8 | 36.4 |
| e5-small-v2 | 33M | 384 | 71.5 | 40.5 |
| bge-base-en-v1.5 | 109M | 768 | 74.6 | 36.7 |
| nomic-embed-text-v1 | 137M | 768 | 73.7 | 45.8 |
| snowflake-arctic-embed-m-v2.0 | 305M | 768 | 71.0 | 44.9 |
| EmbeddingGemma-300M | 308M | 768 | 77.0 | 42.2 |
| stella_en_400M_v5 | 435M | 1024 | 77.7 | 49.0 |
| bge-m3 (dense) | 560M | 1024 | 78.4 | 46.6 |

The paper gives BM25 only as averages per memory type. all-MiniLM-L6-v2 is not in the table.

**Known criticism**

- MemPalace discloses that its last step to a claimed 100% was developed against three known failing questions, and that LoCoMo recall at 50 sessions is saturated because conversations have 19 to 32 sessions ([its notes](https://github.com/MemPalace/mempalace/blob/HEAD/benchmarks/BENCHMARKS.md)). Its runner uses the vector store directly, not the product's ingestion path.
- gbrain's settings were chosen on the same questions, and it returns five chunks rather than five sessions ([its notes](https://github.com/garrytan/gbrain/blob/HEAD/docs/eval-bench.md)).
- Uteke's fusion weights were tuned on a 50-question subset of the same 500 ([its results page](https://github.com/codecoradev/uteke/blob/HEAD/benchmarks/longmemeval/RESULTS.md)).
- ContextFit routes some paths by the dataset's question type, according to a competitor [secondary].
- agentmemory and most BM25 rows measure a search component, not the full product.
- Zep, Hindsight, Mem0 and Supermemory: no session recall@5 on LME-S was found. A widely repeated Supermemory "95% Recall@15" is answer accuracy with 15 results, according to [gbrain-evals](https://github.com/garrytan/gbrain-evals/blob/main/docs/comparison-systems.md) [secondary].

### Inferences

- agent-memory's 86.0% strict equals the agentmemory 0.9.36 count (404 of 470) and is inside the 85 to 87% band of tuned keyword search. A one-point gap is about five questions, which is noise unless the runs are paired.
- The distance to the best local-only result is small: 404 against 413 questions for Uteke. The larger gap is strict@10, 91.7 against 95.2 (the second is on 500 questions). Part of it may come from taking only 20 turn pairs before grouping by session, which should be tested first because it costs nothing.

## Retrieval scores on LoCoMo

### Takeaway

LoCoMo separates systems more than LME-S does. Keyword search alone is weaker here, and combining it with small local embeddings helps clearly.

### Cited Findings

Matched local comparison by agentmemory [vendor, rival], 1,531 non-adversarial questions, all evidence turns must be present, bge-small-en-v1.5 for peers, no LLM in any system. Settings were chosen after inspecting results ([report, 2026-12-15](https://github.com/rohitg00/agentmemory/blob/main/docs/benchmarks/2026-12-15-retrieval.md), [data](https://github.com/rohitg00/agentmemory/blob/main/website/public/comparison-runs.json)):

| System | Top 5 passages | 400 tokens | 1,200 tokens |
|---|---|---|---|
| agentmemory 0.9.37 | 56.1 | 63.9 | 74.0 |
| Mem0 2.2.1, `infer=False` | 53.7 | 59.7 | 70.6 |
| agentmemory 0.9.36 | 49.5 | 57.5 | 69.6 |
| Supermemory Local 0.0.9 | 44.4 | 55.5 | 67.6 |
| LangGraph InMemoryStore, cosine | 43.8 | 54.4 | 68.9 |
| SQLite FTS5 | 42.8 | 50.2 | 61.3 |
| Hindsight slim 1.3.2, chunks only, no reranker | 22.9 | 36.3 | 62.2 |

Other results:

- Session level, strict@5, 1,534 questions: agentmemory 0.9.37 80.8, SQLite FTS5 78.2 (same report).
- Session level, any-style, 1,982 questions: BM25 Hit@1 62.5, Hit@5 87.5, Hit@10 94.5; bge-small alone 31.8, 63.2, 78.9; equal-weight RRF 48.3, 79.7, 92.3, below BM25 ([AgentIR, Table 17](https://arxiv.org/abs/2605.25092)) [author-run].
- Session level, 1,978 questions: BM25 Hit@1 64.0 and R@5 83.3; e5-large-v2 best turn 66.4 and 86.3; the two combined by normalised score 75.2 and 89.4 ([2606.04194](https://arxiv.org/abs/2606.04194)) [author-run].
- MemPalace, average session recall at 10: raw 60.3, hybrid v5 88.9 ([notes](https://github.com/MemPalace/mempalace/blob/HEAD/benchmarks/BENCHMARKS.md)) [vendor].
- Wyrm 9.4.3, any gold turn at 10, 1,982 questions: full-text 59.9, nomic vectors 69.5, hybrid 72.2 ([benchmarks, 2026-08-14](https://cdn.jsdelivr.net/npm/wyrm-mcp@9.4.3/BENCHMARKS.md)) [vendor].
- Strict@10 through each product's own path, 200 questions, 8,000-token budget, October 2026: gbrain 87.3, Cognee 81.7, Hindsight 0.10.2 74.6 (80.2 on common settings), Mem0 2.2.1 with LLM extraction 75.4 (76.2), Postgres hybrid baseline 65.1, MemPalace 47.6 ([scoreboard](https://github.com/garrytan/gbrain-evals/blob/main/docs/benchmarks/2026-10-06-scoreboard/scoreboard.md)) [rival].

### Gaps

- BEAM retrieval recall was found only in that same scoreboard. Strict@10 on BEAM-100K: gbrain 66.9, Cognee 65.3, Postgres hybrid 59.7, Hindsight 58.1, Mem0 57.3, MemPalace 54.0. On BEAM-10M: gbrain 21.3, Postgres hybrid 17.0.

## End-to-end answer accuracy

### Takeaway

These numbers depend on the reader and judge models as much as on memory. Do not place them beside retrieval scores, and do not compare rows with different readers.

### Cited Findings

LongMemEval-S:

| System | Score | Reader / judge | Run by, source |
|---|---|---|---|
| Mem0 managed platform | 94.4 (top 200), 94.8 (top 50) | gpt-4o / gpt-4o (repo defaults) | vendor, [memory-benchmarks](https://github.com/mem0ai/memory-benchmarks), read 2026-12-24 |
| Mem0 open source | 88.6 to 91.0, by extraction model | gpt-5 / gpt-5 | vendor, same |
| Zep | 90.2 (451/500) | gpt-5.4 / gpt-5.4 | vendor, [page dated 2026-11-04](https://www.getzep.com/research/memory-benchmarks/) |
| Hindsight | 91.4 / 89.0 | Gemini 3 / GPT-OSS-120B | vendor [[secondary]](https://github.com/garrytan/gbrain-evals/blob/main/docs/comparison-systems.md) |
| Mastra | 94.9 / 84.2 | gpt-5-mini / gpt-4o, judge gpt-4o | vendor [secondary, same page] |
| Supermemory | 85.2 / 81.6 | Gemini 3 Pro / gpt-4o | as listed by Mastra [secondary, same page] |
| Redis Agent Memory | 86.1, average over tasks | gpt-4o / gpt-4o | vendor [secondary, same page] |
| gbrain | 93.6 / 87.8 | Sonnet 5.5 / Sonnet 4.6, judge gpt-4o | vendor [secondary, same page] |
| Memoria, same retrieval | 88.8 / 85.0 / 70.7 | Opus 4.6 / gpt-5.4 / Sonnet 4.5, judge gpt-5.4 | vendor [secondary, same page] |
| Mem0, third-party run | 49.0, against 82.4 for full context with GPT-5-mini | see paper | [2603.04814](https://arxiv.org/abs/2603.04814) [secondary] |

LoCoMo and BEAM vendor headlines: Mem0 92.5 on LoCoMo, 64.1 on BEAM-1M and 48.6 on BEAM-10M (average score; [README](https://github.com/mem0ai/mem0), read 2026-12-24). Zep 94.7 on LoCoMo with gpt-5.4 as reader and judge ([page dated 2026-11-04](https://www.getzep.com/research/memory-benchmarks/)). Hindsight 92.0 on LoCoMo and 64.1 on BEAM-10M [[secondary]](https://github.com/akitaonrails/ai-memory/blob/HEAD/docs/comparison.md).

Same readers and budget for every system: mean of three readers, 8,000 tokens of retrieved text, October 2026, run by a competitor ([scoreboard](https://github.com/garrytan/gbrain-evals/blob/main/docs/benchmarks/2026-10-06-scoreboard/scoreboard.md)) [rival]:

| System | LoCoMo | BEAM-100K | BEAM-10M |
|---|---|---|---|
| gbrain 0.60 | 81.7 | 67.8 | 56.3 (incomplete) |
| Mem0 2.2.1 open source | 79.2 | 69.5 | 58.9 |
| Hindsight 0.10.2 | 75.0 | 65.9 to 67.5 | 55.4 |
| Cognee 1.6.2 | 83.5 | 69.4 to 71.0 | not finished |
| MemPalace 3.10.0 | 66.3 | 66.1 | 50.8 |
| Postgres full-text + pgvector + RRF | 75.0 | 67.5 | 51.6 |
| Agent with list, grep and read tools | 76.6 (incomplete) | 72.8 | 67.2 |
| Full history in the prompt | 84.2 | 72.2 | does not fit |
| No memory | 37.3 | 27.4 | 25.8 |

The authors say these samples are too small to rank systems.

### Inferences

- With a fixed reader, a plain Postgres hybrid is within a few points of dedicated memory products, and an agent with search tools over files scored highest on BEAM-10M. This agrees with the raw-retrieval findings in [papers_and_benchmarks.md](papers_and_benchmarks.md).
- Changing only the reader moved one system by 18 points, more than most gaps between products.

## Rivals that can run on a laptop without an LLM key

### Takeaway

Run MemPalace, agentmemory and Mem0 with inference off. Rescore Uteke's published rankings instead of running it. All commands below were assembled from primary documentation and source code and have not been executed.

### Cited Findings

Versions and sizes are from the PyPI, npm and GitHub registries on 2026-12-24. Installed size with dependencies was not measured.

| System | Version, licence, language | Download | Works without a key | Speed found |
|---|---|---|---|---|
| [MemPalace](https://github.com/MemPalace/mempalace) | 3.12.0, MIT, Python 3.10+ | wheel 1.1 MB, ChromaDB 21.7 MB, plus a MiniLM ONNX model | raw and hybrid modes | about 5 minutes for the run on a laptop [vendor claim] |
| [agentmemory](https://github.com/rohitg00/agentmemory) | `@agentmemory/agentmemory` 0.9.40, Apache-2.0, TypeScript | 15.9 MB unpacked, plus dependencies | BM25; local MiniLM optional | not stated |
| [Mem0](https://github.com/mem0ai/mem0) | `mem0ai` 2.2.1, Apache-2.0, Python 3.10+ | wheel 0.4 MB, plus fastembed, spaCy and models | `infer=False` with local embedder and local Qdrant | not stated |
| [Uteke](https://github.com/codecoradev/uteke) | 0.24.2, Apache-2.0, Rust | 24.2 MB for Apple Silicon, plus a model of about 200 MB | yes | 1 to 2 hours for 50 questions on a laptop [vendor] |
| [open-memex](https://github.com/stoneskin/open-memex) | 0.14.0, Apache-2.0, Node 22+ | 3.0 MB unpacked | yes, lexical | not stated |
| [ai-memory](https://github.com/akitaonrails/ai-memory) | 3.8.1, MIT, Rust | needs a Rust build for its evaluation | yes | 1,109 s keyword, 1,854 s with MiniLM, on a Ryzen 9 [vendor] |
| [Hindsight](https://github.com/vectorize-io/hindsight) | `hindsight-api-slim` 1.4.1, MIT, Python 3.11+ | wheel 2.9 MB with many dependencies, embedded Postgres | yes, `HINDSIGHT_API_LLM_PROVIDER=none` forces chunk mode ([docs](https://github.com/vectorize-io/hindsight/blob/main/hindsight-docs/docs/developer/configuration.mdx)) | not stated |
| LangGraph InMemoryStore | `langgraph-checkpoint` 4.3.2, MIT, Python | small | yes, with a local embedder | baseline only |

**MemPalace.** The official runner takes the dataset file, makes a fresh collection per question, stores one document per session and writes ranked ids per question.

```sh
git clone --branch v3.12.0 https://github.com/MemPalace/mempalace && cd mempalace
uv sync --extra dev
uv run python benchmarks/longmemeval_bench.py /path/longmemeval_s_cleaned.json --mode raw --limit 20
uv run python benchmarks/longmemeval_bench.py /path/longmemeval_s_cleaned.json --mode raw --out raw.jsonl
uv run python benchmarks/longmemeval_bench.py /path/longmemeval_s_cleaned.json --mode hybrid_v4 --out hybrid_v4.jsonl
```

Do not pass `--llm-rerank`. Rescore the output on the 470 questions with strict@5, because the runner reports any@5 over 500. It indexes user turns only.

**agentmemory.** The evaluation hides session ids and validates the dataset hash.

```sh
git clone --branch v0.9.40 https://github.com/rohitg00/agentmemory && cd agentmemory
npm install --legacy-peer-deps --ignore-scripts
npm run eval:longmemeval -- --data /path/longmemeval_s_cleaned.json --adapters grep,bm25 --k 10
# BM25 plus local MiniLM: dataset must be at benchmark/data/longmemeval_s_cleaned.json
npx tsx benchmark/longmemeval-bench.ts hybrid
```

The `bm25` adapter is a component test. The `agentmemory` adapter tests the built product and needs the pinned `iii` engine binary. Do not use the `vector` adapter, which calls OpenAI. The `hybrid` script may need install scripts enabled for its ONNX runtime; this was not checked.

**Mem0 with inference off.** Stores each message verbatim with an embedding and a BM25 vector.

```sh
uv venv --python 3.12 --seed && . .venv/bin/activate
uv pip install "mem0ai[nlp]==2.2.1" fastembed
python -m spacy download en_core_web_sm
```

```python
import os
os.environ["MEM0_TELEMETRY"] = "False"        # on by default
os.environ["OPENAI_API_KEY"] = "unused"       # a client object is built at start, but not called
from mem0 import Memory

m = Memory.from_config({
    "embedder": {"provider": "fastembed",
                 "config": {"model": "BAAI/bge-small-en-v1.5", "embedding_dims": 384}},
    "vector_store": {"provider": "qdrant",
                     "config": {"path": "./q", "collection_name": "lme",
                                "embedding_model_dims": 384, "on_disk": True}},
})
m.add([{"role": "user", "content": text}], user_id=question_id, infer=False,
      metadata={"session_id": sid, "turn": i, "date": date})
hits = m.search(query, filters={"user_id": question_id}, top_k=50, threshold=0.0)["results"]
ranked = list(dict.fromkeys(h["metadata"]["session_id"] for h in hits))
```

Notes from the [source](https://github.com/mem0ai/mem0/blob/main/mem0/memory/main.py): the open-source `add` rejects a `timestamp`, so the date must go in metadata; keyword scores only reorder candidates found by vector search; the default threshold of 0.1 must be set to 0; each message is embedded separately. LME-S has about 247,000 messages, so begin with 50 questions and measure.

**Uteke, rescoring only.** Ranked ids for all 500 questions are committed in [`results/default-500q-v0.24.0.jsonl`](https://github.com/codecoradev/uteke/blob/HEAD/benchmarks/longmemeval/results/default-500q-v0.24.0.jsonl), and the [reproduction guide](https://github.com/codecoradev/uteke/blob/HEAD/benchmarks/longmemeval/REPRODUCING.md) contains a short scoring script. To run it live, pass `--strategy default` to `run_eval.py`; the runner's own default is vector only, which is not the published setting. MemPalace commits its rankings too.

**Need an LLM, a hosted service or both** (details in [open_source_engines.md](open_source_engines.md)): Graphiti and Zep, Honcho, Memori, EverOS, LightMem, SimpleMem, A-Mem and MIRIX. Letta is an agent runtime. Cognee builds its graph with an LLM; a local model can replace the key but is heavy for this dataset. Mem0's and Hindsight's headline modes also need an LLM, so a keyless run must be labelled as such. Supermemory Local searches chunks without an LLM but is a closed binary.

### Gaps

- No rival's speed or memory use on an M4 with 24 GB was found.

## Techniques with measured gains and no LLM call per write

### Takeaway

First check that enough distinct sessions reach the final list. Then add a small local embedder, scored by the best turn per session and fused with weights. Treat small rerankers as an experiment, not a default.

### Cited Findings

1. **Fuse BM25 with a local embedder.**
   - Uteke on LME-S: keyword only any@5 91.4 and coverage@5 82.1; vector only coverage@5 85.4; fused 98.3 and 94.5 ([results](https://github.com/codecoradev/uteke/blob/HEAD/benchmarks/longmemeval/RESULTS.md)). Its keyword baseline is weaker than others, so the gain is inflated.
   - AgentIR on LME-S with bge-small: R@5 90.9 to 92.9, R@10 94.6 to 97.7 ([2605.25092](https://arxiv.org/abs/2605.25092)).
   - LoCoMo: Hit@1 64.0 to 75.2 and R@5 83.3 to 89.4 ([2606.04194](https://arxiv.org/abs/2606.04194)).
   - Against: equal-weight RRF lowered LoCoMo Hit@1 from 62.5 to 48.3 (AgentIR, Table 17). Local MiniLM lowered ai-memory's any@5 from 95.3 to 94.3 and any@1 from 85.1 to 76.6, while raising preference questions from 73.3 to 90.0 ([3.8.1 report](https://github.com/akitaonrails/ai-memory/blob/HEAD/docs/benchmarks/longmemeval-s-3.8.1-release.md)).
2. **Score a session by its best turn, not by one averaged vector.**
   - LoCoMo Hit@1 42.7 to 66.4 with e5-large-v2; LME-S subset R@5 92.0 to 95.3 with MiniLM ([2606.04194](https://arxiv.org/abs/2606.04194)).
   - Letting each session vote once, through its best observation, was the main step from 66.2 to 95.1 any@5 in ai-memory's pipeline ([decomposition](https://github.com/akitaonrails/ai-memory/blob/HEAD/docs/benchmarks/longmemeval-s-decomposition-2026-10-12.md)). This repaired a pipeline fault, so it is not an expected gain for others.
3. **Keep a wide, session-diverse candidate list.**
   - Cutting off low-scoring results lost 67 strict questions in gbrain (451 to 384). Fetching more until five distinct sessions were found gained one ([follow-ups, 2026-10-04](https://github.com/garrytan/gbrain-evals/blob/main/docs/benchmarks/2026-10-04-longmemeval-opaque-followups.md)).
4. **Rule-based boosts for keywords, dates and stated preferences.**
   - MemPalace any@5: 96.6 raw, 97.8 with keyword overlap, 98.4 with a date-proximity boost. Pattern-matched preference notes added at write time brought further gains ([notes](https://github.com/MemPalace/mempalace/blob/HEAD/benchmarks/BENCHMARKS.md)). Strict moved from 85.7 on 470 questions to 88.7 on the 424 held-out ones; these are different sets, so the difference is only indicative.
   - Against: YourMemory's temporal boost fired on 28 of 500 questions and gained nothing ([benchmarks](https://github.com/sachitrafa/YourMemory/blob/HEAD/BENCHMARKS.md)). In the LongMemEval paper, time ranges extracted by GPT-4o gained 1.5 to 3.8 points of R@5 on LME-M temporal questions, and an 8B model made results worse ([2410.10813](https://arxiv.org/abs/2410.10813)).
5. **Rerank with a cross-encoder.**
   - Paid Voyage rerank-2.5: strict 434 to 451 of 470, p = .002; temporal 106 to 117 of 127 (gbrain follow-ups).
   - Local mxbai-rerank-large-v1: R@10 90.5 to 98.4 over MPNet, but 0.6 to 1.1 s per query on a GPU. bge-reranker-large lowered R@10 to 88.1 and raised MRR from 0.783 to 0.857 ([2605.28062](https://arxiv.org/abs/2605.28062)).
   - Small ms-marco-MiniLM-L-6-v2: +0.6 points R@5 on LME-S for 74 ms per query (AgentIR), and Hit@1 70.1 to 63.3 on LoCoMo ([2606.04194](https://arxiv.org/abs/2606.04194)).
6. **Index both roles.** User-only indexing answered 11 of 56 assistant-memory questions, both roles 44 of 56 ([2611.02480](https://arxiv.org/abs/2611.02480)) [author-run, end to end]. MemPalace's user-only index scored 92.9 on that question type (its notes). agent-memory, which indexes both, scores 100 any@5 there.
7. **Keyword details.** In open-memex, OR matching instead of AND gave +0.652 MRR, stop words +0.005, prefix matching -0.010 and synonyms 0.000 ([ablation](https://unpkg.com/open-memex@0.14.0/docs/retrieval-ablation-study.md)). Porter stemming gave MentisDB +4.4 points R@5 ([page](https://cloudllm-ai.github.io/mentisdb/longmemeval-benchmark.html)).

### Inferences

- agent-memory's weakest types are multi-session (strict@5 71.9), temporal (78.7) and preference (any@1 33.3). Embeddings have evidence on preference questions, list width on multi-session ones, and rerankers on temporal ones.
- On LME-S an embedder may add only a few questions, because BM25 is already strong. LoCoMo is the better place to see its effect.
- For a small default model, EmbeddingGemma-300M has direct LME-S evidence and good LMEB scores. e5-small-v2 beats bge-small-en-v1.5 on both conversation datasets at the same size.
- Tune on one half of the questions and report the other half. Most published gains above were tuned on the questions they report.

### Gaps

- No measurement of pseudo relevance feedback on LongMemEval or LoCoMo was found.
- No retrieval ablation was found for keeping user and assistant text in separate weighted fields.
- No strict@5 result was found for small local rerankers such as mxbai-rerank-base, bge-reranker-v2-m3 or Qwen3-Reranker-0.6B.
- Papers 2606.15903 (Lethe, 93.8 R@5 on 500 questions) and 2608.12365 (FluctlightDB, 97.6 session recall@8) were not opened. The first is [secondary], the second [snippet only], so neither is in the tables.
