// Banker's desk: runs the whole game. All money math happens here (engine.js)
// and is written to the database; players and the projector only display it.
import { connect } from './backend.js';
import * as E from './engine.js';
import { detailRows } from './sheet.js';
import { slideView, slideCount, previewCrash } from './slides.js';
import {
  $, $$, h, mount, money, rk, roundInfo, clock, timeLeft, toast, newCode, cleanCode, cleanName,
  demoBanner, playersList, connectOrExplain, safeCell,
} from './common.js';

const app = $('#app');
const be = await connectOrExplain(connect, app);

let code = null;
let G = null;
let game = null;
let hostData = {};
let joins = {};
let choices = {};
let presence = {};
let hostsOnline = {};
let unsubs = [];
let stopPresence = null;
const loaded = new Set();
const ready = () => loaded.size >= 6;
let lastPidNum = 0;
let lastRoundSeen = 0;
let busy = false;
// Runs one button action at a time, so a double-click can't skip a round.
async function once(fn) {
  if (busy) return;
  busy = true;
  try { await fn(); } catch (err) { console.error(err); toast('That did not go through. Try again.', 'bad'); } finally { setTimeout(() => { busy = false; }, 450); }
}
const at = (...steps) => steps.includes(game?.step);
// Waiting room and the rules slideshow both come before Round 1: players can still join, nothing is dealt yet.
const preGame = () => game?.status === 'lobby' || game?.status === 'rules';

const ui = {
  tab: 'rumors',
  rumorRound: null,
  rumorPick: new Set(),
  rumorText: {},
  editing: null,
  addBots: 12,
};
const scheduled = new Set();

// ------------------------------------------------------------ login
const SAVED = 'bankrun.host';

function renderLogin(msg = '') {
  const saved = JSON.parse(localStorage.getItem(SAVED) || 'null');
  const newPw = h('input', { type: 'password', placeholder: 'Choose a host password', autocomplete: 'new-password' });
  const code_ = h('input.code-input', { placeholder: 'CODE', maxlength: 4, value: saved?.code || '' });
  const pw = h('input', { type: 'password', placeholder: 'Host password', autocomplete: 'current-password' });

  mount(app,
    demoBanner(be),
    h('main.login',
      h('header.masthead.small', h('div.mast-title', 'Bank Run'), h('div.mast-sub', "Banker's Desk · Est. 1929")),
      msg && h('p.notice', msg),
      h('section.login-grid',
        h('form.panel', {
          onsubmit: (e) => { e.preventDefault(); createGame(newPw.value); },
        },
          h('h2', 'Open a new game'),
          h('p.muted', 'Pick a password. Co-hosts type the game code and this password to share the desk.'),
          newPw,
          h('button.btn.primary', { type: 'submit' }, 'Open the bank'),
        ),
        h('form.panel', {
          onsubmit: (e) => { e.preventDefault(); resumeGame(cleanCode(code_.value), pw.value); },
        },
          h('h2', 'Return to a game'),
          h('p.muted', 'For co-hosts, or if this tab was closed.'),
          code_, pw,
          h('button.btn', { type: 'submit' }, 'Sit down at the desk'),
        ),
      ),
      h('p.footnote', h('a', { href: './' }, 'Player sign-in'), ' · ', h('a', { href: './screen.html' }, 'Projector screen')),
    ),
  );
}

async function createGame(pw) {
  if (!pw || pw.length < 4) return toast('Use a password of at least 4 characters.', 'bad');
  try {
    let c = null;
    for (let i = 0; i < 12 && !c; i++) {
      const tryCode = newCode();
      if (be.mode === 'local') {
        if (await be.get(`secrets/${tryCode}`)) continue;
        await be.set(`secrets/${tryCode}`, pw);
        c = tryCode;
      } else {
        try { await be.set(`secrets/${tryCode}`, pw); c = tryCode; } catch { /* code taken */ }
      }
    }
    if (!c) throw new Error('Could not find a free game code.');
    await be.set(`hostClaims/${c}/${be.uid}`, pw);
    await be.set(`games/${c}/game`, {
      createdAt: be.now(), status: 'lobby', round: 0, step: 'lobby', driver: be.uid, acceptNew: false,
    });
    localStorage.setItem(SAVED, JSON.stringify({ code: c, pw }));
    start(c);
  } catch (err) {
    console.error(err);
    renderLogin('Could not open a game: ' + err.message);
  }
}

async function resumeGame(c, pw) {
  if (c.length !== 4) return toast('Game codes are 4 letters.', 'bad');
  try {
    await be.set(`hostClaims/${c}/${be.uid}`, pw);
    if (be.mode === 'local') {
      if ((await be.get(`secrets/${c}`)) !== pw) throw new Error('wrong');
    } else {
      await be.get(`games/${c}/joins`); // host-only read: fails on a wrong password
    }
    const g = await be.get(`games/${c}/game`);
    if (!g) return renderLogin(`There is no game ${c}.`);
    localStorage.setItem(SAVED, JSON.stringify({ code: c, pw }));
    start(c);
  } catch (err) {
    console.error(err);
    renderLogin(`Wrong code or password for ${c}.`);
  }
}

function signOut() {
  unsubs.forEach((u) => u && u());
  unsubs = [];
  if (stopPresence) stopPresence();
  stopPresence = null;
  loaded.clear();
  localStorage.removeItem(SAVED);
  code = G = game = null;
  renderLogin();
}

function start(c) {
  code = c;
  G = `games/${c}`;
  let first = true;
  unsubs.push(
    be.on(`${G}/game`, (v) => {
      game = v;
      loaded.add('game');
      if (!game && !first) { signOut(); toast('That game was deleted.'); return; }
      first = false;
      changed();
    }),
    be.on(`${G}/hostData`, (v) => { hostData = v || {}; loaded.add('hostData'); changed(); }),
    be.on(`${G}/joins`, (v) => { joins = v || {}; loaded.add('joins'); changed(); }),
    be.on(`${G}/choices`, (v) => { choices = v || {}; loaded.add('choices'); changed(); }),
    be.on(`${G}/presence`, (v) => { presence = v || {}; loaded.add('presence'); changed(); }),
    be.on(`${G}/hostsOnline`, (v) => { hostsOnline = v || {}; loaded.add('hosts'); changed(); }),
  );
  stopPresence = be.presence(`${G}/hostsOnline/${be.uid}`);
}

// ------------------------------------------------------------ helpers
const up = (obj) => be.update(G, obj);
const isDriver = () => game && game.driver === be.uid;
const plist = () => playersList(game);
const pById = (pid) => game?.players?.[pid];
const nameOf = (pid) => pById(pid)?.name || pid;
const bills = () => hostData.bills || {};
const round = () => game?.round || 0;
const info = () => roundInfo(round());
const crashNow = () => (game?.crash || [])[round() - 1] || 0;
const online = (p) => p.bot || !!presence[p.uid];

function enginePlayers() {
  const out = {};
  for (const p of plist()) {
    out[p.pid] = { account: p.account || 0, pocket: p.pocket || 0, out: !!p.out, bill: bills()[p.pid] || null };
  }
  return out;
}
function rawChoice(p, r = round()) {
  if (game.calling && game.step !== 'choosing') {
    const logged = game.calling.log?.[p.pid];
    if (logged) return logged;
  }
  return choices[rk(r)]?.[p.uid] || null;
}
function newPid() {
  const nums = Object.keys(game?.players || {}).map((k) => parseInt(k.slice(1), 10) || 0);
  const n = Math.max(lastPidNum, nums.length ? Math.max(...nums) : 0) + 1;
  lastPidNum = n;
  return 'p' + String(n).padStart(2, '0');
}
const crashesSoFar = () => Object.values(game?.results || {}).filter((r) => r.crashed && r.applied).length;

