/**
 * Is all the evidence in what one recall returns, within a fixed token budget? 24 made-up people talk with their agent
 * for a year. Each asks about seven things they said. An answer rests on made-up names, such as `Tovanel`, that appear
 * nowhere else, so whether an agent gets to see it is a fact and no model is called.
 *
 * It is small and made up, so it finds what got worse and says where. How good memory is on real questions is for
 * LongMemEval in README.md, which needs a download. It uses only what `agent-memory-sdk/server` exports, so
 * `pnpm bench --against v0.6.0` works.
 */
import { writeFileSync } from 'node:fs';
import { Service } from '../src/server/index.js';
import { nobody } from './data.js';

const { BENCH_OUT, BENCH_VERSION, BENCH_MACHINE } = process.env;
if (!BENCH_OUT) throw new Error('Run it with `pnpm bench`');

/** What an agent gets that names no budget, and what is left for one with little room. In tokens of 4 characters. */
const USUAL = 4000;
const LITTLE = 1000;
const DAY = 86_400_000;

/** Something people talk about. `#` is a name. Every way to put it must hold in every place where a fact can be. */
interface Topic {
  /** Three ways to say it. */
  tell: [string, string, string];
  /** What replaces it later. */
  now: string;
  /** The same about somebody else. It must not be mistaken for the user's own. */
  others: string;
  /** Asks for it in much the same words, in other words, and for all that were ever told. */
  ask: string; reworded: string; all: string;
  /** How a conversation about it begins, without the fact. */
  open: string;
  /** The agent's own words, and a question for them. */
  advice: string; askAdvice: string;
  /** What else is said about it. */
  talk: [string, string, string];
}
const TOPICS: Topic[] = [
  { tell: ['My dentist is Dr #.', 'I went to see a dentist called Dr # about my tooth.', 'The dentist Dr # cleaned my teeth today.'], now: 'I changed dentists. My dentist is Dr # from today.', others: 'My brother goes to a dentist called Dr #.',
    ask: 'Who is my dentist?', reworded: 'Whom do I call when a tooth hurts?', all: 'Which dentists have I been to?', open: 'I am looking for a new dentist.', advice: 'For a dentist I would take Dr #.', askAdvice: 'Which dentist did you recommend?',
    talk: ['How often should a dentist check my teeth?', 'The dentist said I should floss more.', 'Is an electric toothbrush worth the money?'] },
  { tell: ['We are staying at the hotel # in Rome.', 'I booked a hotel in Rome for spring, it is called #.', 'The hotel # in Rome confirmed our room.'], now: 'We cancelled that. Our hotel in Rome is # instead.', others: 'My parents always take the hotel # in Rome.',
    ask: 'What is our hotel in Rome called?', reworded: 'Where do we sleep on the trip to Italy?', all: 'Which hotels in Rome did I book?', open: 'I need a hotel in Rome.', advice: 'As a hotel in Rome I suggest #.', askAdvice: 'Which hotel in Rome did you suggest?',
    talk: ['Is Rome too hot in June?', 'Do hotels in Rome charge a city tax?', 'How many days does one need for Rome?'] },
  { tell: ['We chose the database # for the shop.', 'The shop now stores its orders in a database named #.', 'Our shop runs on the database # since the migration.'], now: 'We moved away from it. The database of the shop is now #.', others: 'The marketing team uses a database called #.',
    ask: 'Which database does the shop use?', reworded: 'Where do we keep the orders of our customers?', all: 'Which databases did the shop ever use?', open: 'We have to choose a database for the shop.', advice: 'As a database for the shop I would pick #.', askAdvice: 'Which database did you advise for the shop?',
    talk: ['The shop is slow when many orders come in.', 'Write a test for the checkout of the shop.', 'How do I add an index to a database?'] },
  { tell: ['My daughter goes to the school #.', 'My daughter got a place at a school called #.', 'We enrolled my daughter in the school # today.'], now: 'We moved my daughter. Her school is # now.', others: 'The neighbours send their son to the school #.',
    ask: 'Which school does my daughter go to?', reworded: 'Where does our girl have her lessons?', all: 'Which schools has my daughter been to?', open: 'My daughter needs a new school.', advice: 'A good school for your daughter is #.', askAdvice: 'Which school did you find for my daughter?',
    talk: ['My daughter has trouble with fractions.', 'When do the school holidays begin?', 'What can I put in a lunch box for school?'] },
  { tell: ['My running shoes are the model #.', 'I bought running shoes, the model is called #.', 'I ran ten kilometres in my running shoes, the #.'], now: 'Those wore out. My running shoes are now the model #.', others: 'My wife swears by running shoes of the model #.',
    ask: 'Which running shoes do I have?', reworded: 'What do I wear on my feet when I jog?', all: 'Which running shoes have I owned?', open: 'I need new running shoes.', advice: 'The running shoes that suit you are the #.', askAdvice: 'Which running shoes did you pick for me?',
    talk: ['My knee hurts after running.', 'How do I train for a half marathon?', 'Should I stretch before I go running?'] },
  { tell: ['The plumber who fixed our sink is called #.', 'We had a plumber named # here for the leak.', 'The plumber # repaired the pipe under the sink.'], now: 'He retired. Our plumber is now #.', others: 'My sister has a plumber called #.',
    ask: 'What is our plumber called?', reworded: 'Who can help when water drips in the kitchen?', all: 'Which plumbers have worked for us?', open: 'The sink leaks and we need a plumber.', advice: 'A plumber near you with good reviews is #.', askAdvice: 'Which plumber did you find near us?',
    talk: ['The sink drains very slowly.', 'What does a plumber cost per hour?', 'How do I turn off the water at home?'] },
  { tell: ['I take a medicine called # for my allergy.', 'The doctor gave me # against my allergy.', 'The medicine # helps with my allergy.'], now: 'It made me sleepy, so my allergy medicine is now #.', others: 'My colleague takes # for his allergy.',
    ask: 'Which medicine do I take for my allergy?', reworded: 'What are the pills against my hay fever?', all: 'Which allergy medicines have I tried?', open: 'My allergy is bad this spring.', advice: 'For your allergy you could ask your doctor about #.', askAdvice: 'Which allergy medicine did you mention?',
    talk: ['When does the pollen season end?', 'Can an allergy start at forty?', 'My eyes itch whenever I am in the park.'] },
  { tell: ['The novel I am writing is titled #.', 'I gave my novel the title #.', 'I sent my novel # to an agent.'], now: 'I renamed it. The title of my novel is now #.', others: 'My teacher published a novel titled #.',
    ask: 'What is the title of my novel?', reworded: 'How did I name the book that I write?', all: 'Which titles has my novel had?', open: 'I need a title for my novel.', advice: 'A strong title for your novel is #.', askAdvice: 'Which title did you propose for my novel?',
    talk: ['The second chapter of my novel is too long.', 'How do I write a good villain?', 'Does a novel need a prologue?'] },
  { tell: ['I bank with #.', 'I opened an account at a bank called #.', 'My salary goes to my account at the bank #.'], now: 'I switched. My bank is # now.', others: 'My father has always been with the bank #.',
    ask: 'Which bank am I with?', reworded: 'Where is my money?', all: 'At which banks have I had an account?', open: 'My bank raised its fees and I want another.', advice: 'A bank without fees for you is #.', askAdvice: 'Which bank without fees did you name?',
    talk: ['How much should I save each month?', 'The bank app does not show my last payment.', 'What is a good interest rate on savings?'] },
  { tell: ['My guitar teacher is called #.', 'I started guitar lessons with a teacher named #.', 'My guitar teacher # gave me a new piece.'], now: 'She moved away. My guitar teacher is now #.', others: 'My cousin learns guitar with a teacher called #.',
    ask: 'Who is my guitar teacher?', reworded: 'With whom do I study my instrument?', all: 'Which guitar teachers have I had?', open: 'I want to take guitar lessons.', advice: 'A guitar teacher for beginners is #.', askAdvice: 'Which guitar teacher did you suggest?',
    talk: ['My fingers hurt from the guitar.', 'How often should I change guitar strings?', 'Which chords are easiest on the guitar?'] },
  { tell: ['For the wedding we rented the hall #.', 'Our wedding is in a hall called #.', 'We visited the hall # for our wedding.'], now: 'It burned down. The hall for our wedding is now #.', others: 'My best friend had her wedding in the hall #.',
    ask: 'Which hall is our wedding in?', reworded: 'Where do we get married?', all: 'Which halls did we look at for the wedding?', open: 'We need a hall for our wedding.', advice: 'A hall that fits your wedding is #.', askAdvice: 'Which hall did you find for the wedding?',
    talk: ['How many guests should we invite to the wedding?', 'Write a short speech for the wedding.', 'Do we need a band or is a playlist enough?'] },
  { tell: ['Our new customer is the company #.', 'We signed a contract with a customer called #.', 'The customer # paid the first invoice.'], now: 'That deal fell through. Our new customer is #.', others: 'A competitor won the customer #.',
    ask: 'Who is our new customer?', reworded: 'Which firm did we sell to?', all: 'Which customers did we sign?', open: 'We are close to a new customer.', advice: 'The customer to call first is #.', askAdvice: 'Which customer did you say I should call first?',
    talk: ['Write a polite reminder for an unpaid invoice.', 'How do I price a support contract?', 'The customer wants a discount of ten percent.'] },
];
/** What fills a conversation, a long message and a long reply. */
const REST = [
  'Fix the typo in the header of the page.', 'The nightly build is red again.', 'I slept badly and have little time today.', 'Make the summary shorter, please.', 'What is a good recipe with pumpkin?',
  'Explain how DNS works in simple words.', 'The train was late, so I missed the first half.', 'Put the numbers of March next to those of April.', 'It should be ready before the weekend.', 'That is a common question, and there are several ways to go about it.',
  'First look at what you have, then decide what can wait.', 'I checked it twice and found nothing unusual.', 'Keep a copy in case you want to go back.', 'It depends on the weather, the price and how much time you have.', 'The second option takes longer and is easier to undo.',
  'Remind me to water the plants on Friday.', 'The meeting moved to the afternoon.', 'Rename the variable and run the tests once more.', 'We painted the kitchen green last year.', 'Most people start small and see how it goes.',
];

