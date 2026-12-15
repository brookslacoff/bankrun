// Player screen: join with a code and a name, then pick each round.
import { connect } from './backend.js';
import * as E from './engine.js';
import { slideView, previewCrash } from './slides.js';
import {
  $, h, mount, money, param, rk, roundInfo, clock, timeLeft, toast, cleanCode, cleanName, demoBanner, playersList, ordinal, connectOrExplain,
} from './common.js';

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
      h('p.footnote', h('a', { href: './host.html' }, 'Running the game? Banker’s desk')),
    ),
  );
  (prefill.code || param('code') ? nameIn : codeIn).focus();
}

async function join(c, name) {
  if (joining) return;
  if (c.length !== 4) return renderJoin('Game codes are 4 letters.', { code: c, name });
  if (name.length < 2) return renderJoin('Type your name so the banker knows who you are.', { code: c, name });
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
      if (!game) { leave(); toast('The banker closed this game.'); return; }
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
const meEntry = () => playersList(game).find((p) => p.uid === be.uid);

async function choose(c) {
  try {
    await be.set(`${G}/choices/${rk(game.round)}/${be.uid}`, c);
    myChoice = c;
    confirming = null;
    render();
  } catch (err) {
    console.error(err);
    toast('The banker has locked choices.', 'bad');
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
        h('p', 'If that\u2019s you on a new computer, tell the banker. They can give you your seat back with your money.'),
        h('p.muted', 'If it\u2019s someone else, add your last initial.'), again];
    } else if (joinStatus === 'waiting') {
      body = [h('h2', 'The game has started'), h('p', 'The banker has to let you in. Hang tight.')];
    } else if (joinStatus === 'ignored') {
      body = [h('h2', 'The banker didn\u2019t let you in'), h('p', 'Ask the banker, then try again.'), again];
    } else if (joinStatus === 'removed') {
      body = [h('h2', 'You were removed from this game'), h('p', 'Ask the banker if you think that was a mistake.')];
    } else if (joinStatus === 'moved') {
      body = [h('h2', 'Your seat moved to another computer'), h('p', 'You are playing on a different device now. You can close this tab.')];
    } else {
      body = [h('h2', 'Walking in…'), h('p', 'Waiting for the banker\u2019s desk to sign you in.')];
    }
    return mount(app, demoBanner(be), h('main.play', h('div.panel.center', body, h('button.link', { onclick: leave }, 'Cancel'))));
  }

  mount(app,
    demoBanner(be),
    h('main.play' + (hidden ? '.hidden-nums' : '') + (game.status === 'rules' ? '.wide' : ''),
      header(me),
      game.paused && h('div.paused-bar', 'The banker paused the game.'),
      game.status === 'ended' ? endedView(me)
        : game.status === 'rules' ? slideView(game.slide || 0, { crash: previewCrash(game, playersList(game).length) })
        : [
        actionArea(me),
        passbook(me),
        billCard(me),
        rumorSlips(),
        tracker(me),
      ],
      h('footer.play-foot',
        h('button.link', { onclick: () => { hidden = !hidden; render(); } }, hidden ? 'Show my numbers' : 'Hide my numbers'),
        h('span.muted', ` · Game ${code} · ${me.name}`),
      ),
    ),
  );
}

function header(me) {
  if (game.status === 'lobby' || game.status === 'rules') {
    return h('header.play-head', h('div', h('p.kicker', 'Game ' + code), h('h1', 'You’re in, ' + me.name.split(' ')[0] + '.')));
  }
  const i = roundInfo(game.round);
  const crash = (game.crash || [])[game.round - 1] || 0;
  return h('header.play-head',
    h('div', h('p.kicker', `Round ${game.round} of 8 · ${i.year}`), h('h1', i.title)),
    game.status !== 'ended' && h('div.crash-box.small', h('span.label', 'Crash number'), h('span.figure', money(crash))),
  );
}

function passbook(me) {
  const a = me.account || 0;
  const rows = [
    ['In the bank', money(a)],
    ['In your pocket', money(me.pocket || 0)],
    ['Total', money(E.scoreOf(me))],
  ];
  const proj = E.isActive(me) && game.status === 'playing' ? [
    ['STAY, no crash', `+${money(E.interestFor(a))} interest`],
    ['WITHDRAW', `${money(E.withdrawPays(a))} to your pocket`],
    ['RUSH', `${money(E.rushPays(a))}, then you are done`],
    ['STAY and the bank crashes', `account drops to ${money(E.afterCrash(a))}`],
  ] : [];
  return h('section.passbook',
    h('p.passbook-label', 'Your passbook'),
    rows.map(([k, v], i) => h('div.leader' + (i === 2 ? '.total' : ''), h('span', k), h('span.dots'), h('span.fig', v))),
    proj.length > 0 && h('div.proj', h('p.passbook-label', 'This round, if you choose'),
      proj.map(([k, v]) => h('div.leader.small', h('span', k), h('span.dots'), h('span.fig', v)))),
    me.out && h('p.stamp-note', 'You rushed and were paid. You are done banking.'),
    !me.out && (me.account || 0) <= 0 && game.status === 'playing' && h('p.stamp-note', 'Your account is empty. You make no more choices.'),
  );
}

