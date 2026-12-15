// Host desk: runs the whole game. All money math happens here (engine.js).
//
// Where things are kept (students must never see the bank's cash or anyone else's choices):
//   game/            public: names, round, step, timer, pause. At the very end: the outcome and final scores.
//   hostData/        hosts only: everyone's money, the bank's cash, every round's result.
//   private/<uid>    one student only: their own passbook and their own history.
//   choices/rN/<uid> written by each student, read by the hosts only.
import { connect } from './backend.js?v=20261214222325';
import * as E from './engine.js?v=20261214222325';
import { detailRows } from './sheet.js?v=20261214222325';
import { bankStartFor, bankRuleText, DEFAULT_PERCENT } from './bank.js?v=20261214222325';
import { slideView, slideCount } from './slides.js?v=20261214222325';
import {
  $, $$, h, mount, money, rk, clock, timeLeft, toast, newCode, cleanCode, cleanName,
  demoBanner, playersList, connectOrExplain, safeCell,
} from './common.js?v=20261214222325';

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
let busy = false;
// Runs one button action at a time, with a short cooldown, so a double-click can't skip a step.
async function once(fn) {
  if (busy) return;
  busy = true;
  try { await fn(); } catch (err) { console.error(err); toast('That did not go through. Try again.', 'bad'); } finally { setTimeout(() => { busy = false; }, 450); }
}
const at = (...steps) => steps.includes(game?.step);
// Waiting room and the rules slideshow both come before Round 1: players can still join.
const preGame = () => game?.status === 'lobby' || game?.status === 'rules';

const ui = { tab: 'ledger', editing: null, addBots: 12 };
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
      h('header.masthead.small', h('div.mast-title', 'Bank Run'), h('div.mast-sub', 'Host desk · Est. 1929')),
      msg && h('p.notice', msg),
      h('section.login-grid',
        h('form.panel', { onsubmit: (e) => { e.preventDefault(); createGame(newPw.value); } },
          h('h2', 'Open a new game'),
          h('p.muted', 'Pick a password. Co-hosts type the game code and this password to share the desk.'),
          newPw,
          h('button.btn.primary', { type: 'submit' }, 'Open the bank'),
        ),
        h('form.panel', { onsubmit: (e) => { e.preventDefault(); resumeGame(cleanCode(code_.value), pw.value); } },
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
    await be.set(`games/${c}/game`, { createdAt: be.now(), status: 'lobby', round: 0, step: 'lobby', driver: be.uid });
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
const round = () => game?.round || 0;
const pById = (pid) => game?.players?.[pid];
const nameOf = (pid) => pById(pid)?.name || pid;
const online = (p) => p.bot || !!presence[p.uid];
const results = () => hostData.results || {};
const bank = () => hostData.bank || {};
const bankSetting = () => hostData.bankSetting || { mode: 'percent', percent: DEFAULT_PERCENT };
const startCash = () => bankStartFor(playersList(game).length, bankSetting());
const moneyOf = (pid) => hostData.money?.[pid] || { account: E.START_ACCOUNT, pocket: 0, out: false };
// Players in seat order, with their money (which lives in hostData).
const plist = () => playersList(game).map((p) => ({ ...p, ...moneyOf(p.pid), out: !!moneyOf(p.pid).out }));
const allPlayers = () => Object.entries(game?.players || {}).map(([pid, p]) => ({ pid, ...p }))
  .sort((a, b) => (a.joinedAt || 0) - (b.joinedAt || 0) || a.pid.localeCompare(b.pid));

function enginePlayers() {
  const out = {};
  for (const p of plist()) out[p.pid] = { account: p.account || 0, pocket: p.pocket || 0, out: !!p.out };
  return out;
}
const rawChoice = (p, r = round()) => choices[rk(r)]?.[p.uid] || null;
function newPid() {
  const nums = Object.keys(game?.players || {}).map((k) => parseInt(k.slice(1), 10) || 0);
  const n = Math.max(lastPidNum, nums.length ? Math.max(...nums) : 0) + 1;
  lastPidNum = n;
  return 'p' + String(n).padStart(2, '0');
}
// Drops null/undefined so every database write is clean.
function clean(o) {
  if (Array.isArray(o)) return o.map(clean);
  if (o && typeof o === 'object') {
    const r = {};
    for (const [k, v] of Object.entries(o)) if (v != null) r[k] = clean(v);
    return r;
  }
  return o;
}

// One student's private view: their own passbook and their own history. Nothing about anyone else.
function privFor(pid, moneyMap, resultsMap) {
  const m = moneyMap?.[pid] || { account: E.START_ACCOUNT, pocket: 0 };
  const history = {};
  for (const [key, res] of Object.entries(resultsMap || {})) {
    const b = res?.byPlayer?.[pid];
    if (!b) continue;
    history[key] = clean({ choice: b.choice, paid: b.paid, ask: b.ask || 0, hold: b.hold || 0, account: b.account, pocket: b.pocket, crashed: !!res.crashed });
  }
  return { account: m.account || 0, pocket: m.pocket || 0, out: !!m.out, history };
}
function privUpdates(moneyMap, resultsMap) {
  const upd = {};
  for (const p of playersList(game)) if (!p.bot && p.uid) upd[`private/${p.uid}`] = privFor(p.pid, moneyMap, resultsMap);
  return upd;
}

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
    upd[`game/players/${pid}`] = { name, uid: 'bot-' + pid, bot: true, joinedAt: be.now() + made };
    made++;
  }
  await up(upd);
}

