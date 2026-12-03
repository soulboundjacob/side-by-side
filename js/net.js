// Live sync over Firebase Realtime Database.
//
// rooms/{CODE}
//   meta     { created, v }
//   players  { ivy|aj: { cid, online, seen } }    who holds each seat; presence via onDisconnect
//   game     { round, phase, at, epoch, ready{ivy,aj}, hints{1..5}, t{1..4}, answers }
//   r1..r4   per-round progress (each round file documents its own shape)
//   live     { ivy|aj: {...} }   high-rate streams (~20 Hz), one node per phone
//   ev       { ivy|aj: { n, ... } }   one-off events (a toss, a handoff); n counts up
//
// Each phone writes only its own seat, its own live/ev node and the round
// progress it is responsible for. Phase changes go through transactions so
// both phones can try at once and exactly one wins.
import { FIREBASE, SDK, CODE_LETTERS, CODE_RE, LIVE_HZ, OTHER } from './config.js?v=2612022130';

const { initializeApp } = await import(`${SDK}/firebase-app.js`);
const RTDB = await import(`${SDK}/firebase-database.js`);
const { getDatabase, ref, get, set, update, remove, onValue, onDisconnect, runTransaction, serverTimestamp, push } = RTDB;

const app = initializeApp(FIREBASE);
const db = getDatabase(app);

const store = (() => {
  // ?dev=1 keeps identity per tab so two tabs on one computer act as two phones.
  const qs = new URLSearchParams(location.search), dev = qs.has('dev');
  const pre = qs.has('bot') ? 'sbs.bot.' : 'sbs.';     // the practice partner keeps its own identity
  const s = dev ? sessionStorage : localStorage;
  return {
    get(k) { try { return s.getItem(pre + k); } catch { return null; } },
    set(k, v) { try { v == null ? s.removeItem(pre + k) : s.setItem(pre + k, v); } catch { /* private mode */ } },
  };
})();

function newId() {
  const a = new Uint8Array(9); crypto.getRandomValues(a);
  return Array.from(a, b => b.toString(36).padStart(2, '0')).join('').slice(0, 16);
}

const listeners = new Set();
function emit(type, data) { for (const fn of listeners) fn(type, data); }