/** The same seed gives the same people. */
let seed = 7;
const roll = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const pick = <T>(list: readonly T[]): T => list[Math.floor(roll() * list.length)]!;
const some = (least: number, most: number) => least + Math.floor(roll() * (most - least + 1));
const rest = (sentences: number) => Array.from({ length: sentences }, () => pick(REST)).join(' ');
const used = new Set<string>();
/** Six letters or more that are no word, and not yet taken. */
const name = (): string => {
  const made = Array.from({ length: 3 }, () => pick([...'bdfgklmnprstvz']) + pick([...'aeiou'])).join('') + pick([...'lnrx']);
  if (used.has(made)) return name();
  used.add(made);
  return made[0]!.toUpperCase() + made.slice(1);
};
const put = (sentence: string, one: string) => sentence.replace('#', one);

interface Said { user: string; assistant: string }
type Conversation = Said[];
/** Agents say much more than people do, and most of what recall can show is that. */
const said = (user: string, assistant = rest(some(4, 30))): Said => ({ user, assistant });
/** One place where what an answer rests on can be. Conversations are in the order in which they take place. */
type Place = (topic: Topic) => { talks: Conversation[]; asks: string; needs: string[] };
const PLACES: Record<string, Place> = {
  'said once': (t) => { const a = name(); return { talks: [[said(put(t.tell[0], a)), said(rest(1))]], asks: t.ask, needs: [a] }; },
  'asked in other words': (t) => { const a = name(); return { talks: [[said(put(t.tell[0], a)), said(rest(1))]], asks: t.reworded, needs: [a] }; },
  'in the middle of a long message': (t) => { const a = name(); return { talks: [[said(`${rest(40)} ${put(t.tell[1], a)} ${rest(40)}`)]], asks: t.ask, needs: [a] }; },
  'in a long reply of the agent': (t) => { const a = name(); return { talks: [[said(t.open, `${rest(20)} ${put(t.advice, a)} ${rest(20)}`)]], asks: t.askAdvice, needs: [a] }; },
  // Only what was said before tells what this is about.
  'in a short answer': (t) => { const a = name(); return { talks: [[said(t.open, 'What do you have in mind?'), said(`It will be ${a}.`)]], asks: t.ask, needs: [a] }; },
  'changed later': (t) => { const a = name(); return { talks: [[said(put(t.tell[0], name()))], [said(put(t.now, a))]], asks: t.ask, needs: [a] }; },
  'spread over three conversations': (t) => { const all = [name(), name(), name()]; return { talks: all.map((a, i) => [said(put(t.tell[i]!, a)), said(rest(1))]), asks: t.all, needs: all }; },
};