const atDoor = () => Object.values(joins).filter((j) => j?.name && !j.status).length;
async function startGame() {
  if (!preGame()) return;
  const ps = playersList(game);
  if (!ps.length) return toast('Nobody has joined yet.', 'bad');
  if (atDoor() && !confirm(`${atDoor()} student(s) are still being let in. Once Round 1 starts they can't join. Start anyway?`)) return;
  const cash = bankStartFor(ps.length, bankSetting());
  const moneyMap = Object.fromEntries(ps.map((p) => [p.pid, { account: E.START_ACCOUNT, pocket: 0, out: false }]));
  await up({
    'game/status': 'playing', 'game/round': 1, 'game/step': 'intro', 'game/openKey': null, 'game/pausedKey': null,
    'game/timer': null, 'game/paused': null, 'game/startedAt': be.now(), 'game/slide': null, 'game/endedFrom': null,
    'game/talk': null, 'game/crashed': null, 'game/outcome': null,
    choices: null, private: null,
    hostData: { money: moneyMap, bank: { start: cash, cash, players: ps.length }, bankSetting: bankSetting() },
  });
  // Each student's passbook (separate write: "private" was cleared above).
  await up(privUpdates(moneyMap, {}));
  toast(`Round 1. The bank's cash is ${money(cash)} (hosts only).`);
}

// ---------- rules slideshow
function showRules() {
  if (game.status !== 'lobby') return;
  if (!playersList(game).length) return toast('Nobody has joined yet.', 'bad');
  return up({ 'game/status': 'rules', 'game/step': 'rules', 'game/slide': 0 });
}
function goSlide(i) {
  if (game.status !== 'rules') return;
  return up({ 'game/slide': Math.max(0, Math.min(slideCount - 1, i)) });
}
const backToLobby = () => (game.status === 'rules' ? up({ 'game/status': 'lobby', 'game/step': 'lobby', 'game/slide': null }) : null);

// ---------- rounds
function roundReset(n) {
  return {
    'game/round': n, 'game/step': 'intro', 'game/openKey': null, 'game/talk': null, 'game/crashed': null,
    'game/timer': null, 'game/paused': null, 'game/pausedKey': null,
  };
}
const goRound = (n) => up({ ...roundReset(n), [`choices/${rk(n)}`]: null });

function startTalk(secs) {
  if (!at('intro')) return;
  return up({ 'game/step': 'talk', 'game/talk': true, 'game/timer': { endsAt: be.now() + secs * 1000, dur: secs, label: 'Talk time' } });
}

// While paused, choices stay shut: the key waits in pausedKey until Resume.
const openKeyFor = (k) => (game.paused ? { 'game/pausedKey': k, 'game/openKey': null } : { 'game/openKey': k });

function openChoices() {
  if (!at('intro', 'talk')) return;
  return up({ 'game/step': 'choosing', ...openKeyFor(rk(round())), 'game/talk': null, 'game/timer': null, 'game/openedAt': be.now() });
}

// Live preview for the hosts: what happens if they lock right now.
function preview() {
  const raw = {};
  for (const p of plist()) { const c = rawChoice(p); if (c) raw[p.pid] = c; }
  return E.resolveRound({ players: enginePlayers(), round: round(), cash: bank().cash || 0, choices: raw });
}

async function lockChoices() {
  if (!at('choosing')) return;
  const r = round();
  // 1) Close choices on the server. From now on every student tap is refused, so nothing can sneak in uncounted.
  await up({ 'game/openKey': null, 'game/pausedKey': null });
  // 2) Read the final choices from the server (includes any tap made just before the close).
  try { const fresh = await be.get(`${G}/choices/${rk(r)}`); choices[rk(r)] = fresh || {}; } catch { /* use what we have */ }
  const players = enginePlayers();
  const raw = {};
  for (const p of plist()) { const c = rawChoice(p, r); if (c) raw[p.pid] = c; }
  const res = E.resolveRound({ players, round: r, cash: bank().cash || 0, choices: raw });
  const before = {};
  for (const [pid, p] of Object.entries(players)) before[pid] = { account: p.account, pocket: p.pocket, out: p.out };
  const record = clean({
    round: r, cash: res.cash, total: res.total, crashed: res.crashed, paidOut: res.paidOut, cashAfter: res.cashAfter,
    final: res.final, byPlayer: res.byPlayer, before,
  });
  const moneyMap = { ...(hostData.money || {}) };
  for (const [pid, a] of Object.entries(res.after)) moneyMap[pid] = { account: a.account, pocket: a.pocket, out: !!a.out };
  const resultsMap = { ...results(), [rk(r)]: record };
  await up({
    [`hostData/results/${rk(r)}`]: record,
    'hostData/money': moneyMap,
    'hostData/bank/cash': res.cashAfter,
    'game/step': 'results', 'game/crashed': res.crashed || null,
    'game/openKey': null, 'game/timer': null, 'game/paused': null, 'game/pausedKey': null, 'game/talk': null,
    ...privUpdates(moneyMap, resultsMap),
  });
  if (localStorage.getItem('bankrun.autocsv') !== 'off') setTimeout(() => downloadCSV(`after-round-${r}`), 400);
}

