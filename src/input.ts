/** Everything that comes from outside is read here, with the schemas of types.ts. */
import { explain, type Problem, reading } from '@agent-kit/product/effect/schema';
import { Effect, Result, Schema } from 'effect';
import { Invalid } from './errors.js';

/** Names fields, and never says what was in them. */
export const inWords = (problems: readonly Problem[]): string => problems.map((p) => `${p.path.join('.') || 'body'}: ${p.message}`).join('; ');

/** What was sent, as the program uses it, or what is wrong with it. */
export const read = <S extends Schema.ConstraintDecoder<unknown>>(schema: S): (input: unknown) => Result.Result<S['Type'], Invalid> => {
  const decode = Schema.decodeUnknownResult(schema, reading);
  return (input) => Result.mapError(decode(input), (error) => new Invalid({ message: inWords(explain(error)) }));
};
/** The same as a step of an Effect. */
export const taking = <S extends Schema.ConstraintDecoder<unknown>>(schema: S): (input: unknown) => Effect.Effect<S['Type'], Invalid> => {
  const of = read(schema);
  return (input) => Effect.fromResult(of(input));
};
