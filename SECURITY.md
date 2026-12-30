# Security

Report problems privately through GitHub's "Report a vulnerability" on this repository, please, and not in a public issue.

## What the design promises

- One person cannot read, change or count another's records. The database enforces this under the application.
- What somebody keeps for themselves and what they keep in an organization never meet. An agent reaches only the one it was allowed in, and somebody who leaves an organization no longer reaches what they kept there.
- Who somebody is and what an agent may do is asked of Agent Access on every request, and again before each batch of background work.
- An agent that may only read is offered no tool that changes anything.
- A connection reads only the spaces it was granted. Agents cannot erase, export, edit or manage connections.
- Agents and outside content cannot replace what the user said or confirmed.
- One person's burst of requests waits in its own queue and cannot take every database connection.
- This server keeps no passwords, sessions or keys of its own. A server you have to yourself keeps one owner key, in a file only you can read.
- Nothing of a memory gets into the log of the server, or into what Agent Access is told about the calls of agents.
- Known formats of keys and passwords are removed before a turn is stored.
- Erased turns and facts, and the facts drawn from those turns, do not come back through retries or imports.

## What it does not promise

- **Memory can still be poisoned.** An agent that was tricked can save a false fact. It is labelled as that agent's, cannot displace yours, and you can mute the agent, which hides all it wrote and brings back what it replaced. Turns that read files or command output are not marked as outside content; only web tools and other MCP servers are.
- **An agent with a shell on your computer can do what you can**, including reading `~/.agent-memory`, which holds your owner key.
- **Removing secrets is best effort.** Unusual formats get through.
- **Whoever runs the server can read the memory in it.** It is not encrypted against them. Whoever runs Agent Access decides who is who, and so could sign in as anyone.
- **With an owner key there is one key for all your agents.** They say themselves which one they are, so an agent could pass for another of yours.
- **On a computer shared by several accounts**, another account could take the port while your server is stopped. Use a server with https there.
- **What an agent has already read cannot be recalled**, and backups keep erased records until they expire.