function nextRound() {
  if (!at('results')) return;
  if (E.gameOverAfter(results()[rk(round())])) return endGame();
  return goRound(round() + 1);
}

// The outcome and final scores go public only when the game is over.
function outcomeNow() {
  const done = Object.values(results());
  const crash = done.find((x) => x.crashed);
  const scores = {};
  for (const p of plist()) scores[p.pid] = { name: p.name, score: E.scoreOf(p) };
  return { crashed: !!crash, crashRound: crash ? crash.round : null, rounds: done.length, scores };
}
// endedFrom remembers where the game was, so a mis-click on "End game" can be taken back.
const endGame = () => up({
  'game/endedFrom': { step: game.step }, 'game/status': 'ended', 'game/step': 'ended', 'game/outcome': clean(outcomeNow()),
  'game/openKey': null, 'game/timer': null, 'game/paused': null, 'game/pausedKey': null, 'game/timerHeld': null, 'game/talk': null,
});

function backToGame() {
  const f = game.endedFrom || { step: 'results' };
  return up({
    'game/status': 'playing', 'game/step': f.step, 'game/endedFrom': null, 'game/outcome': null,
    'game/openKey': f.step === 'choosing' ? rk(round()) : null,
  });
}

function undoTarget() {
  const r = round();
  if (results()[rk(r)]) return r;
  if (r > 1 && results()[rk(r - 1)]) return r - 1;
  return null;
}
async function undoRound() {
  const r = undoTarget();
  if (!r) return;
  const res = results()[rk(r)];
  const moneyMap = { ...(hostData.money || {}) };
  for (const [pid, b] of Object.entries(res.before || {})) moneyMap[pid] = { account: b.account, pocket: b.pocket, out: !!b.out };
  const resultsMap = { ...results() };
  delete resultsMap[rk(r)];
  const upd = {
    ...roundReset(r), [`hostData/results/${rk(r)}`]: null, 'hostData/money': moneyMap, 'hostData/bank/cash': res.cash,
    [`choices/${rk(r)}`]: null, 'game/outcome': null, 'game/endedFrom': null,
    ...privUpdates(moneyMap, resultsMap),
  };
  if (r < round()) upd[`choices/${rk(round())}`] = null;
  if (game.status === 'ended') upd['game/status'] = 'playing';
  await up(upd);
  toast(`Round ${r} undone. Money and the bank's cash are back to how they were before it.`);
}

async function restartGame() {
  await up({
    'game/status': 'lobby', 'game/round': 0, 'game/step': 'lobby', 'game/openKey': null, 'game/timer': null,
    'game/paused': null, 'game/pausedKey': null, 'game/timerHeld': null, 'game/slide': null, 'game/endedFrom': null,
    'game/talk': null, 'game/crashed': null, 'game/outcome': null,
    choices: null, 'hostData/money': null, 'hostData/bank': null, 'hostData/results': null, private: null,
  });
  toast('Back to the waiting room. Same players, fresh $100 each.');
}

async function deleteGame() {
  await be.remove(G);
  signOut();
}

