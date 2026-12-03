// Round 2, the ice resurfacer. Both phones show the ice from above. AJ steers
// by turning his phone like a wheel; Ivy works Go and Brake. Wherever it
// drives, the scuffed ice turns glassy and letters frozen underneath show
// through. Bumping the boards adds 5 seconds; nothing fails.
//
// AJ's phone runs the machine (it reacts to his steering at once) and streams
// it; Ivy's pedals reach it ~0.1 s late, which a heavy machine hides well.
//
// r2 state (AJ writes):
//   ice  base64 bitmap of cleared cells (45 x 80, 8 units each), saved every ~2 s
//   done { l0..l5: true } letters uncovered
//   pen  bumps so far (5 s each)
//   won  server time the last letter showed
// live/aj  { x, y, h, v }  machine (h is unwrapped heading, radians)
// live/ivy { g, b }        pedals
import { Round } from './base.js?v=2612031222';
import { gl } from '../gl.js?v=2612031222';
import { Track, clamp } from '../stage.js?v=2612031222';
import { RENDER_DELAY } from '../config.js?v=2612031222';
import { Particles } from '../juice.js?v=2612031222';

const FIELD = { x0: 22, y0: 64, x1: 338, y1: 616, r: 78 };
const CELL = 8, GW = 45, GH = 80;
const LETTER_AT = [[72, 236], [144, 236], [216, 236], [288, 236], [144, 432], [216, 432]];
const LW = 62, LH = 86;
const MAX_V = 140, ACC = 115, BRAKE = 270, DRAG = 0.55, GRIP = 2.4, YAW = 2.3;
const BODY_R = 21, BLADE_R = 22;
const PEN_S = 5;

let MACHINE = null;

export class R2 extends Round {
  constructor(ctx) {
    super(ctx);
    this.st = { done: {}, pen: 0, won: 0 };
    this.m = { x: 180, y: 520, h: 0, v: 0, vx: 0, vy: 0 };     // AJ's simulation
    this.track = new Track(RENDER_DELAY);
    this.pedals = { g: 0, b: 0 };     // Ivy: own; AJ: latest from the stream
    this.steer = 0;
    this.touchWheel = null;
    this.cells = new Uint8Array(GW * GH);
    this.mask = document.createElement('canvas'); this.mask.width = 360; this.mask.height = 640;
    this.clean = document.createElement('canvas'); this.clean.width = 360; this.clean.height = 640;
    this.tmp = document.createElement('canvas'); this.tmp.width = 360; this.tmp.height = 640;
    this.cleanReady = false;
    this.pops = [];
    this.fxp = new Particles();
    this.shaveAcc = 0;
    this.lastPen = 0;
    this.saveT = 0;
    this.bumpT = 0;
    this.loops = [];
    // letter cell lists for coverage
    this.letterCells = LETTER_AT.map(([cx, cy]) => {
      const out = [];
      for (let gy = Math.floor((cy - LH / 2) / CELL); gy <= Math.floor((cy + LH / 2) / CELL); gy++)
        for (let gx = Math.floor((cx - LW / 2) / CELL); gx <= Math.floor((cx + LW / 2) / CELL); gx++) out.push(gy * GW + gx);
      return out;
    });
    this.listen(ctx.net.watch('r2', v => this.onState(v || {})));
    this.listen(ctx.net.onLive(ctx.other, v => this.onLive(v)));
    this.pointer({ down: p => this.wheelTouch(p, true), move: p => this.wheelTouch(p), up: () => { this.touchWheel = null; } });
  }

  async load() {
    await Promise.all([
      this.ctx.art.load(['r2_base', 'r2_shine', 'r2_machine', 'r2_wheel', 'frost_*']),
      this.ctx.fx.load(['engine_loop', 'scrape_loop', 'outdoor_loop', 'thunk1', 'thunk2', 'thunk3', 'brake', 'thaw']),
    ]);
    this.cleanReady = false;
    if (await gl.init()) {
      try { this.setup3d(await gl.load('field')); } catch (e) { console.warn('field model', e); this.g3 = null; }
    }
  }

  word() { return this.ctx.text.word; }

