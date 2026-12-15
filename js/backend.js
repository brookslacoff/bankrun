// One small interface over either Firebase Realtime Database or a local
// demo store (localStorage, shared between tabs of one browser).
import config from './firebase-config.js?v=20261214222325';

const FB = 'https://www.gstatic.com/firebasejs/10.12.2/';

export function wantsDemo() {
  const q = new URLSearchParams(location.search);
  if (q.get('demo') === '1') return true;
  return !(config.apiKey && config.databaseURL);
}

let cached = null;
export function connect() {
  if (!cached) cached = wantsDemo() ? connectLocal() : connectFirebase();
  return cached;
}

// ---------------- Firebase ----------------
function withTimeout(promise, ms, msg) {
  return Promise.race([promise, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);
}

async function connectFirebase() {
  let mods;
  try {
    mods = await withTimeout(Promise.all([
      import(FB + 'firebase-app.js'),
      import(FB + 'firebase-auth.js'),
      import(FB + 'firebase-database.js'),
    ]), 15000, 'timeout');
  } catch {
    throw new Error('BLOCKED_SDK');
  }
  const [{ initializeApp }, auth, db] = mods;
  const app = initializeApp(config);
  const a = auth.getAuth(app);
  // One identity per browser tab (kept across reloads), so a shared Chromebook or
  // several practice tabs each count as their own player.
  await auth.setPersistence(a, auth.browserSessionPersistence);
  await a.authStateReady();
  let user = a.currentUser;
  if (!user) {
    try {
      user = (await withTimeout(auth.signInAnonymously(a), 15000, 'timeout')).user;
    } catch (err) {
      if (String(err.code || '').includes('operation-not-allowed') || String(err.code || '').includes('admin-restricted')) throw new Error('NO_ANON');
      throw new Error('BLOCKED_AUTH');
    }
  }
  const d = db.getDatabase(app);
  let offset = 0;
  db.onValue(db.ref(d, '.info/serverTimeOffset'), (s) => (offset = s.val() || 0));
  const r = (p) => db.ref(d, p);

  return {
    mode: 'firebase',
    uid: user.uid,
    async get(p) { return (await db.get(r(p))).val(); },
    set: (p, v) => db.set(r(p), v),
    update: (p, obj) => db.update(r(p), obj),
    remove: (p) => db.remove(r(p)),
    on(p, cb, onErr) {
      return db.onValue(r(p), (s) => cb(s.val()), (e) => { console.error(p, e); if (onErr) onErr(e); });
    },
    now: () => Date.now() + offset,
    // Marks this tab as online at path p until it disconnects. Returns a function that stops it.
    presence(p) {
      const stop = db.onValue(r('.info/connected'), (s) => {
        if (s.val() === true) {
          db.onDisconnect(r(p)).remove();
          db.set(r(p), true).catch(() => {});
        }
      });
      return () => {
        stop();
        db.onDisconnect(r(p)).cancel().catch(() => {});
        db.remove(r(p)).catch(() => {});
      };
    },
  };
}

// ---------------- Local demo ----------------
// Every leaf value is its own localStorage key ("bankrun.db:games/ABCD/game/round"),
// so two tabs writing different things at the same moment never overwrite each other.
const PREFIX = 'bankrun.db:';
const split = (p) => String(p).split('/').filter(Boolean);
const join = (...parts) => parts.flatMap(split).join('/');

function allKeys() {
  const out = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith(PREFIX)) out.push(k.slice(PREFIX.length));
  }
  return out;
}
// Firebase turns objects with keys 0..n-1 into arrays.
function arrayify(v) {
  if (!v || typeof v !== 'object') return v;
  for (const k of Object.keys(v)) v[k] = arrayify(v[k]);
  const keys = Object.keys(v);
  if (keys.length && keys.every((k) => /^\d+$/.test(k))) {
    const max = Math.max(...keys.map(Number));
    if (max === keys.length - 1) return keys.map(Number).sort((a, b) => a - b).map((i) => v[i]);
  }
  return v;
}
function readPath(p) {
  const base = join(p);
  let tree;
  for (const k of allKeys()) {
    if (base && k !== base && !k.startsWith(base + '/')) continue;
    const val = JSON.parse(localStorage.getItem(PREFIX + k));
    const rel = base ? split(k).slice(split(base).length) : split(k);
    if (!rel.length) return val;
    if (tree === undefined) tree = {};
    let cur = tree;
    for (let i = 0; i < rel.length - 1; i++) {
      if (cur[rel[i]] == null || typeof cur[rel[i]] !== 'object') cur[rel[i]] = {};
      cur = cur[rel[i]];
    }
    cur[rel[rel.length - 1]] = val;
  }
  return tree === undefined ? null : arrayify(tree);
}
function writePath(p, v) {
  const base = join(p);
  for (const k of allKeys()) if (k === base || k.startsWith(base + '/')) localStorage.removeItem(PREFIX + k);
  const parts = split(base);
  for (let i = 1; i < parts.length; i++) localStorage.removeItem(PREFIX + parts.slice(0, i).join('/'));
  const put = (path, val) => {
    if (val == null) return;
    if (typeof val === 'object') {
      for (const [k, x] of Object.entries(val)) put(path + '/' + k, x);
      return;
    }
    localStorage.setItem(PREFIX + path, JSON.stringify(val));
  };
  put(base, v);
}

async function connectLocal() {
  // One identity per tab (window.name survives reloads but is not copied to new tabs),
  // so several tabs can act as several players.
  let uid = window.name.startsWith('bankrun-') ? window.name.slice(8) : '';
  if (!uid) {
    uid = 'u' + Math.random().toString(36).slice(2, 10);
    window.name = 'bankrun-' + uid;
  }
  const listeners = new Set();
  let queued = false;
  const notify = () => {
    queued = false;
    for (const l of listeners) {
      const v = readPath(l.path);
      const s = JSON.stringify(v);
      if (s !== l.last) { l.last = s; l.cb(v); }
    }
  };
  const soon = () => { if (!queued) { queued = true; queueMicrotask(notify); } };
  window.addEventListener('storage', (e) => { if (!e.key || e.key.startsWith(PREFIX)) soon(); });

  return {
    mode: 'local',
    uid,
    async get(p) { return readPath(p); },
    async set(p, v) { writePath(p, v); soon(); },
    async update(p, obj) {
      for (const [k, v] of Object.entries(obj)) writePath(join(p, k), v);
      soon();
    },
    async remove(p) { writePath(p, null); soon(); },
    on(p, cb) {
      const l = { path: p, cb, last: undefined };
      listeners.add(l);
      soon();
      return () => listeners.delete(l);
    },
    now: () => Date.now(),
    presence(p) {
      writePath(p, true);
      soon();
      const keep = setInterval(() => { if (readPath(p) !== true) { writePath(p, true); soon(); } }, 3000);
      const off = () => writePath(p, null);
      window.addEventListener('pagehide', off);
      return () => { clearInterval(keep); window.removeEventListener('pagehide', off); off(); soon(); };
    },
  };
}