// ------------------------------------------------------------ actions
async function addBots(n) {
  const names = ['Edna', 'Walter', 'Mabel', 'Harold', 'Ruth', 'Clarence', 'Dorothy', 'Earl', 'Hazel', 'Floyd',
    'Irene', 'Chester', 'Opal', 'Virgil', 'Thelma', 'Homer', 'Lucille', 'Elmer', 'Gladys', 'Otis', 'Myrtle', 'Ralph'];
  const taken = new Set(plist().map((p) => p.name));
  const upd = {};
  for (let i = 0, made = 0; made < n && i < 200; i++) {
    const name = names[i % names.length] + (i >= names.length ? ' ' + (Math.floor(i / names.length) + 1) : '') + ' (test)';
    if (taken.has(name)) continue;
    const pid = newPid();
    upd[`game/players/${pid}`] = { name, uid: 'bot-' + pid, bot: true, account: 100, pocket: 0, joinedAt: be.now() + made };
    made++;
  }
  await up(upd);
}

async function startGame() {
  if (!preGame()) return;
  const ps = plist();
  if (!ps.length) return toast('Nobody has joined yet.', 'bad');
  const crash = game.crashEdit && game.crashEdit.length === 8 ? game.crashEdit : E.crashNumbersFor(ps.length);
  const dealt = E.dealBills(ps.map((p) => p.pid));
  const upd = {
    'game/status': 'playing', 'game/round': 1, 'game/step': 'intro', 'game/crash': crash,
    'game/results': null, 'game/reveal': null, 'game/calling': null, 'game/openKey': null,
    'game/timer': null, 'game/paused': null, 'game/startedAt': be.now(), 'game/slide': null, 'game/endedFrom': null,
    choices: null, 'hostData/bills': dealt, 'hostData/rumors': null, private: null,
  };
  for (const p of ps) {
    upd[`game/players/${p.pid}/account`] = E.START_ACCOUNT;
    upd[`game/players/${p.pid}/pocket`] = 0;
    upd[`game/players/${p.pid}/out`] = null;
  }
  await up(upd);
  // private bill cards (separate write: "private" was cleared above)
  const priv = {};
  for (const p of ps) priv[`private/${p.uid}/bill`] = dealt[p.pid];
  await up(priv);
  toast('Bill cards dealt. Round 1.');
}

// ---------- rules slideshow
function showRules() {
  if (game.status !== 'lobby') return;
  if (!plist().length) return toast('Nobody has joined yet.', 'bad');
  const freeze = game.crashEdit && game.crashEdit.length === 8 ? {} : { 'game/crashEdit': E.crashNumbersFor(plist().length), 'game/crashFrozen': true };
  return up({ 'game/status': 'rules', 'game/step': 'rules', 'game/slide': 0, ...freeze });
}
function goSlide(i) {
  if (game.status !== 'rules') return;
  return up({ 'game/slide': Math.max(0, Math.min(slideCount - 1, i)) });
}
const backToLobby = () => (game.status === 'rules'
  ? up({ 'game/status': 'lobby', 'game/step': 'lobby', 'game/slide': null, ...(game.crashFrozen ? { 'game/crashEdit': null, 'game/crashFrozen': null } : {}) })
  : null);

function roundReset(n) {
  return {
    'game/round': n, 'game/step': 'intro', 'game/openKey': null, 'game/calling': null,
    'game/timer': null, 'game/reveal': null, 'game/paused': null, 'game/pausedKey': null,
  };
}
const goRound = (n) => up({ ...roundReset(n), [`choices/${rk(n)}`]: null });
function jumpTo(n) {
  const r = round();
  const upd = { ...roundReset(n), [`choices/${rk(n)}`]: null };
  if (n <= r) for (let k = n; k <= 8; k++) { upd[`game/results/${rk(k)}`] = null; upd[`choices/${rk(k)}`] = null; }
  if (game.status === 'ended') { upd['game/status'] = 'playing'; upd['game/endedFrom'] = null; }
  return up(upd);
}

function rumorCheck() {
  const r = round();
  if (!info().rumors || Object.keys(hostData.rumors?.[rk(r)] || {}).length) return true;
  return confirm(`Round ${r} is a rumor round and no slips have been sent yet. Go on without them?`);
}

function startTalk() {
  if (!at('intro') || !rumorCheck()) return;
  const secs = info().talk || 60;
  return up({ 'game/step': 'talk', 'game/timer': { endsAt: be.now() + secs * 1000, dur: secs, label: 'Talk time' } });
}

// While paused, choices stay shut: the key waits in pausedKey until Resume.
const openKeyFor = (k) => (game.paused ? { 'game/pausedKey': k, 'game/openKey': null } : { 'game/openKey': k });

function openChoices() {
  if (!at('intro', 'talk')) return;
  if (game.step === 'intro' && !rumorCheck()) return;
  const r = round();
  if (info().mode === 'called') {
    const order = E.shuffle(plist().filter(E.isActive).map((p) => p.pid));
    if (!order.length) return up({ 'game/step': 'called', 'game/timer': null, 'game/openedAt': be.now() });
    return up({
      'game/step': 'calling', ...openKeyFor(rk(r)), 'game/timer': null, 'game/openedAt': be.now(),
      'game/calling': { order, index: 0, uid: pById(order[0]).uid, log: null },
      [`choices/${rk(r)}`]: null,
    });
  }
  return up({ 'game/step': 'choosing', ...openKeyFor(rk(r)), 'game/timer': null, 'game/openedAt': be.now() });
}

async function lockAndReveal() {
  if (!at('choosing', 'called')) return;
  const r = round();
  const players = enginePlayers();
  let raw = {};
  let order = null;
  if (info().mode === 'called' && game.calling) {
    raw = { ...(game.calling.log || {}) };
    order = game.calling.order || [];
  } else {
    // A student may have tapped a moment ago: read the newest choices from the server first.
    try { const fresh = await be.get(`${G}/choices/${rk(r)}`); if (fresh) choices[rk(r)] = { ...(choices[rk(r)] || {}), ...fresh }; } catch { /* use what we have */ }
    for (const p of plist()) {
      const c = choices[rk(r)]?.[p.uid];
      if (c) raw[p.pid] = c;
    }
  }
  const res = E.resolveRound({ players, round: r, crash: crashNow(), choices: raw, order });
  const before = {};
  const after = {};
  for (const pid of Object.keys(players)) {
    before[pid] = { account: players[pid].account, pocket: players[pid].pocket, out: players[pid].out };
    after[pid] = { account: res.after[pid].account || 0, pocket: res.after[pid].pocket || 0, out: !!res.after[pid].out };
  }
  await up({
    [`game/results/${rk(r)}`]: {
      round: r, crash: res.crash, line: res.line, total: res.total, crashed: res.crashed,
      crashIndex: res.crashIndex, interest: res.interest, final: res.final, byPlayer: res.byPlayer,
      before, after, applied: false,
    },
    // Bill cards as they stood this round, for the checker. Kept in hostData so students can't read them.
    [`hostData/billsAt/${rk(r)}`]: Object.keys(bills()).length ? { ...bills() } : null,
    'game/step': 'paying', 'game/reveal': { shown: 0, auto: false, at: be.now() }, 'game/openKey': null,
    'game/timer': null, 'game/paused': null, 'game/pausedKey': null,
  });
}

function payNext() {
  if (!at('paying')) return;
  const res = game.results?.[rk(round())];
  if (!res) return;
  const len = (res.line || []).length;
  const shown = Math.min(len, (game.reveal?.shown || 0) + 1);
  return up({ 'game/reveal/shown': shown, ...(shown >= len ? { 'game/reveal/auto': false } : {}) });
}
const payAll = () => (at('paying') ? up({ 'game/reveal/auto': true }) : null);

async function finishRound() {
  if (!at('paying')) return;
  const r = round();
  const res = game.results?.[rk(r)];
  if (!res) return;
  const upd = {
    [`game/results/${rk(r)}/applied`]: true, 'game/step': 'results',
    'game/reveal/shown': (res.line || []).length, 'game/reveal/auto': false,
  };
  for (const [pid, a] of Object.entries(res.after || {})) {
    upd[`game/players/${pid}/account`] = a.account;
    upd[`game/players/${pid}/pocket`] = a.pocket;
    upd[`game/players/${pid}/out`] = a.out || null;
  }
  await up(upd);
  if (localStorage.getItem('bankrun.autocsv') !== 'off') setTimeout(() => downloadCSV(`after-round-${r}`), 400);
}

