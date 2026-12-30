/**
 * What one turn is, for the hook that sees it happen and for the importer that reads about it later. If the two
 * disagreed, a turn would be kept twice, and one that was erased would come back by import.
 */

/** A prompt nobody answered belongs to the turn that is answered next. Sent once more, it is not said twice. */
export const withPrompt = (before: string, prompt: string): string => (before.endsWith(prompt) ? before : [before, prompt].filter(Boolean).join('\n\n'));

/** How Claude Code names a turn, in its transcript and at the end of a turn to a hook: by the last prompt in it. */
export const claudeTurn = (record: { promptId?: unknown; prompt_id?: unknown }): string | undefined => {
  const id = record.promptId ?? record.prompt_id;
  return typeof id === 'string' && id ? id : undefined;
};

/**
 * Claude Code also submits prompts of its own: a background task or a subagent reporting back, a message from another
 * session. The docs say so but not how to tell; these opening tags are what it was seen to send.
 */
export const reportsBack = (prompt: string): boolean => /^\s*<task-notification\b/.test(prompt);
export const machineMade = (prompt: string): boolean => reportsBack(prompt) || /^\s*<(cross-session-message|teammate-message)\b/.test(prompt);
