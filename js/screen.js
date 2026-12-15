// Projector screen: the front page everyone looks at. Shows nothing secret
// (no balances, bills or rumor slips) until the final scores.
import { connect } from './backend.js';
import * as E from './engine.js';
import { slideView, previewCrash } from './slides.js';
import { $, h, mount, money, param, rk, roundInfo, clock, timeLeft, cleanCode, demoBanner, playersList, connectOrExplain } from './common.js';

const app = $('#app');
const be = await connectOrExplain(connect, app);
let game = null;
let code = cleanCode(param('code'));
let unsub = null;
const seenNames = new Set();
let lastLine = { key: '', shown: 0 };

function askCode(msg = '') {
  const input = h('input.code-input', { placeholder: 'CODE', maxlength: 4, oninput: (e) => (e.target.value = cleanCode(e.target.value)) });
  mount(app, demoBanner(be), h('main.join',
    h('header.masthead', h('div.mast-rule'), h('div.mast-title', 'Bank Run'), h('div.mast-sub', 'Projector screen'), h('div.mast-rule')),
    h('form.join-card', { onsubmit: (e) => { e.preventDefault(); open(cleanCode(input.value)); } },
      msg && h('p.notice', msg),
      h('label', 'Game code', input),
      h('button.btn.primary.big', { type: 'submit' }, 'Show the board')),
  ));
  input.focus();
}

function open(c) {
  if (c.length !== 4) return askCode('Game codes are 4 letters.');
  code = c;
  const url = new URL(location.href);
  url.searchParams.set('code', c);
  history.replaceState(null, '', url);
  if (unsub) unsub();
  let seen = false;
  unsub = be.on(`games/${c}/game`, (v) => {
    if (!v) return askCode(seen ? `Game ${c} was closed.` : `There is no game ${c}.`);
    seen = true;
    game = v;
    render();
  });
}

setInterval(() => {
  const t = $('#screen-timer');
  if (t && game?.timer) {
    const left = timeLeft(game.timer, be.now());
    t.textContent = clock(left);
    t.classList.toggle('low', left <= 10000);
  }
}, 200);

const joinUrl = () => {
  const u = new URL('./', location.href);
  return u.host + u.pathname.replace(/index\.html$/, '');
};

function render() {
  if (!game) return;
  const i = roundInfo(game.round || 1);
  mount(app,
    demoBanner(be),
    h('main.board',
      h('header.front',
        h('div.front-top',
          h('span', game.status === 'lobby' ? 'Join the game' : game.status === 'rules' ? 'How to play' : `Round ${game.round} of 8`),
          h('span.front-title', 'The Depositors’ Gazette'),
          h('span', 'Code ', h('b', code)),
        ),
        h('div.front-rule'),
      ),
      game.paused && h('div.paused-bar.big', 'Paused'),
      game.status === 'lobby' ? lobby()
        : game.status === 'rules' ? h('div.slide-board', slideView(game.slide || 0, { crash: previewCrash(game, playersList(game).length) }, '.huge'))
        : game.status === 'ended' ? finalBoard()
          : h('div.front-body',
            h('div.dateline', i.year),
            h('h1.headline', i.title),
            h('p.deck', i.event),
            h('div.front-cols',
              h('div.col-main', stage(i)),
              h('aside.col-side',
                h('div.crash-box.huge', h('span.label', 'Crash number'), h('span.figure', money((game.crash || [])[game.round - 1]))),
                h('p.side-note', `The bank can pay out ${money((game.crash || [])[game.round - 1])} this round. One more dollar and it fails.`),
                h('div.how-box', h('p.label', 'How you decide'), h('p', i.how)),
                crashTally(),
              ),
            ),
          ),
    ),
  );
  fitSlide();
}

// A rules slide always fits the projector screen: shrink it if it would run off the bottom.
function fitSlide() {
  const s = $('.slide.huge');
  if (!s) return;
  s.style.zoom = '';
  const room = window.innerHeight - s.getBoundingClientRect().top - 12;
  const need = s.getBoundingClientRect().height;
  if (need > room && room > 200) s.style.zoom = String(Math.max(0.6, room / need));
}
window.addEventListener('resize', fitSlide);

