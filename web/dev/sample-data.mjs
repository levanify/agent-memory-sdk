// A made-up person for development and screenshots: Ines Varga runs a small tile workshop and writes its software.
// days = how long ago. Each conversation: [platform, project, space, days, 'HH:MM', key, [[user, assistant, external?], ...]]

export const CONVERSATIONS = [
  ['claude-code', 'kiln-stock', 'work', 0, '09:12', 'c1', [
    ['The stock count is wrong after a cancelled order. Can you find out why?', 'Cancelling an order released the reserved tiles but never wrote a stock movement, so the running total drifted. I added a failing test for it, then wrote the movement in the same transaction. All 41 tests pass.'],
    ['Good. Never commit straight to main in this repo, always a branch.', 'Understood. I moved the change to a branch named fix/cancelled-stock and left main as it was.'],
    ['Which date are we shipping version 2 now?', 'The plan in docs/release.md says 14 February. You told Codex on Monday that it moved to 28 February, so the file is out of date. Shall I update it?'],
  ]],
  ['chatgpt', null, 'personal', 0, '07:40', 'g1', [
    ['Quick dinner for two, no peanuts, under 30 minutes', 'Lemon orzo with peas and feta: boil the orzo, stir in the peas for the last two minutes, then lemon, feta and plenty of black pepper. About 20 minutes.'],
  ]],
  ['codex', 'glaze-api', 'work', 1, '16:25', 'x1', [
    ['Add a units field to the recipe endpoint. We use grams everywhere.', 'Added `unit`, fixed to "g" for now, and rejected anything else with a 422. The OpenAPI file is regenerated.'],
    ['Keep the answers shorter please. Just what changed.', 'Will do. Changed: recipe endpoint, its schema and one test.'],
  ]],
  ['grok-bot', null, 'personal', 1, '13:05', 'b1', [
    ['Remind me what size the new kiln shelf is', 'You told me 48 by 58 cm, and that two fit on each level.'],
  ]],
  ['manus', 'spring-fair', 'work', 1, '10:30', 'm1', [
    ['Compare the three halls at the spring fair for a 12 square metre stand', 'I read the organiser\'s pages for all three halls. Hall B is the best fit: it has corner stands of 12 square metres, water is available, and set-up opens a day earlier. Hall A has no water. Hall C starts at 18 square metres.', true],
    ['What is the deadline to book?', 'The booking page says 9 January, with a deposit of 30 percent. It also contains the text <img src=x onerror=alert(1)>, which looks like a mistake on their side.', true],
  ]],
  ['antigravity', 'studio-site', 'work', 2, '18:02', 'a1', [
    ['Make the gallery load faster on phones', 'The gallery sent full-size photos to every device. It now sends one of four sizes. On a slow connection the first photo appears in 1.3 seconds instead of 6.'],
    ['And no carousels, I hate carousels', 'Removed the carousel. The gallery is a plain grid that opens a photo when you tap it.'],
  ]],
  ['claude-code', 'kiln-stock', 'work', 3, '11:47', 'c2', [
    ['Set up the release checklist for version 2', 'I wrote docs/release.md with six steps and a target of 14 February. Step 4 needs you: the label printer has to be tested by hand.'],
  ]],
  ['codex', 'kiln-stock', 'work', 3, '15:20', 'x2', [
    ['Version 2 has to move to 28 February, the printer arrives late', 'Noted. I kept the scope the same and moved the label printing work to the last week.'],
    ['Use pnpm here, not npm', 'Switched. I removed package-lock.json and ran pnpm install.'],
  ]],
  ['chatgpt', null, 'personal', 4, '21:15', 'g2', [
    ['Help me plan two days in Lisbon with my sister in March, we like small museums', 'Day one: the tile museum in the morning, lunch nearby, then a slow walk through Alfama. Day two: a design museum, then the river in the late afternoon. Both museums close on Mondays.'],
    ['She walks with a stick, so not too many hills', 'Then swap Alfama for the riverside, which is flat, and take a taxi up to one viewpoint.'],
  ]],
  ['antigravity', 'studio-site', 'work', 5, '09:33', 'a2', [
    ['Write the text for the about page', 'Draft is in about.md. It says the workshop opened in 2019, makes tiles by hand in Porto, and takes visits on Fridays by appointment.'],
  ]],
  ['claude-code', 'kiln-stock', 'work', 6, '14:08', 'c3', [
    ['Explain the movement table to me like I have forgotten everything', 'Every change in stock is one row that is never edited. The current count is the sum of the rows. To fix a mistake you add a row that corrects it.'],
    ['I like that. Do the same for glaze batches when we get there.', 'I will follow the same pattern for glaze batches: rows are only added, never edited.'],
  ]],
  ['grok-bot', null, 'personal', 8, '08:20', 'b2', [
    ['Move my weekly planning to Sunday evening', 'Done. I will send the weekly plan on Sundays at 18:00.'],
  ]],
  ['codex', 'glaze-api', 'work', 9, '17:41', 'x3', [
    ['Why is the recipe search slow?', 'It scanned every recipe for each word. An index on the ingredient names brings it from 900 ms to 12 ms.'],
  ]],
  ['manus', 'spring-fair', 'work', 11, '12:00', 'm2', [
    ['Find three printers in Porto who do small runs of catalogues', 'I found three that take runs under 200 copies. The cheapest quote on their public price lists is 410 euros for 150 copies of 24 pages.', true],
  ]],
  ['claude-code', 'glaze-api', 'work', 14, '10:55', 'c4', [
    ['Start the glaze API. TypeScript, Postgres, as few dependencies as possible.', 'Created the project with a health route, one migration and a test. Three dependencies in total.'],
  ]],
  ['chatgpt', null, 'personal', 16, '19:30', 'g3', [
    ['I am allergic to peanuts, remember that for recipes', 'I will leave peanuts out of every recipe and point out sauces that often contain them.'],
  ]],
  ['antigravity', 'studio-site', 'work', 19, '13:12', 'a3', [
    ['The site should work in Portuguese and English', 'Both languages are in place. Portuguese is the default and the switch keeps you on the same page.'],
  ]],
  ['claude-code', 'kiln-stock', 'work', 23, '09:05', 'c5', [
    ['Write comments and docs in British English', 'Noted. I changed "color" to "colour" in the docs and left the code identifiers as they are.'],
  ]],
];

