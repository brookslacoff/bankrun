// Player screen: join with a code and a name, then pick each round.
import { connect } from './backend.js?v=20261214220132';
import * as E from './engine.js?v=20261214220132';
import { slideView } from './slides.js?v=20261214220132';
import {
  $, h, mount, money, param, rk, clock, timeLeft, toast, cleanCode, cleanName, demoBanner, playersList, ordinal, connectOrExplain,
} from './common.js?v=20261214220132';

const app = $('#app');
const be = await connectOrExplain(connect, app);
const SAVED = 'bankrun.player';

let code = null;
let G = null;
let game = null;
let priv = {};
let joinStatus = null;
let myChoice = null;
let choiceUnsub = null;
let choiceKey = null;
let unsubs = [];
let confirming = null;
let hidden = false;
let stopPresence = null;
let joining = false;

// ------------------------------------------------------------ join
function renderJoin(msg = '', prefill = {}) {
  const codeIn = h('input.code-input', {
    placeholder: 'CODE', maxlength: 4, autocomplete: 'off', value: prefill.code || param('code') || '',
    oninput: (e) => (e.target.value = cleanCode(e.target.value)),
  });
  const nameIn = h('input', { placeholder: 'First name and last initial', maxlength: 18, autocomplete: 'off', value: prefill.name || '' });
  mount(app,
    demoBanner(be),
    h('main.join',
      h('header.masthead',
        h('div.mast-rule'),
        h('div.mast-title', 'Bank Run'),
        h('div.mast-sub', 'A depositor’s game · 1929'),
        h('div.mast-rule'),
      ),
      h('form.join-card', {
        onsubmit: (e) => { e.preventDefault(); join(cleanCode(codeIn.value), cleanName(nameIn.value)); },
      },
        h('p.passbook-label', 'Savings passbook'),
        msg && h('p.notice', msg),
        h('label', 'Game code', codeIn),
        h('label', 'Your name', nameIn),
        h('button.btn.primary.big', { type: 'submit' }, 'Walk into the bank'),
        h('p.fine', 'You start with $100 in the bank and nothing in your pocket.'),
      ),
      h('p.footnote', h('a', { href: './host.html' }, 'Running the game? Host desk')),
    ),
  );
  (prefill.code || param('code') ? nameIn : codeIn).focus();
}

async function join(c, name) {
  if (joining) return;
  if (c.length !== 4) return renderJoin('Game codes are 4 letters.', { code: c, name });
  if (name.length < 2) return renderJoin('Type your name so the hosts know who you are.', { code: c, name });
  joining = true;
  try {
    const g = await be.get(`games/${c}/game`);
    if (!g) return renderJoin(`There is no game ${c}. Check the code on the board.`, { name });
    const mine = Object.values(g.players || {}).find((p) => p.uid === be.uid && !p.removed);
    if (!mine) await be.set(`games/${c}/joins/${be.uid}`, { name, at: be.now() });
    sessionStorage.setItem(SAVED, JSON.stringify({ code: c, name }));
    start(c);
  } catch (err) {
    console.error(err);
    renderJoin('Could not reach the bank. Check your internet and try again.', { code: c, name });
  } finally {
    joining = false;
  }
}

function leave() {
  unsubs.forEach((u) => u && u());
  unsubs = [];
  if (stopPresence) stopPresence();
  stopPresence = null;
  if (choiceUnsub) choiceUnsub();
  choiceUnsub = null;
  choiceKey = null;
  sessionStorage.removeItem(SAVED);
  game = null;
  renderJoin();
}

function start(c) {
  code = c;
  G = `games/${c}`;
  stopPresence = be.presence(`${G}/presence/${be.uid}`);
  unsubs.push(
    be.on(`${G}/game`, (v) => {
      game = v;
      if (!game) { leave(); toast('The hosts closed this game.'); return; }
      watchChoice();
      render();
    }),
    be.on(`${G}/private/${be.uid}`, (v) => { priv = v || {}; render(); }),
    be.on(`${G}/joins/${be.uid}/status`, (v) => { joinStatus = v; render(); }),
  );
}

function watchChoice() {
  const key = game?.round ? rk(game.round) + ':' + (game.openedAt || 0) : null;
  if (key === choiceKey) return;
  choiceKey = key;
  if (choiceUnsub) choiceUnsub();
  myChoice = null;
  confirming = null;
  if (!game?.round) return;
  choiceUnsub = be.on(`${G}/choices/${rk(game.round)}/${be.uid}`, (v) => { myChoice = v; render(); });
}

// ------------------------------------------------------------ helpers
// My seat (name) comes from the public game; my money comes only from my private passbook.
function meEntry() {
  const seat = playersList(game).find((p) => p.uid === be.uid);
  if (!seat) return null;
  return { ...seat, account: priv.account ?? E.START_ACCOUNT, pocket: priv.pocket ?? 0, out: !!priv.out };
}
const history = () => priv.history || {};