  onState(v) {
    const prev = this.st;
    this.st = { done: v.done || {}, pen: v.pen || 0, won: v.won || 0 };
    if (v.ice && v.ice !== this._iceSeen) { this._iceSeen = v.ice; this.mergeIce(v.ice); }
    for (let i = 0; i < 6; i++) {
      if (this.st.done['l' + i] && !(prev.done && prev.done['l' + i])) {
        this.ctx.fx.play('thaw', { rate: 0.9 + i * 0.06 }); this.ctx.fx.buzz(20);
        this.glow = { i, t: 0 };
        this.letterFx(i);
      }
    }
    if (this.st.pen > this.lastPen) {
      if (this.role === 'ivy') {
        this.ctx.fx.pick('thunk', 3); this.ctx.fx.buzz(40);
        const s = this.track.last();
        if (s) { this.pops.push({ x: s.x, y: s.y - 30, t: 0 }); this.bumpFx(s.x, s.y); }
      }
      this.lastPen = this.st.pen;
    }
    if (v.won && !prev.won) {
      this.wonLocal = performance.now();
      for (const x of [90, 270]) this.fxp.emit({ x, y: 420, n: 22, kind: 'paper', w: 30, h: 10, angle: -Math.PI / 2, cone: 1.5 });
      this.fxp.emit({ x: 180, y: 70, n: 14, kind: 'paper', w: 150, h: 8, drift: true });
    }
  }

  letterFx(i) {
    const [x, y] = LETTER_AT[i];
    this.fxp.emit({ x, y, n: 12, kind: 'spark', w: LW / 2 - 8, h: LH / 2 - 14 });
  }

  bumpFx(x, y) {
    this.fxp.emit({ x, y, n: 9, kind: 'snow', w: 8, h: 8, size: 1.3 });
    this.fxp.shake(4);
  }

  onLive(v) {
    if (this.role === 'ivy') { if (typeof v.h === 'number') this.track.push({ t: v.t, x: v.x, y: v.y, h: v.h, v: v.v }); }
    else this.pedals = { g: v.g || 0, b: v.b || 0 };
  }

  phase(p) {
    if (p === 'play') {
      this.ctx.countTip(this.role === 'aj'
        ? (this.ctx.motionOK() ? 'Hold your phone up like a steering wheel, straight for now.' : 'Drag the wheel at the bottom to steer.')
        : 'Hold Go to drive. Brake early: it slides.');
      this.buildControls();
      if (!this.loops.length) {
        this.engine = this.ctx.fx.loop('engine_loop', 0.0).start();
        this.scrape = this.ctx.fx.loop('scrape_loop', 0.0).start();
        this.air = this.ctx.fx.loop('outdoor_loop', 0.45).start();
        this.loops = [this.engine, this.scrape, this.air];
      }
    }
    if (p === 'clue') { this.ctx.controls.innerHTML = ''; this.stop(); }
  }

  start() { this.ctx.countTip(''); }
  stop() { for (const l of this.loops) l.stop(); this.loops = []; }

  buildControls() {
    const c = this.ctx.controls;
    c.innerHTML = '';
    if (this.role === 'ivy') {
      const row = document.createElement('div'); row.className = 'pedals';
      row.innerHTML = '<button class="pedal stop" data-p="b">Brake</button><button class="pedal go" data-p="g">Go</button>';
      for (const b of row.querySelectorAll('.pedal')) {
        const k = b.dataset.p;
        const on = v => e => {
          e.preventDefault();
          if (v) { try { b.setPointerCapture(e.pointerId); } catch { /* fine */ } }
          this.pedals[k] = v ? 1 : 0; b.classList.toggle('on', !!v);
          if (v) { this.ctx.fx.buzz(8); if (k === 'b') this.ctx.fx.play('brake', { vol: 0.35 }); }
          this.sendPedals();
        };
        b.onpointerdown = on(1); b.onpointerup = on(0); b.onpointercancel = on(0);
        b.oncontextmenu = e => e.preventDefault();
      }
      c.append(row);
    }
  }

  sendPedals() { this.ctx.net.live({ g: this.pedals.g, b: this.pedals.b }); }

  wheelTouch(p, first) {
    if (this.role !== 'aj' || this.ctx.motionOK()) return;
    if (first) this.touchWheel = { x0: p.x, s0: this.steer };
    if (!this.touchWheel) return;
    this.touchWheel.s = clamp(this.touchWheel.s0 + (p.x - this.touchWheel.x0) / 110, -1, 1);
  }