function togglePause() {
  const t = game.timer;
  if (game.paused) {
    const upd = { 'game/paused': null, 'game/resumedAt': be.now(), 'game/openKey': at('choosing') ? rk(round()) : null, 'game/pausedKey': null, 'game/timerHeld': null };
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
  if (!at('intro', 'talk', 'choosing')) return toast('Choices are locked for this round.', 'bad');
  return be.set(`${G}/choices/${rk(round())}/${p.uid}`, c);
}

async function savePlayer(pid, f) {
  const p = pById(pid);
  const m = { account: Math.max(0, Math.round(+f.account || 0)), pocket: Math.max(0, Math.round(+f.pocket || 0)), out: !!f.out };
  const upd = { [`game/players/${pid}/name`]: cleanName(f.name) || p.name };
  if (!preGame()) {
    const moneyMap = { ...(hostData.money || {}), [pid]: m };
    upd[`hostData/money/${pid}`] = m;
    if (!p.bot && p.uid) upd[`private/${p.uid}`] = privFor(pid, moneyMap, results());
    if (game.status === 'ended') upd[`game/outcome/scores/${pid}`] = { name: cleanName(f.name) || p.name, score: m.account + m.pocket };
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
  if (!preGame()) return;
  const pid = newPid();
  await up({ [`game/players/${pid}`]: { name, uid, joinedAt: be.now() }, [`joins/${uid}/status`]: 'ok' });
}

// ------------------------------------------------------------ automation (one host screen "drives")
function runDriver() {
  if (!isDriver()) return;
  processJoins();
  const r = round();
  if (game.paused || game.step !== 'choosing') return;
  for (const p of plist()) {
    if (!p.bot || !E.isActive(p) || choices[rk(r)]?.[p.uid]) continue;
    const key = `bot:${game.openedAt}:${p.pid}`;
    if (scheduled.has(key)) continue;
    scheduled.add(key);
    const pl = enginePlayers()[p.pid];
    setTimeout(() => {
      if (game?.step === 'choosing' && !game.paused && game.round === r && !choices[rk(r)]?.[p.uid]) be.set(`${G}/choices/${rk(r)}/${p.uid}`, E.botChoice(pl, r));
    }, 700 + Math.random() * 3500);
  }
}

const handledJoins = new Set();
// Moves a seat (passbook, current choice) to a new login, e.g. after a Chromebook dies.
function rebind(uid, seat) {
  const upd = { [`game/players/${seat.pid}/uid`]: uid, [`joins/${uid}/status`]: 'ok', [`joins/${uid}/claim`]: null };
  if (!preGame()) upd[`private/${uid}`] = privFor(seat.pid, hostData.money, results());
  const oldChoice = choices[rk(round())]?.[seat.uid];
  if (oldChoice) upd[`choices/${rk(round())}/${uid}`] = oldChoice;
  if (seat.uid && seat.uid !== uid && !seat.bot) upd[`joins/${seat.uid}/status`] = 'moved';
  toast(`${seat.name} is now on a new device.`);
  return up(upd);
}

function processJoins() {
  if (!ready()) return;
  const ps = playersList(game);
  for (const [uid, j] of Object.entries(joins)) {
    if (!j?.name || j.status) continue;
    const sig = uid + ':' + j.at;
    if (handledJoins.has(sig)) continue;
    handledJoins.add(sig);
    if (ps.some((p) => p.uid === uid)) { up({ [`joins/${uid}/status`]: 'ok' }); continue; }
    const name = cleanName(j.name);
    const same = ps.find((p) => !p.bot && p.name.toLowerCase() === name.toLowerCase());
    if (same) {
      // During the game a seat holds someone's money: a host must OK the move (a kid could type a classmate's name).
      // In the waiting room nothing is at stake, so an offline seat moves on its own.
      if (!preGame() || presence[same.uid]) up({ [`joins/${uid}/status`]: 'claim', [`joins/${uid}/claim`]: same.pid });
      else rebind(uid, same);
      continue;
    }
    // Nobody new can join once Round 1 has started.
    if (preGame()) { admit(uid, name); ps.push({ name, uid, pid: '?' }); }
    else up({ [`joins/${uid}/status`]: 'closed' });
  }
}

// If the screen in control closed, the first host screen still open takes over.
function maybeTakeOver() {
  if (!ready() || hostsOnline[game.driver]) return;
  const online_ = Object.keys(hostsOnline).sort();
  if (online_[0] === be.uid && game.driver !== be.uid) up({ 'game/driver': be.uid });
}

// ------------------------------------------------------------ spreadsheet
const ROUND_NUMS = Array.from({ length: E.MAX_ROUNDS }, (_, i) => i + 1);
function sheetRows() {
  const rows = [];
  const head = ['Player', 'Name', 'Start account'];
  for (const r of ROUND_NUMS) head.push(`R${r} choice`, `R${r} account`, `R${r} pocket`);
  head.push('Account now', 'Pocket now', 'Score');
  rows.push([`Bank Run 1929 · game ${code} · ${new Date().toLocaleString()}`]);
  rows.push([]);
  rows.push(["HOSTS' LEDGER"]);
  rows.push(head);
  plist().forEach((p, i) => {
    const row = [i + 1, p.name, E.START_ACCOUNT];
    for (const r of ROUND_NUMS) {
      const b = results()[rk(r)]?.byPlayer?.[p.pid];
      row.push(b ? (b.choice || 'done') + (b.paid === false ? ' (not paid)' : '') : '', b ? b.account : '', b ? b.pocket : '');
    }
    row.push(p.account || 0, p.pocket || 0, E.scoreOf(p));
    rows.push(row);
  });
  rows.push([]);
  rows.push(['ROUNDS']);
  rows.push(['Round', 'Bank cash at start', 'Total asked', 'Crashed?', 'Paid out', 'Cash left after']);
  for (const r of ROUND_NUMS) {
    const res = results()[rk(r)];
    if (res) rows.push([r, res.cash, res.total, res.crashed ? 'YES' : 'no', res.paidOut, res.cashAfter]);
  }
  rows.push([]);
  rows.push(['ROUND DETAIL']);
  rows.push(...gameDetail());
  return rows;
}
const gameDetail = () => detailRows(allPlayers(), results());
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
async function copyTSV(rows, okMsg) {
  const tsv = rows.map((r) => r.map((v) => safeCell(v).replace(/[\t\n]/g, ' ')).join('\t')).join('\n');
  try {
    await navigator.clipboard.writeText(tsv);
    toast(okMsg);
  } catch {
    toast('Copy was blocked by the browser. Use Download instead.', 'bad');
  }
}
const copyForChecker = () => copyTSV(gameDetail(), 'Copied. In the checker spreadsheet, click cell A1 on the "Paste game here" tab and paste.');
const copyForSheets = () => copyTSV(sheetRows(), 'Copied. Click cell A1 in a Google Sheet and paste.');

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
  if (!ready()) return mount(app, demoBanner(be), h('main.play', h('div.panel.center', h('p', 'Loading the desk\u2026'))));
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
    h('div.brand', h('span.brand-name', 'Bank Run'), h('span.brand-sub', 'Host desk')),
    h('div.top-code', h('span.label', 'Game code'), h('span.code', code)),
    h('div.top-actions',
      h('a.btn.small', { href: screenUrl, target: '_blank' }, 'Open projector screen'),
      !preGame() && game.status !== 'ended' && h('button.btn.small', { onclick: togglePause }, game.paused ? 'Resume game' : 'Pause game'),
      !isDriver() && h('button.btn.small.warn', {
        onclick: () => up({ 'game/driver': be.uid }),
        title: 'Joins and test players run on one host screen at a time.',
      }, 'Take control here'),
      h('button.btn.small.ghost', { onclick: signOut }, 'Leave desk'),
    ),
  );
}

