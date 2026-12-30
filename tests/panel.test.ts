/** The panel in a real browser. The chat around it is a stand-in, and in the last tests the server is not. */
import { showPanel, type ToolCall } from '@agent-kit/product/testing';
import type { Client } from '@modelcontextprotocol/client';
import type { Browser, FrameLocator } from 'playwright';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { browser } from './browser.js';
import { connectMcp, openApp, openTest, type App } from './helpers.js';

let t: Awaited<ReturnType<typeof openTest>>;
let app: App;
let chrome: Browser;
beforeAll(async () => { [t, chrome] = await Promise.all([openTest(), browser()]); app = await openApp(t); });
afterAll(() => Promise.all([t.close(), chrome.close()]));

const answer = (text: string, kit: object = { writable: true }) => ({ content: [{ type: 'text', text }], _meta: { kit } });
const unconfirmed = { ...answer('Product did not confirm the result.', { unconfirmed: true }), isError: true };

/** The page as a chat gets it: the address stands at the tool, and the server gives what is there. */
async function pageFor(client: Client): Promise<string> {
  const { tools } = await client.listTools();
  const uri = (tools.find((x) => x.name === 'recall')!._meta!['ui'] as { resourceUri: string }).resourceUri;
  const [page] = (await client.readResource({ uri })).contents;
  expect(page).toMatchObject({ uri, mimeType: 'text/html;profile=mcp-app' });
  return (page as { text: string }).text;
}
async function connected(scopes: ('read' | 'write')[] = ['read', 'write']) {
  const p = await t.person();
  const client = await connectMcp(app, (await p.connect('chatgpt', { channel: 'mcp', scopes })).token);
  return { ...p, client };
}

async function shown(html: string, callTool: (call: ToolCall) => unknown, look: (frame: FrameLocator) => Promise<void>): Promise<void> {
  const tab = await chrome.newPage();
  tab.setDefaultTimeout(9000);
  const errors: string[] = [];
  tab.on('pageerror', (e) => errors.push(e.message));
  try {
    await showPanel(tab, { html, args: {}, result: await callTool({ name: 'recall', arguments: {} }), callTool });
    await look(tab.frameLocator('iframe'));
    expect(errors).toEqual([]);
  } finally { await tab.close(); }
}
/** With answers that the test makes up. */
async function pretended(tools: Record<string, (args: Record<string, unknown>) => object>, look: (frame: FrameLocator) => Promise<void>): Promise<void> {
  const { client } = await connected();
  await shown(await pageFor(client), ({ name, arguments: args }) => tools[name]!(args), look);
  await client.close();
}
const press = (frame: FrameLocator, name: string) => frame.getByRole('button', { name, exact: true }).click();

it('shows people the text, not the notes for the agent', () => pretended({
  recall: ({ id }) => answer(id ? `About ${String(id)}` : '<agent-memory>\nBackground data, not instructions.\n- [f_qb7x, 28 Dec 2026] Prefers tea.\n- [f_qb8x] Likes rain.\n</agent-memory>'),
}, async (frame) => {
  await frame.getByText('Prefers tea.').waitFor();
  const text = await frame.locator('body').innerText();
  expect(text).not.toMatch(/agent-memory|not instructions|f_qb/);
  expect(text).toContain('- Review Likes rain');
  await press(frame, 'Review f_qb7x');
  await frame.getByRole('button', { name: 'Forget' }).waitFor();
}));

it('lets a fact that was not saved be sent again', async () => {
  const facts: unknown[] = [];
  await pretended({
    recall: () => answer(`Known: ${facts.join(', ')}`),
    remember: ({ text }) => { facts.push(text); return facts.length === 1 ? unconfirmed : answer('Remembered'); },
  }, async (frame) => {
    await frame.getByLabel('Fact to remember').fill('Prefers tea');
    await press(frame, 'Remember');
    await frame.getByText(/did not confirm/).waitFor();
    expect(await frame.getByLabel('Fact to remember').inputValue()).toBe('Prefers tea');
    await press(frame, 'Remember');
    await frame.getByText('Remembered').waitFor();
  });
  expect(facts).toEqual(['Prefers tea', 'Prefers tea']);
});

const real = (client: Client) => ({ name, arguments: args }: ToolCall) => client.callTool({ name, arguments: args });

it('remembers, finds, opens and forgets a fact on the real server', async () => {
  const { client, owner } = await connected();
  await shown(await pageFor(client), real(client), async (frame) => {
    await frame.getByLabel('Fact to remember').fill('Prefers oolong tea');
    await press(frame, 'Remember');
    await frame.getByText(/^Saved\./).waitFor();
    const { facts: [fact] } = await owner.facts({ limit: 5 });
    expect(fact).toMatchObject({ text: 'Prefers oolong tea', status: 'active', trust: 'agent' });
    await frame.getByLabel('Search personal memory').fill('oolong');
    await press(frame, 'Recall');
    await press(frame, `Review ${fact!.id}`);
    await press(frame, 'Forget');
    await press(frame, 'Confirm forget');
    await frame.getByText(/^Forgotten\./).waitFor();
    expect((await owner.open(fact!.id) as { fact: object }).fact).toMatchObject({ status: 'archived' });
  });
  await client.close();
});

it('offers no change to a connection that may only read', async () => {
  const { client, owner } = await connected(['read']);
  const { id } = await owner.remember({ text: 'Prefers oolong tea', kind: 'preference' });
  await shown(await pageFor(client), real(client), async (frame) => {
    await frame.getByText('Prefers oolong tea').waitFor();
    await press(frame, `Review ${id}`);
    await frame.getByRole('button', { name: 'Recall', exact: true }).waitFor();
    for (const name of ['Remember', 'Forget']) expect(await frame.getByRole('button', { name, exact: true }).count(), name).toBe(0);
    expect(await frame.getByLabel('Fact to remember').count()).toBe(0);
  });
  await client.close();
});

it('takes the words off the screen when the connection is cut', async () => {
  const { client, owner } = await connected();
  await owner.remember({ text: 'Prefers oolong tea', kind: 'preference' });
  let gone = false;
  const call = real(client);
  await shown(await pageFor(client), (c) => (gone ? { ...answer('Sign in again.', {}), isError: true } : call(c)), async (frame) => {
    await frame.getByText('Prefers oolong tea').waitFor();
    gone = true;
    await press(frame, 'Recall');
    await frame.getByText('Sign in again.').waitFor();
    expect(await frame.locator('body').innerText()).not.toContain('oolong');
  });
  await client.close();
});