const service = await Service.open({ database: 'memory:', people: nobody });
const cases = [];
for (let person = 0; person < 2 * TOPICS.length; person++) {
  // Each place gets each topic twice, from two people.
  const questions = Object.entries(PLACES).map(([place, make], i) => { const n = (person + i) % TOPICS.length; return { place, n, ...make(TOPICS[n]!) }; });
  const other = TOPICS.flatMap((t): Conversation[] => [[said(put(t.others, name()))], ...Array.from({ length: 5 }, () => Array.from({ length: some(1, 4) }, () => said(`${pick(t.talk)} ${rest(some(0, 3))}`)))]);
  /** Anywhere in the year, but those of one question stay in order. */
  const year = [...questions.flatMap(({ talks }) => { const days = talks.map(() => 1 + roll() * 360).sort((a, b) => b - a); return talks.map((talk, i) => ({ talk, ago: days[i]! })); }), ...other.map((talk) => ({ talk, ago: 1 + roll() * 360 }))].sort((a, b) => b.ago - a.ago);
  const now = Date.now();
  const turns = year.flatMap(({ talk, ago }, session) => talk.map((turn, i) => ({ ...turn, session: `s${session}`, turn: `${i}`, at: new Date(now - ago * DAY + i * 60_000).toISOString() })));
  const memory = service.memory(await service.connections.forPerson({ person: `p${person}`, organization: null }));
  for (let i = 0; i < turns.length; i += 100) await memory.ingest(turns.slice(i, i + 100), { platform: 'chat' });
  for (const { place, n, asks, needs } of questions) {
    const [usual, little] = [await memory.recall({ query: asks, budget: USUAL }), await memory.recall({ query: asks, budget: LITTLE })].map(({ text }) => ({ text, there: needs.filter((one) => text.includes(one)).length }));
    cases.push({
      id: `${place}, topic ${n + 1}, person ${person + 1}`, group: place, from: `topic ${n + 1}`, held: n % 3 === 2,
      values: { complete: Number(usual!.there === needs.length), share: usual!.there / needs.length, little: Number(little!.there === needs.length), read: usual!.text.length },
    });
  }
}
await service.close();

writeFileSync(BENCH_OUT, JSON.stringify({
  benchmark: 'evidence', form: 'synthetic', question: 'Is all the evidence in what one recall returns?',
  data: { source: 'evals/evidence.ts', version: '1, seed 7', licence: 'Apache-2.0' },
  subject: { name: 'agent-memory-sdk', version: BENCH_VERSION },
  run: { command: 'pnpm bench', machine: BENCH_MACHINE, at: new Date().toISOString(), model: null },
  metrics: { complete: { unit: 'share', better: 'higher' }, share: { unit: 'share', better: 'higher' }, little: { unit: 'share', better: 'higher' }, read: { unit: 'characters', better: 'lower' } },
  main: 'complete', cases,
}));