function nextRound() {
  if (!at('results')) return;
  if (round() >= 8) return endGame();
  return goRound(round() + 1);
}
// endedFrom remembers where the game was, so a mis-click on "End game" can be taken back.
const endGame = () => up({ 'game/endedFrom': { step: game.step, calling: game.calling || null }, 'game/status': 'ended', 'game/step': 'ended', 'game/openKey': null, 'game/timer': null, 'game/calling': null, 'game/paused': null, 'game/pausedKey': null, 'game/timerHeld': null });

function backToGame() {
  const f = game.endedFrom || { step: 'results' };
  return up({
    'game/status': 'playing', 'game/step': f.step, 'game/calling': f.calling || null, 'game/endedFrom': null,
    'game/openKey': ['choosing', 'calling'].includes(f.step) ? rk(round()) : null,
  });
}

function undoTarget() {
  const r = round();
  if (game.results?.[rk(r)]) return r;
  if (r > 1 && game.results?.[rk(r - 1)]) return r - 1;
  return r;
}
async function undoRound() {
  const r = undoTarget();
  const res = game.results?.[rk(r)];
  const upd = { ...roundReset(r), [`game/results/${rk(r)}`]: null, [`choices/${rk(r)}`]: null };
  if (r < round()) upd[`choices/${rk(round())}`] = null;
  if (res?.before) {
    for (const [pid, b] of Object.entries(res.before)) {
      upd[`game/players/${pid}/account`] = b.account;
      upd[`game/players/${pid}/pocket`] = b.pocket;
      upd[`game/players/${pid}/out`] = b.out || null;
    }
  }
  if (game.status === 'ended') { upd['game/status'] = 'playing'; upd['game/endedFrom'] = null; }
  await up(upd);
  toast(`Round ${r} undone. Balances are back to how they were before it.`);
}

async function restartGame() {
  const upd = {
    'game/status': 'lobby', 'game/round': 0, 'game/step': 'lobby', 'game/results': null, 'game/reveal': null,
    'game/calling': null, 'game/openKey': null, 'game/timer': null, 'game/paused': null, 'game/crash': null,
    'game/pausedKey': null, 'game/timerHeld': null, 'game/slide': null, 'game/endedFrom': null,
    ...(game.crashFrozen ? { 'game/crashEdit': null, 'game/crashFrozen': null } : {}),
    choices: null, hostData: null, private: null,
  };
  for (const p of plist()) {
    upd[`game/players/${p.pid}/account`] = E.START_ACCOUNT;
    upd[`game/players/${p.pid}/pocket`] = 0;
    upd[`game/players/${p.pid}/out`] = null;
  }
  await up(upd);
  toast('Back to the lobby. Same players, fresh $100 each.');
}

async function deleteGame() {
  await be.remove(G);
  signOut();
}

function togglePause() {
  const t = game.timer;
  if (game.paused) {
    const upd = { 'game/paused': null, 'game/resumedAt': be.now(), 'game/openKey': at('choosing', 'calling') ? rk(round()) : null, 'game/pausedKey': null, 'game/timerHeld': null };
    if (game.timerHeld && t && t.pausedLeft != null) upd['game/timer'] = { ...t, endsAt: be.now() + t.pausedLeft, pausedLeft: null };
    return up(upd);
  }
  const upd = { 'game/paused': true, 'game/pausedKey': game.openKey || null, 'game/openKey': null };
  if (t && t.pausedLeft == null) { upd['game/timer/pausedLeft'] = timeLeft(t, be.now()); upd['game/timerHeld'] = true; }
  return up(upd);
}

function timerPause() {
  const t = game.timer;
  if (!t) return;
  if (t.pausedLeft != null) return up({ 'game/timer': { ...t, endsAt: be.now() + t.pausedLeft, pausedLeft: null } });
  return up({ 'game/timer/pausedLeft': timeLeft(t, be.now()) });
}
function timerAdd(s) {
  const t = game.timer;
  if (!t) return up({ 'game/timer': { endsAt: be.now() + s * 1000, dur: s, label: 'Talk time' } });
  if (t.pausedLeft != null) return up({ 'game/timer/pausedLeft': t.pausedLeft + s * 1000 });
  return up({ 'game/timer/endsAt': Math.max(t.endsAt, be.now()) + s * 1000 });
}

function setChoiceFor(p, c) {
  const r = round();
  if (game.step === 'calling') {
    if (game.calling?.order?.[game.calling.index] !== p.pid) return toast(`It is not ${p.name}'s turn.`, 'bad');
  } else if (game.step !== 'choosing' && game.step !== 'talk' && game.step !== 'intro') {
    return toast('Choices are locked for this round.', 'bad');
  }
  return be.set(`${G}/choices/${rk(r)}/${p.uid}`, c);
}

// Correct a choice already called out in Round 4 or 7 (before the line is paid).
function fixCalled(p, c) {
  if (!at('calling', 'called') || !game.calling?.order?.includes(p.pid)) return;
  if (c === 'STAY' && bills()[p.pid] === round()) return toast(`${p.name}'s bill is due, so they cannot STAY.`, 'bad');
  toast(`${p.name} changed to ${c}.`);
  return up({ [`game/calling/log/${p.pid}`]: c });
}

function useDefaultForCaller(forPid) {
  const c = game.calling;
  const pid = c?.order?.[c.index];
  if (!pid || (forPid && forPid !== pid)) return;
  const p = enginePlayers()[pid];
  return advanceCalling(pid, p ? E.defaultChoice(p, round()) : null);
}

let lastAdvance = '';
function advanceCalling(pid, choice) {
  const c = game.calling;
  const key = `${game.openedAt}:${c.index}`;
  if (lastAdvance === key) return;
  lastAdvance = key;
  const p = enginePlayers()[pid];
  const eff = p ? E.effectiveChoice(p, round(), choice) : null;
  const upd = {};
  if (eff) upd[`game/calling/log/${pid}`] = eff;
  let i = c.index + 1;
  while (i < c.order.length && !E.isActive(enginePlayers()[c.order[i]])) i++;
  upd['game/calling/index'] = i;
  if (i >= c.order.length) {
    upd['game/calling/uid'] = null;
    upd['game/step'] = 'called';
    upd['game/openKey'] = null;
  } else {
    upd['game/calling/uid'] = pById(c.order[i]).uid;
  }
  return up(upd).catch((err) => { lastAdvance = ''; console.error(err); });
}

async function sendRumors(r, pids, text) {
  if (!pids.length) return toast('Tick at least one player.', 'bad');
  if (!text.trim()) return toast('The slip is empty.', 'bad');
  const upd = {};
  for (const pid of pids) {
    upd[`hostData/rumors/${rk(r)}/${pid}`] = text.trim();
    upd[`private/${pById(pid).uid}/rumors/${rk(r)}`] = text.trim();
  }
  await up(upd);
  ui.rumorPick.clear();
  toast(`Slip sent to ${pids.length} player${pids.length > 1 ? 's' : ''}.`);
}
function takeBackRumor(r, pid) {
  return up({ [`hostData/rumors/${rk(r)}/${pid}`]: null, [`private/${pById(pid).uid}/rumors/${rk(r)}`]: null });
}

