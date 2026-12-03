// A practice partner: it plays the other seat so one person can try the game
// alone. It runs the real game code for that seat (in a hidden frame of the same
// page) and gives it the same on-screen-control inputs a person would: drag the
// beam, drag gear, turn the wheel, press the pedals, tilt the board, toss, catch.
import { OTHER } from './config.js?v=2612022028';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const wrap = a => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };

// Round 1: who each piece of gear belongs to, and where to carry it.
const OWNER = ['aj', 'ivy', 'aj', 'ivy', 'aj', 'ivy'];
const DROP = { ivy: [112, 493], aj: [252, 493] };

// Round 2: up-and-down passes that cover every letter.
const PASSES = [];
[52, 124, 196, 268, 72, 144, 216, 288, 92, 164, 236, 308].forEach((x, i) => {
  const deep = x > 110 && x < 250;
  const [a, b] = i % 2 ? [deep ? 500 : 330, 150] : [150, deep ? 500 : 330];
  PASSES.push([x, a], [x, b]);
});

// Round 3: the way through the board, in order.
const ROUTE = [
  [84, 168], [166, 176], [232, 180], [300, 180], [300, 64], [340, 66], [384, 66], [404, 70],
  [468, 150], [468, 168], [500, 42], [590, 42], [676, 120], [676, 160], [672, 258], [672, 404],
  [560, 404], [430, 398], [400, 322], [340, 320], [318, 320], [262, 396], [176, 404], [80, 330],
  [58, 266], [48, 400], [48, 476], [60, 548], [130, 552], [214, 600], [214, 500], [300, 490],
  [312, 590], [380, 590], [404, 592], [498, 480], [580, 500], [600, 560], [640, 572], [664, 584],
];

