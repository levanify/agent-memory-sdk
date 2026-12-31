/** For a program that is written with Effect and runs memory inside itself. With promises, take `agent-memory-sdk/server`. */
/** Whose memory it is: `forPerson` and `forAgent` give what `Memories.memory` asks for. */
export * as connections from './core/connections.js';
export { databaseAt, type DbOptions } from './core/db.js';
export { type Distils, type Embeds, modelsFrom, type Rereads } from './core/models.js';
export { logTo } from './core/problem.js';
export { Memories, type MemoriesOptions } from './core/service.js';
export type { Memory } from './core/engine.js';
export { type AppOptions, memoryApp } from './server/http.js';
export { SCOPES } from './server/callers.js';
export { readProviders } from './settings.js';