  // ---------------------------------------------------------------- ice
  clearAt(x, y, r) {
    const g = this.mask.getContext('2d');
    g.fillStyle = '#fff';
    g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
    if (this.role !== 'aj') return;
    const r2 = r * r;
    for (let gy = Math.max(0, Math.floor((y - r) / CELL)); gy <= Math.min(GH - 1, Math.floor((y + r) / CELL)); gy++)
      for (let gx = Math.max(0, Math.floor((x - r) / CELL)); gx <= Math.min(GW - 1, Math.floor((x + r) / CELL)); gx++) {
        const cx = gx * CELL + CELL / 2, cy = gy * CELL + CELL / 2;
        if ((cx - x) ** 2 + (cy - y) ** 2 <= r2) this.cells[gy * GW + gx] = 1;
      }
  }

  iceString() {
    const bytes = new Uint8Array(Math.ceil(this.cells.length / 8));
    for (let i = 0; i < this.cells.length; i++) if (this.cells[i]) bytes[i >> 3] |= 1 << (i & 7);
    let s = ''; for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s);
  }

  mergeIce(str) {
    let bin; try { bin = atob(str); } catch { return; }
    const g = this.mask.getContext('2d'); g.fillStyle = '#fff';
    for (let i = 0; i < this.cells.length; i++) {
      if (!(bin.charCodeAt(i >> 3) & (1 << (i & 7)))) continue;
      if (!this.cells[i]) {
        this.cells[i] = 1;
        const gx = i % GW, gy = (i / GW) | 0;
        g.beginPath(); g.arc(gx * CELL + CELL / 2, gy * CELL + CELL / 2, CELL * 0.85, 0, 7); g.fill();
      }
    }
  }

  coverage(i) {
    const cl = this.letterCells[i];
    let n = 0; for (const c of cl) n += this.cells[c];
    return n / cl.length;
  }

  // ---------------------------------------------------------------- simulation (AJ)
  updateAJ(dt) {
    const s = this.ctx.sensors;
    let steer;
    if (s.live()) {
      const a = s.wheel();
      const dead = 0.05;
      steer = Math.abs(a) < dead ? 0 : clamp((a - Math.sign(a) * dead) / 0.65, -1, 1);
    } else steer = this.touchWheel ? this.touchWheel.s : this.steer * Math.max(0, 1 - dt * 3);
    this.steer = steer;

    const m = this.m, p = this.pedals;
    if (p.b) m.v = Math.max(0, m.v - BRAKE * dt);
    else if (p.g) m.v = Math.min(MAX_V, m.v + ACC * dt);
    else m.v = Math.max(0, m.v - m.v * DRAG * dt - 6 * dt);
    const turn = steer * YAW * clamp(m.v / 70, 0, 1) * (m.v > 2 ? 1 : 0);
    m.h += turn * dt;
    const dx = Math.sin(m.h), dy = -Math.cos(m.h);
    const k = Math.min(1, GRIP * dt);
    m.vx += (dx * m.v - m.vx) * k; m.vy += (dy * m.v - m.vy) * k;
    m.x += m.vx * dt; m.y += m.vy * dt;
    this.collide(m);
    const speed = Math.hypot(m.vx, m.vy);
    if (speed > 8) this.clearAt(m.x - dx * 17, m.y - dy * 17, BLADE_R);

    // letters
    const done = { ...this.st.done };
    let changed = false;
    for (let i = 0; i < 6; i++) {
      if (!done['l' + i] && this.coverage(i) >= 0.8) { done['l' + i] = true; changed = true; }
    }
    this.saveT += dt;
    if (changed || this.saveT > 2) {
      this.saveT = 0;
      const all = Object.keys(done).length === 6;
      const patch = { ice: this.iceString(), done };
      if (all && !this.st.won) {
        patch.won = Math.round(this.ctx.now());
        const time = Math.round((this.t + this.st.pen * PEN_S) * 1000);
        setTimeout(() => this.ctx.complete({ time }), 2800);
      }
      for (let i = 0; i < 6; i++) if (done['l' + i] && !this.st.done['l' + i]) this.letterFx(i);
      this.st.done = done;
      this.ctx.net.patch('r2', patch);
    }
    this.ctx.net.live({ x: +m.x.toFixed(1), y: +m.y.toFixed(1), h: +m.h.toFixed(3), v: +speed.toFixed(1) });
  }

  collide(m) {
    const R = FIELD.r;
    const cx = clamp(m.x, FIELD.x0 + R, FIELD.x1 - R), cy = clamp(m.y, FIELD.y0 + R, FIELD.y1 - R);
    const dx = m.x - cx, dy = m.y - cy, d = Math.hypot(dx, dy), lim = R - BODY_R;
    if (d <= lim) return;
    const nx = dx / d, ny = dy / d;
    m.x = cx + nx * lim; m.y = cy + ny * lim;
    const vn = m.vx * nx + m.vy * ny;
    if (vn > 0) {
      m.vx -= 1.4 * vn * nx; m.vy -= 1.4 * vn * ny;
      m.v *= 0.35;
      if (vn > 28 && this.t - this.bumpT > 0.8) {
        this.bumpT = this.t;
        this.ctx.fx.pick('thunk', 3, { vol: clamp(vn / 120, 0.4, 1) }); this.ctx.fx.buzz(45);
        this.pops.push({ x: m.x, y: m.y - 30, t: 0 });
        this.bumpFx(m.x, m.y);
        this.ctx.net.tx('r2/pen', cur => (cur || 0) + 1);
      }
    }
  }

  update(dt) {
    if (this.st.won) return;
    if (this.role === 'aj') this.updateAJ(dt);
    else this.sendPedals();
  }

  machineNow() {
    if (this.role === 'aj') return { ...this.m, v: Math.hypot(this.m.vx, this.m.vy) };
    return this.track.at(this.ctx.now(), ['x', 'y', 'h', 'v']);
  }

  // ---------------------------------------------------------------- drawing
  buildClean() {
    const g = this.clean.getContext('2d');
    g.clearRect(0, 0, 360, 640);
    const { art } = this.ctx;
    if (art.has('r2_shine')) art.draw(g, 'r2_shine', 180, 320, { w: 360, h: 640 });
    else {
      g.fillStyle = '#cfe9f5'; this.fieldPath(g); g.fill();
      g.strokeStyle = 'rgba(255,255,255,0.7)'; g.lineWidth = 2; this.fieldPath(g); g.stroke();
    }
    this.drawLetters(g, 1);
    this.cleanReady = true;
  }

  fieldPath(g) {
    g.beginPath(); g.roundRect(FIELD.x0, FIELD.y0, FIELD.x1 - FIELD.x0, FIELD.y1 - FIELD.y0, FIELD.r);
  }

  drawLetters(g, a, only) {
    const w = this.word(), art = this.ctx.art;
    for (let i = 0; i < 6; i++) {
      if (only != null && only !== i) continue;
      const [x, y] = LETTER_AT[i];
      if (art.has('frost_' + w[i])) {
        g.save();
        if (a < 0.3 && !this.ctx.answers) {
          // under the scuffed ice: a shapeless dark patch that says "something is under here".
          // Never the letter's own shape: the word must not be readable until it is cleared.
          const sm = g.createRadialGradient(x, y, 4, x, y, 44);
          sm.addColorStop(0, 'rgba(46,92,128,0.22)'); sm.addColorStop(0.6, 'rgba(46,92,128,0.12)'); sm.addColorStop(1, 'rgba(46,92,128,0)');
          g.fillStyle = sm; g.beginPath(); g.ellipse(x, y, 44, 40, 0, 0, 7); g.fill();
        } else {
          g.globalAlpha = a;
          art.draw(g, 'frost_' + w[i], x, y, { w: 84, h: 84 });
        }
        g.restore();
        continue;
      }
      g.save();
      g.font = '700 74px Fraunces, Georgia, serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.globalAlpha = a; g.fillStyle = '#1f6f9c'; g.fillText(w[i], x, y + 4);
      g.restore();
    }
  }

  // ---------------------------------------------------------------- live 3D
  // Scenery and the machine are Blender models (assets/models/field.glb). The ice
  // is the same 2D composite as before, drawn to a canvas and used as a texture.
  // The camera looks straight down and matches the 2D board mapping, so every
  // overlay (spray, "+5 s", touches) lines up without change.
  setup3d(root) {
    const T = gl.T, sc = new T.Scene();
    if (!MACHINE) { MACHINE = root.getObjectByName('machine'); if (MACHINE) MACHINE.removeFromParent(); }
    sc.add(gl.shadows(root));
    const cv = document.createElement('canvas'); cv.width = 720; cv.height = 1280;
    this.iceG = cv.getContext('2d'); this.iceG.scale(2, 2);
    const tex = new T.CanvasTexture(cv); tex.colorSpace = T.SRGBColorSpace; tex.anisotropy = 4;
    const ice = new T.Mesh(new T.PlaneGeometry(3.6, 6.4), new T.MeshStandardMaterial({ map: tex, roughness: 0.32, metalness: 0.0, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.5 }));
    ice.rotation.x = -Math.PI / 2; ice.position.set(1.8, 0.002, 3.2); ice.receiveShadow = true; sc.add(ice);
    const machine = gl.shadows(MACHINE.clone()); sc.add(machine);
    sc.add(new T.HemisphereLight(0x5f86e8, 0x0c1430, 0.19));         // a clear winter night: blue snow, warm lamps
    const moon = new T.DirectionalLight(0x8fb0ff, 0.32);
    moon.position.set(1.0, 9, 2.4); moon.target.position.set(1.8, 0, 3.2); sc.add(moon, moon.target);
    moon.castShadow = true; moon.shadow.mapSize.set(2048, 2048);
    Object.assign(moon.shadow.camera, { left: -4.5, right: 4.5, top: 4.5, bottom: -4.5, near: 1, far: 16 });
    moon.shadow.bias = -0.0004; moon.shadow.normalBias = 0.02;
    // globe lamps: warm light on the snow and ice, and a soft halo round each globe
    const hc = document.createElement('canvas'); hc.width = hc.height = 64;
    const hg = hc.getContext('2d'), gr = hg.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,230,170,0.9)'); gr.addColorStop(0.25, 'rgba(255,208,130,0.35)'); gr.addColorStop(1, 'rgba(255,190,100,0)');
    hg.fillStyle = gr; hg.fillRect(0, 0, 64, 64);
    const ht = new T.CanvasTexture(hc); ht.colorSpace = T.SRGBColorSpace;
    for (const [x, y] of [[8, 40], [352, 40], [2, 320], [358, 320], [8, 600], [352, 600]]) {
      const p = new T.PointLight(0xffc98a, 1.3, 4.5, 1.9); p.position.set(x * 0.01, 0.8, y * 0.01); sc.add(p);
      const h = new T.Sprite(new T.SpriteMaterial({ map: ht, blending: T.AdditiveBlending, depthWrite: false, transparent: true }));
      h.position.set(x * 0.01, 0.72, y * 0.01); h.scale.setScalar(0.4); h.material.opacity = 0.75; sc.add(h);
    }
    const cam = new T.PerspectiveCamera(30, 1, 0.5, 40); cam.up.set(0, 0, -1);
    this.g3 = { sc, cam, tex, machine };
  }

  view3d(m) {
    const G = this.g3, st = this.ctx.stage, D = 12;
    const cx = (st.W / 2 - st.ox) / st.s * 0.01, cz = (st.H / 2 - st.oy) / st.s * 0.01;
    G.cam.fov = 2 * Math.atan(st.H / st.s * 0.01 / 2 / D) * 180 / Math.PI;
    G.cam.position.set(cx, D, cz); G.cam.lookAt(cx, 0, cz);
    G.machine.visible = !!m;
    if (m) { G.machine.position.set(m.x * 0.01, 0, m.y * 0.01); G.machine.rotation.y = -m.h; }
    gl.render(G.sc, G.cam, st);
  }

  draw(dt) {
    const { stage, art } = this.ctx;
    let g = stage.g;
    if (this.role === 'ivy') stage.fit(52, 150); else stage.fit(52, 110);
    const live = !!this.g3;
    if (live) stage.clear(); else stage.clear('#0c2a22');
    stage.board();
    const v = stage.view();
    if (!live) { g.fillStyle = '#183c31'; g.fillRect(v.x0, v.y0, v.x1 - v.x0, v.y1 - v.y0); }
    if (!this.cleanReady) this.buildClean();
    this.fxp.update(dt);
    this.fxp.begin(g);
    // in 3D the ice is painted into its own canvas (a texture), a few times a second
    this.iceTick = (this.iceTick || 0) + 1;
    const paint = !live || this.iceTick % 3 === 0, g2 = g;
    if (live) g = this.iceG;
    if (paint) {

    // scuffed ice
    if (art.has('r2_base')) art.draw(g, 'r2_base', 180, 320, { w: 360, h: 640 });
    else {
      g.fillStyle = '#9fb8c3'; this.fieldPath(g); g.fill();
      g.fillStyle = '#5b3d26'; g.lineWidth = 10; g.strokeStyle = '#6b4a2e'; this.fieldPath(g); g.stroke();
    }
    // the letters show faintly as dark shapes under the scuffed ice
    this.drawLetters(g, this.ctx.answers ? 0.55 : 0.13);

    // cleared ice on top, through the mask
    const t = this.tmp.getContext('2d');
    t.globalCompositeOperation = 'source-over';
    t.clearRect(0, 0, 360, 640);
    t.drawImage(this.clean, 0, 0);
    t.globalCompositeOperation = 'destination-in';
    if (this.st.won) {
      const k = this.wonLocal ? Math.min(1, (performance.now() - this.wonLocal) / 1300) : 1;
      t.drawImage(this.mask, 0, 0);
      t.globalCompositeOperation = 'source-over';
      t.globalAlpha = k; t.drawImage(this.clean, 0, 0); t.globalAlpha = 1;
    } else t.drawImage(this.mask, 0, 0);
    t.globalCompositeOperation = 'source-over';
    g.drawImage(this.tmp, 0, 0, 360, 640);

    // a finished letter glows briefly
    if (this.glow) {
      this.glow.t += live ? dt * 3 : dt;
      const a = Math.max(0, 1 - this.glow.t / 1.2);
      g.save(); g.globalCompositeOperation = 'lighter'; this.drawLetters(g, a * 0.6, this.glow.i); g.restore();
      if (a <= 0) this.glow = null;
    }
    }
    if (live) { g = g2; if (paint) this.g3.tex.needsUpdate = true; }

    // the machine
    const m = this.machineNow();
    if (live) this.view3d(m);
    if (m) {
      if (this.role === 'ivy' && this.running && m.v > 8) {
        this.clearAt(m.x - Math.sin(m.h) * 17, m.y + Math.cos(m.h) * 17, BLADE_R);
      }
      if (!live) art.draw(g, 'r2_machine', m.x, m.y, { w: 46, h: 68, rot: m.h, ph: '#e9eef0' });
      // ice shavings thrown back from the blade
      if (m.v > 20 && !this.st.won && (this.running || this.role === 'ivy')) {
        this.shaveAcc += dt * clamp(m.v / MAX_V, 0, 1) * 34;
        const sx = Math.sin(m.h), sy = Math.cos(m.h);
        while (this.shaveAcc >= 1) {
          this.shaveAcc -= 1;
          this.fxp.emit({ x: m.x - sx * 30, y: m.y + sy * 30, n: 1, kind: 'snow', w: 12, h: 12, bx: -sx * 24, by: sy * 24, size: 0.9 });
        }
      } else this.shaveAcc = 0;
    }
    this.fxp.draw(g);
    if (m) {
      if (this.engine) {
        const sp = clamp(m.v / MAX_V, 0, 1);
        const thr = this.role === 'ivy' ? this.pedals.g : this.pedals.g;
        this.engine.set(0.18 + 0.22 * sp + 0.1 * thr, 0.75 + sp * 0.55);
        this.scrape.set(0.45 * sp, 0.9 + sp * 0.3);
      }
    }

    // "+5 s" pops
    for (const p of this.pops) {
      p.t += dt;
      g.save(); g.globalAlpha = Math.max(0, 1 - p.t / 1.1);
      g.font = '700 22px Figtree, sans-serif'; g.textAlign = 'center';
      g.fillStyle = '#F3A27C'; g.fillText(`+${PEN_S} s`, p.x, p.y - p.t * 30);
      g.restore();
    }
    this.pops = this.pops.filter(p => p.t < 1.1);

    // AJ's wheel
    if (this.role === 'aj') {
      stage.screen();
      const cx = stage.W / 2, cy = stage.H - 58;
      g.save(); g.translate(cx, cy); g.rotate(this.steer * 1.2);
      if (art.has('r2_wheel')) art.draw(g, 'r2_wheel', 0, 0, { w: 96, h: 96 });
      else {
        g.strokeStyle = '#EEF6F8'; g.lineWidth = 8; g.beginPath(); g.arc(0, 0, 40, 0, 7); g.stroke();
        g.beginPath(); g.moveTo(-40, 0); g.lineTo(40, 0); g.moveTo(0, 0); g.lineTo(0, 40); g.stroke();
      }
      g.restore();
    }

    // clock
    if (this.playing || this.over) {
      const secs = this.t + this.st.pen * PEN_S;
      this.ctx.hud(`${Math.floor(secs / 60)}:${String(Math.floor(secs % 60)).padStart(2, '0')}`);
    }
  }
}
