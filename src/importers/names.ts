/**
 * The histories that can be read, by the name of the platform they are filed under. Most specific first: the first that
 * recognises a path takes it, and Markdown is everywhere. Without the readers themselves, for a command that only names them.
 */
export const IMPORTERS = ['agent-memory', 'chatgpt', 'claude', 'codex', 'claude-code', 'markdown'] as const;
export type ImporterName = (typeof IMPORTERS)[number];
