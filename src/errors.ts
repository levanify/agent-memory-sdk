/** What a caller can do something about. The codes are released. Everything else that fails is ours, and nobody outside sees more than that. */
import { Conflict, Invalid, NotFound, refusal } from '@agent-kit/product/effect';
import type { Problem } from '@agent-kit/product/effect/schema';

export { Conflict, Invalid, NotFound };
export class Unauthorized extends refusal<Unauthorized>()('Unauthorized', { status: 401, code: 'unauthorized' }) {}
export class Forbidden extends refusal<Forbidden>()('Forbidden', { status: 403, code: 'forbidden' }) {}
/** Too much at once. */
export class Busy extends refusal<Busy>()('Busy', { status: 429, code: 'invalid' }) {}

/** All that anybody outside hears of a failure of ours. */
export const SORRY = 'Something went wrong on the server.';

/** Names fields, and never says what was in them. */
export const wrongFields = (problems: readonly Problem[]) => new Invalid({ message: problems.map((p) => `${p.path.join('.') || 'body'}: ${p.message}`).join('; ') });

/** How a memory refuses. */
export type Refused = Invalid | Forbidden | NotFound | Conflict;