async function savePlayer(pid, f) {
  if (game.step === 'paying') { toast('Finish paying the line first, then edit. Edits now would be overwritten.', 'bad'); return; }
  const p = pById(pid);
  const upd = {
    [`game/players/${pid}/name`]: cleanName(f.name) || p.name,
    [`game/players/${pid}/account`]: Math.max(0, Math.round(+f.account || 0)),
    [`game/players/${pid}/pocket`]: Math.max(0, Math.round(+f.pocket || 0)),
    [`game/players/${pid}/out`]: f.out || null,
  };
  if (!preGame()) {
    const b = f.bill ? +f.bill : null;
    upd[`hostData/bills/${pid}`] = b;
    upd[`private/${p.uid}/bill`] = b;
  }
  await up(upd);
  toast(`${p.name} updated.`);
}
function removePlayer(pid) {
  const p = pById(pid);
  const upd = { [`game/players/${pid}/removed`]: true };
  if (p && !p.bot) upd[`joins/${p.uid}/status`] = 'removed';
  return up(upd);
}

async function admit(uid, name) {
  const pid = newPid();
  await up({
    [`game/players/${pid}`]: { name, uid, account: E.START_ACCOUNT, pocket: 0, joinedAt: be.now() },
    [`joins/${uid}/status`]: 'ok',
  });
}

// ------------------------------------------------------------ automation (one host screen "drives")
function runDriver() {
  if (!isDriver()) return;
  processJoins();

  const r = round();
  if (game.paused) return;

  if (game.step === 'choosing') {
    for (const p of plist()) {
      if (!p.bot || !E.isActive(p) || choices[rk(r)]?.[p.uid]) continue;
      const key = `bot:${game.openedAt}:${p.pid}`;
      if (scheduled.has(key)) continue;
      scheduled.add(key);
      const pl = enginePlayers()[p.pid];
      setTimeout(() => {
        if (game?.step === 'choosing' && !game.paused && game.round === r && !choices[rk(r)]?.[p.uid]) be.set(`${G}/choices/${rk(r)}/${p.uid}`, E.botChoice(pl, r, crashesSoFar()));
      }, 700 + Math.random() * 3500);
    }
  }

  if (game.step === 'calling' && game.calling) {
    const c = game.calling;
    const pid = c.order?.[c.index];
    const p = pid && pById(pid);
    if (!p || !E.isActive(enginePlayers()[pid])) {
      advanceCalling(pid, null);
    } else {
      const ch = choices[rk(r)]?.[p.uid];
      if (ch) advanceCalling(pid, ch);
      else if (!p.bot && !presence[p.uid]) {
        // Away players count as STAY (or WITHDRAW with a bill due). Give them a few seconds to reconnect.
        const key = `away:${game.openedAt}:${c.index}:${game.paused ? 'p' : ''}${game.resumedAt || ''}`;
        if (!scheduled.has(key)) {
          scheduled.add(key);
          setTimeout(() => {
            const cur = game?.calling;
            if (game?.step === 'calling' && !game.paused && cur?.index === c.index && !presence[pById(pid)?.uid] && !choices[rk(r)]?.[pById(pid)?.uid]) {
              toast(`${p.name} is offline, so they count as ${E.defaultChoice(enginePlayers()[pid], r)}.`);
              useDefaultForCaller();
            }
          }, 20000);
        }
      } else if (p.bot) {
        const key = `call:${game.openedAt}:${c.index}`;
        if (!scheduled.has(key)) {
          scheduled.add(key);
          const pl = enginePlayers()[pid];
          setTimeout(() => {
            if (game?.step === 'calling' && !game.paused && game.calling?.index === c.index && !choices[rk(r)]?.[p.uid]) be.set(`${G}/choices/${rk(r)}/${p.uid}`, E.botChoice(pl, r, crashesSoFar()));
          }, 1400 + Math.random() * 1200);
        }
      }
    }
  }

  if (game.step === 'paying' && game.reveal?.auto) {
    const res = game.results?.[rk(r)];
    const shown = game.reveal.shown || 0;
    if (res && shown < (res.line || []).length) {
      const key = `pay:${game.reveal.at}:${shown}:${game.paused ? 'p' : ''}${game.resumedAt || ''}`;
      if (!scheduled.has(key)) {
        scheduled.add(key);
        setTimeout(() => { if (game?.step === 'paying' && !game.paused && (game.reveal?.shown || 0) === shown) payNext(); }, 1500);
      }
    }
  }
}

const handledJoins = new Set();
// Moves a seat (money, bill card, rumor slips, current choice) to a new login.
function rebind(uid, seat) {
  const upd = { [`game/players/${seat.pid}/uid`]: uid, [`joins/${uid}/status`]: 'ok', [`joins/${uid}/claim`]: null };
  const b = bills()[seat.pid];
  if (b) upd[`private/${uid}/bill`] = b;
  for (const [rkey, m] of Object.entries(hostData.rumors || {})) if (m[seat.pid]) upd[`private/${uid}/rumors/${rkey}`] = m[seat.pid];
  const oldChoice = choices[rk(round())]?.[seat.uid];
  if (oldChoice) upd[`choices/${rk(round())}/${uid}`] = oldChoice;
  if (game.calling?.uid === seat.uid) upd['game/calling/uid'] = uid;
  if (seat.uid && seat.uid !== uid && !seat.bot) upd[`joins/${seat.uid}/status`] = 'moved';
  toast(`${seat.name} is now on a new device.`);
  return up(upd);
}

function processJoins() {
  if (!ready()) return;
  const ps = plist();
  for (const [uid, j] of Object.entries(joins)) {
    if (!j?.name || j.status) continue;
    const sig = uid + ':' + j.at;
    if (handledJoins.has(sig)) continue;
    handledJoins.add(sig);
    if (ps.some((p) => p.uid === uid)) { up({ [`joins/${uid}/status`]: 'ok' }); continue; }
    const name = cleanName(j.name);
    const same = ps.find((p) => !p.bot && p.name.toLowerCase() === name.toLowerCase());
    if (same) {
      // Seat holder still online: could be a different kid with the same name. Let the host decide.
      if (presence[same.uid]) up({ [`joins/${uid}/status`]: 'claim', [`joins/${uid}/claim`]: same.pid });
      else rebind(uid, same);
      continue;
    }
    if (preGame() || (game.acceptNew === true && game.status !== 'ended')) admit(uid, name);
    else up({ [`joins/${uid}/status`]: 'waiting' });
  }
}

// If the screen in control closed, the first host screen still open takes over.
function maybeTakeOver() {
  if (!ready() || hostsOnline[game.driver]) return;
  const online = Object.keys(hostsOnline).sort();
  if (online[0] === be.uid && game.driver !== be.uid) up({ 'game/driver': be.uid });
}

// ------------------------------------------------------------ spreadsheet
function sheetRows() {
  const rows = [];
  const head = ['Player', 'Name', 'Bill round', 'Start account'];
  for (let r = 1; r <= 8; r++) head.push(`R${r} choice`, `R${r} account`, `R${r} pocket`);
  head.push('Account now', 'Pocket now', 'Score');
  rows.push([`Bank Run 1929 · game ${code} · ${new Date().toLocaleString()}`]);
  rows.push([]);
  rows.push(["BANKER'S LEDGER"]);
  rows.push(head);
  plist().forEach((p, i) => {
    const row = [i + 1, p.name, bills()[p.pid] || '', E.START_ACCOUNT];
    for (let r = 1; r <= 8; r++) {
      const res = game.results?.[rk(r)];
      const b = res?.applied ? res.byPlayer?.[p.pid] : null;
      row.push(b ? b.choice || '—' : '', b ? b.account : '', b ? b.pocket : '');
    }
    row.push(p.account || 0, p.pocket || 0, E.scoreOf(p));
    rows.push(row);
  });
  rows.push([]);
  rows.push(['ROUNDS']);
  rows.push(['Round', 'Year', 'Event', 'Crash number', 'Paid out', 'Crashed?', 'Line (in order)']);
  for (let r = 1; r <= 8; r++) {
    const res = game.results?.[rk(r)];
    if (!res?.applied) continue;
    const line = (res.line || []).map((l) => `${nameOf(l.pid)} ${l.choice} $${l.amount}${l.paid ? '' : ' (unpaid)'}`).join('; ');
    rows.push([r, roundInfo(r).year, roundInfo(r).title, res.crash, res.total, res.crashed ? 'YES' : 'no', line || 'nobody']);
  }
  rows.push([]);
  rows.push(['ROUND DETAIL']);
  rows.push(...gameDetail());
  return rows;
}
const allPlayers = () => Object.entries(game?.players || {}).map(([pid, p]) => ({ pid, ...p }))
  .sort((a, b) => (a.joinedAt || 0) - (b.joinedAt || 0) || a.pid.localeCompare(b.pid));
