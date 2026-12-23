# Evaluation

## Does search find the right conversation?

[LongMemEval-S](https://huggingface.co/datasets/xiaowu0162/longmemeval-cleaned) (cleaned version, MIT): each question comes with about 50 conversations, of which one to six hold the answer. We load each history as a separate user and check which conversations the question brings up. No model is called. The 30 questions without an answer are left out.

```bash
npx tsx evals/longmemeval.ts longmemeval_s_cleaned.json --db postgres://...
```

All 470 questions, 116,726 turns, words only, 24 December 2026. Share of questions, in percent:

| | any@1 | any@3 | any@5 | any@10 | all@3 | all@5 | all@10 |
|---|---|---|---|---|---|---|---|
| **agent-memory** | 86.0 | 94.7 | 97.2 | 98.9 | 77.2 | 86.0 | 91.7 |
| Plain Postgres full text | 67.9 | 88.9 | 93.4 | 97.0 | 62.8 | 76.2 | 89.8 |

*any*: at least one of the right conversations is among the first k. *all*: every one of them is. The baseline breaks ties at random and moves by up to a point between runs. The full output is in [results.txt](results.txt).

Weak spots: preference questions ("suggest a hotel", where the taste was mentioned months ago in other words) find the right conversation first only 33% of the time, and plain Postgres does better there (40%). Questions that need several conversations get all of them in the top 5 for 72%, and plain Postgres is slightly ahead there at 10 (86.8% to 83.5%).

## Does it keep quiet?

Hooks ask before every prompt, so speaking up without reason costs every session. We ask each history its own question, and one that belongs to someone else.

| | speaks up |
|---|---|
| Its own question | 55.7%, with the right conversation in 51.5% |
| Someone else's question | 15.3% |

The threshold was chosen on 79 of the questions, comparing 14 rules. At the earlier, looser setting memory spoke up for 51% of foreign questions there. Some foreign questions do touch a topic the history holds, so 15% is an upper bound on mistakes. What is missed can still be found by the model with the recall tool.

## How fast?

On a laptop with Postgres 18 in Docker, one person with 50,000 turns (about 2.7 years at 50 a day), median of five calls: brief 12 ms, recall of a short question 60 ms, recall for a 3,000-character prompt 233 ms, storing a turn 25 ms. In a separate test, a person with 200,000 turns on a server that also held 10,000 others waited 0.2 to 0.6 s for a recall; part of that has been fixed since and was not measured again.

## What this does not tell you

- Whether agents answer better. That needs a model to answer and another to judge, and we have not run it.
- How it does on your conversations. These are synthetic chats, not coding sessions.
- How search by meaning changes the numbers. It should help most with preference questions.
