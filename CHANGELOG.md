# What changed

The newest version first. A release takes its notes from here. Earlier notes are in the
[releases](https://github.com/levanify/agent-memory-sdk/releases).

## 0.9.0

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
- **You need Node 26.** The container image has it already.
- A compressed Codex session that was cut short is counted as unreadable, no longer as empty.
