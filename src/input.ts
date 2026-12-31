/** Everything that comes from outside is read here, with the schemas of types.ts. */
import { explain, reading } from '@agent-kit/product/effect/schema';
import { Result, Schema } from 'effect';
import { MemoryError } from './types.js';

/** What was sent, as the program uses it, or what is wrong with it. That names fields, and never what was in them. */
export const read = <S extends Schema.ConstraintDecoder<unknown>>(schema: S): (input: unknown) => Result.Result<S['Type'], MemoryError> => {
  const decode = Schema.decodeUnknownResult(schema, reading);
  return (input) => Result.mapError(decode(input), (error) => new MemoryError('invalid', explain(error).map((p) => `${p.path.join('.') || 'body'}: ${p.message}`).join('; ')));
};
/** The same for code that still throws. */
export const readOrThrow = <S extends Schema.ConstraintDecoder<unknown>>(schema: S): (input: unknown) => S['Type'] => {
  const of = read(schema);
  return (input) => Result.getOrThrowWith(of(input), (e) => e);
};
