# What changed

The newest version first. A release takes its notes from here. Earlier notes are in the
[releases](https://github.com/levanify/agent-memory-sdk/releases).

## 0.11.1

Released on 1 January 2027. Fixed: when a program that serves Memory itself closes it while a change is under way,
whoever sent the change now hears that it may have been saved. Before, they heard "Try again soon". An agent gets a
proper answer to its call, and the log has a line for each request that was cut off. Nothing has to be set, and
nothing that is stored changes.

## 0.11.0

Released on 1 January 2027. Memory is built anew with Effect. The tools, the addresses, the commands, the hooks and the database
are the same.

**To upgrade:** update Agent Access to 0.5.1 first, because it repairs a security fault, then this. Make a backup, as before every
upgrade. The database does not change. To go back, install 0.10.0 and start it with the same database. It has the older client of
Agent Access, without the repair.

**What breaks, for programs that run memory inside themselves.** If you only use the server, the command or the hooks, nothing here
is about you.

- What goes wrong is no longer a `MemoryError`. `code` and `message` are the same, so look at `code`. Input that is wrong has the
  code `invalid`, and is no longer a `ZodError` with `issues`: its `message` names the fields. A database that is away has the
  code `unavailable`, and no longer that of the network.
- `createApp` gives `fetch`, `request` and `routes`, and is no longer a Hono app. `database` takes an address or a layer with the
  database, no longer an open one.
- The pages are in `dist/web`, no longer in `web`. Give that as `webDir`.
- `service.db` gives numbers for `numeric` columns, and with a Postgres server for `bigint` too, no longer text. Its values have a
  type: `unknown[]` does not compile.
- `Service.open` refuses at once when `people` is missing.
- `exportLines()` is for `for await`. It no longer has a `next()` of its own.
- `close()` finishes what has begun, but no longer waits without limit. A call that takes longer than 8 seconds is stopped. When
  something hangs, for instance behind a locked database, `close()` returns after about 10 seconds. That also holds for a round of
  the background work. Do not count on work that was left then being saved.
- What is asked after `close()` is refused at once. Over HTTP, from `createApp`, that is status 503 with the code `closed`, and
  nothing in the log. It was 500, with a line in the log for each.

**What is better**

- The client of Agent Access is 0.5.1. When somebody proves that an address is theirs, a session here that another person had
  opened for it ends at once.
- **Fixed: a fact could disappear when a muted connection was heard again.** That connection had replaced the fact, you saw the
  old and the new one side by side while it was muted, and you forgot the new one. Then the old one went too. It was not erased:
  it is still in the database, as replaced. It stays visible now.
- **Fixed: a hook lost the turn** when the file with the state of its session was damaged. It starts with an empty state now.
- Fixed in the dashboard: a change that was saved after you left its page put the address of the old page back; opening another
  record while you edited one showed it empty; the page did not show that something was erased if the dialog was closed early; a
  page that could not be loaded again said nothing.
- A connection to Postgres that takes longer than 10 seconds is given up.
- An agent that calls a tool that does not exist reads "There is no such tool."
- `agent-memory-sdk/effect` is new, for programs with Effect. `connections.forPerson` gives what `Memories.memory` asks for.
  `agent-memory-sdk/server` still gives promises.

**Known limits**

- An installation is larger: about 150 MB, no longer 60 MB. The download stays at 7 MB.
- The server and `agent-memory import` start about half a second later, and an answer of the server takes 1 to 3 ms more of the
  processor. Hooks and the other commands do not load the new part and start as fast as before.
- When `close()` leaves something behind, a warning in the log says so. Its number, "Work left behind", can be too low, even 0.

## 0.10.0

- **A server opens at most 5 connections to Postgres, no longer 10.** Set `AGENT_MEMORY_DB_POOL` if it needs more. A value that
  is not a whole number from 1 now stops the server with a message. Whoever runs `Service` in a program of their own passes
  `pool` instead: that setting is read by the server only.
- **The database login needs no special rights.** It has to own its database and have `CREATEROLE`. Where pgvector is left to
  an admin, they run `create extension vector` once. A pooler such as PgBouncer in transaction mode works too. This is now
  tested, and described in [self-hosting](docs/self-hosting.md#on-a-cloud).
- **Fixed: two containers could open the same embedded database at once and destroy it**, for example during an update. The
  second is refused now. This does not hold for a folder of a Mac or Windows computer that Docker Desktop gives to two
  containers.

The database stays as it is. There is nothing to do.

## 0.9.0

- **Copy the database before you upgrade: 0.8.0 does not open it afterwards.** Do this while 0.8.0 is still installed. On
  your own computer: `agent-memory stop`, then `cp -R ~/.agent-memory/data ~/.agent-memory/data-0.8.0`. With Postgres, stop
  the containers, then `pg_dump -Fc "$AGENT_MEMORY_DATABASE_URL" > agent-memory-0.8.0.dump`. How to go back is in
  [self-hosting](docs/self-hosting.md#people-backups-upgrades). Delete the copy when you no longer need it: it still holds
  what you erase later.
- **The Memory panel comes from this server.** Chat apps that show MCP Apps open it with `recall`: search, open, remember and
  forget. A connection that may only read is offered no change.
- **Admins see that agents used memory, never what.** Each time an agent recalls, remembers or forgets something in an
  organization, over MCP or the HTTP API, Agent Access is told: what it did, how it ended and how long it took. No id and no
  text goes with it, and nothing is reported about a memory that belongs to no organization.
- **Nothing you remember gets into the server's log.** An error of the database, of a parser or of a model could repeat
  your words there. Now the log names only the kind of error and where it happened. Agents get "Something went wrong on the
  server." instead of the raw error.
- **Erasing a memory takes every copy of its words.** Something that was forgotten, saved again and then erased used to stay
  as a hidden copy, which an export still held.
- **What you erased, forgot or corrected stays that way when a file is imported again.** That also holds for a fact with a
  secret in it, and for a Claude Code conversation in which you pressed Esc or a background task reported back. Such turns
  are no longer stored twice either. An erased conversation may go on: what is said in it later is kept.
- **Erasing takes nothing else along.** A fact that you stated yourself, or that rests on another turn, stays.
- **A forgotten fact is no longer shown as "was" inside the fact that replaced it.**
- **Muting an agent undoes what it did to the facts of others.** Facts that it replaced are back, what somebody else said
  too stays, and what was drawn from its turns together with those of others is drawn again without them. Unmute it, and its
  changes count again. What it had forgotten stays forgotten.
- **Turns that wait are sent only to the memory they were meant for.** After connecting to another server they used to go
  there. `agent-memory status` says how many are kept back. Connecting again with the same key keeps them on their way.
  Turns that were waiting before this version do not say where they belong and are not sent, also not by connecting again;
  import the conversations of that agent to get them.
- **An error no longer repeats your words** in a failed export or in what the dashboard says about distilling.
- **An agent that may only write learns nothing from it.** It gets back what it sent, and can no longer replace or forget.
- **You need Node 26.** The container image has it already.
- A compressed Codex session that was cut short is counted as unreadable, no longer as empty.
