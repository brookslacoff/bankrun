// The rules slideshow. The host flips slides; students and the projector see the same slide at the same time.
// Written for 9th graders: short sentences, real numbers, one idea per slide.
import * as E from './engine.js';
import { h, money } from './common.js';

// The worked example on the "line" slide is computed by the real engine, so it always matches the game.
const EX_NAMES = ['Ana', 'Ben', 'Cy', 'Dee', 'Eli', 'Fay', 'Gus'];
const EX_CHOICES = ['RUSH', 'RUSH', 'WITHDRAW', 'WITHDRAW', 'WITHDRAW', 'WITHDRAW', 'WITHDRAW'];
const EX_CRASH = 200;
function exampleLine() {
  const players = {};
  const choices = {};
  EX_NAMES.forEach((n, i) => { players[n] = { account: 100, pocket: 0 }; choices[n] = EX_CHOICES[i]; });
  return E.resolveRound({ players, round: 1, crash: EX_CRASH, choices, order: EX_NAMES }).line;
}

const card = (cls, name, what, detail) =>
  h('div.rule-card.' + cls, h('p.rule-card-name', name), h('p.rule-card-what', what), h('p.rule-card-detail', detail));

export const SLIDES = [
  {
    kicker: 'Welcome',
    title: 'It’s 1929. You have $100 in the bank.',
    body: () => [
      h('p.lead', 'You are a depositor: someone who keeps their savings in a bank.'),
      h('p.lead', 'We will play 8 rounds, from 1929 to 1933. Each round you decide what to do with your money.'),
      h('div.callout', h('p.callout-label', 'Your score at the end'), h('p.callout-big', 'Money in your pocket + money still in the bank')),
      h('p', 'Most money wins.'),
    ],
  },
  {
    kicker: 'Your choices',
    title: 'Every round, pick one.',
    body: () => [
      h('div.rule-cards',
        card('stay', 'STAY', 'Leave your money in the bank.',
          `If the bank is OK, you earn interest: $1 for every full $20 in the bank. With $100, that’s ${money(E.interestFor(100))}. With $95, it’s ${money(E.interestFor(95))}. It goes in your pocket.`),
        card('withdraw', 'WITHDRAW', `Take ${money(E.withdrawPays(100))} out.`,
          'Or all you have left, if it’s less. It goes in your pocket. No interest this round. You can keep playing.'),
        card('rush', 'RUSH', 'Grab most of your money right now.',
          `Ask for 70% of your account. With $100, that’s ${money(E.rushPays(100))}. If the bank pays you, you lose the rest and you’re done for the game. In secret rounds, rushers go to the front of the line.`),
      ),
      h('p.small', 'If you don’t pick in time, you count as STAY (or WITHDRAW if your bill is due).'),
    ],
  },
  {
    kicker: 'The catch',
    title: 'The bank doesn’t keep all the cash.',
    body: (ctx) => [
      h('p.lead', 'A bank lends most of your money out: loans for houses, farms and stores. Only a little cash stays in the vault.'),
      h('div.callout', h('p.callout-label', 'The crash number'), h('p.callout-big', 'The most cash the bank can hand out this round.')),
      h('p', 'It goes down as the game goes on. For this game:'),
      h('div.crash-strip', ctx.crash.map((c, i) => h('div', h('span', 'Round ' + (i + 1)), h('b', money(c))))),
    ],
  },
  {
    kicker: 'Getting paid',
    title: 'Everyone who wants money gets in line.',
    body: () => {
      const line = exampleLine();
      return [
        h('p.lead', 'Rushers go first, then withdrawers, in random order. (Rounds 4 and 7 are different.)'),
        h('p.lead', 'The bank pays people one at a time until the next person would go over the crash number.'),
        h('p.ex-title', `Example: the crash number is ${money(EX_CRASH)}. Everyone starts with $100.`),
        h('table.ex-line',
          h('thead', h('tr', h('th', '#'), h('th.l', 'Name'), h('th.l', 'Choice'), h('th', 'Asks for'), h('th', 'Bank has paid'), h('th.l', ''))),
          h('tbody', line.map((l, i) => h('tr' + (l.paid ? '' : '.unpaid'),
            h('td', i + 1), h('td.l', l.pid), h('td.l', h('span.tag.' + l.choice.toLowerCase(), l.choice)),
            h('td', money(l.amount)),
            h('td', l.paid ? money(l.totalAfter) : '—'),
            h('td.l', l.paid ? 'Paid' : (i === line.findIndex((x) => !x.paid) ? `Would make ${money(l.totalAfter + l.amount)}. Too much! Bank fails.` : 'Gets nothing'))))),
        ),
        h('p.small', `Eli makes it to exactly ${money(EX_CRASH)}. That’s OK. Going over is what breaks the bank.`),
      ];
    },
  },
  {
    kicker: 'When it goes wrong',
    title: 'If the bank fails…',
    body: () => [
      h('ul.big-list',
        h('li', 'Everyone still in line gets ', h('b', 'nothing'), ' this round. (A rusher who didn’t get paid stays in the game.)'),
        h('li', 'Everyone’s bank account is ', h('b', 'cut in half'), `, then rounded down to the nearest $10. ${money(100)} becomes ${money(E.afterCrash(100))}. ${money(85)} becomes ${money(E.afterCrash(85))}.`),
        h('li', 'Nobody earns interest.'),
        h('li', 'Money already in your pocket is ', h('b', 'safe'), '.'),
      ),
      h('div.callout.good', h('p.callout-label', 'If the bank does NOT fail'), h('p.callout-big', 'Everyone who stayed earns interest.')),
    ],
  },
  {
    kicker: 'Secret card',
    title: 'You will get a secret bill card.',
    body: () => [
      h('p.lead', 'Everyone here when Round 1 starts gets a bill card on their screen with a round number on it (a round from 2 to 7).'),
      h('p.lead', 'In that round you have a bill to pay, so you ', h('b', 'must take money out'), ': WITHDRAW or RUSH. You can’t STAY.'),
      h('p.lead', 'Nobody else can see your card. Your screen will remind you when it’s due.'),
    ],
  },
  {
    kicker: 'Talking and rumors',
    title: 'Listen carefully. Not everything is true.',
    body: () => [
      h('ul.big-list',
        h('li', h('b', 'Rounds 2 and 5:'), ' a few people get a secret rumor on their screen. It might be true. It might not.'),
        h('li', h('b', 'Talk time:'), ' some rounds give you 60 or 90 seconds to talk. Say anything, even bluff. Nobody has to keep a promise.'),
        h('li', h('b', 'Silent rounds:'), ' no talking at all. Decide on your own.'),
      ),
    ],
  },
  {
    kicker: 'Rounds 4 and 7',
    title: 'Some rounds are called out loud.',
    body: () => [
      h('ul.big-list',
        h('li', 'Names are called in a random order.'),
        h('li', 'When it’s your turn, say your choice out loud and pick it on your screen. ', h('b', 'Everyone sees it.'), ' Once you lock it in, you can’t change it.'),
        h('li', 'The line is paid in that same order. No rushing to the front.'),
      ),
    ],
  },
  {
    kicker: 'The plan',
    title: 'The 8 rounds',
    body: () => [
      h('table.rounds-table',
        h('thead', h('tr', h('th', 'Round'), h('th', 'Year'), h('th.l', 'What happens'), h('th.l', 'How you choose'))),
        h('tbody', E.ROUNDS.map((r) => h('tr', h('td', r.n), h('td', r.year), h('td.l', h('b', r.title), ' · ', r.event), h('td.l', r.how)))),
      ),
    ],
  },
  {
    kicker: 'The big idea',
    title: 'Stay calm and everyone wins. Panic and everyone loses.',
    body: () => [
      h('p.lead', 'If people stay calm, the bank survives and everyone who stays earns interest.'),
      h('p.lead', 'If too many people run for their money at once, the bank fails, and ', h('b', 'even the people who stayed lose money'), '.'),
      h('div.callout', h('p.callout-label', 'That’s a bank run'), h('p.callout-big', 'Between 1930 and 1933, about 9,000 American banks failed or shut their doors.')),
      h('p', 'Ready? Watch the board.'),
    ],
  },
];

export const slideCount = SLIDES.length;

// ctx: { crash: [8 numbers] }
export function slideView(i, ctx, size = '') {
  const n = Math.max(0, Math.min(SLIDES.length - 1, i | 0));
  const s = SLIDES[n];
  return h('section.slide' + size,
    h('p.slide-kicker', `${s.kicker} · ${n + 1} of ${SLIDES.length}`),
    h('h2.slide-title', s.title),
    h('div.slide-body', s.body(ctx)),
    h('div.slide-dots', SLIDES.map((_, k) => h('span' + (k === n ? '.on' : '') + (k < n ? '.done' : '')))),
  );
}

// Crash numbers players will see: the host's edits if any, else the automatic ones.
export const previewCrash = (game, n) => (game.crashEdit && game.crashEdit.length === 8 ? game.crashEdit : E.crashNumbersFor(n || 13));