export const net = {
  cid: store.get('cid') || (() => { const id = newId(); store.set('cid', id); return id; })(),
  code: null,
  role: null,
  offset: 0,            // server clock minus local clock, ms
  connected: false,
  room: { players: {}, game: null },
  _unsubs: [],
  _presenceOff: null,
  _liveTimer: null,
  _liveQueued: null,
  _liveLast: 0,
  _evN: 0,

  on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  now() { return Date.now() + this.offset; },
  saved() { return { code: store.get('room'), role: store.get('role') }; },
  // A tester's note (write-only in the rules; nobody can read them back from the site).
  feedback(obj) { return push(ref(db, 'feedback'), obj); },
  pref(k, v) { if (v === undefined) return store.get('pref.' + k); store.set('pref.' + k, v); return v; },
  forget() { store.set('room', null); store.set('role', null); },
  path(p = '') { return `rooms/${this.code}${p ? '/' + p : ''}`; },
  ref(p) { return ref(db, this.path(p)); },

  // ---------------------------------------------------------------- rooms
  async createRoom() {
    for (let i = 0; i < 12; i++) {
      let code = '';
      const a = new Uint8Array(4); crypto.getRandomValues(a);
      for (const b of a) code += CODE_LETTERS[b % CODE_LETTERS.length];
      const meta = ref(db, `rooms/${code}/meta`);
      const res = await runTransaction(meta, cur => (cur ? undefined : { created: this.now(), v: 1 }), { applyLocally: false });
      if (res.committed) {
        await set(ref(db, `rooms/${code}/game`), freshGame(1));
        return code;
      }
    }
    throw new Error('Could not make a room. Check the connection and try again.');
  },

  async roomExists(code) {
    if (!CODE_RE.test(code)) return false;
    const snap = await get(ref(db, `rooms/${code}/meta`));
    return snap.exists();
  },

  // Start listening to a room (before a seat is picked, so taken seats grey out).
  watchRoom(code) {
    this.stopRoom();
    this.code = code;
    store.set('room', code);
    this._unsubs.push(onValue(ref(db, `rooms/${code}/players`), s => {
      this.room.players = s.val() || {};
      emit('players', this.room.players);
      const mine = this.role && this.room.players[this.role];
      if (this.role && mine && mine.cid !== this.cid) {
        // Another phone took this seat.
        const lost = this.role;
        this._dropSeat();
        emit('seat-lost', lost);
      }
    }));
    this._unsubs.push(onValue(ref(db, `rooms/${code}/game`), s => {
      this.room.game = s.val();
      emit('game', this.room.game);
    }));
  },

  stopRoom() {
    for (const u of this._unsubs) u();
    this._unsubs = [];
    this._dropSeat();
    this.code = null;
    this.room = { players: {}, game: null };
  },

  // ---------------------------------------------------------------- seats
  seatState(role) {
    const p = this.room.players[role];
    if (!p) return 'free';
    if (p.cid === this.cid) return 'mine';
    return p.online ? 'taken' : 'away';
  },

  async claim(role, { force = false } = {}) {
    const r = ref(db, `rooms/${this.code}/players/${role}`);
    const cid = this.cid;
    const res = await runTransaction(r, cur => {
      if (cur && cur.cid !== cid && cur.online && !force) return undefined;
      return { cid, online: true, seen: Date.now() + net.offset };
    }, { applyLocally: false });
    if (!res.committed) return false;
    this.role = role;
    store.set('role', role);
    this._presence();
    // Free the other seat if this phone held it before.
    const other = OTHER[role];
    const p = this.room.players[other];
    if (p && p.cid === cid) await remove(ref(db, `rooms/${this.code}/players/${other}`));
    emit('seat', role);
    return true;
  },

  _presence() {
    if (this._presenceOff) this._presenceOff();
    const role = this.role, code = this.code, cid = this.cid;
    const seat = ref(db, `rooms/${code}/players/${role}`);
    this._presenceOff = onValue(ref(db, '.info/connected'), async s => {
      if (s.val() !== true) return;
      await onDisconnect(ref(db, `rooms/${code}/players/${role}/online`)).set(false);
      await onDisconnect(ref(db, `rooms/${code}/players/${role}/seen`)).set(serverTimestamp());
      await onDisconnect(ref(db, `rooms/${code}/live/${role}`)).remove();
      // Re-assert the seat only if it is still ours (another phone may have taken it).
      await runTransaction(seat, cur => {
        if (cur && cur.cid !== cid) return undefined;
        return { cid, online: true, seen: Date.now() + net.offset };
      }, { applyLocally: false });
    });
  },

  _dropSeat() {
    if (this._presenceOff) { this._presenceOff(); this._presenceOff = null; }
    if (this.role && this.code) {
      onDisconnect(ref(db, `rooms/${this.code}/players/${this.role}/online`)).cancel().catch(() => {});
    }
    this.role = null;
    store.set('role', null);
  },

  async leaveSeat() {
    if (!this.role || !this.code) return;
    const role = this.role, code = this.code;
    this._dropSeat();
    await update(ref(db, `rooms/${code}/players/${role}`), { online: false, seen: serverTimestamp() }).catch(() => {});
  },

  otherOnline() {
    const p = this.room.players[OTHER[this.role]];
    return !!(p && p.online);
  },

  // ---------------------------------------------------------------- game state
  async gameTx(fn) {
    return runTransaction(this.ref('game'), cur => {
      if (cur === null) return null;    // nothing cached yet; Firebase retries with the real value
      const next = fn(structuredClone(cur));
      return next === undefined ? undefined : next;
    });
  },

  setReady(v = true) {
    if (!this.role) return;
    return set(this.ref(`game/ready/${this.role}`), v);
  },

  write(p, v) { return set(this.ref(p), v); },
  patch(p, obj) { return update(this.ref(p), obj); },
  tx(p, fn) { return runTransaction(this.ref(p), fn); },
  watch(p, cb) {
    const off = onValue(this.ref(p), s => cb(s.val()));
    return off;
  },
  async read(p) { return (await get(this.ref(p))).val(); },

  // Wipe progress and send both phones to the start of a round.
  async goToRound(round, { keepHints = false } = {}) {
    clearTimeout(this._liveTimer); this._liveTimer = null; this._liveQueued = null;
    const g = this.room.game || {};
    const patch = {
      game: { ...freshGame(round), epoch: (g.epoch || 0) + 1, hints: keepHints ? (g.hints || null) : null, answers: g.answers || false },
      live: null, ev: null,
    };
    for (let r = 1; r <= 4; r++) if (r >= round || round <= 1) patch['r' + r] = null;
    await update(this.ref(), patch);
  },

  // ---------------------------------------------------------------- live streams
  // Latest-wins, rate-limited to LIVE_HZ. The other phone reads it with onLive.
  live(data) {
    if (!this.role) return;
    this._liveQueued = data;
    const gap = 1000 / LIVE_HZ, since = performance.now() - this._liveLast;
    if (since >= gap) this._flushLive();
    else if (!this._liveTimer) this._liveTimer = setTimeout(() => this._flushLive(), gap - since);
  },
  _flushLive() {
    this._liveTimer = null;
    if (!this._liveQueued || !this.code || !this.role) return;
    const d = { ...this._liveQueued, t: Math.round(this.now()) };
    this._liveQueued = null;
    this._liveLast = performance.now();
    set(this.ref(`live/${this.role}`), d).catch(() => {});
  },
  onLive(role, cb) { return this.watch(`live/${role}`, v => v && cb(v)); },

  // One-off events. Each carries a counter so the reader can tell new from old.
  send(type, data = {}) {
    if (!this.role) return;
    this._evN = (this._evN + 1) % 1e6;
    return set(this.ref(`ev/${this.role}`), { k: type, n: this._evN, t: Math.round(this.now()), ...data });
  },
  onEvent(role, cb) {
    let last = null, first = true;
    return this.watch(`ev/${role}`, v => {
      if (!v) return;
      const key = v.n + ':' + v.t;
      if (first) { first = false; last = key; if (this.now() - v.t > 1500) return; }
      else if (key === last) return;
      last = key;
      cb(v);
    });
  },
};

export function freshGame(round) {
  return { round, phase: 'intro', at: 0, epoch: 0, ready: { ivy: false, aj: false } };
}

// Server clock offset and connection state.
onValue(ref(db, '.info/serverTimeOffset'), s => { net.offset = s.val() || 0; });
onValue(ref(db, '.info/connected'), s => {
  net.connected = s.val() === true;
  emit('connected', net.connected);
});