const gameDetail = () => detailRows(allPlayers(), bills(), game.results, hostData.billsAt);
function toCSV(rows) {
  return rows.map((r) => r.map((v) => {
    const s = safeCell(v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }).join(',')).join('\r\n');
}
function downloadCSV(tag = 'ledger') {
  const blob = new Blob(['﻿' + toCSV(sheetRows())], { type: 'text/csv;charset=utf-8' });
  const a = h('a', { href: URL.createObjectURL(blob), download: `bankrun-${code}-${tag}.csv` });
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
async function copyForChecker() {
  const tsv = gameDetail().map((r) => r.map((v) => safeCell(v).replace(/[\t\n]/g, ' ')).join('\t')).join('\n');
  try {
    await navigator.clipboard.writeText(tsv);
    toast('Copied. In the checker spreadsheet, click cell A1 on the "Paste game here" tab and paste.');
  } catch {
    toast('Copy was blocked by the browser. Use Download instead.', 'bad');
  }
}
async function copyForSheets() {
  const tsv = sheetRows().map((r) => r.map((v) => safeCell(v).replace(/[\t\n]/g, ' ')).join('\t')).join('\n');
  try {
    await navigator.clipboard.writeText(tsv);
    toast('Copied. Click cell A1 in a Google Sheet and paste.');
  } catch {
    toast('Copy was blocked by the browser. Use Download instead.', 'bad');
  }
}

// ------------------------------------------------------------ render
function changed() {
  if (!game) return;
  maybeTakeOver();
  runDriver();
  render();
}
// Inputs with data-k keep what the host is typing (and their focus) across live updates.
document.addEventListener('input', (e) => { if (e.target.dataset?.k) e.target.dataset.dirty = '1'; });
function snapshotInputs() {
  const a = document.activeElement;
  let sel = null;
  try { if (a && a.dataset?.k && a.selectionStart != null) sel = [a.selectionStart, a.selectionEnd]; } catch { /* number inputs */ }
  const dirty = {};
  for (const el of $$('[data-k][data-dirty]')) dirty[el.dataset.k] = el.type === 'checkbox' ? el.checked : el.value;
  return { k: a?.dataset?.k, sel, dirty };
}
function restoreInputs(snap) {
  for (const [k, v] of Object.entries(snap.dirty)) {
    const el = $(`[data-k="${k}"]`);
    if (!el) continue;
    if (el.type === 'checkbox') el.checked = v; else el.value = v;
    el.dataset.dirty = '1';
  }
  const el = snap.k && $(`[data-k="${snap.k}"]`);
  if (el) {
    el.focus({ preventScroll: true });
    try { if (snap.sel) el.setSelectionRange(...snap.sel); } catch { /* ignore */ }
  }
}
setInterval(() => { const t = $('#host-timer'); if (t && game?.timer) t.textContent = clock(timeLeft(game.timer, be.now())); }, 250);

function render() {
  if (!game) return;
  if (round() !== lastRoundSeen) { lastRoundSeen = round(); ui.rumorRound = null; ui.rumorPick.clear(); }
  const scroll = { x: window.scrollX, y: window.scrollY, side: $('.side-body')?.scrollTop };
  const snap = snapshotInputs();
  mount(app,
    demoBanner(be),
    topBar(),
    game.paused && h('div.paused-bar', 'Game paused. Players cannot choose. ', h('button.btn.small', { onclick: togglePause }, 'Resume')),
    h('main.desk',
      h('section.col-round', game.status === 'lobby' ? lobbyPanel() : game.status === 'rules' ? rulesPanel() : roundPanel()),
      h('section.col-table', playersPanel()),
      h('section.col-side', sidePanel()),
    ),
    ui.editing && editModal(ui.editing),
  );
  restoreInputs(snap);
  window.scrollTo(scroll.x, scroll.y);
  const sb = $('.side-body');
  if (sb && scroll.side) sb.scrollTop = scroll.side;
}

function topBar() {
  const screenUrl = `./screen.html?code=${code}${be.mode === 'local' ? '&demo=1' : ''}`;
  return h('header.topbar',
    h('div.brand', h('span.brand-name', 'Bank Run'), h('span.brand-sub', "Banker's desk")),
    h('div.top-code', h('span.label', 'Game code'), h('span.code', code)),
    h('div.top-actions',
      h('a.btn.small', { href: screenUrl, target: '_blank' }, 'Open projector screen'),
      !preGame() && h('button.btn.small', { onclick: togglePause }, game.paused ? 'Resume game' : 'Pause game'),
      !isDriver() && h('button.btn.small.warn', {
        onclick: () => up({ 'game/driver': be.uid }),
        title: 'Joins, test players and auto-pay run on one host screen at a time.',
      }, 'Take control here'),
      h('button.btn.small.ghost', { onclick: signOut }, 'Leave desk'),
    ),
  );
}

// ---------- lobby
function lobbyPanel() {
  const ps = plist();
  const n = ps.length;
  const crash = game.crashEdit && game.crashEdit.length === 8 ? game.crashEdit : E.crashNumbersFor(n || 13);
  const botsInput = h('input.num', { 'data-k': 'bots', type: 'number', min: 1, max: 30, value: ui.addBots, oninput: (e) => (ui.addBots = +e.target.value) });
  return h('div.panel.lobby',
    h('p.kicker', 'Before the bell'),
    h('h2', 'Waiting for depositors'),
    h('p', 'Students go to this site, type ', h('b', code), ' and their name.'),
    h('div.big-count', h('span.n', n), h('span', n === 1 ? ' depositor at the bank' : ' depositors at the bank')),
    h('h3', `Crash numbers for ${n || 13} players`),
    h('div.crash-edit', crash.map((c, i) => h('label', h('span', 'R' + (i + 1)),
      h('input.num', {
        'data-k': 'crash' + i, type: 'number', step: 10, min: 0, value: c,
        onchange: (e) => { const next = crash.slice(); next[i] = Math.max(0, Math.round(+e.target.value / 10) * 10); up({ 'game/crashEdit': next }); },
      })))),
    game.crashEdit
      ? h('button.link', { onclick: () => up({ 'game/crashEdit': null }) }, 'Use the automatic numbers again')
      : h('p.muted.small', 'These follow the rulebook for 13 players and scale for other class sizes. Edit any of them if you like.'),
    h('div.row', h('button.btn.primary.big', { onclick: () => once(showRules), disabled: !n }, 'Start the game: show the rules')),
    h('p.muted.small', 'Everyone\u2019s screen and the projector switch to the rules slides. You flip through them and talk the class through it. Round 1 starts from the last slide.'),
    h('button.link', { onclick: () => { if (confirm('Skip the rules and start Round 1 now?')) once(startGame); }, disabled: !n }, 'Skip the rules and start Round 1'),
    h('details.test-tools',
      h('summary', 'Test players'),
      h('p.muted.small', 'Fake depositors that pick on their own. Good for a practice run. They are marked "(test)".'),
      h('div.row', botsInput, h('button.btn.small', { onclick: () => addBots(Math.max(1, Math.min(30, ui.addBots || 1))) }, 'Add test players')),
      ps.some((p) => p.bot) && h('button.link', { onclick: () => up(Object.fromEntries(ps.filter((p) => p.bot).map((p) => [`game/players/${p.pid}`, null]))) }, 'Remove all test players'),
    ),
  );
}

// ---------- rules slideshow
function rulesPanel() {
  const i = game.slide || 0;
  const last = i >= slideCount - 1;
  return h('div.panel.rules-desk',
    h('p.kicker', 'Rules slideshow · everyone sees this slide'),
    h('div.slide-frame', slideView(i, { crash: previewCrash(game, plist().length) }, '.slide-sm')),
    h('div.row.slide-nav',
      h('button.btn', { onclick: () => goSlide(i - 1), disabled: i <= 0 }, '\u2190 Back'),
      h('span.muted', `Slide ${i + 1} of ${slideCount}`),
      last
        ? h('button.btn.primary.big', { onclick: () => once(startGame) }, 'Deal bill cards and start Round 1')
        : h('button.btn.primary', { onclick: () => goSlide(i + 1) }, 'Next \u2192'),
    ),
    h('p.muted.small', 'Tip: the \u2190 and \u2192 keys flip slides too.'),
    h('div.row',
      h('button.link', { onclick: backToLobby }, 'Back to the waiting room'),
      !last && h('button.link', { onclick: () => { if (confirm('Skip the rest of the rules and start Round 1 now?')) once(startGame); } }, 'Skip to Round 1'),
    ),
  );
}
window.addEventListener('keydown', (e) => {
  if (game?.status !== 'rules' || e.target.closest?.('input, textarea, select') || e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); goSlide((game.slide || 0) + 1); }
  if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); goSlide((game.slide || 0) - 1); }
});

