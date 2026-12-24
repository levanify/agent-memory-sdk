/**
 * A small history with questions whose answers are known, so that a change that makes search worse does
 * not pass unnoticed. It is far too small to tune on: use evals/ for that, and only move a floor here
 * after a run there says the change is an improvement.
 */
import { expect, it } from 'vitest';
import { openTest } from './helpers.js';

/** Conversations of several turns, each about one thing, as they would happen over a year. */
const HISTORY: Record<string, [user: string, agent: string][]> = {
  dog: [['Our beagle Biscuit threw up twice this morning, should I worry?', 'Watch for a day, offer water and a little plain rice.'], ['The vet says it was the new kibble. We are back on the old brand.', 'Good that it was nothing worse.']],
  marathon: [['I signed up for the Rotterdam marathon in April', 'Sixteen weeks is enough. Start with three runs a week.'], ['My long run was 24 km today, in 2 hours 20', 'A steady pace. Rest tomorrow.']],
  knee: [['My knee hurts when I walk down the stairs', 'That is often the kneecap. Strengthen your quads and avoid deep squats for now.']],
  invoices: [['Write a script that renames invoice PDFs by date', 'Done: rename_invoices.py reads the date from each PDF.'], ['It fails on scans', 'Scans hold no text. I added OCR with tesseract.']],
  postgres: [['We decided to use Postgres instead of MongoDB for Atlas, because reports need joins', 'Noted. I will write the schema in SQL.'], ['Add an index for the orders table by customer', 'Added orders_customer_idx.']],
  deploy: [['Atlas goes live on 3 March, not in February', 'I moved the milestones by three weeks.'], ['Deploys happen on Tuesday mornings only', 'I will plan releases for Tuesdays.']],
  auth: [['Login breaks after the token expires', 'The refresh call lacked the cookie. Fixed in parseSessionToken.']],
  lisbon: [['We are moving to Lisbon in September', 'Start with a tax number, which you need for a lease.'], ['Found a flat in Alfama for 1,450 euros', 'That is fair for the area.']],
  school: [['Which schools near Alfama teach in English?', 'There are two international schools within 20 minutes.']],
  birthday: [['Plan a birthday dinner for my sister Maya, she is vegetarian', 'Try the tasting menu at a vegetarian place, or cook a mushroom risotto.'], ['She loved the risotto', 'Lovely. I will remember that for next year.']],
  allergy: [['I get a rash whenever I eat cashews', 'That sounds like an allergy. Avoid them and see a doctor.']],
  guitar: [['I want to learn fingerstyle guitar', 'Begin with Travis picking for ten minutes a day.'], ['Which strings are easier on the fingers?', 'Light gauge, 11 to 52.']],
  car: [['The car makes a grinding noise when braking', 'The brake pads are probably worn. Have them checked this week.'], ['The garage replaced the pads for 180 euros', 'Reasonable.']],
  novel: [['The heroine of my novel is a lighthouse keeper called Ines', 'A strong setting. What does she want?'], ['She is hiding a letter from her brother', 'Then let the storm scatter it.']],
  sleep: [['I wake up at four every night', 'Skip caffeine after noon and keep the room at 18 degrees.']],
  visa: [['Does my partner need a visa for Japan in November?', 'With a Dutch passport, no, for up to 90 days.']],
  kyoto: [['Three days in Kyoto, what should we not miss?', 'Fushimi Inari at dawn, Arashiyama, and an evening in Gion.']],
  budget: [['We save 600 euros a month for the house', 'At that rate the deposit is there in three years.'], ['Move the savings to a fund instead of the bank', 'Consider how soon you need it before taking that risk.']],
  tests: [['The nightly tests time out on the build server', 'They wait for a database that is never started. I added a health check.']],
  css: [['The sidebar overlaps the table on small screens', 'I made the grid collapse below 700 pixels.']],
};

/** One or more conversations each question needs. Half of them share no telling word with the answer. */
const QUESTIONS: [string, ...string[]][] = [
  ['What did the vet say about Biscuit?', 'dog'], ['Which pet do I have?', 'dog'], ['When does Atlas launch?', 'deploy'], ['On which weekday do we release?', 'deploy'],
  ['Which database did we choose for Atlas and why?', 'postgres'], ['How far was my longest run?', 'marathon'], ['What race am I training for?', 'marathon'],
  ['What hurts when I take the stairs?', 'knee'], ['How do I handle scanned invoices?', 'invoices'], ['What was wrong with the session refresh?', 'auth'], ['parseSessionToken', 'auth'],
  ['Where are we going to live?', 'lisbon'], ['How much is the rent of the flat?', 'lisbon'], ['What can my sister not eat?', 'birthday'], ['Which nuts must I avoid?', 'allergy'],
  ['Which instrument am I learning?', 'guitar'], ['What did the brake repair cost?', 'car'], ['Who is the main character of my book?', 'novel'], ['Why am I tired, what about my nights?', 'sleep'],
  ['What are our plans for the trip to Japan?', 'visa', 'kyoto'], ['How much do we put aside each month?', 'budget'], ['Why did the nightly tests fail?', 'tests'], ['What was the layout problem on mobile?', 'css'],
  ['What have I had to see a doctor or physio about?', 'knee', 'allergy'], ['What did I ask about living in Alfama?', 'lisbon', 'school'],
];

/** Prompts that need nothing from memory. Speaking up here is noise in someone's work. */
const ROUTINE = ['Fix the typo in the header', 'What is the capital of Mongolia?', 'Rename this variable to count', 'Write a haiku about autumn', 'Run the linter and commit', 'Explain how DNS works', 'Continue', 'Convert 30 miles to kilometres'];

it('finds what was said, and keeps quiet when nothing was asked of it', async () => {
  const t = await openTest();
  try {
    const { owner } = await t.person();
    const start = Date.now() - 300 * 86_400_000;
    await owner.ingest(Object.entries(HISTORY).flatMap(([session, turns], i) => turns.map(([user, assistant], n) => ({
      session, turn: String(n), user, assistant, at: new Date(start + i * 14 * 86_400_000 + n * 3_600_000),
    }))));
    const titles = new Map<string, string>();
    for (const s of Object.keys(HISTORY)) for (const e of await owner.session('agent-memory', s)) titles.set(e.id, s);

    const missed: string[] = [];
    let first = 0;
    let all = 0;
    for (const [question, ...wanted] of QUESTIONS) {
      const found = [...new Set((await owner.recall({ query: question })).items.map((i) => titles.get(i.id)!))];
      if (wanted.includes(found[0]!)) first++;
      if (wanted.every((w) => found.slice(0, 5).includes(w))) all++; else missed.push(`${question} wanted ${wanted.join(', ')}, got ${found.slice(0, 5).join(', ')}`);
    }
    const spoke: string[] = [];
    for (const prompt of ROUTINE) if ((await owner.recall({ query: prompt, mode: 'auto' })).items.length) spoke.push(prompt);

    expect(first, missed.join('\n')).toBeGreaterThanOrEqual(22);
    expect(all, missed.join('\n')).toBeGreaterThanOrEqual(22);
    expect(spoke).toEqual([]);
  } finally { await t.close(); }
});
