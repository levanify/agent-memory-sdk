/** The database alone, as the server opens it, for tests of what is in it. */
import { Database } from '@agent-kit/database/effect';
import { bridge } from '@agent-kit/product/effect';
import * as connections from '../src/core/connections.js';
import { databaseAt, type DbOptions } from '../src/core/db.js';

export async function openDb(url: string, options: DbOptions = {}) {
  const { run, close } = bridge(databaseAt(url, options));
  const { promises } = await run(Database).catch(async (e: unknown) => { await close(); throw e; });
  return {
    admin: { query: promises.query },
    asUser: <T>(userId: string, work: (sql: Pick<typeof promises, 'query'>) => Promise<T>) => promises.transaction(work, { as: { role: 'agent_memory_app', settings: { 'app.user_id': userId } } }),
    connections: { forPerson: (whose: Parameters<typeof connections.forPerson>[0]) => run(connections.forPerson(whose)), list: (userId: string) => run(connections.list(userId)) },
    close,
  };
}
