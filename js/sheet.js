// Round-by-round detail for the checker spreadsheet. Pure: no DOM, no network.
// One row per depositor per finished round. Column order is fixed: the checker workbook depends on it.

export const DETAIL_HEAD = [
  'Round', 'Crash number', 'Player', 'Name', 'Bill round', 'Line position',
  'Account before', 'Pocket before', 'Choice', 'Amount asked', 'Paid?', 'Interest',
  'Account after', 'Pocket after',
];

// players: list of {pid, name} in seat order. bills: {pid: round}. results: game.results.
// billsAt: {rN: {pid: round}}, the bill cards as they stood when each round was locked (kept host-only).
export function detailRows(players, bills, results, billsAt) {
  const rows = [DETAIL_HEAD];
  const seat = Object.fromEntries(players.map((p, i) => [p.pid, i + 1]));
  for (let r = 1; r <= 8; r++) {
    const res = results?.['r' + r];
    if (!res?.applied) continue;
    const line = res.line || [];
    for (const p of players) {
      const before = res.before?.[p.pid];
      const after = res.after?.[p.pid];
      if (!before || !after) continue; // joined after this round
      const i = line.findIndex((l) => l.pid === p.pid);
      const l = i >= 0 ? line[i] : null;
      rows.push([
        r, res.crash, seat[p.pid], p.name, (before.bill ?? billsAt?.['r' + r]?.[p.pid] ?? bills?.[p.pid]) || '', l ? i + 1 : '',
        before.account || 0, before.pocket || 0, res.final?.[p.pid] || '', l ? l.amount : '',
        l ? (l.paid ? 'YES' : 'NO') : '', res.interest?.[p.pid] || 0,
        after.account || 0, after.pocket || 0,
      ]);
    }
  }
  return rows;
}
