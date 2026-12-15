// Round-by-round detail for the checker spreadsheet (BankRun_Checker.xlsx). Pure: no DOM, no network.
// One row per player per finished round, in seat order. Column order is fixed: the checker workbook depends on it.

export const DETAIL_HEAD = [
  'Round', 'Bank cash at start', 'Player', 'Name', 'Account before', 'Pocket before',
  'Choice', 'Amount asked', 'Paid?', 'Hold pay', 'Account after', 'Pocket after',
];

// players: list of {pid, name} in seat order. results: {rN: round record}.
export function detailRows(players, results) {
  const rows = [DETAIL_HEAD];
  const seat = Object.fromEntries(players.map((p, i) => [p.pid, i + 1]));
  for (let r = 1; r <= 10; r++) {
    const res = results?.['r' + r];
    if (!res) continue;
    for (const p of players) {
      const before = res.before?.[p.pid];
      const b = res.byPlayer?.[p.pid];
      if (!before || !b) continue; // removed before this round
      const asked = b.choice === 'WITHDRAW' || b.choice === 'RUSH';
      rows.push([
        r, res.cash, seat[p.pid], p.name, before.account || 0, before.pocket || 0,
        b.choice || '', asked ? b.ask : '',
        b.paid === true ? 'YES' : b.paid === false ? 'NO' : '', b.hold || 0,
        b.account || 0, b.pocket || 0,
      ]);
    }
  }
  return rows;
}
