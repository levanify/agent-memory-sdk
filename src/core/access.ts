/** What a connection may see, and how that is said in SQL. The one place for both. */

/** Its spaces, minus everything written by connections the user muted. */
export interface View { spaces: string[] | null; muted: string[] }

/** The condition for rows of `alias`, given the numbers of the parameters that hold a View. */
export const visible = (alias: string, spaces: number, muted: number): string =>
  `($${spaces}::text[] is null or ${alias}.space = any($${spaces}::text[])) and (${alias}.client_id is null or ${alias}.client_id::text <> all($${muted}::text[]))`;

/** Prefix for a user's words in the shared text index. */
export const wordPrefix = (userId: string): string => userId.replaceAll('-', '').slice(0, 12);
