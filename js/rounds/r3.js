// Round 3, a wooden tilt maze of the park split across both phones: Ivy's
// phone is the west half, AJ's the east. One snowball. Each player tilts their
// own phone to roll it on their half; gaps in the shared edge pass it across.
//
// The phone whose half holds the ball runs its physics and streams it. When it
// rolls through a gap, that phone hands the full state to the other one
// (ev 'ball'), which takes over from there. If the catcher's phone is tilted
// back toward the gap, it simply rolls back and is handed back.
//
// r3 state: got { l0..l8 }, cp (last lamp), owner, won
// live/<owner> { x, y, vx, vy }    ev/<sender> { k: 'ball', x, y, vx, vy }
import { Round } from './base.js?v=2612031222';
import { gl } from '../gl.js?v=2612031222';
import { Track, clamp } from '../stage.js?v=2612031222';
import { RENDER_DELAY, asset } from '../config.js?v=2612031222';
import { PARK, half } from './park.js?v=2612031222';
import { Particles } from '../juice.js?v=2612031222';

const R = PARK.ball;
const STEP = 1 / 120;
const GAIN = 1150, DAMP = 1.15, VMAX = 520;

function homography(src, dst) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i], [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  for (let c = 0; c < 8; c++) {
    let p = c; for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]];
    for (let r = 0; r < 8; r++) if (r !== c) { const f = A[r][c] / A[c][c]; for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k]; b[r] -= f * b[c]; }
  }
  return b.map((v, i) => v / A[i][i]);
}
function applyH(h, x, y) {
  const w = h[6] * x + h[7] * y + 1;
  return [(h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w];
}

const U3 = 0.01;
let PROPS = null;

export class R3 extends Round {
  constructor(ctx) {
    super(ctx);
    this.st = { got: {}, cp: 0, owner: 'ivy', won: 0 };
    this.ball = { x: PARK.start.x, y: PARK.start.y, vx: 0, vy: 0, spin: 0 };
    this.mine = this.role === 'ivy';     // does this phone run the ball right now?
    this.track = new Track(RENDER_DELAY);
    this.acc = 0;
    this.respawn = 0;                    // seconds until the ball reappears after a splash
    this.sink = 0;
    this.touchTilt = null;
    this.knockT = 0;
    this.fxp = new Particles();
    this.puffAcc = 0;
    this.ox = this.role === 'ivy' ? 0 : 360;   // this phone's slice of the world
    this.solids = [...PARK.walls, ...PARK.blocks.map(b => [b.x0, b.y0, b.x1, b.y1]), ...PARK.pocket];
    this.listen(ctx.net.watch('r3', v => this.onState(v || {})));
    this.listen(ctx.net.onLive(ctx.other, v => this.onLive(v)));
    this.listen(ctx.net.onEvent(ctx.other, ev => this.onEvent(ev)));
    this.pointer({
      down: p => { if (!this.ctx.motionOK()) this.touchTilt = { x0: p.x, y0: p.y, x: 0, y: 0 }; },
      move: p => { if (this.touchTilt) { this.touchTilt.x = clamp((p.x - this.touchTilt.x0) / 140, -0.45, 0.45); this.touchTilt.y = clamp((p.y - this.touchTilt.y0) / 140, -0.45, 0.45); } },
      up: () => { this.touchTilt = null; },
    });
  }

  async load() {
    this.m3d = await fetch(asset('assets/art/maze3d.json')).then(r => (r.ok ? r.json() : null)).catch(() => null);
    if (await gl.init()) {
      try { this.setup3d(await gl.load('maze')); } catch (e) { console.warn('maze model', e); this.g3 = null; }
    }
    await Promise.all([
      this.ctx.art.load(['r3_ivy', 'r3_aj', 'r3_ball', 'r3_gate', 'r3_lamp', 'r3_lamp_on', 'tile_slot', 'tile_*']),
      this.ctx.fx.load(['roll_loop', 'knock1', 'knock2', 'knock3', 'knock4', 'splash', 'lamp', 'whoosh', 'hole', 'gate',
        'letter1', 'letter2', 'letter3', 'letter4', 'letter5', 'letter6', 'letter7', 'letter8', 'letter9']),
    ]);
  }

  gotAll() { return Object.keys(this.st.got).length >= PARK.letters.length; }

  checkGate() {
    if (this.gotAll() && !this.gateOpen) {
      this.gateOpen = performance.now() + 400;
      this.ctx.fx.play('gate', { at: 0.4 });
    }
  }

  onState(v) {
    const prev = this.st;
    this.st = { got: v.got || {}, cp: v.cp || 0, owner: v.owner || 'ivy', won: v.won || 0 };
    for (let i = 0; i < PARK.letters.length; i++) {
      if (this.st.got['l' + i] && !prev.got['l' + i]) {
        this.ctx.fx.play('letter' + Math.min(9, Object.keys(this.st.got).length)); this.ctx.fx.buzz(18);
        this.pop = { i, t: 0 };
        this.letterFx(i);
      }
    }
    if (this.seeded) for (let i = prev.cp + 1; i <= this.st.cp; i++) this.lampFx(i);
    this.checkGate();
    if (v.won && !prev.won) { this.wonLocal = performance.now(); this.ctx.fx.play('hole'); this.ctx.fx.buzz(50); this.winFx(); }
    // First load (or after a reload): the ball waits at the last lamp on its owner's half.
    if (!this.seeded) {
      this.seeded = true;
      const lamp = PARK.lamps[this.st.cp] || PARK.start;
      this.ball = { x: lamp.x, y: lamp.y, vx: 0, vy: 0, spin: 0 };
      this.mine = half(lamp.x) === this.role;
      if (this.mine && this.st.owner !== this.role) this.ctx.net.write('r3/owner', this.role);
    }
  }

  letterFx(i) {
    const l = PARK.letters[i];
    if (l && half(l.x) === this.role) this.fxp.emit({ x: l.x, y: l.y, n: 12, kind: 'spark', w: 6, h: 6 });
  }

  lampFx(i) {
    const l = PARK.lamps[i];
    if (l && half(l.x) === this.role) this.fxp.emit({ x: l.x, y: l.y, n: 1, kind: 'ring', w: 0, h: 0, size: 8, grow: 46, life: 0.8, color: '#F4C76B' });
  }

  winFx() {
    const h = PARK.hole;
    if (half(h.x) === this.role) this.fxp.emit({ x: h.x, y: h.y - 6, n: 36, kind: 'paper', w: 10, h: 4, angle: -Math.PI / 2, cone: 2.2 });
    this.fxp.emit({ x: this.ox + 180, y: 60, n: 18, kind: 'paper', w: 160, h: 8, drift: true });
  }

  onLive(v) {
    if (!this.mine && typeof v.vx === 'number') this.track.push({ t: v.t, x: v.x, y: v.y, vx: v.vx, vy: v.vy });
  }

  onEvent(ev) {
    if (ev.k !== 'ball') return;
    // The other phone handed the ball over (it rolled through a gap, or respawned here).
    const lag = clamp((this.ctx.now() - ev.t) / 1000, 0, 0.3);
    this.ball = { x: ev.x + ev.vx * lag, y: ev.y + ev.vy * lag, vx: ev.vx, vy: ev.vy, spin: this.ball.spin };
    this.mine = true;
    this.track.clear();
    if (ev.r) { this.respawn = 0; } else this.ctx.fx.play('whoosh', { vol: 0.7 });
  }

  phase(p) {
    if (p === 'play') {
      this.ctx.countTip(this.ctx.motionOK() ? 'Hold your phone the way you\'ll play. That pose is level.' : 'Drag on your screen to tilt your half.');
      if (!this.roll) this.roll = this.ctx.fx.loop('roll_loop', 0).start();
    }
    if (p === 'clue' && this.roll) { this.roll.stop(); this.roll = null; }
  }

  start() { this.ctx.countTip(''); }
  stop() { if (this.roll) this.roll.stop(); }
  resumed() { super.resumed(); }

  tilt() {
    if (this.ctx.motionOK()) return this.ctx.sensors.tilt();
    return this.touchTilt || { x: 0, y: 0 };
  }

  // ---------------------------------------------------------------- physics (owner only)
  update(dt) {
    if (this.st.won) return;
    if (!this.mine) return;
    if (this.respawn > 0) {
      this.respawn -= dt;
      if (this.respawn <= 0) this.respawnBall();
      return;
    }
    this.acc += Math.min(dt, 0.05);
    while (this.acc >= STEP) { this.acc -= STEP; this.step(STEP); if (!this.mine || this.respawn > 0 || this.sink) break; }
    const b = this.ball;
    this.ctx.net.live({ x: +b.x.toFixed(1), y: +b.y.toFixed(1), vx: Math.round(b.vx), vy: Math.round(b.vy) });
  }

  step(dt) {
    const b = this.ball, t = this.tilt();
    b.vx += clamp(t.x, -0.6, 0.6) * GAIN * dt;
    b.vy += clamp(t.y, -0.6, 0.6) * GAIN * dt;
    const f = Math.max(0, 1 - DAMP * dt);
    b.vx *= f; b.vy *= f;
    const sp = Math.hypot(b.vx, b.vy);
    if (sp > VMAX) { b.vx *= VMAX / sp; b.vy *= VMAX / sp; }
    b.x += b.vx * dt; b.y += b.vy * dt;
    b.spin += sp * dt / R;
    const solids = this.gotAll() ? this.solids : [...this.solids, PARK.gate];
    for (let k = 0; k < 3; k++) for (const w of solids) this.collideBox(b, w);

    // gaps: crossing the shared edge hands the ball over
    const side = half(b.x);
    if (side !== this.role && Math.abs(b.x - 360) > 4) {
      this.mine = false;
      this.ctx.net.send('ball', { x: +b.x.toFixed(1), y: +b.y.toFixed(1), vx: Math.round(b.vx), vy: Math.round(b.vy) });
      this.ctx.net.write('r3/owner', side);
      this.ctx.fx.play('whoosh', { vol: 0.5 });
      this.track.clear();
      this.track.push({ t: this.ctx.now(), x: b.x, y: b.y, vx: b.vx, vy: b.vy });
      return;
    }
    // lamps, letters, ponds, hole
    PARK.lamps.forEach((l, i) => {
      if (i > this.st.cp && Math.hypot(b.x - l.x, b.y - l.y) < 30) {
        this.st.cp = i; this.ctx.net.write('r3/cp', i); this.ctx.fx.play('lamp'); this.ctx.fx.buzz(12);
        this.lampFx(i);
      }
    });
    PARK.letters.forEach((l, i) => {
      if (!this.st.got['l' + i] && Math.hypot(b.x - l.x, b.y - l.y) < 22) {
        this.st.got = { ...this.st.got, ['l' + i]: true };
        this.ctx.net.write('r3/got/l' + i, true);
        this.ctx.fx.play('letter' + Math.min(9, Object.keys(this.st.got).length)); this.ctx.fx.buzz(18);
        this.pop = { i, t: 0 };
        this.letterFx(i);
        this.checkGate();
      }
    });
    for (const p of PARK.ponds) {
      const e = ((b.x - p.x) / p.rx) ** 2 + ((b.y - p.y) / p.ry) ** 2;
      if (e < 0.72) { this.splash(p); return; }
    }
    if (this.gotAll()) {
      const h = PARK.hole;
      if (Math.hypot(b.x - h.x, b.y - h.y) < h.r) {
        this.sink = performance.now();
        b.vx = b.vy = 0; b.x = h.x; b.y = h.y;
        this.ctx.net.patch('r3', { won: Math.round(this.ctx.now()) });
        setTimeout(() => this.ctx.complete(), 2800);
      }
    }
  }

  collideBox(b, [x0, y0, x1, y1]) {
    const cx = clamp(b.x, x0, x1), cy = clamp(b.y, y0, y1);
    let dx = b.x - cx, dy = b.y - cy;
    let d = Math.hypot(dx, dy);
    if (d >= R) return;
    if (d < 1e-6) {  // centre inside the box: push out the shortest way
      const opts = [[b.x - x0, -1, 0], [x1 - b.x, 1, 0], [b.y - y0, 0, -1], [y1 - b.y, 0, 1]].sort((a, c) => a[0] - c[0]);
      dx = opts[0][1]; dy = opts[0][2]; d = 0;
    } else { dx /= d; dy /= d; }
    b.x += dx * (R - d); b.y += dy * (R - d);
    const vn = b.vx * dx + b.vy * dy;
    if (vn < 0) {
      b.vx -= 1.42 * vn * dx; b.vy -= 1.42 * vn * dy;
      if (-vn > 70 && this.t - this.knockT > 0.07) {
        this.knockT = this.t;
        this.ctx.fx.pick('knock', 4, { vol: clamp(-vn / 400, 0.25, 1) });
        if (-vn > 160) this.ctx.fx.buzz(10);
      }
    }
  }

  splash(p) {
    this.ctx.fx.play('splash'); this.ctx.fx.buzz(40);
    this.splashFx = { x: this.ball.x, y: this.ball.y, t: 0 };
    this.fxp.emit({ x: this.ball.x, y: this.ball.y, n: 16, kind: 'drop', w: 4, h: 3, angle: -Math.PI / 2, cone: 1.9 });
    this.ball.vx = this.ball.vy = 0;
    this.respawn = 0.9;
  }

  respawnBall() {
    const lamp = PARK.lamps[this.st.cp] || PARK.start;
    const b = { x: lamp.x, y: lamp.y, vx: 0, vy: 0, spin: 0 };
    if (half(lamp.x) === this.role) { this.ball = b; this.ctx.net.write('r3/owner', this.role); }
    else {
      // The lamp is on the other phone: hand the ball over there.
      this.mine = false;
      this.ball = b;
      this.ctx.net.send('ball', { x: b.x, y: b.y, vx: 0, vy: 0, r: 1 });
      this.ctx.net.write('r3/owner', half(lamp.x));
      this.track.clear();
    }
  }

  ballNow() {
    if (this.mine) return this.respawn > 0 ? null : this.ball;
    const s = this.track.at(this.ctx.now(), ['x', 'y']);
    return s;
  }

  // ---------------------------------------------------------------- drawing
  // The board art is a tilted 3D render (assets/art/maze3d.json gives where the
  // board's corners land in the image). Physics stays in flat board units; every
  // board-space thing is drawn through the homography P(x, y).
  layout3d() {
    const m = this.m3d, st = this.ctx.stage;
    if (!m) return null;
    if (!this.H) this.H = homography(m.board, m.px);
    const halfW = m.W / 2, x0px = this.role === 'ivy' ? 0 : halfW;
    const top = 96, availH = st.H - top - 18;
    const sc = Math.min(st.W / halfW, availH / m.H);
    const rw = halfW * sc, rh = m.H * sc;
    const rx = (st.W - rw) / 2, ry = top + (availH - rh) / 2;
    const toCss = (u, v) => [rx + (u - x0px) * sc, ry + v * sc];
    const P = (x, y) => { const [u, v] = applyH(this.H, x, y); return toCss(u, v); };
    return { P, rx, ry, rw, rh, sc };
  }

  // ---------------------------------------------------------------- live 3D
  // The board model comes from Blender (assets/models/maze.glb). Each phone looks
  // down at its own half; the board leans with the phone. Physics is unchanged.
  setup3d(root) {
    const T = gl.T, sc = new T.Scene(), grp = new T.Group(), inner = new T.Group();
    const cx = (this.ox + 180) * U3, cz = 3.2;
    grp.position.set(cx, 0, cz); inner.position.set(-cx, 0, -cz); grp.add(inner); sc.add(grp);
    if (!PROPS) {
      const take = n => { const o = root.getObjectByName(n); if (o) o.removeFromParent(); return o; };
      PROPS = { ball: take('ball'), lamp: take('lamp'), head: take('lamphead'), tile: take('tile'), gate: take('gate') };
      const glass = root.getObjectByName('noshadow_glass');
      if (glass) { glass.material.transparent = true; glass.material.opacity = 0.42; }
    }
    inner.add(gl.shadows(root));
    sc.add(new T.HemisphereLight(0xe6eef8, 0x6a6258, 1.05));         // soft daylight on felt: gentle shadows, true colours
    const sun = new T.DirectionalLight(0xfff0dc, 1.9);
    sun.position.set(cx - 3.4, 5.6, cz - 2.4); sun.target.position.set(cx, 0, cz); sc.add(sun, sun.target);
    sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -3.4, right: 3.4, top: 4.4, bottom: -4.4, near: 1, far: 16 });
    sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02;
    const ball = gl.shadows(PROPS.ball.clone()); inner.add(ball);
    const heads = PARK.lamps.map(l => {
      const post = gl.shadows(PROPS.lamp.clone()), head = PROPS.head.clone();
      head.material = head.material.clone();
      const g = new T.Group(); g.add(post, head); g.position.set(l.x * U3, 0, l.y * U3); inner.add(g);
      return head;
    });
    const word = this.ctx.text.word;
    const tiles = PARK.letters.map((l, i) => {
      const t = new T.Group(); t.add(gl.shadows(PROPS.tile.clone()));
      const cv = document.createElement('canvas'); cv.width = cv.height = 128;
      const c = cv.getContext('2d');
      // A tile on the board keeps its letter to itself (a small star); the letter shows in the
      // tray once the ball has collected it, so the word can't be read off the board early.
      c.fillStyle = '#b08d57'; c.translate(64, 64); c.beginPath();
      for (let q = 0; q < 8; q++) { const a = q * Math.PI / 4, rr = q % 2 ? 9 : 26; c.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); }
      c.closePath(); c.fill();
      const tex = new T.CanvasTexture(cv); tex.colorSpace = T.SRGBColorSpace;
      const face = new T.Mesh(new T.PlaneGeometry(0.22, 0.22), new T.MeshBasicMaterial({ map: tex, transparent: true }));
      face.rotation.x = -Math.PI / 2; face.position.y = 0.052; t.add(face);
      t.position.set(l.x * U3, 0, l.y * U3); inner.add(t);
      return t;
    });
    const gate = gl.shadows(PROPS.gate.clone());
    gate.position.set((PARK.gate[0] + PARK.gate[2]) / 2 * U3, 0, (PARK.gate[1] + PARK.gate[3]) / 2 * U3); inner.add(gate);
    this.g3 = { sc, grp, inner, cam: new T.PerspectiveCamera(32, 1, 0.1, 60), ball, heads, tiles, gate, v: new T.Vector3(), cx, cz };
  }

  view3d(dt) {
    const G = this.g3, st = this.ctx.stage, top = 96, bottom = 18;
    const fov = 32 * Math.PI / 180, lean = 0.5, aspect = st.W / st.H;
    const d = Math.max(1.8 * 1.08 / (Math.tan(fov / 2) * aspect),
      (3.2 * Math.cos(lean) + 0.45) / (Math.tan(fov / 2) * (st.H - top - bottom) / st.H));
    G.cam.position.set(G.cx, d * Math.cos(lean), G.cz + d * Math.sin(lean)); G.cam.lookAt(G.cx, 0, G.cz);
    const t = this.tilt(), k = Math.min(1, dt * 8), still = this.ctx.fx.reduced ? 0 : 0.32;
    G.grp.rotation.x += (clamp(t.y, -0.5, 0.5) * still - G.grp.rotation.x) * k;
    G.grp.rotation.z += (-clamp(t.x, -0.5, 0.5) * still - G.grp.rotation.z) * k;
    const b = this.ballNow();
    const sinking = this.sink ? (performance.now() - this.sink) / 600 : 0;
    G.ball.visible = !!b && sinking < 1;
    if (b) {
      G.ball.position.set(b.x * U3, R * U3 - sinking * 0.3, b.y * U3);
      G.ball.rotation.x += (b.vy || 0) * dt / R; G.ball.rotation.z -= (b.vx || 0) * dt / R;
    }
    G.heads.forEach((h, i) => {
      const on = i <= this.st.cp;
      h.material.emissive.setHex(on ? 0xf6c56a : 0x000000); h.material.emissiveIntensity = on ? 1.8 : 0;
      h.material.color.setHex(on ? 0xfff0c8 : 0x8a9590);
    });
    G.tiles.forEach((tile, i) => { tile.visible = !this.st.got['l' + i]; });
    const gateK = this.gotAll() ? clamp((performance.now() - (this.gateOpen || 0)) / 700, 0, 1) : 0;
    G.gate.position.y = -gateK * 0.24; G.gate.visible = gateK < 1;
    gl.render(G.sc, G.cam, st, top, bottom);
    const P = (x, y) => { G.v.set(x * U3, 0, y * U3); G.inner.localToWorld(G.v); return gl.project(G.cam, G.v.x, G.v.y, G.v.z); };
    return { P };
  }

  draw(dt) {
    const { stage, art } = this.ctx;
    const g = stage.g;
    stage.fit(96, 18);
    const live = !!this.g3;
    if (live) stage.clear(); else stage.clear('#3b2618');
    const L3 = live ? this.view3d(dt) : this.layout3d();
    const key = this.role === 'ivy' ? 'r3_ivy' : 'r3_aj';
    if (!L3 || (!live && !art.has(key))) { this.drawFlat(g, dt); return; }
    stage.screen();
    const { P } = L3;
    const S = (x, y) => { const a = P(x, y), b = P(x + 1, y), c = P(x, y + 1); return [Math.hypot(b[0] - a[0], b[1] - a[1]), Math.hypot(c[0] - a[0], c[1] - a[1])]; };
    if (!live) art.draw(g, key, L3.rx + L3.rw / 2, L3.ry + L3.rh / 2, { w: L3.rw, h: L3.rh });
    const mine = x => half(x) === this.role;
    for (const [i, l] of PARK.lamps.entries()) {
      if (live || !mine(l.x)) continue;
      const [x, y] = P(l.x, l.y), [sx, sy] = S(l.x, l.y);
      art.draw(g, i <= this.st.cp ? 'r3_lamp_on' : 'r3_lamp', x, y, { w: 22 * sx, h: 22 * sy });
    }
    const word = this.ctx.text.word;
    PARK.letters.forEach((l, i) => {
      if (live || this.st.got['l' + i] || !mine(l.x)) return;
      const [x, y] = P(l.x, l.y), [sx, sy] = S(l.x, l.y);
      g.fillStyle = '#F6EEDC'; g.beginPath(); g.roundRect(x - 14 * sx, y - 6 * sy - 14 * sx, 28 * sx, 28 * sx, 6 * sx); g.fill();   // blank until collected
    });
    const gateK = this.gotAll() ? clamp((performance.now() - (this.gateOpen || 0)) / 700, 0, 1) : 0;
    if (!live && this.role === 'aj' && gateK < 1) {
      const [x0, y0, x1, y1] = PARK.gate;
      const [x, y] = P((x0 + x1) / 2, (y0 + y1) / 2), [sx, sy] = S((x0 + x1) / 2, (y0 + y1) / 2);
      g.save(); g.globalAlpha = 1 - gateK;
      art.draw(g, 'r3_gate', x, y, { w: (x1 - x0 + 4) * sx, h: (y1 - y0) * sy * (1 - gateK * 0.85), ph: '#8a5a32' });
      g.restore();
    }
    // place names on little paper signs
    const places = this.ctx.text.places;
    for (const sgn of PARK.signs) {
      if (!mine(sgn.x) || (sgn.id === 'p5' && !this.st.won && !this.ctx.answers)) continue;
      const [x, y] = P(sgn.x, sgn.y), [sx] = S(sgn.x, sgn.y);
      g.font = `600 ${Math.round(11 * sx)}px Figtree, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
      const w = g.measureText(places[sgn.id]).width + 12 * sx;
      g.fillStyle = 'rgba(251,247,238,0.94)'; g.beginPath(); g.roundRect(x - w / 2, y - 9 * sx, w, 18 * sx, 5 * sx); g.fill();
      g.fillStyle = '#2b3a34'; g.fillText(places[sgn.id], x, y + sx);
    }
    if (this.ctx.answers) {
      g.save(); g.strokeStyle = 'rgba(244,199,107,0.7)'; g.lineWidth = 3; g.setLineDash([6, 6]); g.beginPath();
      [PARK.start, ...PARK.letters, PARK.hole].forEach((p2, i) => { const [x, y] = P(p2.x, p2.y); i ? g.lineTo(x, y) : g.moveTo(x, y); });
      g.stroke(); g.restore();
    }
    // the ball, a sphere: same size both ways; shadow lies on the board
    const b = this.ballNow();
    if (!live && b && !(this.sink && this.mine && performance.now() - this.sink > 500)) {
      const sc = this.sink ? Math.max(0.3, 1 - (performance.now() - this.sink) / 600) : 1;
      const [x, y] = P(b.x, b.y), [sx, sy] = S(b.x, b.y);
      g.fillStyle = 'rgba(0,0,0,0.28)'; g.beginPath(); g.ellipse(x + 3 * sx, y + 2 * sy, R * sx * sc, R * sy * sc, 0, 0, 7); g.fill();
      art.draw(g, 'r3_ball', x, y - R * sy * sc, { w: R * 2 * sx * sc, h: R * 2 * sx * sc, rot: (b.spin || 0) });
    }
    // particles near the ball: draw through the local affine map at the ball
    const anchor = b || PARK.start;
    const [ax, ay] = P(anchor.x, anchor.y), [asx, asy] = S(anchor.x, anchor.y);
    if (b && sc1(this, b)) {
      const sp = Math.hypot(b.vx || 0, b.vy || 0);
      this.puffAcc += dt * (sp - 190) / 330 * 22;
      while (this.puffAcc >= 1) {
        this.puffAcc -= 1;
        this.fxp.emit({ x: b.x - b.vx / sp * R, y: b.y - b.vy / sp * R + 3, n: 1, kind: 'snow', w: 3, h: 3, bx: -b.vx * 0.08, by: -b.vy * 0.08, size: 0.8 });
      }
    } else this.puffAcc = 0;
    this.fxp.update(dt);
    g.save(); g.translate(ax, ay); g.scale(asx, asy); g.translate(-anchor.x, -anchor.y);
    this.fxp.draw(g);
    if (this.splashFx) {
      this.splashFx.t += dt;
      const k = this.splashFx.t / 0.6;
      g.strokeStyle = `rgba(220,240,255,${Math.max(0, 1 - k)})`; g.lineWidth = 2;
      g.beginPath(); g.arc(this.splashFx.x, this.splashFx.y, 6 + k * 22, 0, 7); g.stroke();
      if (k > 1) this.splashFx = null;
    }
    g.restore();
    // incoming: the ball is near the shared edge on the other phone
    if (!this.mine && b) {
      const dist = this.role === 'ivy' ? b.x - 360 : 360 - b.x;
      if (dist > 0 && dist < 70) {
        const [ex, ey] = P(360, b.y), a = 1 - dist / 70, r = 46 * asx;
        const gr = g.createRadialGradient(ex, ey, 2, ex, ey, r);
        gr.addColorStop(0, `rgba(244,199,107,${0.55 * a})`); gr.addColorStop(1, 'rgba(244,199,107,0)');
        g.fillStyle = gr; g.beginPath(); g.arc(ex, ey, r, 0, 7); g.fill();
      }
    }
    if (this.roll) {
      const sp = b && this.mine ? Math.hypot(this.ball.vx, this.ball.vy) : 0;
      this.roll.set(clamp(sp / 380, 0, 0.9), 0.8 + clamp(sp / 500, 0, 0.5));
    }
    this.drawTray(g, dt);
  }

  drawFlat(g0, dt) {
    const { stage, art } = this.ctx;
    const g = stage.g;
    stage.fit(96, 18);
    stage.clear('#0c2a22');
    stage.board();
    const v = stage.view();
    g.fillStyle = '#123a2f'; g.fillRect(v.x0, v.y0, v.x1 - v.x0, v.y1 - v.y0);
    g.save();
    g.translate(-this.ox, 0);
    const key = this.role === 'ivy' ? 'r3_ivy' : 'r3_aj';
    if (art.has(key)) art.draw(g, key, this.ox + 180, 320, { w: 360, h: 640 });
    else this.drawStandIn(g);

    // ponds ripple, lamps, letters, gate, signs
    for (const [i, l] of PARK.lamps.entries()) {
      if (half(l.x) !== this.role) continue;
      art.draw(g, i <= this.st.cp ? 'r3_lamp_on' : 'r3_lamp', l.x, l.y, { w: 22, h: 22, ph: i <= this.st.cp ? '#F4C76B' : '#666' });
    }
    const word = this.ctx.text.word;
    g.font = '700 20px Fraunces, Georgia, serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    PARK.letters.forEach((l, i) => {
      if (this.st.got['l' + i] || half(l.x) !== this.role) return;
      g.fillStyle = '#F6EEDC'; g.beginPath(); g.roundRect(l.x - 14, l.y - 14, 28, 28, 6); g.fill();   // blank until collected
      g.fillStyle = '#b08d57'; g.fillText('\u2726', l.x, l.y + 1);
    });
    const gateK = this.gotAll() ? clamp((performance.now() - (this.gateOpen || 0)) / 700, 0, 1) : 0;
    if (this.role === 'aj' && gateK < 1) {
      const [x0, y0, x1, y1] = PARK.gate;
      g.save(); g.globalAlpha = 1 - gateK;
      art.draw(g, 'r3_gate', (x0 + x1) / 2, (y0 + y1) / 2, { w: x1 - x0 + 4, h: (y1 - y0) * (1 - gateK * 0.85), ph: '#8a5a32' });
      g.restore();
    }
    this.drawSigns(g);
    if (this.ctx.answers) this.drawRoute(g);

    // ball
    const b = this.ballNow();
    if (b && !(this.sink && this.mine && performance.now() - this.sink > 500)) {
      const sc = this.sink ? Math.max(0.3, 1 - (performance.now() - this.sink) / 600) : 1;
      g.fillStyle = 'rgba(0,0,0,0.25)'; g.beginPath(); g.ellipse(b.x + 2, b.y + 3, R * sc, R * 0.8 * sc, 0, 0, 7); g.fill();
      art.draw(g, 'r3_ball', b.x, b.y, { w: R * 2 * sc, h: R * 2 * sc, rot: (b.spin || 0), ph: '#f4f8fa' });
    }
    if (b && sc1(this, b)) {
      const sp = Math.hypot(b.vx || 0, b.vy || 0);
      this.puffAcc += dt * (sp - 190) / 330 * 22;
      while (this.puffAcc >= 1) {
        this.puffAcc -= 1;
        this.fxp.emit({ x: b.x - b.vx / sp * R, y: b.y - b.vy / sp * R + 3, n: 1, kind: 'snow', w: 3, h: 3, bx: -b.vx * 0.08, by: -b.vy * 0.08, size: 0.8 });
      }
    } else this.puffAcc = 0;
    this.fxp.update(dt);
    this.fxp.draw(g);
    if (this.splashFx) {
      this.splashFx.t += dt;
      const k = this.splashFx.t / 0.6;
      g.strokeStyle = `rgba(220,240,255,${Math.max(0, 1 - k)})`; g.lineWidth = 2;
      g.beginPath(); g.arc(this.splashFx.x, this.splashFx.y, 6 + k * 22, 0, 7); g.stroke();
      if (k > 1) this.splashFx = null;
    }
    g.restore();

    // incoming: the ball is near the shared edge on the other phone
    if (!this.mine && b) {
      const dist = this.role === 'ivy' ? b.x - 360 : 360 - b.x;
      if (dist > 0 && dist < 70) {
        const ex = this.role === 'ivy' ? 360 : 0;
        const a = 1 - dist / 70;
        const gr = g.createRadialGradient(ex, b.y, 2, ex, b.y, 46);
        gr.addColorStop(0, `rgba(244,199,107,${0.55 * a})`); gr.addColorStop(1, 'rgba(244,199,107,0)');
        g.fillStyle = gr; g.beginPath(); g.arc(ex, b.y, 46, 0, 7); g.fill();
      }
    }

    // rolling sound
    if (this.roll) {
      const sp = b && this.mine ? Math.hypot(this.ball.vx, this.ball.vy) : 0;
      this.roll.set(clamp(sp / 380, 0, 0.9), 0.8 + clamp(sp / 500, 0, 0.5));
    }
    this.drawTray(g, dt);
  }

  drawTray(g, dt) {
    const { stage } = this.ctx;
    stage.screen();
    const word = this.ctx.text.word;
    const n = word.length, w = Math.min(34, (stage.W - 40) / n), x0 = stage.W / 2 - (n * w) / 2;
    const y = stage.oy - 26;
    if (this.pop) { this.pop.t += dt; if (this.pop.t > 0.6) this.pop = null; }
    g.font = `700 ${Math.round(w * 0.62)}px Fraunces, Georgia, serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (let i = 0; i < n; i++) {
      const got = !!this.st.got['l' + i];
      const x = x0 + i * w + w / 2;
      const art = this.ctx.art;
      if (!got && art.has('tile_slot')) art.draw(g, 'tile_slot', x, y + 1, { w: w - 2, h: w - 2 });
      else if (!got || !art.has('tile_' + word[i])) {
        g.fillStyle = got ? '#F6EEDC' : 'rgba(238,246,248,0.12)';
        g.beginPath(); g.roundRect(x - w / 2 + 2, y - w / 2 + 2, w - 4, w - 4, 6); g.fill();
      }
      if (got) {
        let s = 1;
        if (this.pop && this.pop.i === i) s = 1 + Math.max(0, 0.45 - this.pop.t * 0.75);
        g.save(); g.translate(x, y + 1); g.scale(s, s);
        if (art.has('tile_' + word[i])) art.draw(g, 'tile_' + word[i], 0, -1, { w: w - 2, h: w - 2 });
        else { g.fillStyle = '#5a3a1e'; g.fillText(word[i], 0, 0); }
        g.restore();
      }
    }
  }

  drawSigns(g) {
    const places = this.ctx.text.places;
    g.font = '600 11px Figtree, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const s of PARK.signs) {
      if (half(s.x) !== this.role) continue;
      if (s.id === 'p5' && !this.st.won && !this.ctx.answers) continue;
      const label = places[s.id];
      const w = g.measureText(label).width + 12;
      g.fillStyle = 'rgba(251,247,238,0.92)'; g.beginPath(); g.roundRect(s.x - w / 2, s.y - 9, w, 18, 5); g.fill();
      g.fillStyle = '#2b3a34'; g.fillText(label, s.x, s.y + 1);
    }
  }

  drawRoute(g) {
    g.save(); g.strokeStyle = 'rgba(244,199,107,0.6)'; g.lineWidth = 3; g.setLineDash([6, 6]);
    g.beginPath();
    const pts = [PARK.start, ...PARK.letters, PARK.hole];
    pts.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
    g.stroke(); g.restore();
  }

  drawStandIn(g) {
    // Grey-box board (art not in yet).
    g.fillStyle = '#c9a77c'; g.fillRect(0, 0, 720, 640);
    g.fillStyle = '#e9f1f3';
    for (const p of PARK.ponds) { g.fillStyle = '#4c7f9c'; g.beginPath(); g.ellipse(p.x, p.y, p.rx, p.ry, 0, 0, 7); g.fill(); }
    g.fillStyle = '#6b4526';
    for (const [x0, y0, x1, y1] of [...PARK.walls, ...PARK.pocket]) g.fillRect(x0, y0, x1 - x0, y1 - y0);
    g.fillStyle = '#8b9aa0';
    for (const b of PARK.blocks) g.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
    g.fillStyle = '#1b1b1b'; g.beginPath(); g.arc(PARK.hole.x, PARK.hole.y, PARK.hole.r, 0, 7); g.fill();
  }
}

// A rolling ball fast enough to kick up snow (and not sinking into the hole).
const sc1 = (r, b) => !r.sink && Math.hypot(b.vx || 0, b.vy || 0) > 190;
