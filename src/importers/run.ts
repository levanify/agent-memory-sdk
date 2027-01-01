/** The importers for the command line, which has no Effect of its own. */
import { Effect, Stream } from 'effect';
import { detectImporter, type ImportOptions, importers } from './index.js';
import type { ImporterName } from './names.js';

export { IMPORTERS, newStats } from './index.js';

export const detect = (path: string) => Effect.runPromise(detectImporter(path));
export const read = (name: ImporterName, path: string, options: ImportOptions) => Stream.toAsyncIterable(importers[name].read(path, options));
