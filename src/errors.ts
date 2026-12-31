/** What a caller can do something about. The codes are released. Everything else that fails is ours, and nobody outside sees more than that. */
import { Conflict, Invalid, NotFound, refusal } from '@agent-kit/product/effect';

export { Conflict, Invalid, NotFound };
export class Unauthorized extends refusal<Unauthorized>()('Unauthorized', { status: 401, code: 'unauthorized' }) {}
export class Forbidden extends refusal<Forbidden>()('Forbidden', { status: 403, code: 'forbidden' }) {}
/** Too much at once. */
export class Busy extends refusal<Busy>()('Busy', { status: 429, code: 'invalid' }) {}

/** How a memory refuses. */
export type Refused = Invalid | Forbidden | NotFound | Conflict;