async function choose(c) {
  try {
    await be.set(`${G}/choices/${rk(game.round)}/${be.uid}`, c);
    myChoice = c;
    render();
  } catch (err) {
    console.error(err);
    toast('The hosts have locked choices.', 'bad');
  }
}

// ------------------------------------------------------------ render
setInterval(() => {
  const t = $('#play-timer');
  if (t && game?.timer) t.textContent = clock(timeLeft(game.timer, be.now()));
}, 250);

function render() {
  if (!game) return;
  const me = meEntry();
  if (!me) {
    let body;
    const again = h('button.btn.primary', { onclick: () => { const c = code; leave(); renderJoin('', { code: c }); } }, 'Try a different name');
    if (joinStatus === 'taken' || joinStatus === 'claim') {
      body = [h('h2', 'That name is already playing'),
        h('p', 'If that’s you on a new computer, tell the hosts. They can give you your seat back with your money.'),
        h('p.muted', 'If it’s someone else, add your last initial.'), again];
    } else if (joinStatus === 'closed' || joinStatus === 'waiting') {
      body = [h('h2', 'The game has already started'), h('p', 'Nobody new can join after Round 1. If you were already playing, type the exact same name you used before.'), again];
    } else if (joinStatus === 'ignored') {
      body = [h('h2', 'The hosts didn’t let you in'), h('p', 'Ask the hosts, then try again.'), again];
    } else if (joinStatus === 'removed') {
      body = [h('h2', 'You were removed from this game'), h('p', 'Ask the hosts if you think that was a mistake.')];
    } else if (joinStatus === 'moved') {
      body = [h('h2', 'Your seat moved to another computer'), h('p', 'You are playing on a different device now. You can close this tab.')];
    } else {
      body = [h('h2', 'Walking in…'), h('p', 'Waiting for the host desk to sign you in.')];
    }
    return mount(app, demoBanner(be), h('main.play', h('div.panel.center', body, h('button.link', { onclick: leave }, 'Cancel'))));
  }

  mount(app,
    demoBanner(be),
    h('main.play' + (hidden ? '.hidden-nums' : '') + (game.status === 'rules' ? '.wide' : ''),
      header(me),
      game.paused && h('div.paused-bar', 'The hosts paused the game.'),
      game.status === 'ended' ? endedView(me)
        : game.status === 'rules' ? slideView(game.slide || 0)
        : game.status === 'lobby' ? actionArea(me)
        : [actionArea(me), passbook(me), tracker()],
      h('footer.play-foot',
        game.status === 'playing' && h('button.link', { onclick: () => { hidden = !hidden; render(); } }, hidden ? 'Show my numbers' : 'Hide my numbers'),
        h('span.muted', ` · Game ${code} · ${me.name}`),
      ),
    ),
  );
}

function header(me) {
  if (game.status === 'lobby' || game.status === 'rules') {
    return h('header.play-head', h('div', h('p.kicker', 'Game ' + code), h('h1', 'You’re in, ' + me.name.split(' ')[0] + '.')));
  }
  if (game.status === 'ended') return h('header.play-head', h('div', h('p.kicker', 'Game ' + code), h('h1', 'Game over')));
  return h('header.play-head', h('div', h('p.kicker', `Round ${game.round} of ${E.MAX_ROUNDS}`), h('h1', `Round ${game.round}`)));
}

function passbook(me) {
  const a = me.account || 0;
  const rows = [
    ['In the bank', money(a)],
    ['In your pocket', money(me.pocket || 0)],
    ['Total', money(E.scoreOf(me))],
  ];
  const proj = E.isActive(me) && game.status === 'playing' ? [
    ['HOLD', `+${money(E.holdPays(a))} to your pocket`],
    ['WITHDRAW', `${money(E.withdrawPays(a))} to your pocket`],
    ['RUSH', `${money(E.rushPays(a))}, then you are done`],
    ['If the bank crashes', `your account drops to ${money(E.afterCrash(a))} (unless you rush)`],
  ] : [];
  return h('section.passbook',
    h('p.passbook-label', 'Your passbook'),
    rows.map(([k, v], i) => h('div.leader' + (i === 2 ? '.total' : ''), h('span', k), h('span.dots'), h('span.fig', v))),
    proj.length > 0 && h('div.proj', h('p.passbook-label', 'This round, if you choose'),
      proj.map(([k, v]) => h('div.leader.small', h('span', k), h('span.dots'), h('span.fig', v)))),
    me.out && h('p.stamp-note', 'You rushed and were paid. You are done banking: your money stays the same for the rest of the game.'),
    !me.out && (me.account || 0) <= 0 && game.status === 'playing' && h('p.stamp-note', 'Your account is empty. You make no more choices.'),
  );
}

function choiceButtons(me) {
  const a = me.account || 0;
  const sub = {
    HOLD: `Leave it in. +${money(E.holdPays(a))} to your pocket.`,
    WITHDRAW: `Move ${money(E.withdrawPays(a))} to your pocket.`,
    RUSH: `Take everything at 60¢: ${money(E.rushPays(a))}. Then you are done.`,
  };
  return h('div.choices', E.CHOICES.map((c) => h('button.choice.' + c.toLowerCase() + (myChoice === c ? '.on' : ''), {
    disabled: !!game.paused,
    onclick: () => choose(c),
  },
    h('span.choice-name', c),
    h('span.choice-sub', sub[c]),
  )));
}

