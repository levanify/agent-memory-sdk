/** The server over HTTP: the addresses of api.ts, the tools of an agent, signing in, and the dashboard. */
import { People } from '@agent-access/client/effect';
import { httpApp, route, usualRefusals, within } from '@agent-kit/product/effect';
import { Effect } from 'effect';
import { SORRY } from '../errors.js';
import { toolsWith } from './agents.js';
import { doors, EVERY, isWell } from './api.js';
import { answerFile, readWeb } from './web.js';

export interface AppOptions {
  /** Public address without a trailing slash, for example https://memory.example.com. */
  readonly origin: string;
  readonly webDir: string;
}

const MB = 1024 * 1024;

/** Everything that answers over HTTP. `Memories` and `People` have to be made for the same people. */
export const memoryApp = Effect.fn('Http.app')(function* ({ origin, webDir }: AppOptions) {
  const { files, panel } = yield* readWeb(webDir);
  const { addresses, enter, agent } = doors(origin);
  const answerAgent = toolsWith(panel);
  return httpApp({
    maxBytes: 8 * MB,
    open: [route('GET', '/healthz', () => isWell)],
    // Signing in and out, and where agents learn how to. Everything else is for somebody.
    before: (ask) => Effect.flatMap(People, (people) => people.handle(ask.request)),
    routes: [
      ...within('/v1', enter, addresses),
      // For agents and chat apps.
      route(EVERY, '/mcp', (ask) => agent(ask, (entered) => answerAgent(ask, entered))),
      route('GET', '/*', ({ url }) => Effect.succeed(answerFile(files, url.pathname))),
    ],
    refusals: {
      ...usualRefusals,
      tooLarge: { _tag: 'TooLarge', status: 413, code: 'invalid', message: 'Payload Too Large' },
      broken: { _tag: 'Broken', status: 500, code: 'internal', message: SORRY },
      json: ({ code, message }) => ({ error: { code, message } }),
    },
    missing: () => Effect.succeed(new Response('404 Not Found', { status: 404, headers: { 'content-type': 'text/plain; charset=UTF-8' } })),
    after: (response, { url, request }) => dressed(response, request.method === 'HEAD', url.pathname.startsWith('/v1/'), origin.startsWith('https://')),
  });
});

function dressed(response: Response, isHead: boolean, isPrivate: boolean, isSecure: boolean): Response {
  // Those of a redirect cannot be changed.
  const { status, statusText } = response;
  const made = new Response(isHead ? null : response.body, { status, statusText, headers: response.headers });
  made.headers.set('x-content-type-options', 'nosniff');
  if (isPrivate) made.headers.set('cache-control', 'no-store');
  // The pages for signing in have a policy of their own, which their form needs.
  if (!made.headers.has('referrer-policy')) made.headers.set('referrer-policy', 'no-referrer');
  if (isSecure) made.headers.set('strict-transport-security', 'max-age=31536000');
  return made;
}
