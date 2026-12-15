// Projector screen: the front page everyone looks at. Shows nothing secret:
// no balances, no choices, no amounts taken out, never the bank's cash. Final scores appear at the end.
import { connect } from './backend.js?v=20261214220132';
import * as E from './engine.js?v=20261214220132';
import { slideView } from './slides.js?v=20261214220132';
import { $, h, mount, money, param, clock, timeLeft, cleanCode, demoBanner, playersList, connectOrExplain } from './common.js?v=20261214220132';

const app = $('#app');
const be = await connectOrExplain(connect, app);
let game = null;
let code = cleanCode(param('code'));
let unsub = null;
const seenNames = new Set();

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
  mount(app,
    demoBanner(be),
    h('main.board',
      h('header.front',
        h('div.front-top',
          h('span', game.status === 'lobby' ? 'Join the game' : game.status === 'rules' ? 'How to play' : game.status === 'ended' ? 'Game over' : `Round ${game.round} of ${E.MAX_ROUNDS}`),
          h('span.front-title', 'The Depositors’ Gazette'),
          h('span', 'Code ', h('b', code)),
        ),
        h('div.front-rule'),
      ),
      game.paused && h('div.paused-bar.big', 'Paused'),
      game.status === 'lobby' ? lobby()
        : game.status === 'rules' ? h('div.slide-board', slideView(game.slide || 0, {}, '.huge'))
        : game.status === 'ended' ? finalBoard()
          : h('div.front-body',
            h('div.dateline', `Round ${game.round} of ${E.MAX_ROUNDS}`),
            stage(),
            roundStrip(),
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

// Which rounds are done. Says nothing about money.
function roundStrip() {
  const r = game.round || 1;
  const finished = (n) => n < r || (n === r && game.step === 'results');
  return h('div.tally',
    h('p.label', `The class wins if the bank lasts all ${E.MAX_ROUNDS} rounds`),
    h('div.tally-row', Array.from({ length: E.MAX_ROUNDS }, (_, i) => i + 1).map((n) =>
      h('span.t' + (finished(n) ? (n === r && game.crashed ? '.x' : '.ok') : ''), { title: 'Round ' + n }, n))),
  );
}

function stage() {
  switch (game.step) {
    case 'intro':
      return h('div.stage', h('h1.headline', 'Listen to the hosts.'), h('p.deck', 'No talking until the hosts say so.'));
    case 'talk':
      return h('div.stage', h('h1.headline', 'Talking is allowed'),
        game.timer ? h('p.timer.giant', { id: 'screen-timer' }, clock(timeLeft(game.timer, be.now()))) : null,
        h('p.deck', 'Say anything, even bluffs. Promises do not count.'));
    case 'choosing':
      return h('div.stage', h('h1.headline', 'Choose now, in secret.'), h('p.deck', 'HOLD · WITHDRAW · RUSH. No talking.'),
        h('p.stage-note', 'No choice counts as HOLD.'));
    case 'results':
      return game.crashed
        ? h('div.stage', h('h1.headline', 'The bank crashed.'), h('p.deck', 'Rushes are paid. Every other account is cut in half. Game over.'), h('div.stamp-wrap', h('div.stamp', 'Bank Failed')))
        : h('div.stage', h('h1.headline', `Round ${game.round} is over.`), h('p.deck', 'The bank is still open.'));
    default:
      return null;
  }
}

function finalBoard() {
  const o = game.outcome || {};
  const ps = Object.values(o.scores || {}).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  const top = ps.length ? ps[0].score : 0;
  const head = o.crashed ? 'The Bank Crashed' : o.rounds >= E.MAX_ROUNDS ? 'The Bank Held' : 'Game Over';
  const deck = o.crashed ? `The bank failed in Round ${o.crashRound}. Rushes were paid; every other account was cut in half.`
    : o.rounds >= E.MAX_ROUNDS ? `The bank lasted all ${E.MAX_ROUNDS} rounds. The class wins! Every account is paid in full.`
      : `The hosts ended the game after Round ${o.rounds}.`;
  return h('div.front-body',
    h('div.dateline', 'Extra'),
    h('h1.headline', head),
    h('p.deck', deck),
    h('div.final-cols',
      h('ol.final.big', ps.map((p) => h('li' + (p.score === top ? '.win' : ''), { 'data-rank': 1 + ps.filter((q) => q.score > p.score).length }, h('span', p.name), h('span.fig', money(p.score))))),
      h('p.small.muted', 'Score = pocket + account. Ties share the rank.'),
    ),
  );
}

if (code) open(code);
else askCode();
