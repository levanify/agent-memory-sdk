# Security

Report problems privately through GitHub's "Report a vulnerability" on this repository, please, and not in a public issue.

## What the design promises

- One person cannot read, change or count another's records. The database enforces this under the application.
- A connection reads only the spaces it was granted. Agents cannot erase, export, edit or manage connections.
- Agents and outside content cannot replace what the user said or confirmed.
- One person's burst of requests waits in its own queue and cannot take every database connection.
- Tokens are stored as hashes. OAuth tokens work only for the MCP address they were made for.
- Known formats of keys and passwords are removed before a turn is stored.
- Erased turns and the facts drawn from them do not come back through retries or imports.

## What it does not promise

- **Memory can still be poisoned.** An agent that was tricked can save a false fact. It is labelled as that agent's, cannot displace yours, and you can mute the agent and all it wrote. Turns that read files or command output are not marked as outside content; only web tools and other MCP servers are.
- **An agent with a shell on your computer can do what you can**, including reading `~/.agent-memory/config.json`, which holds your owner key.
- **Removing secrets is best effort.** Unusual formats get through.
- **Whoever runs the server can read the memory in it.** It is not encrypted against them.
- **On a computer shared by several accounts**, another account could take the port while your server is stopped. Use a server with https there.
- **What an agent has already read cannot be recalled**, and backups keep erased records until they expire.
