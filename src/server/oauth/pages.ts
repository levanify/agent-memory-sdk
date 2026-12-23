/**
 * The pages a person sees while connecting an app. Plain HTML that works without scripts.
 * `html` escapes every value put into it, which is what keeps app names and space names harmless.
 */
import type { Context } from 'hono';
import { html, raw } from 'hono/html';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { randomToken } from './crypto.js';

type Html = ReturnType<typeof html>;

const CSS = `
:root{color-scheme:light dark;--bg:#f6f6f4;--card:#fff;--text:#1d1d1f;--soft:#63636a;--line:#dcdcd8;--field:#8a8a90;--main:#1d1d1f;--on:#fff;--bad:#a8231a;--note:#f3f1e8}
@media(prefers-color-scheme:dark){:root{--bg:#161617;--card:#1f1f21;--text:#f2f2f3;--soft:#a5a5ad;--line:#38383c;--field:#77777f;--main:#f2f2f3;--on:#161617;--bad:#ff8f85;--note:#2b2a24}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;min-height:100dvh;display:grid;place-items:center;padding:24px 16px;background:var(--bg);color:var(--text);font:16px/1.5 system-ui,sans-serif}
main{width:100%;max-width:416px;padding:28px 24px;background:var(--card);border:1px solid var(--line);border-radius:14px;overflow-wrap:anywhere}
h1{margin:0 0 8px;font-size:22px;line-height:1.3;font-weight:600;text-wrap:balance}
p{margin:0 0 16px}
.soft{color:var(--soft);font-size:14px}
.note{padding:10px 12px;border-radius:8px;background:var(--note);font-size:14px}
.bad{color:var(--bad)}
dl{margin:20px 0;border-block:1px solid var(--line);padding:12px 0;display:grid;grid-template-columns:auto 1fr;gap:6px 16px;font-size:14px}
dt{color:var(--soft)}dd{margin:0}
fieldset{margin:0 0 20px;padding:0;border:0;min-width:0}
legend,.label{display:block;padding:0;margin-bottom:6px;font-weight:600}
.row{display:flex;align-items:center;gap:10px;min-height:44px}
.row input{width:20px;height:20px;margin:0;flex:none;accent-color:var(--main)}
.text{width:100%;height:46px;padding:0 12px;border:1px solid var(--field);border-radius:8px;background:transparent;color:inherit;font:inherit}
.text+.soft{margin-top:6px}
form+.soft{margin:20px 0 0}
.new{display:none;margin-top:4px}
form:has(#new:checked) .new{display:block}
button,.button{display:flex;align-items:center;justify-content:center;width:100%;min-height:46px;margin-top:12px;padding:8px 16px;border:1px solid var(--main);border-radius:8px;background:var(--main);color:var(--on);font:inherit;font-weight:600;text-align:center;text-decoration:none;cursor:pointer}
.plain{background:transparent;color:var(--text);border-color:var(--line)}
:focus-visible{outline:3px solid #3b7ded;outline-offset:2px}
`;

/**
 * `leadsTo` is where a form on this page finally sends the browser. Browsers hold every hop of a
 * form's redirect chain to `form-action`, and Google's relay for Gemini hops again after our redirect,
 * so any https hop has to be allowed. Naming only the first host makes the browser stop silently.
 */
