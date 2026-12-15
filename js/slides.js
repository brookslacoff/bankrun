// The rules slideshow. The hosts flip slides; students and the projector see the same slide at the same time.
// Written for 9th graders: short sentences, one idea per slide.
// It never shows the real bank's cash: only the hosts know that.
import * as E from './engine.js?v=20261214220654';
import { h, money } from './common.js?v=20261214220654';

// The worked example is computed by the real engine with a MADE-UP bank, so it always matches the rules.
const EX_CASH = 150;
const EX = [['Ana', 'RUSH'], ['Ben', 'WITHDRAW'], ['Cy', 'WITHDRAW'], ['Dee', 'HOLD'], ['Eli', 'HOLD']];
function example(dee) {
  const players = {};
  const choices = {};
  for (const [n, c] of EX) { players[n] = { account: 100, pocket: 0 }; choices[n] = n === 'Dee' ? dee : c; }
  return E.resolveRound({ players, round: 1, cash: EX_CASH, choices });
}

const card = (cls, name, what, detail) =>
  h('div.rule-card.' + cls, h('p.rule-card-name', name), h('p.rule-card-what', what), h('p.rule-card-detail', detail));

export const SLIDES = [
  {
    kicker: 'Welcome',
    title: 'It’s 1929. You have $100 in the bank.',
    body: () => [
      h('p.lead', 'You are a depositor: someone who keeps their savings in a bank. You start with $100 in the bank and $0 in your pocket.'),
      h('p.lead', `We play up to ${E.MAX_ROUNDS} rounds. Each round you decide what to do with your money.`),
      h('div.callout', h('p.callout-label', 'Your score at the end'), h('p.callout-big', 'Money in your pocket + money still in the bank')),
      h('p', 'Most money wins. Ties share the win.'),
    ],
  },
  {
    kicker: 'Your choices',
    title: 'Every round, pick one.',
    body: () => [
      h('div.rule-cards',
        card('hold', 'HOLD', 'Leave your money in the bank.',
          `You get ${money(E.HOLD_PAY)} in your pocket every round you hold. But your account is at risk: if the bank crashes, it gets cut in half.`),
        card('withdraw', 'WITHDRAW', `Move ${money(E.withdrawPays(100))} to your pocket.`,
          'Or all you have left, if it’s less. No $5 that round. If the bank crashes that round, you don’t get it.'),
        card('rush', 'RUSH', 'Take everything out now.',
          `You get 60¢ for every dollar. With $100, that’s ${money(E.rushPays(100))}. You get it even if the bank crashes. Then you are done: your money stays the same for the rest of the game.`),
      ),
      h('p.small', 'Everyone picks at the same time, in secret. If you don’t pick in time, you count as HOLD.'),
    ],
  },
  {
    kicker: 'The catch',
    title: 'The bank doesn’t keep all the cash.',
    body: () => [
      h('p.lead', 'A bank lends most of your money out: loans for houses, farms and stores. Only some cash stays in the vault.'),
      h('ul.big-list',
        h('li', 'Every WITHDRAW and RUSH is paid from that cash.'),
        h('li', 'The cash is ', h('b', 'never refilled'), '.'),
        h('li', h('b', 'Only the hosts know how much cash is left.'), ' You never find out.'),
      ),
      h('div.callout', h('p.callout-label', 'The crash'), h('p.callout-big', 'If one round’s withdrawals add up to more than the cash left, the bank crashes.')),
    ],
  },
  {
    kicker: 'Each round',
    title: 'The hosts add up what everyone asked for.',
    body: () => {
      const ok = example('HOLD');
      const bad = example('RUSH');
      return [
        h('p.lead', 'There is no line. All the WITHDRAW and RUSH money of the round is added together.'),
        h('p.ex-title', `Made-up example: pretend the bank has ${money(EX_CASH)} left. Everyone has $100.`),
        h('table.ex-line',
          h('thead', h('tr', h('th.l', 'Name'), h('th.l', 'Choice'), h('th', 'Asks for'))),
          h('tbody', EX.map(([n]) => h('tr',
            h('td.l', n), h('td.l', h('span.tag.' + ok.final[n].toLowerCase(), ok.final[n])),
            h('td', ok.byPlayer[n].ask ? money(ok.byPlayer[n].ask) : '—')))),
        ),
        h('p', `Total asked: ${money(ok.total)}. That’s not more than ${money(EX_CASH)}, so `, h('b', 'everyone is paid'), ` and Dee and Eli get ${money(E.HOLD_PAY)} each.`),
        h('p', 'But if Dee had rushed too, the total would be ', h('b', money(bad.total)), `. That’s more than ${money(EX_CASH)}: `, h('b', 'the bank crashes.')),
      ];
    },
  },
  {
    kicker: 'When it goes wrong',
    title: 'If the bank crashes, the game is over.',
    body: () => [
      h('ul.big-list',
        h('li', h('b', 'RUSH'), ' players still get their rush (60¢ per dollar).'),
        h('li', h('b', 'WITHDRAW'), ' players don’t get paid that round.'),
        h('li', 'Everyone else’s bank account is ', h('b', 'cut in half'), `: ${money(100)} becomes ${money(E.afterCrash(100))}.`),
        h('li', h('b', 'HOLD'), ` players still get their ${money(E.HOLD_PAY)} for that round.`),
        h('li', 'Money already in your pocket is ', h('b', 'safe'), '.'),
      ),
    ],
  },
  {
    kicker: 'Money card',
    title: 'What each choice pays',
    body: () => {
      const amounts = [100, 80, 60, 40, 20];
      return [
        h('table.rounds-table',
          h('thead', h('tr', h('th.l', 'In your account'), amounts.map((a) => h('th', money(a))))),
          h('tbody',
            h('tr', h('td.l', h('b', 'HOLD'), ' pays (into your pocket)'), amounts.map((a) => h('td', money(E.holdPays(a))))),
            h('tr', h('td.l', h('b', 'RUSH'), ' pays'), amounts.map((a) => h('td', money(E.rushPays(a))))),
            h('tr', h('td.l', 'Account after a crash'), amounts.map((a) => h('td', money(E.afterCrash(a))))),
          ),
        ),
        h('p.small', `WITHDRAW always moves ${money(20)} from your account to your pocket (or all that is left).`),
      ];
    },
  },
  {
    kicker: 'What you know',
    title: 'You only see your own passbook.',
    body: () => [
      h('ul.big-list',
        h('li', 'You will ', h('b', 'not'), ' see what anyone else chose.'),
        h('li', 'You will ', h('b', 'not'), ' see how much was taken out, or how much cash the bank has.'),
        h('li', h('b', 'No talking'), ' unless the hosts say talking is allowed this round.'),
        h('li', 'When talking is allowed, say anything, even bluff. Nobody has to keep a promise.'),
      ),
    ],
  },
  {
    kicker: 'The big idea',
    title: 'Stay calm and everyone wins. Panic and everyone loses.',
    body: () => [
      h('div.callout.good', h('p.callout-label', 'The class wins'), h('p.callout-big', `If the bank makes it through all ${E.MAX_ROUNDS} rounds without crashing.`)),
      h('p.lead', 'The game ends when the bank crashes, or after Round 10, whichever comes first.'),
      h('p.lead', 'Taking cash out may protect you, but if too many people do it, the bank crashes and ', h('b', 'everyone who held loses half'), '.'),
      h('div.callout', h('p.callout-label', 'That’s a bank run'), h('p.callout-big', 'Between 1930 and 1933, about 9,000 American banks failed or shut their doors.')),
    ],
  },
];

export const slideCount = SLIDES.length;

export function slideView(i, ctx = {}, size = '') {
  const n = Math.max(0, Math.min(SLIDES.length - 1, i | 0));
  const s = SLIDES[n];
  return h('section.slide' + size,
    h('p.slide-kicker', `${s.kicker} · ${n + 1} of ${SLIDES.length}`),
    h('h2.slide-title', s.title),
    h('div.slide-body', s.body(ctx)),
    h('div.slide-dots', SLIDES.map((_, k) => h('span' + (k === n ? '.on' : '') + (k < n ? '.done' : '')))),
  );
}