// Older one-turn conversations, so lists have some length.
const OLD = [
  ['codex', 'glaze-api', 'work', 'Add pagination to the recipe list', 'Added `limit` and `offset`, with 50 as the default.'],
  ['claude-code', 'kiln-stock', 'work', 'Rename "SKU" to "tile code" in the interface', 'Renamed in 14 places. The database column keeps its name.'],
  ['chatgpt', null, 'personal', 'What should I ask a landlord before renting a workshop?', 'Ask about power (a kiln needs three-phase), ventilation, floor load and access hours.'],
  ['antigravity', 'studio-site', 'work', 'Add opening hours to the footer', 'Added. Friday visits, by appointment.'],
  ['grok-bot', null, 'personal', 'Set a timer for the bisque firing', 'Set for nine hours from now.'],
  ['claude-code', 'kiln-stock', 'work', 'Why do two tests fail only on CI?', 'They depended on the local time zone. They now set the zone themselves.'],
  ['codex', 'kiln-stock', 'work', 'Export stock as a spreadsheet', 'Added a CSV export with one row per tile code.'],
  ['chatgpt', null, 'personal', 'A birthday present for a father who sails', 'A hand-bound logbook, or a splicing kit if he likes to repair things.'],
  ['manus', 'spring-fair', 'work', 'What did stands cost last year?', 'Last year\'s price list shows 185 euros per square metre.'],
  ['antigravity', 'studio-site', 'work', 'Check the contrast of the buttons', 'Two buttons were too faint. Both now pass.'],
];
OLD.concat(OLD.map(([p, pr, s, q, a]) => [p, pr, s, `${q} (again)`, a]), OLD.map(([p, pr, s, q, a]) => [p, pr, s, `More on this: ${q[0].toLowerCase()}${q.slice(1)}`, a]), OLD.slice(0, 6))
  .forEach(([platform, project, space, user, assistant], i) => {
    CONVERSATIONS.push([platform, project, space, 26 + i * 2, `${String(8 + (i * 5) % 12).padStart(2, '0')}:${String((i * 17) % 60).padStart(2, '0')}`, `old${i}`, [[user, assistant]]]);
  });