const talkNote = () => (game.talk ? null : h('p.muted', 'No talking.'));

function actionArea(me) {
  const box = (...kids) => h('section.action', ...kids);
  if (game.status === 'lobby') {
    return box(h('p.big-line', 'Waiting for the hosts to start.'), h('p.muted', 'Keep this tab open.'));
  }
  if (game.step === 'results') return box(resultStatus());
  if (!E.isActive(me)) {
    return box(h('p.big-line', me.out ? 'You are done banking.' : 'Your account is empty.'), h('p.muted', 'Your pocket money is safe. Sit tight until the game ends.'));
  }
  switch (game.step) {
    case 'intro':
      return box(h('p.big-line', 'Listen to the hosts.'), talkNote());
    case 'talk':
      return box(h('p.kicker', 'Talking is allowed'), game.timer && h('p.timer.huge', { id: 'play-timer' }, clock(timeLeft(game.timer, be.now()))),
        h('p.muted', 'You may say anything, even bluffs. Promises do not count.'));
    case 'choosing':
      return box(
        h('p.kicker', myChoice ? `You picked ${myChoice}. You can change it until the hosts lock choices.` : 'Choose in secret'),
        choiceButtons(me),
        talkNote(),
      );
    default:
      return null;
  }
}

function resultStatus() {
  const b = history()[rk(game.round)];
  if (!b) return h('p.big-line', 'Round over.');
  if (b.crashed) {
    let msg;
    if (b.choice === 'RUSH') msg = `You rushed and got ${money(b.ask)}. Lucky you: rushes are paid even in a crash.`;
    else if (b.choice === 'WITHDRAW') msg = 'Your withdrawal was not paid, and your account was cut in half.';
    else if (b.choice === 'HOLD') msg = `You got your ${money(b.hold)}, but your account was cut in half.`;
    else msg = 'Your money stays the same: you were already done banking.';
    return [h('p.kicker.alert', 'The bank crashed. Game over.'), h('p.big-line', msg)];
  }
  let msg;
  if (b.choice === 'HOLD') msg = `You held and got ${money(b.hold)}.`;
  else if (b.choice === 'WITHDRAW') msg = `You withdrew ${money(b.ask)}.`;
  else if (b.choice === 'RUSH') msg = `You rushed and got ${money(b.ask)}. You are done banking.`;
  else msg = 'You were already done banking.';
  return [h('p.kicker', `Round ${game.round} is over`), h('p.big-line', msg), h('p.muted', 'Wait for the next round.')];
}

function tracker() {
  const rows = [];
  for (let r = 1; r <= E.MAX_ROUNDS; r++) {
    const b = history()[rk(r)];
    if (b) rows.push(h('tr', h('td', r), h('td', b.choice || '—', b.paid === false ? ' (not paid)' : ''), h('td.num', money(b.account)), h('td.num', money(b.pocket))));
  }
  return h('section.tracker',
    h('p.passbook-label', 'My tracker'),
    h('table.mini', h('thead', h('tr', h('th', 'Rd'), h('th', 'Choice'), h('th', 'Account'), h('th', 'Pocket'))),
      h('tbody', h('tr', h('td', 'Start'), h('td', '—'), h('td.num', money(E.START_ACCOUNT)), h('td.num', '$0')), rows)),
  );
}

function endedView(me) {
  const o = game.outcome || {};
  const scores = Object.values(o.scores || {});
  const score = E.scoreOf(me);
  const better = scores.filter((s) => s.score > score).length;
  const tied = scores.filter((s) => s.score === score).length;
  const why = o.crashed ? `The bank crashed in Round ${o.crashRound}.`
    : o.rounds >= E.MAX_ROUNDS ? `The bank made it through all ${E.MAX_ROUNDS} rounds. The class wins!`
      : `The hosts ended the game after Round ${o.rounds}.`;
  return [
    h('section.action.final-score',
      h('p.kicker' + (o.crashed ? '.alert' : ''), why),
      h('p.passbook-label', 'Your final score'),
      h('p.huge-figure', money(score)),
      scores.length > 0 && h('p.big-line', better === 0 ? (tied > 1 ? 'You share the win.' : 'You finished with the most money.') : `You finished ${ordinal(better + 1)} of ${scores.length}.`),
      h('p.muted', `${money(me.pocket || 0)} in your pocket plus ${money(me.account || 0)} in your account.`),
    ),
    tracker(),
  ];
}

// ------------------------------------------------------------ boot
const saved = JSON.parse(sessionStorage.getItem(SAVED) || 'null');
if (saved?.code) {
  be.get(`games/${saved.code}/game`).then((g) => (g ? start(saved.code) : renderJoin('', { name: saved.name })));
} else renderJoin();
