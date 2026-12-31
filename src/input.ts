/** Everything that comes from outside is read here, with the schemas of types.ts. */
import { explain, reading } from '@agent-kit/product/effect/schema';
import { Result, Schema } from 'effect';
import { type Invalid, wrongFields } from './errors.js';

/** What was sent, as the program uses it, or what is wrong with it. */
export const read = <S extends Schema.ConstraintDecoder<unknown>>(schema: S): (input: unknown) => Result.Result<S['Type'], Invalid> => {
  const decode = Schema.decodeUnknownResult(schema, reading);
  return (input) => Result.mapError(decode(input), (error) => wrongFields(explain(error)));
};
