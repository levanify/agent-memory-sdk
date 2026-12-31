/** The dashboard in a real browser, with the real server behind it. What it decides is tested without either, in tests/web. */
import type { Browser, Page } from 'playwright';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { browser } from './browser.js';
import { openApp, openTest, type App } from './helpers.js';

let t: Awaited<ReturnType<typeof openTest>>;
let app: App;
let chrome: Browser;
beforeAll(async () => { [t, chrome] = await Promise.all([openTest(), browser()]); app = await openApp(t); });
afterAll(() => Promise.all([t.close(), chrome.close()]));

const ORIGIN = 'https://memory.example';
/** `held`: answers to these wait until the test lets them go. */
async function visit(cookie: string, hash: string, look: (page: Page, hold: (path: string) => { asked: string[]; release: () => void }) => Promise<void>): Promise<void> {
  const page = await chrome.newPage();
  page.setDefaultTimeout(9000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (/Content Security Policy/.test(m.text())) errors.push(m.text()); });
  const held = new Map<string, { asked: string[]; free: Promise<void> }>();
  await page.route('**/*', async (route) => {
    const request = route.request();
    const { pathname, search } = new URL(request.url());
    const waits = held.get(`${request.method()} ${pathname}`);
    if (waits) { waits.asked.push(request.postData() ?? ''); await waits.free; }
    const body = request.postData();
    const answer = await app.send(`${pathname}${search}`, { method: request.method(), headers: { ...request.headers(), cookie, origin: 'http://localhost:7490' }, ...(body !== null && { body }) });
    await route.fulfill({ status: answer.status, headers: Object.fromEntries(answer.headers), body: Buffer.from(await answer.arrayBuffer()) });
  });
  const hold = (path: string) => {
    const { promise: free, resolve: release } = Promise.withResolvers<void>();
    const asked: string[] = [];
    held.set(path, { asked, free });
    return { asked, release: () => { held.delete(path); release(); } };
  };
  try {
    await page.goto(`${ORIGIN}/${hash}`);
    await look(page, hold);
    expect(errors).toEqual([]);
  } finally { await page.close(); }
}
const press = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true }).click();
const focused = (page: Page) => page.locator(':focus').textContent();

it('opens, corrects, forgets and brings back a memory, and the reader keeps their place', async () => {
  const { cookie, owner } = await t.person();
  await owner.remember({ text: 'Lives in Lisbon', kind: 'profile' });
  await owner.remember({ text: 'Likes <b>bold</b> <img src=x onerror=alert(1)>', kind: 'preference' });
  await owner.remember({ text: 'Drinks oolong', kind: 'preference' });
  await visit(cookie, '', async (page) => {
    await page.getByRole('heading', { name: 'Your agents remember 3 things' }).waitFor();
    expect(await page.locator('.ledger b, .ledger img').count()).toBe(0);
    await press(page, 'Lives in Lisbon');
    await press(page, 'Edit');
    const text = page.getByLabel('Memory', { exact: true });
    expect(await text.evaluate((node) => node.matches(':focus'))).toBe(true);
    await text.fill('Lives in Porto');
    await press(page, 'Save');
    await page.getByText('Saved. Agents will use the new version.').waitFor();
    await expect.poll(() => focused(page)).toBe('Lives in Porto');
    await press(page, 'Drinks oolong');
    await press(page, 'Forget');
    await page.getByRole('heading', { name: 'Your agents remember 2 things' }).waitFor();
    // The next row, because this one is gone.
    await expect.poll(() => focused(page)).toContain('Likes <b>bold</b>');
    await press(page, 'Undo');
    await page.getByRole('heading', { name: 'Your agents remember 3 things' }).waitFor();
  });
  const { facts } = await owner.facts({ status: 'active' });
  expect(facts.map((f) => f.text).sort()).toEqual(['Drinks oolong', 'Likes <b>bold</b> <img src=x onerror=alert(1)>', 'Lives in Porto']);
});

it('erases once, after a second look, and says who may have read it', async () => {
  const { cookie, owner } = await t.person();
  await owner.remember({ text: 'Has a secret', kind: 'note' });
  const { items: [found] } = await owner.recall({ query: 'secret' });
  await visit(cookie, `#/memory/${found!.id}`, async (page, hold) => {
    await press(page, 'Erase…');
    await page.keyboard.press('Escape');
    await expect.poll(() => focused(page)).toBe('Erase…');
    await press(page, 'Erase…');
    const { asked, release } = hold(`DELETE /v1/facts/${found!.id}`);
    await press(page, 'Erase for good');
    await expect.poll(() => page.getByRole('button', { name: 'Erase for good' }).isDisabled()).toBe(true);
    await page.locator('dialog form').evaluate((form) => form.requestSubmit());
    release();
    await page.getByText('1 memory erased from this server.').waitFor();
    expect(asked).toHaveLength(1);
    await press(page, 'Done');
    await page.getByRole('heading', { name: 'Nothing remembered yet' }).waitFor();
  });
  expect((await owner.facts({})).facts).toEqual([]);
});

it('does not touch what somebody types while an answer comes in', async () => {
  const { cookie, owner } = await t.person();
  await owner.remember({ text: 'Drinks oolong', kind: 'preference' });
  await visit(cookie, '', async (page, hold) => {
    const search = page.getByLabel('Search memories');
    await search.waitFor();
    const { asked, release } = hold('GET /v1/facts');
    await search.pressSequentially('ool');
    await expect.poll(() => asked.length).toBeGreaterThan(0);
    await search.pressSequentially('ong');
    release();
    await page.getByRole('heading', { name: '1 match for “oolong”' }).waitFor();
    expect(await search.inputValue()).toBe('oolong');
    expect(await search.evaluate((node) => node.matches(':focus'))).toBe(true);
  });
});

it('shows nothing to somebody who is not signed in, and nothing of anybody else', async () => {
  const [ada, bob] = [await t.person('Ada'), await t.person('Bob')];
  await ada.owner.remember({ text: 'Has a secret', kind: 'note' });
  await visit('', '', async (page) => {
    await page.getByRole('link', { name: 'Sign in' }).waitFor();
    expect(await page.locator('body').innerText()).not.toMatch(/secret|Memory\b/);
  });
  await visit(bob.cookie, '', async (page) => {
    await page.getByRole('heading', { name: 'Nothing remembered yet' }).waitFor();
    expect(await page.locator('body').innerText()).not.toContain('secret');
  });
});