export function page(c: Context, title: string, body: Html, o: { status?: ContentfulStatusCode; leadsTo?: string; /** Ours alone, never built from input: it goes in unescaped. */ css?: string } = {}): Response | Promise<Response> {
  const nonce = randomToken();
  const scheme = o.leadsTo && new URL(o.leadsTo).protocol;
  const formAction = !scheme ? "'self'" : scheme === 'https:' ? "'self' https:" : `'self' https: ${scheme}`;
  c.header('Content-Security-Policy',
    `default-src 'none'; style-src 'nonce-${nonce}'; form-action ${formAction}; frame-ancestors 'none'; base-uri 'none'`);
  c.header('X-Frame-Options', 'DENY');
  c.header('X-Content-Type-Options', 'nosniff');
  // Not `no-referrer`: that makes browsers send `Origin: null` with our own forms, which we refuse. Said again
  // in a meta tag, which wins, because the server around these pages may set one policy for everything.
  c.header('Referrer-Policy', 'same-origin');
  c.header('Cache-Control', 'no-store');
  return c.html(html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><meta name="referrer" content="same-origin">
<title>${title}</title><style nonce="${nonce}">${raw(CSS + (o.css ?? ''))}</style></head>
<body><main>${body}</main></body></html>`, o.status ?? 200);
}

export const problemPage = (c: Context, message: string, o: { status?: ContentfulStatusCode; back?: { host: string; url: string } } = {}) =>
  page(c, 'This connection did not work', html`
<h1>This connection did not work</h1>
<p>${message}</p>
${o.back
    ? html`<a class="button plain" href="${o.back.url}">Return to ${o.back.host}</a>`
    : html`<p class="soft">Close this page, go back to the app and start connecting again.</p>`}`, { status: o.status ?? 400 });

export interface SignInView {
  app: string;
  server: string;
  ticket: string;
  cancelUrl: string;
  /** The identity provider's name. Absent when people sign in with an owner key. */
  provider?: string;
  /** The provider's address, when there is one. */
  leadsTo?: string;
  error?: string;
}

export const signInPage = (c: Context, v: SignInView) => page(c, 'Sign in', html`
<h1>Sign in to connect ${v.app}</h1>
<p class="soft">You are signing in to your memory on ${v.server}. You choose what ${v.app} can use in the next step.</p>
${v.error ? html`<p class="bad" role="alert" id="error">${v.error}</p>` : ''}
<form method="post" action="/authorize/sign-in">
<input type="hidden" name="ticket" value="${v.ticket}">
${v.provider
    ? html`<button>Continue with ${v.provider}</button>`
    : html`<label class="label" for="key">Owner key</label>
<input class="text" id="key" name="key" type="password" autocomplete="current-password" required autofocus aria-describedby="hint${v.error ? ' error' : ''}">
<p class="soft" id="hint">You were given this key when your memory was set up.</p>
<button>Continue</button>`}
</form>
<a class="button plain" href="${v.cancelUrl}">Cancel</a>`, { status: v.error ? 400 : 200, ...(v.leadsTo && { leadsTo: v.leadsTo }) });

export interface ConsentView {
  app: string;
  /** Host of the metadata document that describes the app, when it has one. */
  describedBy?: string;
  redirectUri: string;
  /** It returns to the user's own machine, where any program could be listening and claim any name. */
  local: boolean;
  user: string;
  ticket: string;
  spaces: string[];
  write: string;
  read: string[];
  newSpace?: string;
  error?: string;
}
/** Not a valid space name, so it cannot be mistaken for one. */
export const NEW_SPACE = ':new';

export const consentPage = (c: Context, v: ConsentView) => {
  // The space it writes to is always readable, so its "also read" box is hidden while it is chosen.
  const css = v.spaces.map((_, i) => `form:has(#w${i}:checked) ${v.spaces.length === 1 ? '#also' : `#r${i}`}{display:none}`).join('\n');
  return page(c, 'Connect an app', html`
<h1>Let ${v.app} use your memory?</h1>
<p>It will be able to read and search the spaces you choose below, save new memories, and set old ones aside.</p>
<dl>
${v.describedBy ? html`<dt>Published by</dt><dd>${v.describedBy}</dd>` : ''}
<dt>Returns to</dt><dd><strong>${new URL(v.redirectUri).host}</strong></dd>
<dt>Signed in as</dt><dd>${v.user}</dd>
</dl>
${v.local
    ? html`<p class="note">This app runs on your own computer, so its name cannot be checked. Allow it only if you started connecting it just now.</p>`
    : v.describedBy ? '' : html`<p class="note">The app chose this name itself. Allow it only if you know the address it returns to.</p>`}
${v.error ? html`<p class="bad" role="alert" id="error">${v.error}</p>` : ''}
<form method="post" action="/authorize/consent">
<input type="hidden" name="ticket" value="${v.ticket}">
<fieldset><legend>Save new memories in</legend>
${v.spaces.map((s, i) => html`<label class="row"><input type="radio" name="write" id="w${i}" value="${s}" ${s === v.write ? 'checked' : ''}>${s}</label>`)}
<label class="row"><input type="radio" name="write" id="new" value="${NEW_SPACE}" ${v.write === NEW_SPACE ? 'checked' : ''}>A new space</label>
<div class="new"><input class="text" name="new_space" value="${v.newSpace ?? ''}" aria-label="Name of the new space" placeholder="for example side-project" maxlength="40" autocapitalize="none" autocomplete="off"></div>
</fieldset>
<fieldset id="also"><legend>Also let it read</legend>
${v.spaces.map((s, i) => html`<label class="row" id="r${i}"><input type="checkbox" name="read" value="${s}" ${v.read.includes(s) ? 'checked' : ''}>${s}</label>`)}
</fieldset>
<button name="action" value="allow">Allow</button>
<button class="plain" name="action" value="cancel">Cancel</button>
</form>
<p class="soft">You can change this or disconnect ${v.app} at any time from your dashboard.</p>`,
  { status: v.error ? 400 : 200, leadsTo: v.redirectUri, css });
};
