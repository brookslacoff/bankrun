// Small DOM and formatting helpers shared by every screen.
import { ROUNDS, money } from './engine.js';
export { money };

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// h('div.class#id', {attrs}, ...children)
export function h(spec, attrs, ...kids) {
  if (attrs == null || typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs)) {
    if (attrs != null) kids.unshift(attrs);
    attrs = {};
  }
  const [, tag = 'div', rest = ''] = spec.match(/^([a-z0-9]*)(.*)$/i);
  const node = document.createElement(tag || 'div');
  for (const part of rest.match(/[.#][^.#]+/g) || []) {
    if (part[0] === '.') node.classList.add(part.slice(1));
    else node.id = part.slice(1);
  }
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') node.className += ' ' + v;
    else if (k === 'html') node.innerHTML = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    node.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return node;
}

export function mount(root, ...kids) {
  root.replaceChildren(...kids.flat(Infinity).filter((k) => k != null && k !== false));
}

export const param = (k) => new URLSearchParams(location.search).get(k);
export const roundInfo = (n) => ROUNDS[(n || 1) - 1];
export const rk = (n) => 'r' + n;

export function clock(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

export function timeLeft(timer, now) {
  if (!timer) return null;
  if (timer.pausedLeft != null) return timer.pausedLeft;
  return Math.max(0, timer.endsAt - now);
}

export function toast(msg, kind = '') {
  let box = $('#toasts');
  if (!box) { box = h('div#toasts'); document.body.append(box); }
  const t = h('div.toast' + (kind ? '.' + kind : ''), msg);
  box.append(t);
  setTimeout(() => t.classList.add('gone'), 3200);
  setTimeout(() => t.remove(), 3800);
}

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
export function newCode() {
  let s = '';
  for (let i = 0; i < 4; i++) s += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  return s;
}
export const cleanCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
export const cleanName = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 18);

export function demoBanner(backend) {
  if (backend.mode !== 'local') return null;
  return h('div.demo-banner', 'Demo mode: this only works between tabs in this one browser. Add your Firebase settings to play on separate Chromebooks.');
}

export const playersList = (game) =>
  Object.entries(game?.players || {})
    .filter(([, p]) => !p.removed)
    .map(([pid, p]) => ({ pid, ...p }))
    .sort((a, b) => (a.joinedAt || 0) - (b.joinedAt || 0) || a.pid.localeCompare(b.pid));

export function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

// Startup: connect, or explain in plain words why the game can't load.
export async function connectOrExplain(connect, app) {
  try {
    return await connect();
  } catch (err) {
    const why = {
      BLOCKED_SDK: ['The game’s code could not load.', 'The school network may be blocking Google’s Firebase servers. Ask IT to allow www.gstatic.com, *.firebaseio.com, identitytoolkit.googleapis.com and securetoken.googleapis.com.'],
      BLOCKED_AUTH: ['Could not sign in to the game server.', 'The school network may be blocking identitytoolkit.googleapis.com or securetoken.googleapis.com. Ask IT to allow them.'],
      NO_ANON: ['Anonymous sign-in is turned off.', 'In the Firebase console: Authentication, then Sign-in method, then turn on Anonymous.'],
    }[err.message] || ['Could not reach the bank.', 'Check the internet connection and reload the page.'];
    mount(app, h('main.play', h('div.panel.center',
      h('h2', why[0]), h('p', why[1]),
      h('button.btn.primary', { onclick: () => location.reload() }, 'Try again'))));
    throw err;
  }
}

// Spreadsheet-safe cell: stops names like "=HYPERLINK(...)" from running as formulas.
export function safeCell(v) {
  const s = String(v ?? '');
  return /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? "'" + s : s;
}