export const bot = {
  t: 0, mem: {}, eager: false, readyT: 0,

  tick(dt, S, net) {
    this.t += dt;
    const g = net.room.game, me = net.role;
    if (!g || !me) return;
    if (g.phase === 'intro' || g.phase === 'clue') {
      // On the cards it waits for the person, then says ready too.
      const mine = g.ready && g.ready[me], theirs = g.ready && g.ready[OTHER[me]];
      if (!mine && (theirs || this.eager) && this.t - this.readyT > 1.2) { this.readyT = this.t; net.setReady(true); }
      this.mem = {};
      return;
    }
    const r = S.round;
    if (!r || !r.running) return;
    const play = this['r' + g.round];
    if (play) play.call(this, dt, r, me);
  },

  r1(dt, r, me) {
    const m = this.mem;
    if (r.st.won) return;
    if (me === 'ivy') {
      // the flashlight: wind it when it dies, follow AJ's hand, else point at what's left
      if (r.st.power === 0) {
        m.dead = (m.dead || 0) + dt; m.crank = (m.crank || 0) + dt;
        if (m.dead > 0.9 && m.crank > 0.22) { m.crank = 0; r.crank(0.13); }
        return;
      }
      m.dead = 0;
      const h = r.handTrack.last(), fresh = h && r.ctx.now() - h.t < 600;
      let tx, ty;
      if (fresh && (h.d || h.i >= 0) && h.x > -50) { tx = h.x; ty = h.y; }
      else {
        const left = [0, 1, 2, 3, 4, 5].filter(i => { const w = r.item(i); return w !== 'ivy' && w !== 'aj'; });
        if (!left.length) return;
        const p = r.posOf(left[Math.floor(this.t / 3.5) % left.length]);
        tx = p.x; ty = p.y;
      }
      const b = r.touchBeam || (r.touchBeam = { x: 180, y: 300 }), k = Math.min(1, dt * 7);
      b.x += (tx - b.x) * k; b.y += (ty - b.y) * k;
      return;
    }
    // AJ: pick up whatever the beam rests on and carry it to its owner
    if (!r.carry) {
      m.wait = (m.wait || 0) + dt;
      if (m.wait < 0.6) return;
      for (let i = 0; i < 6; i++) {
        const w = r.item(i);
        if (w === 'ivy' || w === 'aj') continue;
        const p = r.posOf(i);
        if (!r.lit(p.x, p.y, 0)) continue;
        r.down({ x: p.x, y: p.y });
        if (r.carry) { m.f = { x: p.x, y: p.y }; m.wait = 0; }
        break;
      }
      return;
    }
    const to = DROP[OWNER[r.carry.i]], f = m.f || (m.f = { x: r.carry.x, y: r.carry.y + 30 });
    const dx = to[0] - f.x, dy = to[1] + 30 - f.y, d = Math.hypot(dx, dy);
    if (d < 6) { r.up({ x: f.x, y: f.y }); m.wait = 0; m.f = null; return; }
    const step = Math.min(d, 80 * dt);
    f.x += dx / d * step; f.y += dy / d * step;
    r.move({ x: f.x, y: f.y });
  },

  r2(dt, r, me) {
    const m = this.mem;
    if (r.st.won) return;
    if (me === 'aj') {
      // the wheel: follow the passes at whatever speed the pedals give
      const c = r.m;
      m.wi = m.wi || 0;
      let [tx, ty] = PASSES[m.wi % PASSES.length];
      // reach distance grows with speed, so a fast machine doesn't circle a point forever
      const d = Math.hypot(tx - c.x, ty - c.y), reach = 26 + Math.hypot(c.vx, c.vy) * 0.4;
      m.orbit = d < 90 ? (m.orbit || 0) + dt : 0;
      if (d < reach || m.orbit > 4) { m.wi++; m.orbit = 0; [tx, ty] = PASSES[m.wi % PASSES.length]; }
      r.touchWheel = { s: clamp(wrap(Math.atan2(tx - c.x, -(ty - c.y)) - c.h) * 1.6, -1, 1) };
      return;
    }
    // the pedals: go, and brake in time for the boards
    const s = r.track.last();
    if (!s) return;
    const sx = Math.sin(s.h), sy = -Math.cos(s.h);
    let free = 0;
    for (; free < 260; free += 10) {
      const x = s.x + sx * free, y = s.y + sy * free;
      if (x < 50 || x > 310 || y < 92 || y > 588) break;
    }
    const need = s.v * s.v / 540 + 36, crawl = s.v < 14;
    // ease off in a hard turn, like a careful driver
    const turn = m.h == null ? 0 : Math.abs(s.h - m.h) / Math.max(dt, 0.001);
    m.h = s.h; m.turn = (m.turn || 0) * 0.9 + turn * 0.1;
    const top = m.turn > 0.8 ? 55 : 92;
    r.pedals.g = crawl || (free > need + 30 && s.v < top) ? 1 : 0;
    r.pedals.b = !crawl && free < need ? 1 : 0;
  },

  r3(dt, r, me) {
    const m = this.mem;
    if (!r.mine || r.st.won || r.respawn > 0) { r.touchTilt = { x: 0, y: 0 }; m.had = false; return; }
    const b = r.ball;
    const nearest = () => {
      let best = 0, bd = 1e9;
      ROUTE.forEach(([x, y], i) => { const d = Math.hypot(x - b.x, y - b.y); if (d < bd) { bd = d; best = i; } });
      return Math.min(ROUTE.length - 1, bd < 26 ? best + 1 : best);
    };
    if (!m.had || m.wi == null) { m.wi = nearest(); m.stuck = 0; }
    m.had = true;
    let [tx, ty] = ROUTE[m.wi];
    if (Math.hypot(tx - b.x, ty - b.y) < 24 && m.wi < ROUTE.length - 1) { m.wi++; m.stuck = 0; [tx, ty] = ROUTE[m.wi]; }
    m.stuck = (m.stuck || 0) + dt;
    if (m.stuck > 6) { m.wi = nearest(); m.stuck = 0; }
    const dx = tx - b.x, dy = ty - b.y, d = Math.hypot(dx, dy) || 1, sp = d > 70 ? 150 : 80;
    r.touchTilt = {
      x: clamp((dx / d * sp - b.vx) * 0.004, -0.45, 0.45),
      y: clamp((dy / d * sp - b.vy) * 0.004, -0.45, 0.45),
    };
  },

  r4(dt, r, me) {
    const m = this.mem;
    if (r.st.won) return;
    if (r.cooking()) {
      if (r.st.fire) { r.lidDown = true; m.lid = true; return; }
      if (m.lid) { r.lidDown = false; m.lid = false; }
      if (r.ready()) {
        m.w = (m.w || 0) + dt;
        if (m.w > 1.2) { m.w = 0; r.flick(0.3 + Math.random() * 0.5, true); }
      } else m.w = 0;
      return;
    }
    const f = r.flight;
    if (f && f.from !== me && r.ctx.now() < f.t0 + 1900) {
      if (m.err == null) m.err = (Math.random() - 0.5) * 30;
      r.touchPan = clamp(f.x1 - r.ox + m.err, 50, 310);
    } else { m.err = null; r.touchPan = 180; }
  },
};
