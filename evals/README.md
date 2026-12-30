# Evaluation

Four questions: does search find the right conversation, does the agent get to see what the answer rests on, does it then answer better, and does memory keep quiet when it has nothing to add? Versions 0.2.0 to 0.4.0, 24 December 2026.

The data is [LongMemEval-S](https://huggingface.co/datasets/xiaowu0162/longmemeval-cleaned) (cleaned version, MIT). Each question comes with about 50 conversations, of which one to six hold the answer. The 30 questions without an answer are left out, which leaves 470 questions over 116,726 turns.

**What was tuned.** We tuned on 246 of the questions and kept 224 aside. Numbers marked *untouched* come from those 224 only.

## Does search find the right conversation?

```bash
npx tsx evals/longmemeval.ts longmemeval_s_cleaned.json --db postgres://...
```

That is search as it comes, and no model is called. With the [free local reranker](../docs/self-hosting.md#better-search-with-a-local-model), which is off unless you switch it on, add `--rerank <folder>`. *any@k*: at least one of the right conversations is among the first k. *all@k*: every one of them is. In percent:

| | any@1 | any@5 | all@5 | all@10 |
|---|---|---|---|---|
| **agent-memory 0.3.0, reranker on** | 97.0 | 99.8 | 96.6 | 98.9 |
| agent-memory 0.3.0, reranker on, untouched | 97.3 | 99.6 | 95.5 | 98.7 |
| **agent-memory 0.2.0 and 0.3.0** | 90.9 | 98.1 | 88.9 | 95.7 |
| agent-memory 0.2.0 and 0.3.0, untouched | 89.3 | 97.8 | 88.8 | 95.5 |
| agent-memory 0.1.0 | 86.0 | 97.2 | 86.0 | 91.7 |
| Plain Postgres full text | 68.3 | 93.4 | 76.4 | 90.2 |

The baseline breaks ties at random and moves by up to a point between runs. The full output is in [results.txt](results.txt).

### Next to other systems

All rows are scored by the same rule on the same questions, from the ranking each system produced.

| | any@1 | any@5 | all@5 | all@10 | Needs | Ranking from |
|---|---|---|---|---|---|---|
| **agent-memory 0.3.0, reranker on** | 97.0 | 99.8 | 96.6 | 98.9 | a local neural model | our run |
| **agent-memory 0.2.0 and 0.3.0** | 90.9 | 98.1 | 88.9 | 95.7 | nothing | our run |
| [MemPalace](https://github.com/MemPalace/mempalace) hybrid v4, 424 questions | 90.1 | 98.3 | 88.7 | 95.8 | a local neural model | its published file |
| MemPalace hybrid v4 + reranking by an LLM | 81.1 | 99.4 | 90.0 | 96.4 | an LLM call per search | its published file |
| [agentmemory](https://github.com/rohitg00/agentmemory) 0.9.40, words only | 87.2 | 97.4 | 87.0 | 92.6 | nothing | our run |
| agentmemory 0.9.40, words and meaning | 84.7 | 96.4 | 85.7 | 94.0 | a local neural model | our run |
| MemPalace raw | 81.7 | 96.6 | 85.7 | 93.4 | a local neural model | its published file; the first 126 questions of our run gave the same results |
| agentmemory's grep baseline | 71.9 | 88.7 | 72.1 | 81.7 | nothing | our run |

Published by others and not checked by us, any@5 / all@5: [gbrain](https://github.com/garrytan/gbrain) with paid embeddings and reranking 99.8 / 95.5, later recounted as 100 / 96.0, without reranking 98.7 / 93.4, later 92.3 for the second; [Uteke](https://github.com/codecoradev/uteke) with a local neural model 98.3 / 87.9. We found no comparable retrieval numbers for Mem0, Zep, Hindsight or Supermemory. They publish answer scores, which depend on the model that answers as much as on the memory. More in the [notes](../research_notes/Portable%20agent%20memory%20system/benchmark_comparison.md).

How to read this:

- With the reranker on, 454 of the 470 questions have every right conversation in the top five. The best we have found published is gbrain with paid embeddings and a paid reranker: 449 at first, and 451 or 452 in [its recount of October 2026](https://github.com/garrytan/gbrain-evals/blob/main/docs/benchmarks/2026-10-04-longmemeval-opaque-followups.md). For at least one right conversation it has 470 where we have 469. That is a tie, and ours is free.
- In this dataset the ids of the conversations with the answer begin with `answer_`, which gave them away to some systems. Ours never searches or shows an id, and 23 questions run again with the ids hidden gave the same order.
- Without it, we are level with the best of those that call no paid model. Differences of one or two points are noise: one point is five questions.
- The reranker was chosen on the tuning questions, but we looked at the total of the *untouched* ones several times on the way. That can flatter a result a little.
- The run waited for the reranker however long it took. The product gives it six seconds and answers without it after that. One search at a time on an Apple M4 took 1.7 to 3.3 seconds. In the run two at a time shared the chip with other work, and half took more than eight.
- Several of these systems, ours included, were tuned on questions from this dataset.

### How the reranker was chosen

all@5 on the 246 tuning questions, with an offline copy of the ranking: 90.2 without one, 94.3 to 95.5 with the ms-marco-MiniLM models, 95.5 to 95.9 with `ettin-reranker` in its two smallest sizes, 97.2 to 97.6 with its 68-million size, and no more with the next one up. Larger models of other makers were too slow for a laptop.

It reads the best 60 results, at most three of one conversation, each with its date and what the user said just before. Its score is added to ours. A bonus for variety, other ways to cut the text and reserved places for dated turns gained nothing.

### On other data

| | Before (0.1.0) | After (0.2.0) | Gain, 95% interval |
|---|---|---|---|
| [BEAM](https://huggingface.co/datasets/Mohammadta/BEAM) 1M, never used for tuning: right turn first | 26.1 | 33.4 | +4.5 to +10.2 |
| BEAM 1M: share of the right turns in the first 10 | 35.6 | 40.2 | |
| [LoCoMo](https://github.com/snap-research/locomo), 1,535 questions: all@5 | 79.4 | 80.7 | -0.1 to +2.8 |
| LoCoMo: any@1 | 68.1 | 68.2 | -1.8 to +2.0 |

The reranker on every fourth LoCoMo question (384), before and after: any@1 70.8 to 84.6, any@5 91.7 to 96.1, all@5 80.5 to 87.0. That it reads the date and the message before was decided partly on these questions, so this is not a clean test.

BEAM is built to be hard and most right turns are still missed. LoCoMo hardly moved. agentmemory reports 80.8 for all@5 there, so we are level. These were run on an offline copy of the ranking formula, which gave the product's own LongMemEval results to within a point.

## Does the agent see what the answer rests on?

```bash
npx tsx evals/answers.ts longmemeval_s_cleaned.json --recall found.jsonl --n 999
```

Finding a conversation is not enough if the text handed over leaves out the sentence that matters. The dataset marks the messages each answer rests on. This counts the questions where every one of them is in what one recall returns, nearly word for word. No model is called, and the reranker is off.

| All the evidence in view, in percent | Tokens | 246 tuning questions | 224 untouched |
|---|---|---|---|
| 0.2.0 and 0.3.0 | 1,460 | 76.0 | 74.1 |
| **0.4.0** | 3,540 | 91.9 | **90.6** |
| 0.4.0, held to 3,000 tokens | 2,840 | 87.0 | 87.5 |
| The first five conversations in full | 16,200 | 91.1 | 92.4 |

The order of the results is the same as before for every question; only what is shown of them changed. Showing the best two at more length did most of it, because long messages had been cut off. The rest comes from adding the user's other messages in the same conversations.

The idea is from [gbrain](https://github.com/garrytan/gbrain-evals/blob/main/docs/benchmarks/2026-09-30-evidence-delivery.md), which measured that a model answers 361 of 400 questions with whole conversations and 253 with the matching passages alone. **We have not measured answers with 0.4.0.** This says what the model gets to read, not what it makes of it.

`pnpm bench` asks the same of a small made-up history, [evidence.ts](evidence.ts), and needs no download. It shows what a change broke and where, not how good memory is.

## Does the agent answer better?

```bash
npx tsx evals/answers.ts longmemeval_s_cleaned.json --recall found.jsonl --n 999
npx tsx evals/answers.ts longmemeval_s_cleaned.json --answer found.jsonl --n 999
npx tsx evals/answers.ts longmemeval_s_cleaned.json --grade found.jsonl --n 999
```

This was measured with 0.2.0 and without the reranker, and not repeated since. Claude Haiku 5.5 gets what one recall returns, about 1,460 tokens, and answers. Claude Sonnet 5.6 grades. The 224 untouched questions:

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