// ---------- round control
const STEPS_SECRET = [['intro', 'Read'], ['talk', 'Talk'], ['choosing', 'Choose'], ['paying', 'Pay line'], ['results', 'Results']];
const STEPS_CALLED = [['intro', 'Read'], ['talk', 'Talk'], ['calling', 'Call names'], ['paying', 'Pay line'], ['results', 'Results']];

function roundPanel() {
  if (game.status === 'ended') return endedPanel();
  const r = round();
  const i = info();
  const steps = (i.mode === 'called' ? STEPS_CALLED : STEPS_SECRET).filter(([k]) => k !== 'talk' || i.talk);
  const stepKey = game.step === 'called' ? 'calling' : game.step;
  const at = steps.findIndex(([k]) => k === stepKey);
  const res = game.results?.[rk(r)];

  return h('div.panel.round',
    h('div.round-head',
      h('div', h('p.kicker', `Round ${r} of 8 · ${i.year}`), h('h2', i.title)),
      h('div.crash-box', h('span.label', 'Crash number'), h('span.figure', money(crashNow()))),
    ),
    h('blockquote.event', i.event),
    h('p.how', i.how),
    i.rumors > 0 && h('p.rumor-hint', `Rumor round: the rulebook sends ${E.rumorCountFor(r, plist().length)} slips. `,
      h('button.link', { onclick: () => { ui.tab = 'rumors'; ui.rumorRound = r; render(); } }, 'Open the rumor slips')),
    h('ol.steps', steps.map(([k, label], idx) => h('li' + (idx < at ? '.done' : idx === at ? '.now' : ''), label))),
    stepBody(r, i, res),
    h('div.jump',
      h('label', 'Jump to round ',
        h('select', { onchange: (e) => {
          const n = +e.target.value;
          const msg = n <= r
            ? `Go back to Round ${n}? Money stays as it is now, but the record of Rounds ${n}\u2013${r} is erased so they can be replayed. To give money back instead, use Undo.`
            : `Skip ahead to Round ${n}? Money stays as it is now.`;
          if (confirm(msg)) jumpTo(n); else render();
        } },
          [1, 2, 3, 4, 5, 6, 7, 8].map((n) => h('option', { value: n, selected: n === r }, 'Round ' + n)))),
      h('button.link.danger', { onclick: () => { const u = undoTarget(); if (confirm(`Undo Round ${u}? Everyone's money goes back to how it was at the start of Round ${u}, and its choices are cleared.`)) once(undoRound); } }, `Undo Round ${undoTarget()}`),
    ),
  );
}

function timerBlock() {
  const t = game.timer;
  if (!t) return null;
  return h('div.timer-row',
    h('span.timer', { id: 'host-timer' }, clock(timeLeft(t, be.now()))),
    h('button.btn.small', { onclick: timerPause }, t.pausedLeft != null ? 'Resume' : 'Pause'),
    h('button.btn.small', { onclick: () => timerAdd(30) }, '+30 s'),
    h('button.btn.small.ghost', { onclick: () => up({ 'game/timer': null }) }, 'Clear'),
  );
}

function stepBody(r, i, res) {
  const ps = plist();
  const active = ps.filter(E.isActive);
  switch (game.step) {
    case 'intro':
      return h('div.step-body',
        h('p', 'Read the event out loud.'),
        i.talk
          ? h('button.btn.primary.big', { onclick: () => once(startTalk) }, `Start ${i.talk} seconds of talk`)
          : h('button.btn.primary.big', { onclick: () => once(openChoices) }, i.mode === 'called' ? 'Start calling names' : 'Open choices'),
        i.talk ? h('button.link', { onclick: () => once(openChoices) }, 'Skip talk') : null,
      );
    case 'talk':
      return h('div.step-body',
        timerBlock() || h('p', 'Talk time.'),
        h('button.btn.primary.big', { onclick: () => once(openChoices) }, i.mode === 'called' ? 'Start calling names' : 'End talk, open choices'),
      );
    case 'choosing': {
      const done = active.filter((p) => choices[rk(r)]?.[p.uid]).length;
      return h('div.step-body',
        h('div.big-count', h('span.n', `${done}/${active.length}`), h('span', ' cards in')),
        h('p.muted.small', 'Anyone who has not chosen counts as STAY, or WITHDRAW if their bill is due.'),
        h('button.btn.primary.big' + (done === active.length ? '.pulse' : ''), { onclick: () => once(lockAndReveal) }, 'Lock and reveal'),
      );
    }
    case 'calling': {
      const c = game.calling;
      const pid = c.order[c.index];
      const p = pById(pid);
      return h('div.step-body',
        h('p.kicker', `Caller ${c.index + 1} of ${c.order.length}`),
        h('div.caller', p ? p.name : '—', p && !online(p) ? h('span.off', ' (offline)') : null),
        h('p.muted.small', p?.bot ? 'Test player is choosing…' : 'Waiting for them to choose on their screen.'),
        p && !p.bot && h('div.row.caller-pick', h('span.muted.small', 'Heard them say it? Set it: '),
          E.CHOICES.map((ch) => h('button.btn.small-btn', {
            disabled: ch === 'STAY' && bills()[pid] === round(),
            onclick: () => once(async () => { if (game.calling?.order?.[game.calling.index] === pid) await setChoiceFor({ ...p, pid }, ch); }),
          }, ch))),
        h('button.btn', { onclick: () => once(async () => useDefaultForCaller(pid)) }, `Use default for ${p?.name || 'them'}`),
        callLog(c),
      );
    }
    case 'called':
      return h('div.step-body',
        h('p', 'Everyone has been called.'),
        callLog(game.calling),
        h('button.btn.primary.big', { onclick: () => once(lockAndReveal) }, 'Pay the line'),
      );
    case 'paying': {
      const len = (res?.line || []).length;
      const shown = game.reveal?.shown || 0;
      return h('div.step-body',
        h('p', len ? `In line: ${len}. Paid so far: ${shown}.` : 'Nobody is in line this round.'),
        res && h('p.muted.small', res.crashed
          ? `Heads up: the bank crashes at person ${res.crashIndex + 1} in line.`
          : 'Everyone in line gets paid this round.'),
        shown < len
          ? h('div.row',
            h('button.btn.primary.big', { onclick: () => once(payNext) }, 'Pay next in line'),
            h('button.btn', { onclick: () => once(payAll), disabled: game.reveal?.auto }, game.reveal?.auto ? 'Paying…' : 'Pay the rest'))
          : h('button.btn.primary.big', { onclick: () => once(finishRound) }, res?.crashed ? 'Apply the crash' : 'Pay interest, finish round'),
      );
    }
    case 'results':
      return h('div.step-body',
        res && h('p.result-line' + (res.crashed ? '.crash' : '.ok'), res.crashed
          ? `The bank crashed. ${res.total ? money(res.total) + ' was paid out before the doors closed.' : ''} Every account was cut in half.`
          : `No crash. ${money(res.total)} paid out of ${money(res.crash)}. Savers collected interest.`),
        h('button.btn.primary.big', { onclick: () => once(nextRound) }, r >= 8 ? 'Final scores' : `Start Round ${r + 1}`),
      );
    default:
      return null;
  }
}