function billCard(me) {
  const b = priv.bill;
  if (!b || game.status === 'lobby') return null;
  const r = game.round;
  let text;
  if (b === r) text = h('p', h('b', 'Your bill is due this round.'), ' You must WITHDRAW or RUSH.');
  else if (b > r) text = h('p', 'Your bill is due in ', h('b', 'Round ' + b), '. That round you must WITHDRAW or RUSH.');
  else text = h('p.muted', `Your Round ${b} bill is done.`);
  return h('section.bill' + (b === r ? '.due' : ''), h('p.passbook-label', 'Secret bill card'), text, h('p.fine', 'Never show this to anyone.'));
}

function rumorSlips() {
  const rs = priv.rumors || {};
  const keys = Object.keys(rs).sort();
  if (!keys.length) return null;
  return h('section.slips', keys.map((k) => h('div.slip' + (k === rk(game.round) ? '.fresh' : ''),
    h('p.slip-head', `Rumor slip · Round ${k.slice(1)}`), h('p.slip-text', '“' + rs[k] + '”'))));
}

function choiceButtons(me, { final = false } = {}) {
  const due = priv.bill === game.round;
  const a = me.account || 0;
  const sub = {
    STAY: `Keep it in. +${money(E.interestFor(a))} if no crash.`,
    WITHDRAW: `Take ${money(E.withdrawPays(a))} out. No interest.`,
    RUSH: `Take everything at 70¢: ${money(E.rushPays(a))}.`,
  };
  if (final && confirming) {
    return h('div.confirm',
      h('p', 'Say it out loud: ', h('b', confirming), '. This cannot be changed.'),
      h('div.row',
        h('button.btn.primary.big', { onclick: () => choose(confirming) }, 'Lock in ' + confirming),
        h('button.btn', { onclick: () => { confirming = null; render(); } }, 'Back')),
    );
  }
  return h('div.choices', E.CHOICES.map((c) => {
    const blocked = c === 'STAY' && due;
    return h('button.choice.' + c.toLowerCase() + (myChoice === c ? '.on' : ''), {
      disabled: blocked || game.paused,
      onclick: () => (final ? ((confirming = c), render()) : choose(c)),
    },
      h('span.choice-name', c),
      h('span.choice-sub', blocked ? 'Not allowed: your bill is due.' : sub[c]),
    );
  }));
}

function actionArea(me) {
  const step = game.step;
  const box = (...kids) => h('section.action', ...kids);
  if (game.status === 'lobby') {
    return box(h('p.big-line', 'Waiting for the banker to open the doors.'), h('p.muted', 'Keep this tab open.'));
  }
  if (!E.isActive(me) && !['paying', 'results'].includes(step)) {
    return box(h('p.big-line', me.out ? 'You are done banking.' : 'Your account is empty.'), h('p.muted', 'Watch the board. Your pocket money is safe.'));
  }
  switch (step) {
    case 'intro':
      return box(h('p.big-line', 'Listen to the banker.'), h('p.muted', roundInfo(game.round).how));
    case 'talk':
      return box(h('p.kicker', 'Talk time'), game.timer && h('p.timer.huge', { id: 'play-timer' }, clock(timeLeft(game.timer, be.now()))),
        h('p.muted', 'You may say anything, even bluffs. Promises do not count.'));
    case 'choosing':
      return box(
        h('p.kicker', myChoice ? `You picked ${myChoice}. You can change until the banker locks.` : 'Choose secretly'),
        choiceButtons(me),
      );
    case 'calling': {
      const c = game.calling || {};
      const myTurn = c.uid === be.uid;
      const pos = (c.order || []).indexOf(me.pid);
      if (myChoice || c.log?.[me.pid]) {
        return box(h('p.big-line', `You said ${myChoice || c.log[me.pid]}.`), h('p.muted', 'Waiting for the rest of the line.'), callList(c));
      }
      if (myTurn) {
        return box(h('p.kicker.alert', 'Your turn. Everyone will see your choice.'), choiceButtons(me, { final: true }));
      }
      const current = playersList(game).find((p) => p.pid === c.order?.[c.index]);
      return box(
        h('p.big-line', pos > c.index ? `You are ${ordinal(pos + 1)} to be called.` : 'Waiting…'),
        current && h('p.muted', `Now choosing: ${current.name}`),
        callList(c),
      );
    }
    case 'called':
      return box(h('p.big-line', 'Everyone has been called.'), h('p.muted', 'The banker is about to pay the line.'));
    case 'paying':
      return box(payingStatus(me));
    case 'results':
      return box(resultStatus(me));
    default:
      return null;
  }
}

