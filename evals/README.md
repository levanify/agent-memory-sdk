# Evaluation

Three questions: does search find the right conversation, does the agent then answer better, and does memory keep quiet when it has nothing to add? Version 0.2.0, 24 December 2026.

The data is [LongMemEval-S](https://huggingface.co/datasets/xiaowu0162/longmemeval-cleaned) (cleaned version, MIT). Each question comes with about 50 conversations, of which one to six hold the answer. The 30 questions without an answer are left out, which leaves 470 questions over 116,726 turns.

**What was tuned.** We tuned on 246 of the questions and kept 224 aside. Numbers marked *untouched* come from those 224 only.

## Does search find the right conversation?

```bash
npx tsx evals/longmemeval.ts longmemeval_s_cleaned.json --db postgres://...
```

No model is called. *any@k*: at least one of the right conversations is among the first k. *all@k*: every one of them is. In percent:

| | any@1 | any@5 | all@5 | all@10 |
|---|---|---|---|---|
| **agent-memory 0.2.0** | 90.9 | 98.1 | 88.9 | 95.7 |
| agent-memory 0.2.0, untouched | 89.3 | 97.8 | 88.8 | 95.5 |
| agent-memory 0.1.0 | 86.0 | 97.2 | 86.0 | 91.7 |
| Plain Postgres full text | 68.3 | 93.4 | 76.4 | 90.2 |

The baseline breaks ties at random and moves by up to a point between runs. The full output is in [results.txt](results.txt).

### Next to other systems

All rows are scored by the same rule on the same questions, from the ranking each system produced.

| | any@1 | any@5 | all@5 | all@10 | Needs | Ranking from |
|---|---|---|---|---|---|---|
| **agent-memory 0.2.0** | 90.9 | 98.1 | 88.9 | 95.7 | nothing | our run |
| [MemPalace](https://github.com/MemPalace/mempalace) hybrid v4, 424 questions | 90.1 | 98.3 | 88.7 | 95.8 | a local neural model | its published file |
| MemPalace hybrid v4 + reranking by an LLM | 81.1 | 99.4 | 90.0 | 96.4 | an LLM call per search | its published file |
| [agentmemory](https://github.com/rohitg00/agentmemory) 0.9.40, words only | 87.2 | 97.4 | 87.0 | 92.6 | nothing | our run |
| agentmemory 0.9.40, words and meaning | 84.7 | 96.4 | 85.7 | 94.0 | a local neural model | our run |
| MemPalace raw | 81.7 | 96.6 | 85.7 | 93.4 | a local neural model | its published file; the first 126 questions of our run gave the same results |
| agentmemory's grep baseline | 71.9 | 88.7 | 72.1 | 81.7 | nothing | our run |

Published by others and not checked by us, any@5 / all@5: [gbrain](https://github.com/garrytan/gbrain) with paid embeddings and reranking 99.8 / 95.5, without reranking 98.7 / 93.4; [Uteke](https://github.com/codecoradev/uteke) with a local neural model 98.3 / 87.9. We found no comparable retrieval numbers for Mem0, Zep, Hindsight or Supermemory. They publish answer scores, which depend on the model that answers as much as on the memory. More in the [notes](../research_notes/Portable%20agent%20memory%20system/benchmark_comparison.md).

How to read this:

- Among systems that call no paid model, we are level with the best. Differences of one or two points are noise: one point is five questions.
- With paid embeddings, gbrain finds more. You can set `AGENT_MEMORY_EMBED` to use a paid model here; we have not measured that.
- Several of these systems, ours included, were tuned on questions from this dataset.

### On other data

| | Before (0.1.0) | After (0.2.0) | Gain, 95% interval |
|---|---|---|---|
| [BEAM](https://huggingface.co/datasets/Mohammadta/BEAM) 1M, never used for tuning: right turn first | 26.1 | 33.4 | +4.5 to +10.2 |
| BEAM 1M: share of the right turns in the first 10 | 35.6 | 40.2 | |
| [LoCoMo](https://github.com/snap-research/locomo), 1,535 questions: all@5 | 79.4 | 80.7 | -0.1 to +2.8 |
| LoCoMo: any@1 | 68.1 | 68.2 | -1.8 to +2.0 |

BEAM is built to be hard and most right turns are still missed. LoCoMo hardly moved. agentmemory reports 80.8 for all@5 there, so we are level. These two were run on an offline copy of the ranking formula, which gave the product's own LongMemEval results to within a point.

## Does the agent answer better?

```bash
npx tsx evals/answers.ts longmemeval_s_cleaned.json --recall found.jsonl --n 999
npx tsx evals/answers.ts longmemeval_s_cleaned.json --answer found.jsonl --n 999
npx tsx evals/answers.ts longmemeval_s_cleaned.json --grade found.jsonl --n 999
```

Claude Haiku 5.5 gets what one recall returns, about 1,460 tokens, and answers. Claude Sonnet 5.6 grades. The 224 untouched questions:

| Right answers, in percent | Questions | No memory | 0.1.0 | **0.2.0** | The right conversations in full |
|---|---|---|---|---|---|
| **All** | 224 | 1.7 | 62.5 | **75.9** | 85.3 |
| Something the user said | 23 | | 87.0 | 87.0 | 87.0 |
| Something the agent said | 28 | | 75.0 | 82.1 | 92.9 |
| A fact that changed | 33 | | 78.8 | 87.9 | 87.9 |
| Dates and order | 62 | | 64.5 | 75.8 | 88.7 |
| Several conversations together | 64 | | 40.6 | 64.1 | 79.7 |
| The user's taste | 14 | | 50.0 | 71.4 | 71.4 |

The gain is 13.4 points (95% interval 8.0 to 18.8): 36 questions won, 6 lost. *No memory* was run on 120 of the questions. The last column is the most this model can reach, since it gets exactly the conversations that matter and nothing else.

Better ranking alone did almost nothing here: on 120 of these questions it moved the score from 61.7% to 62.5%. The right turn was found, but the stretch shown was the one with the most matching words, usually in the agent's long reply, and not the user's sentence that held the fact. Showing the user's own words first raised the share of questions with all the evidence in view from 47.8% to 73.7%, at the same length. That is where the gain comes from.

A first version of this test asked the small model for a one-word verdict, and it graded the same answer differently from one call to the next. The stronger grader explains itself first, and we agreed with it on all 18 answers it marked wrong in the set we read through.

Do not compare these percentages with those that other projects publish. They use other models to answer and to grade, and often five times as much text.

## Does it keep quiet?

Hooks ask before every prompt, so speaking up without reason costs every session.

| Asked, without the user asking for memory | 0.1.0 | 0.2.0 |
|---|---|---|
| A question about this history: brings up the right conversation | 51.5% | 76.2% |
| A question about someone else's history: speaks up | 15.3% | 14.0% |
| A long prompt from someone else's history: speaks up | 91.5% | 6.4% |

The 91.5% is from the offline copy, untouched half, because the check is new. Some foreign questions do touch a topic the history holds, so 14% is an upper bound on mistakes.

## How fast?

On a busy laptop with Postgres 18 in Docker, median of 15 calls, old and new in turn:

| | 0.1.0 | 0.2.0 |
|---|---|---|
| 250 turns, short question | 39 ms | 64 ms |
| 47,000 turns (2.6 years at 50 a day), short question | 236 ms | 531 ms |
| 47,000 turns, a 3,000-character prompt | 355 ms | 665 ms |

Search by meaning reads all of a person's vectors, so it grows with their history. A vector takes 1 KB per turn.

## What this does not tell you

- How it does on your conversations. These are synthetic chats, not coding sessions.
- How it does in other languages. Search by meaning is English only, and every benchmark here is in English.
- What happens when the agent searches several times, which it can. Only one recall was measured.