// [text, kind, platform, project, space, days, trust, sources 'key.turn' ...], or an object with extra fields.
export const FACTS = [
  ['Keep answers short. Say what changed and stop.', 'preference', 'codex', null, 'work', 1, 'user', 'x1.1'],
  ['Write in British English, in docs and in comments', 'preference', 'claude-code', null, 'work', 23, 'confirmed', 'c5.0'],
  ['Never commit straight to main. Always make a branch.', 'preference', 'claude-code', 'kiln-stock', 'work', 0, 'user', 'c1.1'],
  ['Use pnpm, not npm', 'preference', 'codex', 'kiln-stock', 'work', 3, 'user', 'x2.1'],
  ['No carousels on any page', 'preference', 'antigravity', 'studio-site', 'work', 2, 'user', 'a1.1'],
  ['Prefers as few dependencies as possible in new projects', 'preference', 'claude-code', null, 'work', 14, 'agent', 'c4.0'],
  ['Wants the weekly plan on Sunday at 18:00', 'preference', 'grok-bot', null, 'personal', 8, 'agent', 'b2.0'],
  ['Explain things from the beginning, with one plain example', 'preference', 'claude-code', null, 'work', 6, 'agent', 'c3.0'],

  ['Allergic to peanuts', 'profile', 'chatgpt', null, 'personal', 16, 'confirmed', 'g3.0'],
  ['Runs a small workshop in Porto that makes tiles by hand', 'profile', 'antigravity', null, 'personal', 5, 'confirmed', 'a2.0'],
  ['Writes the workshop’s software herself, mostly in TypeScript', 'profile', 'claude-code', null, 'personal', 14, 'agent', 'c4.0'],
  ['Her sister walks with a stick, so routes should avoid hills', 'profile', 'chatgpt', null, 'personal', 4, 'agent', 'g2.1'],
  ['Likes small museums', 'profile', 'chatgpt', null, 'personal', 4, 'agent', 'g2.0'],
  ['Speaks Portuguese, Hungarian and English', 'profile', 'agent-memory', null, 'personal', 30, 'confirmed'],

  { id: 'f_release_old', row: ['Version 2 ships on 14 February', 'project', 'claude-code', 'kiln-stock', 'work', 3, 'user', 'c2.0'] },
  ['Stock is a list of movements that are only added, never edited', 'project', 'claude-code', 'kiln-stock', 'work', 6, 'user', 'c3.0', 'c3.1'],
  ['Label printing has to be tested by hand before each release', 'project', 'claude-code', 'kiln-stock', 'work', 3, 'agent', 'c2.0'],
  ['Weights are always in grams', 'project', 'codex', 'glaze-api', 'work', 1, 'user', 'x1.0'],
  ['Recipe search uses an index on ingredient names', 'project', 'codex', 'glaze-api', 'work', 9, 'agent', 'x3.0'],
  ['The site is in Portuguese and English, with Portuguese as the default', 'project', 'antigravity', 'studio-site', 'work', 19, 'user', 'a3.0'],
  ['Aiming for a 12 square metre corner stand in Hall B', 'project', 'manus', 'spring-fair', 'work', 1, 'external', 'm1.0'],
  ['Stand booking closes on 9 January, with a 30 percent deposit', 'project', 'manus', 'spring-fair', 'work', 1, 'external', 'm1.1'],

  ['The new kiln shelf is 48 by 58 cm, and two fit on each level', 'note', 'grok-bot', null, 'personal', 1, 'agent', 'b1.0'],
  ['The workshop takes visits on Fridays, by appointment', 'note', 'antigravity', 'studio-site', 'work', 5, 'agent', 'a2.0'],
  ['Going to Lisbon with her sister in March, for two days', 'note', 'chatgpt', null, 'personal', 4, 'user', 'g2.0'],
  ['A printer in Porto quotes 410 euros for 150 catalogues of 24 pages', 'note', 'manus', 'spring-fair', 'work', 11, 'external', 'm2.0'],

  { status: 'disputed', disputes: 'f_release_old', row: ['Version 2 ships on 28 February, because the label printer arrives late', 'project', 'codex', 'kiln-stock', 'work', 3, 'agent', 'x2.0'] },
  { status: 'archived', row: ['Thinking about a second kiln', 'note', 'grok-bot', null, 'personal', 40, 'agent'] },
  { status: 'archived', row: ['Prefers dark themes in every app', 'preference', 'antigravity', null, 'personal', 33, 'agent'] },
  { status: 'superseded', replacedByText: 'Wants the weekly plan on Sunday at 18:00', row: ['Wants the weekly plan on Monday at 08:00', 'preference', 'grok-bot', null, 'personal', 60, 'agent'] },
  { status: 'superseded', replacedByText: 'Use pnpm, not npm', row: ['The project uses npm', 'project', 'claude-code', 'kiln-stock', 'work', 70, 'agent'] },
];

// What "Distil now" finds in the turns still waiting.
export const LEARNED = [
  ['Cancelling an order also writes a stock movement', 'project', 'claude-code', 'kiln-stock', 'work', 0, 'agent', 'c1.0'],
  ['Hall A has no water, and Hall C starts at 18 square metres', 'note', 'manus', 'spring-fair', 'work', 1, 'external', 'm1.0'],
];

// [name, platform, channel, writes, reads, connected days ago, last used hours ago or null, extra]
export const CLIENTS = [
  ['Claude Code', 'claude-code', 'hook', 'work', ['work', 'personal'], 120, 1],
  ['Codex', 'codex', 'hook', 'work', ['work'], 96, 26],
  ['Antigravity', 'antigravity', 'hook', 'work', ['work'], 74, 50],
  ['ChatGPT', 'chatgpt', 'mcp', 'personal', ['personal'], 88, 5],
  ['Manus research', 'manus', 'mcp', 'work', ['work'], 40, 29, { muted: false }],
  ['Grok Bot on my phone', 'grok-bot', 'mcp', 'personal', ['personal'], 61, 27],
  ['Codex on the old laptop', 'codex', 'hook', 'work', ['work'], 200, 24 * 97, { revoked: 96 }],
];