function callList(c) {
  const names = Object.fromEntries(playersList(game).map((p) => [p.pid, p.name]));
  const said = (c.order || []).filter((pid) => c.log?.[pid]);
  if (!said.length) return null;
  return h('ol.call-log.small', said.map((pid) => h('li', h('span', names[pid] || '?'), h('span.tag.' + c.log[pid].toLowerCase(), c.log[pid]))));
}

function payingStatus(me) {
  const res = game.results?.[rk(game.round)];
  if (!res) return h('p.big-line', 'The banker is counting…');
  const line = res.line || [];
  const idx = line.findIndex((l) => l.pid === me.pid);
  const shown = game.reveal?.shown || 0;
  const mine = res.final?.[me.pid];
  if (idx < 0) return [h('p.big-line', mine === 'STAY' ? 'You stayed. Watch the line.' : 'Watch the line.'), h('p.muted', 'If everyone in line gets paid, savers earn interest.')];
  if (idx >= shown) return [h('p.big-line', `You are ${ordinal(idx + 1)} in line.`), h('p.muted', `${shown} of ${line.length} paid so far.`)];
  const l = line[idx];
  return l.paid
    ? h('p.big-line.good', `You were paid ${money(l.amount)}.`)
    : h('p.big-line.bad', 'The bank ran out before your turn.');
}

function resultStatus(me) {
  const res = game.results?.[rk(game.round)];
  const b = res?.byPlayer?.[me.pid];
  if (!res || !b) return h('p.big-line', 'Round over.');
  let msg;
  if (res.crashed) {
    if (b.choice === 'RUSH' && b.paid) msg = `You rushed and got ${money(b.payout)} out before the bank crashed. You are done banking.`;
    else if (b.choice === 'WITHDRAW' && b.paid) msg = `You got ${money(b.payout)} out before the bank crashed. What was left in your account was cut in half.`;
    else if (b.choice && b.choice !== 'STAY' && b.paid === false) msg = 'The bank crashed before your turn. You got nothing, and your account was cut in half.';
    else if (b.choice === 'STAY') msg = 'The bank crashed. Your account was cut in half.';
    else msg = 'The bank crashed.';
  } else if (b.choice === 'STAY') msg = b.interest ? `No crash. You earned ${money(b.interest)} interest.` : 'No crash. Your balance is too small to earn interest.';
  else if (b.choice === 'WITHDRAW') msg = `No crash. You withdrew ${money(b.payout)}.`;
  else if (b.choice === 'RUSH') msg = `You rushed and got ${money(b.payout)}. You are done banking.`;
  else msg = 'No crash this round.';
  return [h('p.kicker' + (res.crashed ? '.alert' : ''), res.crashed ? 'The bank crashed' : 'The bank held'), h('p.big-line', msg)];
}

function tracker(me) {
  const rows = [];
  for (let r = 1; r <= 8; r++) {
    const res = game.results?.[rk(r)];
    const b = res?.applied ? res.byPlayer?.[me.pid] : null;
    if (b) rows.push(h('tr', h('td', r), h('td', b.choice || '—', res.crashed ? h('span.crash-mark', ' crash') : ''), h('td.num', money(b.account)), h('td.num', money(b.pocket))));
  }
  return h('section.tracker',
    h('p.passbook-label', 'My tracker'),
    h('table.mini', h('thead', h('tr', h('th', 'Rd'), h('th', 'Choice'), h('th', 'Account'), h('th', 'Pocket'))),
      h('tbody', h('tr', h('td', 'Start'), h('td', '—'), h('td.num', money(E.START_ACCOUNT)), h('td.num', '$0')), rows)),
  );
}

function endedView(me) {
  const ps = playersList(game).sort((a, b) => E.scoreOf(b) - E.scoreOf(a));
  const score = E.scoreOf(me);
  const better = ps.filter((p) => E.scoreOf(p) > score).length;
  const tied = ps.filter((p) => E.scoreOf(p) === score).length;
  return [
    h('section.action.final-score',
      h('p.kicker', 'Final score'),
      h('p.huge-figure', money(score)),
      h('p.big-line', better === 0 ? (tied > 1 ? 'You share the win.' : 'You finished with the most money.') : `You finished ${ordinal(better + 1)} of ${ps.length}.`),
      h('p.muted', `${money(me.pocket || 0)} in your pocket plus ${money(me.account || 0)} paid out from your account.`),
    ),
    tracker(me),
  ];
}

// ------------------------------------------------------------ boot
const saved = JSON.parse(sessionStorage.getItem(SAVED) || 'null');
if (saved?.code) {
  be.get(`games/${saved.code}/game`).then((g) => (g ? start(saved.code) : renderJoin('', { name: saved.name })));
} else renderJoin();