function callLog(c) {
  if (!c?.order) return null;
  return h('ol.call-log', c.order.map((pid, idx) => {
    const ch = c.log?.[pid];
    return h('li' + (idx === c.index ? '.now' : ''), h('span', nameOf(pid)), ch ? h('span.tag.' + ch.toLowerCase(), ch) : h('span.muted', idx < c.index ? 'skipped' : '…'));
  }));
}

function endedPanel() {
  const ps = plist().slice().sort((a, b) => E.scoreOf(b) - E.scoreOf(a));
  const top = ps.length ? E.scoreOf(ps[0]) : 0;
  const crashes = Object.values(game.results || {}).filter((x) => x.crashed && x.applied).length;
  return h('div.panel.round',
    h('p.kicker', 'After Round 8 every account is paid in full'),
    h('h2', 'Final scores'),
    h('p', crashes ? `The bank crashed ${crashes} time${crashes > 1 ? 's' : ''}. The class goal was not met.` : 'No crashes. The class met its goal.'),
    h('ol.final', ps.map((p) => h('li' + (E.scoreOf(p) === top ? '.win' : ''), { 'data-rank': 1 + ps.filter((q) => E.scoreOf(q) > E.scoreOf(p)).length }, h('span', p.name), h('span.fig', money(E.scoreOf(p)))))),
    h('div.row',
      h('button.btn.primary', { onclick: () => downloadCSV('final') }, 'Download spreadsheet'),
      h('button.btn', { onclick: () => { if (confirm('Start over with the same players?')) restartGame(); } }, 'Play again'),
    ),
    h('p.small.muted', 'Ended by mistake? ',
      h('button.link', { onclick: () => once(backToGame) }, `Go back to Round ${round()}`),
      ' · ',
      h('button.link.danger', { onclick: () => { const u = undoTarget(); if (confirm(`Undo Round ${u}? Everyone's money goes back to how it was at the start of Round ${u}, and its choices are cleared.`)) once(undoRound); } }, `Undo Round ${undoTarget()}`)),
  );
}

// ---------- players table
function playersPanel() {
  const ps = plist();
  const r = round();
  const playing = !preGame();
  const showChoice = ['choosing', 'calling', 'called', 'paying', 'results', 'talk', 'intro'].includes(game.step);
  const res = game.results?.[rk(r)];
  const waiting = Object.entries(joins).filter(([, j]) => j.status === 'waiting' || j.status === 'claim');

  return h('div.panel.table-panel',
    h('div.panel-head', h('h2', 'Depositors'), h('span.muted', `${ps.length} at the bank · ${ps.filter(online).length} online`)),
    waiting.length > 0 && h('div.waiting',
      h('p', 'Waiting at the door:'),
      waiting.map(([uid, j]) => {
        const seat = j.status === 'claim' && pById(j.claim);
        return h('div.row',
          seat ? h('span', h('b', j.name), ' says they are ', h('b', seat.name), ' on a new computer.') : h('span', h('b', j.name), ' wants to join.'),
          seat
            ? h('button.btn.small', { onclick: () => rebind(uid, { pid: j.claim, ...seat }) }, `Give them ${seat.name}'s seat`)
            : h('button.btn.small', { onclick: () => admit(uid, cleanName(j.name)) }, 'Let in with $100'),
          h('button.btn.small.ghost', { onclick: () => up({ [`joins/${uid}/status`]: 'ignored' }) }, 'Turn away'));
      }),
    ),
    h('table.ledger',
      h('thead', h('tr',
        h('th', '#'), h('th.l', 'Name'), playing && h('th', 'Bill'), h('th', 'Account'), h('th', 'Pocket'),
        playing && h('th', 'Score'), playing && showChoice && h('th', `R${r}`), h('th', ''))),
      h('tbody', ps.map((p, idx) => {
        const bill = bills()[p.pid];
        const due = bill === r && playing;
        const raw = playing ? rawChoice(p) : null;
        const line = res?.line?.find((l) => l.pid === p.pid);
        let cell = null;
        if (playing && showChoice) {
          if (!E.isActive(p) && !res) cell = h('span.muted', p.out ? 'done' : '$0');
          else if (game.step === 'choosing' || ((game.step === 'intro' || game.step === 'talk') && info().mode !== 'called')) cell = choicePicker(p, raw, due);
          else if (game.step === 'intro' || game.step === 'talk') cell = h('span.muted', 'called');
          else if (game.step === 'calling' || game.step === 'called') {
            // Called rounds: the banker can correct anyone already called, or set the current caller.
            const idx = game.calling?.order?.indexOf(p.pid) ?? -1;
            const ci = game.step === 'called' ? Infinity : game.calling.index;
            if (idx >= 0 && idx < ci) cell = choicePicker(p, raw, due, (c) => once(() => fixCalled(p, c)));
            else if (idx >= 0 && idx === ci && !p.bot) cell = choicePicker(p, raw, due);
            else cell = raw ? h('span.tag.' + raw.toLowerCase(), raw) : h('span.muted', '…');
          }
          else if (res) {
            const f = res.final?.[p.pid];
            cell = f ? h('span.tag.' + f.toLowerCase(), f, line && !line.paid ? ' ✗' : '') : h('span.muted', '—');
          }
        }
        return h('tr' + (p.out ? '.out' : '') + (due ? '.due' : ''),
          h('td.num', idx + 1),
          h('td.l', h('span.dot' + (online(p) ? '.on' : ''), { title: online(p) ? 'online' : 'offline' }), p.name),
          playing && h('td', bill ? h('span' + (due ? '.due-tag' : ''), 'R' + bill) : '—'),
          h('td.num', money(p.account)),
          h('td.num', money(p.pocket)),
          playing && h('td.num.b', money(E.scoreOf(p))),
          playing && showChoice && h('td', cell),
          h('td', h('button.link', { onclick: () => {
            if (game.step === 'paying') return toast('Finish paying the line first, then edit. Edits now would be overwritten.', 'bad');
            ui.editing = p.pid; render();
          } }, 'Edit')),
        );
      })),
    ),
    !ps.length && h('p.empty', 'Nobody yet. Put the projector screen up so students can see the code.'),
  );
}

function choicePicker(p, raw, due, onPick) {
  return h('span.picker', E.CHOICES.map((c) => h('button.pick' + (raw === c ? '.on.' + c.toLowerCase() : ''), {
    title: `Set ${p.name} to ${c}`,
    disabled: c === 'STAY' && due,
    onclick: () => (onPick ? onPick(c) : setChoiceFor(p, c)),
  }, c[0])));
}

// ---------- side panel
function sidePanel() {
  const tabs = [['rumors', 'Rumors'], ['ledger', 'Ledger'], ['settings', 'Settings']];
  return h('div.panel.side',
    h('nav.tabs', tabs.map(([k, label]) => h('button' + (ui.tab === k ? '.on' : ''), { onclick: () => { ui.tab = k; render(); } }, label))),
    h('div.side-body',
      ui.tab === 'rumors' ? rumorsTab() : ui.tab === 'ledger' ? ledgerTab() : settingsTab()),
  );
}