// ---------- lobby
function lobbyPanel() {
  const n = playersList(game).length;
  const botsInput = h('input.num', { 'data-k': 'bots', type: 'number', min: 1, max: 30, value: ui.addBots, oninput: (e) => (ui.addBots = +e.target.value) });
  return h('div.panel.lobby',
    h('p.kicker', 'Before the bell'),
    h('h2', 'Waiting for depositors'),
    h('p', 'Students go to this site, type ', h('b', code), ' and their name.'),
    h('div.big-count', h('span.n', n), h('span', n === 1 ? ' depositor at the bank' : ' depositors at the bank')),
    atDoor() > 0 && h('p.notice', `${atDoor()} still being let in\u2026`, !isDriver() ? ' This desk is not in control: click Take control here if it stays stuck.' : ''),
    bankControl(),
    h('div.row', h('button.btn.primary.big', { onclick: () => once(showRules), disabled: !n }, 'Start the game: show the rules')),
    h('p.muted.small', 'Everyone’s screen and the projector switch to the rules slides. You flip through them and talk the class through it. Round 1 starts from the last slide.'),
    h('button.link', { onclick: () => { if (confirm('Skip the rules and start Round 1 now?')) once(startGame); }, disabled: !n }, 'Skip the rules and start Round 1'),
    h('details.test-tools',
      h('summary', 'Test players'),
      h('p.muted.small', 'Fake depositors that pick on their own. Good for a practice run. They are marked "(test)" and count toward the bank’s cash.'),
      h('div.row', botsInput, h('button.btn.small', { onclick: () => addBots(Math.max(1, Math.min(30, ui.addBots || 1))) }, 'Add test players')),
      playersList(game).some((p) => p.bot) && h('button.link', { onclick: () => up(Object.fromEntries(playersList(game).filter((p) => p.bot).map((p) => [`game/players/${p.pid}`, null]))) }, 'Remove all test players'),
    ),
  );
}

// Starting cash, chosen before Round 1: a percent of the class's deposits, or an exact amount.
function bankControl() {
  const st = bankSetting();
  const n = playersList(game).length;
  const save = (next) => up({ 'hostData/bankSetting': { ...st, ...next } });
  const pct = h('input.num', {
    'data-k': 'bank-pct', type: 'number', min: 0, max: 1000, step: 5, value: st.percent ?? DEFAULT_PERCENT,
    onchange: (e) => save({ mode: 'percent', percent: Math.max(0, Math.round(+e.target.value || 0)) }),
  });
  const amt = h('input.num', {
    'data-k': 'bank-amt', type: 'number', min: 0, step: 10, value: st.amount ?? '', placeholder: '600',
    onchange: (e) => (e.target.value === '' ? save({ mode: 'percent' }) : save({ mode: 'amount', amount: Math.max(0, Math.round(+e.target.value)) })),
  });
  return h('div.callout.host-only.bank-control',
    h('p.callout-label', 'Bank\u2019s starting cash (hosts only)'),
    // The number boxes sit outside the labels, so clicking a box types in it instead of toggling the radio.
    h('div.row.bank-opt',
      h('label.check', h('input', { type: 'radio', name: 'bankmode', checked: st.mode !== 'amount', onchange: () => save({ mode: 'percent' }) }),
        ' Percent of what the class deposits:'), pct, h('span', '%')),
    h('div.row.bank-opt',
      h('label.check', h('input', { type: 'radio', name: 'bankmode', checked: st.mode === 'amount', onchange: () => save({ mode: 'amount', amount: st.amount ?? bankStartFor(n, { percent: st.percent }) }) }),
        ' Exact amount: $'), amt),
    h('p', `${bankRuleText(n, st)} = `, h('b', money(startCash()))),
    h('p.muted.small', 'You can change this until Round 1 starts. Then it is fixed and only goes down when people take money out. Students never see it. Nobody can join once Round 1 starts.'),
  );
}

