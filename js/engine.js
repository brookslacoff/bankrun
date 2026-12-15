// Bank Run 1929 — game rules. Pure functions, no DOM, no network.
// Every money rule from the rulebook lives here so it can be tested on its own.

export const ROUNDS = [
  { n: 1, year: '1929', title: 'The Crash',          event: 'The market falls. Nobody knows what comes next.',        talk: 0,  mode: 'secret', rumors: 0, how: 'No talking. Secret choice, reveal together.' },
  { n: 2, year: '1930', title: 'Rumors',             event: 'A few depositors have heard troubling stories.',         talk: 0,  mode: 'secret', rumors: 3, how: 'Private slips, no talking, reveal together.' },
  { n: 3, year: '1930', title: 'The First Lines',    event: 'Some people are thinking of taking their money out.',   talk: 90, mode: 'secret', rumors: 0, how: '90 seconds of talk, then secret choice.' },
  { n: 4, year: '1931', title: 'Lines at the Door',  event: 'Everyone is watching everyone else.',                    talk: 0,  mode: 'called', rumors: 0, how: 'No group talk. Called in random order, choose aloud.' },
  { n: 5, year: '1931', title: 'Risky Loans',        event: 'Some loans may not be repaid.',                          talk: 60, mode: 'secret', rumors: 4, how: 'Private slips, 60 seconds of talk, secret choice.' },
  { n: 6, year: '1932', title: 'Bad Loans',          event: 'More borrowers are falling behind.',                     talk: 60, mode: 'secret', rumors: 0, how: '60 seconds of talk, secret choice.' },
  { n: 7, year: '1933', title: 'Panic Spreads',      event: 'Other banks are in trouble.',                            talk: 90, mode: 'called', rumors: 0, how: '90 seconds of talk, then called in random order.' },
  { n: 8, year: '1933', title: 'The Final Decision', event: 'Depositors are lining up.',                              talk: 0,  mode: 'secret', rumors: 0, how: 'No talking. Secret choice, reveal together.' },
];

export const RUMOR_TEXT = {
  2: 'I heard several people plan to take their money out.',
  5: 'I heard borrowers are missing payments and people plan to pull out.',
};

export const START_ACCOUNT = 100;
export const CHOICES = ['STAY', 'WITHDRAW', 'RUSH'];

// ---- money card ----
export const interestFor = (account) => Math.floor(Math.max(0, account) / 20);          // $1 per full $20
export const rushPays    = (account) => Math.floor((Math.max(0, account) * 7) / 10);    // 70 cents per dollar, integer math
export const afterCrash  = (account) => Math.floor(Math.max(0, account) / 20) * 10;     // halve, round down to $10
export const withdrawPays = (account) => Math.min(20, Math.max(0, account));            // $20, or what is left

// ---- class-size scaling ----
// 13 players: 11,10,...,4 withdrawals fit -> $220..$80. Other sizes scale the same shape.
export function crashNumbersFor(n) {
  n = Math.max(1, n | 0);
  const first = Math.max(1, Math.round((n * 11) / 13));
  const last = Math.max(1, Math.round((n * 4) / 13));
  const out = [];
  for (let i = 0; i < 8; i++) {
    const fits = Math.round(first + ((last - first) * i) / 7);
    out.push(Math.max(20, fits * 20));
  }
  return out;
}

// One bill card per player spread over rounds 2-7. Extras go to the latest rounds first.
export function billPlan(n) {
  const rounds = [2, 3, 4, 5, 6, 7];
  const counts = Object.fromEntries(rounds.map((r) => [r, Math.floor(n / 6)]));
  let extra = n % 6;
  for (let i = rounds.length - 1; extra > 0; i--, extra--) counts[rounds[i]]++;
  const deck = [];
  for (const r of rounds) for (let k = 0; k < counts[r]; k++) deck.push(r);
  return deck;
}

export function rumorCountFor(round, n) {
  const base = ROUNDS[round - 1]?.rumors || 0;
  if (!base) return 0;
  return Math.max(1, Math.round((n * base) / 13));
}

// ---- randomness ----
export function randInt(max) {
  if (globalThis.crypto?.getRandomValues) {
    const a = new Uint32Array(1);
    globalThis.crypto.getRandomValues(a);
    return a[0] % max;
  }
  return Math.floor(Math.random() * max);
}
export function shuffle(list, rand = randInt) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function dealBills(pids, rand = randInt) {
  const deck = shuffle(billPlan(pids.length), rand);
  const out = {};
  pids.forEach((pid, i) => (out[pid] = deck[i]));
  return out;
}