function rumorsTab() {
  if (preGame()) return h('p.muted', 'Rumor slips can be sent once the game starts.');
  const r = ui.rumorRound || round() || 1;
  const ps = plist().filter((p) => !p.removed);
  const sent = hostData.rumors?.[rk(r)] || {};
  const suggested = E.rumorCountFor(r, ps.length) || E.rumorCountFor(2, ps.length);
  if (ui.rumorText[r] == null) ui.rumorText[r] = E.RUMOR_TEXT[r] || E.RUMOR_TEXT[5];
  const unsent = ps.filter((p) => !sent[p.pid]);

  return h('div.rumors',
    h('label.inline', 'Slips for ',
      h('select', { onchange: (e) => { ui.rumorRound = +e.target.value; ui.rumorPick.clear(); render(); } },
        [1, 2, 3, 4, 5, 6, 7, 8].map((n) => h('option', { value: n, selected: n === r }, `Round ${n}${E.ROUNDS[n - 1].rumors ? ' (rumor round)' : ''}`)))),
    h('textarea', { 'data-k': 'rtext', rows: 3, oninput: (e) => (ui.rumorText[r] = e.target.value) }, ui.rumorText[r]),
    h('div.row',
      h('button.btn.small', {
        onclick: () => {
          const pool = unsent.filter(E.isActive).length >= suggested ? unsent.filter(E.isActive) : unsent;
          ui.rumorPick = new Set(E.shuffle(pool.map((p) => p.pid)).slice(0, suggested));
          render();
        },
      }, `Pick ${suggested} at random`),
      h('button.link', { onclick: () => { ui.rumorPick.clear(); render(); } }, 'Clear'),
    ),
    h('ul.checklist', unsent.map((p) => h('li', h('label',
      h('input', {
        type: 'checkbox', checked: ui.rumorPick.has(p.pid),
        onchange: (e) => { e.target.checked ? ui.rumorPick.add(p.pid) : ui.rumorPick.delete(p.pid); },
      }), ' ', p.name)))),
    h('button.btn.primary', { onclick: () => sendRumors(r, [...ui.rumorPick], ui.rumorText[r] || '') }, 'Send slips'),
    Object.keys(sent).length > 0 && h('div.sent',
      h('h3', `Sent for Round ${r}`),
      h('ul', Object.entries(sent).map(([pid, text]) => h('li',
        h('b', nameOf(pid)), h('span.muted', ` "${text}" `),
        h('button.link', { onclick: () => takeBackRumor(r, pid) }, 'Take back'))))),
    h('p.muted.small', 'Slips never change the crash number. They only matter if people react.'),
  );
}

function ledgerTab() {
  const ps = plist();
  const auto = localStorage.getItem('bankrun.autocsv') !== 'off';
  return h('div.ledger-tab',
    h('div.row',
      h('button.btn.small.primary', { onclick: () => downloadCSV('ledger') }, 'Download spreadsheet'),
      h('button.btn.small', { onclick: copyForSheets }, 'Copy for Google Sheets'),
      h('button.btn.small', { onclick: copyForChecker }, 'Copy for the checker'),
    ),
    h('label.check', h('input', {
      type: 'checkbox', checked: auto,
      onchange: (e) => { localStorage.setItem('bankrun.autocsv', e.target.checked ? 'on' : 'off'); },
    }), ' Download a spreadsheet automatically after each round'),
    h('div.scroll-x', h('table.mini',
      h('thead', h('tr', h('th.l', 'Name'), h('th', 'Bill'), [1, 2, 3, 4, 5, 6, 7, 8].map((n) => h('th', 'R' + n)))),
      h('tbody', ps.map((p) => h('tr',
        h('td.l', p.name),
        h('td', bills()[p.pid] ? 'R' + bills()[p.pid] : ''),
        [1, 2, 3, 4, 5, 6, 7, 8].map((n) => {
          const b = game.results?.[rk(n)]?.applied ? game.results[rk(n)].byPlayer?.[p.pid] : null;
          return h('td.num', b ? money(b.account) : '');
        })))),
    )),
    h('p.muted.small', 'Account balance after each round. The spreadsheet also has choices, pockets and every line in order.'),
  );
}

function settingsTab() {
  const crash = game.crash || game.crashEdit || E.crashNumbersFor(Math.max(plist().length, 1));
  return h('div.settings',
    h('h3', 'Crash numbers'),
    h('div.crash-edit', crash.map((c, i) => h('label', h('span', 'R' + (i + 1)),
      h('input.num', {
        'data-k': 'scrash' + i, type: 'number', step: 10, min: 0, value: c,
        onchange: (e) => {
          const next = crash.slice();
          next[i] = Math.max(0, Math.round(+e.target.value / 10) * 10);
          up(preGame() ? { 'game/crashEdit': next, 'game/crashFrozen': null } : { 'game/crash': next });
        },
      })))),
    h('h3', 'Late arrivals'),
    h('label.check', h('input', { type: 'checkbox', checked: !!game.acceptNew, onchange: (e) => up({ 'game/acceptNew': e.target.checked }) }),
      ' Let new players in automatically after the game starts (they get $100 and no bill card). When off, they wait at the door for you.'),
    h('h3', 'This screen'),
    h('p.small', isDriver() ? 'This screen is in control: it lets players in, runs test players and pays the line.' : 'Another host screen is in control.'),
    !isDriver() && h('button.btn.small', { onclick: () => up({ 'game/driver': be.uid }) }, 'Take control here'),
    h('h3.danger', 'Big buttons'),
    h('div.stack',
      !preGame() && h('button.btn.small', { onclick: () => { if (confirm('End the game now and show final scores?')) endGame(); } }, 'End game now'),
      !preGame() && h('button.btn.small', { onclick: () => { if (confirm('Restart from the lobby? Everyone goes back to $100, the ledger is cleared, and new bill cards are dealt at start.')) restartGame(); } }, 'Restart game (same players)'),
      h('button.btn.small.danger', { onclick: () => { if (confirm(`Delete game ${code} completely? This cannot be undone.`)) deleteGame(); } }, 'Delete this game'),
    ),
  );
}

// ---------- edit player
function editModal(pid) {
  const p = pById(pid);
  if (!p) { ui.editing = null; return null; }
  const f = {
    name: h('input', { 'data-k': 'm-name', value: p.name }),
    account: h('input.num', { 'data-k': 'm-account', type: 'number', step: 10, min: 0, value: p.account || 0 }),
    pocket: h('input.num', { 'data-k': 'm-pocket', type: 'number', min: 0, value: p.pocket || 0 }),
    bill: h('select', { 'data-k': 'm-bill' }, h('option', { value: '' }, 'none'), [1, 2, 3, 4, 5, 6, 7, 8].map((n) => h('option', { value: n, selected: bills()[pid] === n }, 'Round ' + n))),
    out: h('input', { 'data-k': 'm-out', type: 'checkbox', checked: !!p.out }),
  };
  const close = () => { ui.editing = null; render(); };
  return h('div.modal-bg', { onclick: (e) => { if (e.target === e.currentTarget) close(); } },
    h('form.modal', {
      onsubmit: async (e) => {
        e.preventDefault();
        await savePlayer(pid, { name: f.name.value, account: f.account.value, pocket: f.pocket.value, bill: f.bill.value, out: f.out.checked });
        close();
      },
    },
      h('h2', 'Edit ', p.name),
      h('label', 'Name', f.name),
      h('div.two', h('label', 'In account ($)', f.account), h('label', 'In pocket ($)', f.pocket)),
      !preGame() && h('label', 'Bill card', f.bill),
      h('label.check', f.out, ' Finished banking (rushed and was paid)'),
      h('div.row',
        h('button.btn.primary', { type: 'submit' }, 'Save'),
        h('button.btn', { type: 'button', onclick: close }, 'Cancel'),
        h('button.btn.danger.push', {
          type: 'button',
          onclick: () => { if (confirm(`Remove ${p.name} from the game?`)) { removePlayer(pid); close(); } },
        }, 'Remove player'),
      ),
    ),
  );
}

// ------------------------------------------------------------ boot
const saved = JSON.parse(localStorage.getItem(SAVED) || 'null');
if (saved?.code && saved?.pw) resumeGame(saved.code, saved.pw);
else renderLogin();