// ---------- rules slideshow
function rulesPanel() {
  const i = game.slide || 0;
  const last = i >= slideCount - 1;
  return h('div.panel.rules-desk',
    h('p.kicker', 'Rules slideshow · everyone sees this slide'),
    h('div.slide-frame', slideView(i, {}, '.slide-sm')),
    h('div.row.slide-nav',
      h('button.btn', { onclick: () => goSlide(i - 1), disabled: i <= 0 }, '← Back'),
      h('span.muted', `Slide ${i + 1} of ${slideCount}`),
      last
        ? h('button.btn.primary.big', { onclick: () => once(startGame) }, 'Start Round 1')
        : h('button.btn.primary', { onclick: () => goSlide(i + 1) }, 'Next →'),
    ),
    h('p.muted.small', 'Tip: the ← and → keys flip slides too.'),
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
const STEPS = [['intro', 'Start'], ['talk', 'Talk'], ['choosing', 'Choose'], ['results', 'Result']];

function roundPanel() {
  if (game.status === 'ended') return endedPanel();
  const r = round();
  const stepIdx = STEPS.findIndex(([k]) => k === game.step);
  const res = results()[rk(r)];
  const u = undoTarget();
  return h('div.panel.round',
    h('div.round-head',
      h('div', h('p.kicker', `Round ${r} of ${E.MAX_ROUNDS}`), h('h2', `Round ${r}`)),
      h('div.crash-box', h('span.label', 'Bank’s cash · hosts only'), h('span.figure', money(res ? res.cash : bank().cash))),
    ),
    h('p.how.muted.small', `The bank started with ${money(bank().start)}. ${res ? 'Cash at the start of this round shown above.' : 'Students never see this number.'}`),
    h('ol.steps', STEPS.map(([k, label], idx) => h('li' + (idx < stepIdx ? '.done' : idx === stepIdx ? '.now' : ''), label))),
    stepBody(r, res),
    u && h('div.jump',
      h('button.link.danger', { onclick: () => { if (confirm(`Undo Round ${u}? Everyone's money and the bank's cash go back to how they were at the start of Round ${u}, and its choices are cleared.`)) once(undoRound); } }, `Undo Round ${u}`),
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

function stepBody(r, res) {
  const active = plist().filter(E.isActive);
  switch (game.step) {
    case 'intro':
      return h('div.step-body',
        h('p', 'Is talking allowed this round?'),
        h('div.row',
          h('button.btn', { onclick: () => once(() => startTalk(60)) }, 'Allow talking: 60 s'),
          h('button.btn', { onclick: () => once(() => startTalk(90)) }, 'Allow talking: 90 s'),
        ),
        h('button.btn.primary.big', { onclick: () => once(openChoices) }, 'No talking: open choices'),
      );
    case 'talk':
      return h('div.step-body',
        timerBlock() || h('p', 'Talk time.'),
        h('button.btn.primary.big', { onclick: () => once(openChoices) }, 'End talk, open choices'),
      );
    case 'choosing': {
      const done = active.filter((p) => rawChoice(p)).length;
      const pv = preview();
      return h('div.step-body',
        h('div.big-count', h('span.n', `${done}/${active.length}`), h('span', ' have chosen')),
        h('p.muted.small', 'Anyone who has not chosen counts as HOLD.'),
        h('p.host-only' + (pv.crashed ? '.bad' : ''), `If you lock now: ${money(pv.total)} asked, bank has ${money(pv.cash)}. `,
          h('b', pv.crashed ? 'The bank would CRASH.' : 'The bank would hold.')),
        h('button.btn.primary.big' + (done === active.length ? '.pulse' : ''), { onclick: () => once(lockChoices) }, 'Lock choices'),
      );
    }
    case 'results': {
      if (!res) return h('div.step-body', h('p', 'Working…'));
      const over = E.gameOverAfter(res);
      return h('div.step-body',
        h('p.result-line' + (res.crashed ? '.crash' : '.ok'), res.crashed
          ? `The bank CRASHED. ${money(res.total)} was asked for and it had ${money(res.cash)}. Rushers were paid, every other account was cut in half. Game over.`
          : `The bank held. ${money(res.total)} was asked for out of ${money(res.cash)}. Cash left: ${money(res.cashAfter)}.`),
        !res.crashed && over && h('p', `That was Round ${E.MAX_ROUNDS}. The class made it without a crash.`),
        h('button.btn.primary.big', { onclick: () => once(nextRound) }, over ? 'Show final scores' : `Start Round ${r + 1}`),
      );
    }
    default:
      return null;
  }
}

function headline(o) {
  if (!o) return '';
  if (o.crashed) return `The bank crashed in Round ${o.crashRound}.`;
  if (o.rounds >= E.MAX_ROUNDS) return `The bank held for all ${E.MAX_ROUNDS} rounds. The class wins!`;
  return `The hosts ended the game after Round ${o.rounds}. The bank did not crash.`;
}

function endedPanel() {
  const o = game.outcome || outcomeNow();
  const ps = plist().slice().sort((a, b) => E.scoreOf(b) - E.scoreOf(a));
  const top = ps.length ? E.scoreOf(ps[0]) : 0;
  const u = undoTarget();
  return h('div.panel.round',
    h('p.kicker', 'Game over'),
    h('h2', 'Final scores'),
    h('p', headline(o)),
    h('ol.final', ps.map((p) => h('li' + (E.scoreOf(p) === top ? '.win' : ''), { 'data-rank': 1 + ps.filter((q) => E.scoreOf(q) > E.scoreOf(p)).length }, h('span', p.name), h('span.fig', money(E.scoreOf(p)))))),
    h('div.row',
      h('button.btn.primary', { onclick: () => downloadCSV('final') }, 'Download spreadsheet'),
      h('button.btn', { onclick: () => { if (confirm('Start over with the same players?')) restartGame(); } }, 'Play again'),
    ),
    h('p.small.muted', 'Ended by mistake? ',
      h('button.link', { onclick: () => once(backToGame) }, `Go back to Round ${round()}`),
      u && ' · ',
      u && h('button.link.danger', { onclick: () => { if (confirm(`Undo Round ${u}? Everyone's money and the bank's cash go back to how they were at the start of Round ${u}.`)) once(undoRound); } }, `Undo Round ${u}`)),
  );
}

// ---------- players table
function playersPanel() {
  const ps = plist();
  const r = round();
  const playing = !preGame();
  const showChoice = playing && game.status !== 'ended';
  const res = results()[rk(r)];
  const claims = Object.entries(joins).filter(([, j]) => j.status === 'claim');
  const turnedAway = Object.values(joins).filter((j) => j.status === 'closed').length;

  return h('div.panel.table-panel',
    h('div.panel-head', h('h2', 'Depositors'), h('span.muted', `${ps.length} at the bank · ${ps.filter(online).length} online`)),
    claims.length > 0 && h('div.waiting',
      h('p', 'At the door:'),
      claims.map(([uid, j]) => {
        const seat = pById(j.claim);
        return seat && h('div.row',
          h('span', h('b', j.name), ' says they are ', h('b', seat.name), ' on a new computer.'),
          h('button.btn.small', { onclick: () => rebind(uid, { pid: j.claim, ...seat }) }, `Give them ${seat.name}'s seat`),
          h('button.btn.small.ghost', { onclick: () => up({ [`joins/${uid}/status`]: 'ignored' }) }, 'Turn away'));
      }),
    ),
    playing && turnedAway > 0 && h('p.muted.small', `${turnedAway} late arrival${turnedAway > 1 ? 's were' : ' was'} told the game has already started.`),
    h('table.ledger',
      h('thead', h('tr',
        h('th', '#'), h('th.l', 'Name'), h('th', 'Account'), h('th', 'Pocket'),
        playing && h('th', 'Score'), showChoice && h('th', `R${r}`), h('th', ''))),
      h('tbody', ps.map((p, idx) => {
        let cell = null;
        if (showChoice) {
          const b = res?.byPlayer?.[p.pid];
          if (game.step === 'results' && res) {
            cell = b?.choice ? h('span.tag.' + b.choice.toLowerCase(), b.choice, b.paid === false ? ' ✗' : '') : h('span.muted', p.out ? 'done' : '—');
          } else if (!E.isActive(p)) cell = h('span.muted', p.out ? 'done' : '$0');
          else cell = choicePicker(p, rawChoice(p));
        }
        return h('tr' + (p.out ? '.out' : ''),
          h('td.num', idx + 1),
          h('td.l', h('span.dot' + (online(p) ? '.on' : ''), { title: online(p) ? 'online' : 'offline' }), p.name),
          h('td.num', money(p.account)),
          h('td.num', money(p.pocket)),
          playing && h('td.num.b', money(E.scoreOf(p))),
          showChoice && h('td', cell),
          h('td', h('button.link', { onclick: () => { ui.editing = p.pid; render(); } }, 'Edit')),
        );
      })),
    ),
    !ps.length && h('p.empty', 'Nobody yet. Put the projector screen up so students can see the code.'),
  );
}

function choicePicker(p, raw) {
  return h('span.picker', E.CHOICES.map((c) => h('button.pick' + (raw === c ? '.on.' + c.toLowerCase() : ''), {
    title: `Set ${p.name} to ${c}`,
    onclick: () => setChoiceFor(p, c),
  }, c[0])));
}

// ---------- side panel
function sidePanel() {
  const tabs = [['ledger', 'Ledger'], ['settings', 'Settings']];
  return h('div.panel.side',
    h('nav.tabs', tabs.map(([k, label]) => h('button' + (ui.tab === k ? '.on' : ''), { onclick: () => { ui.tab = k; render(); } }, label))),
    h('div.side-body', ui.tab === 'ledger' ? ledgerTab() : settingsTab()),
  );
}

function ledgerTab() {
  const ps = plist();
  const auto = localStorage.getItem('bankrun.autocsv') !== 'off';
  const done = ROUND_NUMS.filter((n) => results()[rk(n)]);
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
    h('h3', 'The bank (hosts only)'),
    h('div.scroll-x', h('table.mini',
      h('thead', h('tr', h('th', 'Rd'), h('th', 'Cash at start'), h('th', 'Asked'), h('th', 'Result'), h('th', 'Cash left'))),
      h('tbody', done.map((n) => {
        const x = results()[rk(n)];
        return h('tr', h('td', n), h('td.num', money(x.cash)), h('td.num', money(x.total)), h('td', x.crashed ? 'CRASH' : 'held'), h('td.num', money(x.cashAfter)));
      })),
    )),
    h('h3', 'Account after each round'),
    h('div.scroll-x', h('table.mini',
      h('thead', h('tr', h('th.l', 'Name'), ROUND_NUMS.map((n) => h('th', 'R' + n)))),
      h('tbody', ps.map((p) => h('tr',
        h('td.l', p.name),
        ROUND_NUMS.map((n) => {
          const b = results()[rk(n)]?.byPlayer?.[p.pid];
          return h('td.num', b ? money(b.account) : '');
        })))),
    )),
    h('p.muted.small', 'The spreadsheet also has every choice and pocket.'),
  );
}

function settingsTab() {
  return h('div.settings',
    h('h3', 'Bank’s cash'),
    preGame()
      ? bankControl()
      : h('p.small', `Started with ${money(bank().start)} for ${bank().players} players. Now ${money(bank().cash)}. It only goes down when people take money out, and it can’t be changed.`),
    h('h3', 'Late arrivals'),
    h('p.small', 'Nobody new can join after Round 1 starts. A student whose computer dies can type the same code and name to get their own seat back.'),
    h('h3', 'This screen'),
    h('p.small', isDriver() ? 'This screen is in control: it lets players in and runs test players.' : 'Another host screen is in control.'),
    !isDriver() && h('button.btn.small', { onclick: () => up({ 'game/driver': be.uid }) }, 'Take control here'),
    h('h3.danger', 'Big buttons'),
    h('div.stack',
      !preGame() && game.status !== 'ended' && h('button.btn.small', { onclick: () => { if (confirm('End the game now? Everyone\u2019s final money will be shown on the projector and on every student\u2019s screen.')) endGame(); } }, 'End game now'),
      !preGame() && h('button.btn.small', { onclick: () => { if (confirm('Restart from the waiting room? Everyone goes back to $100 and the ledger is cleared.')) restartGame(); } }, 'Restart game (same players)'),
      h('button.btn.small.danger', { onclick: () => { if (confirm(`Delete game ${code} completely? This cannot be undone.`)) deleteGame(); } }, 'Delete this game'),
    ),
  );
}

// ---------- edit player
function editModal(pid) {
  const p = plist().find((x) => x.pid === pid);
  if (!p) { ui.editing = null; return null; }
  const f = {
    name: h('input', { 'data-k': 'm-name', value: p.name }),
    account: h('input.num', { 'data-k': 'm-account', type: 'number', step: 10, min: 0, value: p.account || 0 }),
    pocket: h('input.num', { 'data-k': 'm-pocket', type: 'number', min: 0, value: p.pocket || 0 }),
    out: h('input', { 'data-k': 'm-out', type: 'checkbox', checked: !!p.out }),
  };
  const close = () => { ui.editing = null; render(); };
  return h('div.modal-bg', { onclick: (e) => { if (e.target === e.currentTarget) close(); } },
    h('form.modal', {
      onsubmit: async (e) => {
        e.preventDefault();
        await savePlayer(pid, { name: f.name.value, account: f.account.value, pocket: f.pocket.value, out: f.out.checked });
        close();
      },
    },
      h('h2', 'Edit ', p.name),
      h('label', 'Name', f.name),
      !preGame() && h('div.two', h('label', 'In account ($)', f.account), h('label', 'In pocket ($)', f.pocket)),
      !preGame() && h('label.check', f.out, ' Finished banking (rushed and was paid)'),
      !preGame() && h('p.muted.small', 'Changing money here does not change the bank’s cash.'),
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