function lobby() {
  const ps = playersList(game);
  return h('div.lobby-board',
    h('div.join-instructions',
      h('p.label', 'On your Chromebook, go to'),
      h('p.url', joinUrl()),
      h('p.label', 'and type the code'),
      h('p.code-huge', code),
    ),
    h('div.roster',
      h('p.label', `${ps.length} depositor${ps.length === 1 ? '' : 's'} at the bank`),
      h('ul.names' + (ps.length > 16 ? '.many' : ''), ps.map((p) => { const fresh = !seenNames.has(p.pid); seenNames.add(p.pid); return h('li' + (fresh ? '.fresh' : ''), p.name); })),
    ),
  );
}

function crashTally() {
  const done = Object.values(game.results || {}).filter((r) => r.applied);
  if (!done.length) return null;
  const crashes = done.filter((r) => r.crashed).length;
  return h('div.tally', h('p.label', 'Class goal: no crash'),
    h('div.tally-row', [1, 2, 3, 4, 5, 6, 7, 8].map((n) => {
      const r = game.results?.[rk(n)];
      return h('span.t' + (r?.applied ? (r.crashed ? '.x' : '.ok') : ''), { title: 'Round ' + n }, n);
    })),
    h('p.small', crashes ? `${crashes} crash${crashes > 1 ? 'es' : ''} so far` : 'No crashes so far'));
}

function nameMap() { return Object.fromEntries(playersList(game).map((p) => [p.pid, p.name])); }

function stage(i) {
  const active = playersList(game).filter(E.isActive);
  switch (game.step) {
    case 'intro':
      return h('div.stage', h('p.stage-big', 'Listen to the banker.'));
    case 'talk':
      return h('div.stage', h('p.label', 'Talk time'), game.timer ? h('p.timer.giant', { id: 'screen-timer' }, clock(timeLeft(game.timer, be.now()))) : null,
        h('p.stage-note', 'Say anything, even bluffs. Promises do not count.'));
    case 'choosing':
      return h('div.stage', h('p.stage-big', 'Choose now, in secret.'), h('p.stage-note', 'STAY · WITHDRAW · RUSH'));
    case 'calling':
    case 'called':
      return calledStage();
    case 'paying':
    case 'results':
      return lineStage();
    default:
      return null;
  }
}

function runningTotal(order, log, players, crash, upto) {
  let total = 0;
  let crashed = false;
  const rows = [];
  for (let k = 0; k < upto; k++) {
    const pid = order[k];
    const c = log?.[pid];
    if (!c) { rows.push({ pid, c: null }); continue; }
    if (c === 'STAY') { rows.push({ pid, c }); continue; }
    const p = players[pid] || {};
    const amt = c === 'RUSH' ? E.rushPays(p.account || 0) : E.withdrawPays(p.account || 0);
    if (!crashed && total + amt > crash) crashed = true;
    if (!crashed) total += amt;
    rows.push({ pid, c, amt, unpaid: crashed });
  }
  return { rows, total, crashed };
}

function calledStage() {
  const c = game.calling || {};
  const order = c.order || [];
  const names = nameMap();
  const crash = (game.crash || [])[game.round - 1] || 0;
  const upto = game.step === 'called' ? order.length : c.index || 0;
  const { rows, total, crashed } = runningTotal(order, c.log, game.players || {}, crash, upto);
  const current = order[c.index];
  return h('div.stage',
    game.step === 'calling' && current && h('p.now-calling', 'Now called: ', h('b', names[current])),
    meter(total, crash, crashed),
    h('ol.line-list.called', order.map((pid, k) => {
      const row = rows[k];
      return h('li' + (k === c.index && game.step === 'calling' ? '.now' : '') + (row?.unpaid ? '.unpaid' : ''),
        h('span.pos', k + 1), h('span.who', names[pid] || '?'),
        row ? (row.c ? h('span.tag.' + row.c.toLowerCase(), row.c) : h('span.muted', 'skipped')) : h('span.muted', '…'),
        row?.amt ? h('span.amt', money(row.amt)) : h('span.amt'));
    })),
  );
}

