// Bank Run 1929 — game rules. Pure functions, no DOM, no network.
// Every money rule from the player handout lives here so it can be tested on its own.
//
// The handout in short:
//  - Everyone starts with $100 in the account and $0 in the pocket.
//  - The bank's cash = players x $100 x 75%, set when Round 1 starts. It is never refilled.
//  - Each round everyone picks HOLD, WITHDRAW or RUSH at the same time. No choice = HOLD.
//  - All WITHDRAW and RUSH requests of the round are added up.
//      total <= cash left: everyone is paid, HOLD gets $5, the cash goes down by the total.
//      total >  cash left: the bank crashes and the game ends right away:
//          RUSH is still paid in full, WITHDRAW is not paid, HOLD still gets $5,
//          and every account that is left (not rushed) is cut in half.
//  - A paid RUSH ends your banking: account $0, pocket keeps the money, no more choices.
//  - The game ends at the crash or after Round 10, whichever comes first.
//  - Score = pocket + account.

export const MAX_ROUNDS = 10;
export const START_ACCOUNT = 100;
export const RESERVE = 0.75;           // share of the class's deposits the bank keeps as cash
export const HOLD_PAY = 5;
export const CHOICES = ['HOLD', 'WITHDRAW', 'RUSH'];

// ---- money card ----
export const holdPays = (account) => (account > 0 ? HOLD_PAY : 0);                      // $5 flat
export const rushPays = (account) => Math.floor((Math.max(0, account) * 6) / 10);       // 60 cents per dollar
export const withdrawPays = (account) => Math.min(20, Math.max(0, account));            // $20, or what is left
export const afterCrash = (account) => Math.floor(Math.max(0, account) / 2);            // cut in half

// The bank's cash at the start: players x $100 x 75%.
export const bankStartFor = (n) => Math.floor(Math.max(0, n | 0) * START_ACCOUNT * RESERVE);

// ---- randomness ----
export function randInt(max) {
  if (globalThis.crypto?.getRandomValues) {
    const a = new Uint32Array(1);
    globalThis.crypto.getRandomValues(a);
    return a[0] % max;
  }
  return Math.floor(Math.random() * max);
}

// ---- player helpers ----
export const isActive = (p) => !!p && !p.removed && !p.out && (p.account || 0) > 0;
export const scoreOf = (p) => (p.pocket || 0) + (p.account || 0);

// What actually counts for this player this round. Anything missing or unknown is HOLD.
export function effectiveChoice(p, raw) {
  if (!isActive(p)) return null;
  return CHOICES.includes(raw) ? raw : 'HOLD';
}

export const askFor = (choice, account) =>
  choice === 'RUSH' ? rushPays(account) : choice === 'WITHDRAW' ? withdrawPays(account) : 0;

/**
 * Resolve one round.
 * players: { pid: {account, pocket, out, removed} }
 * cash:    the bank's cash at the start of this round
 * choices: { pid: 'HOLD'|'WITHDRAW'|'RUSH' } (missing -> HOLD)
 */
export function resolveRound({ players, round, cash, choices = {} }) {
  const pids = Object.keys(players).filter((pid) => !players[pid].removed);
  const final = {};
  for (const pid of pids) {
    const c = effectiveChoice(players[pid], choices[pid]);
    if (c) final[pid] = c;
  }

  const ask = {};
  let total = 0;
  for (const pid of Object.keys(final)) {
    ask[pid] = askFor(final[pid], players[pid].account || 0);
    total += ask[pid];
  }
  const crashed = total > cash;

  const after = {};
  const byPlayer = {};
  let paidOut = 0;
  for (const pid of pids) {
    const p = players[pid];
    const a = { account: p.account || 0, pocket: p.pocket || 0, out: !!p.out };
    const c = final[pid] || null;
    let paid = null;
    let hold = 0;
    if (c === 'RUSH') {
      paid = true; // paid even if the bank crashes
      a.pocket += ask[pid];
      a.account = 0;
      a.out = true;
      paidOut += ask[pid];
    } else if (c === 'WITHDRAW') {
      paid = !crashed;
      if (paid) {
        a.pocket += ask[pid];
        a.account -= ask[pid];
        paidOut += ask[pid];
      }
    } else if (c === 'HOLD') {
      hold = holdPays(p.account || 0);
      a.pocket += hold;
    }
    if (crashed && c !== 'RUSH') a.account = afterCrash(a.account);
    after[pid] = a;
    byPlayer[pid] = { choice: c, ask: ask[pid] || 0, paid, hold, account: a.account, pocket: a.pocket };
  }

  return {
    round, cash, total, crashed, paidOut,
    cashAfter: crashed ? Math.max(0, cash - paidOut) : cash - total,
    final, after, byPlayer,
  };
}

// The game is over after a crash or after the last round.
export const gameOverAfter = (res) => !!res && (res.crashed || res.round >= MAX_ROUNDS);

// Simple test-player behaviour, a bit jumpier as the game goes on.
export function botChoice(p, round, rand = randInt) {
  if (!isActive(p)) return null;
  const r = rand(100);
  const jump = Math.min(30, round * 3);
  if (r < 3 + jump / 4) return 'RUSH';
  if (r < 15 + jump) return 'WITHDRAW';
  return 'HOLD';
}

export const money = (n) => '$' + (Number(n) || 0).toLocaleString('en-US');
