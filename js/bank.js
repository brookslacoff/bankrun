// HOSTS ONLY: how much cash the bank starts with. Only the host desk loads this file.
// The hosts choose it before Round 1, either as a percent of the class's deposits or as an exact amount.
// Once Round 1 starts it is fixed.
const START = 100;
export const DEFAULT_PERCENT = 75;

// setting: { mode: 'percent', percent: 75 } or { mode: 'amount', amount: 600 }. Missing = 75%.
export function bankStartFor(n, setting = {}) {
  n = Math.max(0, n | 0);
  if (setting.mode === 'amount' && setting.amount !== '' && Number.isFinite(+setting.amount)) {
    return Math.max(0, Math.round(+setting.amount));
  }
  const pct = Number.isFinite(+setting.percent) && setting.percent !== '' && setting.percent != null ? Math.max(0, +setting.percent) : DEFAULT_PERCENT;
  return Math.floor(Math.round(n * START * pct) / 100);
}

// Plain-words description for the desk, e.g. "13 players × $100 × 75%" or "set by the hosts".
export function bankRuleText(n, setting = {}) {
  if (setting.mode === 'amount') return 'Exact amount';
  const pct = Number.isFinite(+setting.percent) && setting.percent !== '' && setting.percent != null ? +setting.percent : DEFAULT_PERCENT;
  return `${n} players × $100 × ${pct}%`;
}
