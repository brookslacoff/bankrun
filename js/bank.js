// HOSTS ONLY: how much cash the bank starts with. Only the host desk loads this file,
// so the rule never reaches a student's browser.
const START = 100;
const RESERVE = 0.75; // the share of the class's deposits the bank keeps as cash

// players x $100 x 75%
export const bankStartFor = (n) => Math.floor(Math.max(0, n | 0) * START * RESERVE);