function meter(total, crash, crashed) {
  const pct = crash ? Math.min(100, (total / crash) * 100) : 0;
  return h('div.meter' + (crashed ? '.crashed' : ''),
    h('div.meter-bar', h('div.meter-fill', { style: { width: pct + '%' } })),
    h('div.meter-text', h('span', 'Paid out ', h('b', money(total))), h('span', 'of ', money(crash))),
  );
}

function lineStage() {
  const res = game.results?.[rk(game.round)];
  if (!res) return null;
  const names = nameMap();
  const line = res.line || [];
  const shown = game.step === 'results' ? line.length : game.reveal?.shown || 0;
  const visible = line.slice(0, shown);
  const key = game.round + ':' + (game.reveal?.at || '');
  const prev = lastLine.key === key ? lastLine.shown : 0;
  lastLine = { key, shown };
  const total = visible.filter((l) => l.paid).reduce((s, l) => s + l.amount, 0);
  const crashShown = res.crashed && shown > res.crashIndex;
  const counts = { STAY: 0, WITHDRAW: 0, RUSH: 0 };
  Object.values(res.final || {}).forEach((c) => counts[c]++);

  return h('div.stage',
    h('p.counts', `${counts.RUSH} rush · ${counts.WITHDRAW} withdraw · ${counts.STAY} stay`),
    meter(total, res.crash, crashShown),
    line.length === 0 && h('p.stage-big', 'Nobody lined up.'),
    h('ol.line-list', line.map((l, k) => {
      const show = k < shown;
      return h('li' + (show ? (l.paid ? '.paid' : '.unpaid') : '.hidden') + (show && k >= prev ? '.fresh' : ''),
        h('span.pos', k + 1),
        h('span.who', show ? names[l.pid] : '· · ·'),
        show ? h('span.tag.' + l.choice.toLowerCase(), l.choice) : h('span'),
        h('span.amt', show ? (l.paid ? money(l.amount) : 'nothing') : ''));
    })),
    crashShown && h('div.stamp', 'Bank Failed'),
    game.step === 'results' && h('p.verdict' + (res.crashed ? '.crash' : '.ok'), res.crashed
      ? 'Every account is cut in half. No interest this round.'
      : 'Everyone in line was paid. Savers collect interest.'),
  );
}

function finalBoard() {
  const ps = playersList(game).sort((a, b) => E.scoreOf(b) - E.scoreOf(a));
  const top = ps.length ? E.scoreOf(ps[0]) : 0;
  const done = Object.values(game.results || {}).filter((r) => r.applied);
  const crashes = done.filter((r) => r.crashed).length;
  return h('div.front-body',
    h('div.dateline', '1933 · Extra'),
    h('h1.headline', crashes ? `Bank Failed ${crashes === 1 ? 'Once' : crashes + ' Times'}` : 'The Bank Held'),
    h('p.deck', crashes ? 'The class did not make it through all eight rounds without a crash.' : 'The class made it through all eight rounds without a crash.'),
    h('div.final-cols',
      h('ol.final.big', ps.map((p) => h('li' + (E.scoreOf(p) === top ? '.win' : ''), { 'data-rank': 1 + ps.filter((q) => E.scoreOf(q) > E.scoreOf(p)).length }, h('span', p.name), h('span.fig', money(E.scoreOf(p)))))),
      h('div.scroll-x', h('table.ledger.projector',
        h('thead', h('tr', h('th.l', 'Depositor'), [1, 2, 3, 4, 5, 6, 7, 8].map((n) => h('th' + (game.results?.[rk(n)]?.crashed ? '.x' : ''), 'R' + n)), h('th', 'Score'))),
        h('tbody', ps.map((p) => h('tr',
          h('td.l', p.name),
          [1, 2, 3, 4, 5, 6, 7, 8].map((n) => {
            const b = game.results?.[rk(n)]?.applied ? game.results[rk(n)].byPlayer?.[p.pid] : null;
            return h('td.num', b ? money(b.account) : '');
          }),
          h('td.num.b', money(E.scoreOf(p)))))),
      ), h('p.small.muted', 'Account balance after each round. Red rounds crashed.')),
    ),
  );
}

if (code) open(code);
else askCode();