// ---- player helpers ----
export const isActive = (p) => !!p && !p.removed && !p.out && (p.account || 0) > 0;
export const scoreOf = (p) => (p.pocket || 0) + (p.account || 0);

export function defaultChoice(p, round) {
  return p.bill === round ? 'WITHDRAW' : 'STAY';
}

// What actually counts for this player this round.
export function effectiveChoice(p, round, raw) {
  if (!isActive(p)) return null;
  let c = CHOICES.includes(raw) ? raw : defaultChoice(p, round);
  if (c === 'STAY' && p.bill === round) c = 'WITHDRAW';
  return c;
}

/**
 * Resolve one round.
 * players: { pid: {account, pocket, bill, out, removed} }
 * choices: { pid: 'STAY'|'WITHDRAW'|'RUSH' } (missing -> default)
 * order:   for called rounds, the calling order (array of pids). Omit for secret rounds.
 * Returns everything needed to animate and apply the round.
 */
export function resolveRound({ players, round, crash, choices = {}, order = null, rand = randInt }) {
  const pids = Object.keys(players).filter((pid) => !players[pid].removed);
  const final = {};
  for (const pid of pids) {
    const c = effectiveChoice(players[pid], round, choices[pid]);
    if (c) final[pid] = c;
  }

  let lineOrder;
  if (order && order.length) {
    lineOrder = order.filter((pid) => final[pid] === 'WITHDRAW' || final[pid] === 'RUSH');
  } else {
    const rush = shuffle(pids.filter((pid) => final[pid] === 'RUSH'), rand);
    const wd = shuffle(pids.filter((pid) => final[pid] === 'WITHDRAW'), rand);
    lineOrder = rush.concat(wd);
  }

  const after = {};
  for (const pid of pids) after[pid] = { ...players[pid] };

  let total = 0;
  let crashed = false;
  let crashIndex = -1;
  const line = [];
  lineOrder.forEach((pid, i) => {
    const p = players[pid];
    const choice = final[pid];
    const amount = choice === 'RUSH' ? rushPays(p.account) : withdrawPays(p.account);
    if (!crashed && total + amount > crash) {
      crashed = true;
      crashIndex = i;
    }
    if (crashed) {
      line.push({ pid, choice, amount, paid: false, totalAfter: total });
      return;
    }
    total += amount;
    const a = after[pid];
    a.pocket = (a.pocket || 0) + amount;
    if (choice === 'RUSH') {
      a.account = 0;
      a.out = true;
    } else {
      a.account = (a.account || 0) - amount;
    }
    line.push({ pid, choice, amount, paid: true, totalAfter: total });
  });

  const interest = {};
  if (crashed) {
    for (const pid of pids) after[pid].account = afterCrash(after[pid].account || 0);
  } else {
    for (const pid of pids) {
      if (final[pid] === 'STAY') {
        const amt = interestFor(players[pid].account);
        if (amt > 0) {
          interest[pid] = amt;
          after[pid].pocket = (after[pid].pocket || 0) + amt;
        }
      }
    }
  }

  const byPlayer = {};
  for (const pid of pids) {
    const entry = line.find((l) => l.pid === pid);
    byPlayer[pid] = {
      choice: final[pid] || null,
      paid: entry ? entry.paid : null,
      payout: entry && entry.paid ? entry.amount : 0,
      interest: interest[pid] || 0,
      account: after[pid].account || 0,
      pocket: after[pid].pocket || 0,
    };
  }

  return { round, crash, line, total, crashed, crashIndex, interest, final, after, byPlayer };
}

// Simple test-player behaviour, a bit jumpier after crashes.
export function botChoice(p, round, crashesSoFar = 0, rand = randInt) {
  if (!isActive(p)) return null;
  const r = rand(100);
  if (p.bill === round) return r < 12 ? 'RUSH' : 'WITHDRAW';
  const jump = Math.min(30, crashesSoFar * 8 + round * 2);
  if (r < 4 + jump / 3) return 'RUSH';
  if (r < 14 + jump) return 'WITHDRAW';
  return 'STAY';
}

export const money = (n) => '$' + (Number(n) || 0).toLocaleString('en-US');
