# Architecture

One Node process and one Postgres. On a laptop the Postgres is embedded ([PGlite](https://pglite.dev)), its files are in `~/.agent-memory/data`, and a lock beside them lets only one process open it. The SQL is the same.

```
src/types.ts      the contract every part shares
src/core/         storing, searching, distilling. No HTTP.
src/server/       HTTP and MCP, and who is calling. No rules about memory.
src/adapters/     what is installed into each agent, and the hook it runs
src/client/       library for your own agent
src/importers/    readers for old histories
web/              the dashboard, and the panel for chat apps: TypeScript without a framework. `pnpm build` takes the types off
```

The server and everything below it is written with [Effect](https://effect.website). What the hooks and the command line load is plain Node code, because it starts at every prompt. `src/runtime.ts` is the one place where promises and effects meet: `agent-memory-sdk/server` gives promises, and `agent-memory-sdk/effect` the services themselves.

Imports go one way, and `pnpm run lint` refuses the others. `types.ts` imports nothing of ours. `core/` does not know HTTP. `server/` uses `core/`. `client/` depends on nothing but types, because hooks load it before every prompt. `adapters/` and `importers/` use the client or plain data, never the engine.

Inside `core/`, a request goes through `engine.ts`, which decides who may do what:

```
engine.ts      one connection's view of one person's memory. Every rule about access is here.
  access.ts      what a connection may see, as SQL
  facts.ts       the only code that adds or closes a fact
  search.ts      ranking; candidates.ts finds what is ranked, when.ts reads dates, meaning.ts compares meaning
  transfer.ts    export and restore
distill.ts     turns into facts, in the background
service.ts     wires the above together
whose.ts       whose memory it is, and the one rule for who gets to it; connections.ts keeps what an agent may see there
schema.ts      migrations; db.ts runs them, on a server or embedded
problem.ts     what went wrong, for the person and for the log
```

The dashboard has one model. `update()` takes the model and a message and gives the next model and what to do now, and touches neither the network nor the page. The views turn the model into markup, `perform.ts` does what has to be done, and `draw.ts` is the only code that makes elements.

Input is checked once, against a schema in `types.ts` that the server, the client library and the engine share.

## People and agents

Agent Access, or on your own computer a single owner key, says who is calling: which person, which agent, for which organization, and whether it may read or change. The client `@agent-access/client` is asked on every request. This server knows no email address, password or session, and stores of all this only ids, and the name an agent had when it first came.

A person has one memory of their own and one in each organization they belong to. Each is a row in `users`, found by the pair of person and organization, and everything below is about one of them. An agent that was allowed for an organization reaches that memory only, and one that was allowed for "only me" the person's own. In the dashboard the person chooses.

An agent's row in `clients` holds what the person decided about it here: its spaces, its name, whether it is muted. It is found by the agent's id in Agent Access. Taking access away happens there; the row stays, because what the agent wrote still says where it came from.

How an agent identified itself decides its channel. Somebody made a key by hand and put it on a computer, where a hook reports whole turns with it. An app that signed in is a chat app, and can only save what it chose to.

## Two kinds of record

**Event**: one finished turn, word for word, as a platform reported it. **Fact**: one short sentence worth carrying forward, said outright or distilled from events, with links to them.

Everything an agent sees is computed from these two. If distilling improves one day, it can be run again over the same events.

## Writing

A hook writes the finished turn to a small queue on disk and sends it. The server removes known kinds of secrets and anything it injected itself, then stores the turn under the key platform + session + turn. Sending it twice, by the same or another route, stores it once. If the agent resumed and reports the turn again with more, the new part is added. No model is involved, and the turn can be found as soon as the call returns.

## Search

Words are split in one place for storing and asking: English is stemmed, `parseConfigFile` is also found by "config", and languages without spaces are split into pairs of characters. Each word is stored with a short prefix per user in one shared index, so a search never walks through other people's rows.

The rarest words of the question choose the candidates, along with the 100 records nearest in meaning and those from the days the question names ("last Tuesday", "two weeks ago", "in March"; English only). If every word is common, the candidates are the turns that hold the rarest few together, and the newest that hold any.

Each candidate gets one score. The first part is BM25 as a share of what a record holding every word asked would score, so words that nobody ever used count against a match. The second part is 0.75 times the similarity in meaning, where a turn's meaning is the user's words plus 0.4 of the reply. A turn from a day the question names gets 0.2 more. Recent records, the current project and facts get a little extra.

Meaning comes from a [table of word vectors](../models/README.md) that ships with the package. It takes a tenth of a millisecond per turn and needs no network, so it always runs. It knows English; other languages go by words, unless an embedding model is set. There is no approximate vector index: one person has thousands of rows, not billions, and shared approximate indexes lose results for small users.

What is shown of a turn matters as much as finding it. The user's own words come first and nearly whole, because that is where people state facts about themselves, and the best passage of the agent's reply fills the rest. Up to 12 results share 4,000 tokens: the first two get up to 2,500 characters each and the others 500. What is left goes to the rest of what the user said in the same conversations, because an answer is often spread over several messages of which one matched. That shows about as much of the evidence as whole conversations would, in a quarter of the text. With a small budget, as hooks have, the first two get 1,000 characters and nothing is added around them.

**Rereading.** With a reranker switched on, the best 60 candidates, at most three from one conversation, are read again by a small neural model that sees the question and the passage together: the date, what the user said just before, the user's words and the start of the reply. Its score, brought to our scale, is added to the score above. It is optional because it needs a 300 MB runtime. It runs in a process of its own, because it keeps a processor busy for seconds and runs the code of others, and that process gets none of the server's keys. It takes one search at a time, outside any database transaction, and has six seconds. If it is missing, late or broken, the order above stands, and a process that ends is started again after a minute. Turns that were not read because their conversation had three already come after those that were. `auto` never uses it.

Two modes. `search` returns the best there is. `auto`, which hooks call before every prompt, returns something only if words and meaning together reach 0.7, and nothing if more than 20 records do, because then it is routine work. Usually it returns nothing. How these numbers were chosen is in [evals](../evals/README.md).

## The brief

Facts and recent conversation titles, picked by fixed rules within a token budget: preferences, who the user is, this project, other work. Among equally trusted facts the one said last comes first, and saying a fact again counts, so a standing preference does not fade behind newer ones. No model writes it, so it cannot drift, and equal facts give equal text, which keeps prompt caches valid.

## Distilling

Optional. A user's pending turns are due when there are about 20,000 tokens, or 2,000 and an hour of quiet, or after a day. A worker takes a lease and reads up to 12,000 tokens at a time from one space, next to the known facts they may touch. The answer is new facts, which old ones they replace, which known ones the user said again, and contradictions.

- What is pending is a column on the turn, not a queue. A crash or a bad answer loses nothing.
- If the model refuses a batch, it is halved until the one bad turn is alone. That turn is given up, and stays searchable, only if the model handled others in the same run. A model that is signed out or misconfigured gives up nothing.
- Facts and "this was read" are saved in one transaction. If the user erased something meanwhile, the answer is dropped.
- Failures wait longer each time, up to a day.
- Before each batch the worker asks whether the person still belongs where the memory is. If not, it stays as it is.
- Where Agent Access counts credits, the most a call can cost is held before it and what it used is taken after it, from the person in that organization. What is only the person's own belongs to no organization, and only the monthly limit holds there.

## Trust

| | |
|---|---|
| confirmed | the user said or confirmed it in the dashboard or CLI |
| user | the user typed it, reported by a hook on their machine |
| agent | an agent's own words, and all imports |
| external | the turn read web pages, mail or other tools' output |

The server assigns this from the channel, never from the text. A distilled fact takes the lowest trust of its turns, and counts as the user's only if the model can quote the user's words and the server finds that quote in what the user typed. For a turn that read outside content, the distiller never sees the agent's half.

A fact can replace only facts of equal or lower trust. Otherwise it is marked disputed, shown to no agent, and waits for the user. The agent that saved it is told so.

This limits poisoning. It does not end it. See [SECURITY.md](../SECURITY.md).

## Keeping people apart

Every memory table has `user_id` first in its key and row-level security. Requests run as a role with no other rights, so a query that forgets its filter returns nothing. Postgres will not use a text index under row-level security, so three short functions per table step around it and apply the filter themselves.

Within one person, each connection writes to one **space** and reads the spaces it was granted. Projects only affect ranking.

## Erasing

Erasing a turn removes it, every fact resting on it, and those facts' vectors and history. Facts that also rested on other turns can be written again from those. A key and a hash without content remain, so a late retry or an import cannot bring it back. The receipt names the connections that may already have read it, because what an agent has seen cannot be recalled. A fact that was replaced stays closed even if what replaced it is erased, since nobody has said it is true again; the user can restore it. Backups keep their copy until they expire.

One file, `src/core/gone.ts`, knows what is gone, and every way in asks it: a hook, an import, an export put back, and the model that reads turns again. Erasing a conversation marks the conversation up to that moment too, because an import may find turns in it that never arrived. An import also leaves out a fact that was forgotten, or replaced later than the file says. Whoever says it again in person means it, and the mark goes.

Muting a connection hides what it wrote. `src/core/muting.ts` also undoes what it did to others: a fact that only it had replaced is believed again, a fact that somebody else said too becomes theirs, and one that rests on its turns and on those of others is drawn again from the others. Unmuting turns all of that around.

## Left out on purpose

- **A graph database.** Published tests show little gain over flat search for this use, and it is a second system to run.
- **A model call per message, or a wiki rewritten by a model.** Ten to twenty times the cost, and each rewrite loses something.
- **Syncing with the memory inside ChatGPT or Claude.** No vendor offers an interface for it.
- **Shared team memory.** It needs rules about who may teach whom what. Not in this version.
