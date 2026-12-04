// Round 1, Lights Out. The mudroom is dark. Ivy's phone is the flashlight
// (tilt aims it); AJ drags the winter gear off the hooks onto the matching
// figure, but can only hold what the beam lights. The flashlight dies twice
// and Ivy shakes it back to life. Bare hooks show the words painted behind.
//
// r1 state:
//   items { i0..i5: 'h' on its hook | 'f<x>' on the floor at x | 'ivy' | 'aj' worn }   (AJ writes)
//   power 1|0, dead 0..2                                                         (Ivy writes)
//   won   server time the last item went on                                      (AJ writes)
// live/ivy { x, y, on }   the beam
// live/aj  { x, y, i, d } AJ's finger, the item he carries (-1 for none), finger down
import { Round } from './base.js?v=2612041138';
import { gl } from '../gl.js?v=2612041138';
import { Track, clamp, ease } from '../stage.js?v=2612041138';
import { RENDER_DELAY, asset } from '../config.js?v=2612041138';
import { Particles, Punch, punchAbout } from '../juice.js?v=2612041138';

// w, h: size as drawn; ay: where the peg sits in the sprite (0 = top)
const ITEMS = [
  { k: 'scarf_aj', who: 'aj', w: 42, h: 108, ay: 0.06 },
  { k: 'hat_ivy', who: 'ivy', w: 62, h: 50, ay: 0.2 },
  { k: 'mitts_aj', who: 'aj', w: 56, h: 42, ay: 0.1 },
  { k: 'scarf_ivy', who: 'ivy', w: 42, h: 108, ay: 0.06 },
  { k: 'hat_aj', who: 'aj', w: 62, h: 50, ay: 0.2 },
  { k: 'mitts_ivy', who: 'ivy', w: 56, h: 42, ay: 0.1 },
];
const HOOK_Y = 158;
const hookX = i => 45 + 54 * i;
const FLOOR_Y = 606;
const FIG = { ivy: { x: 112, y: 588 }, aj: { x: 252, y: 588 } };
const BEAM_R = 66;
const MID = { x: 180, y: 330 }, GAIN_X = 520, GAIN_Y = 700;   // where a level phone aims, and px per unit of tilt
const COLORS = { ivy: '#F08FAA', aj: '#8CCFF2' };

const U3 = 0.01, D3 = 12;
const TEXC = {};
// Put a cut-out where it should APPEAR at board (x, y) while sitting `dd` in front of the wall.
function place(mesh, x, y, dd, scale = 1) {
  const k = (D3 - dd) / D3;
  mesh.position.set((180 + (x - 180) * k) * U3, -(320 + (y - 320) * k) * U3, dd);
  mesh.scale.setScalar(k * scale);
}

export class R1 extends Round {
  constructor(ctx) {
    super(ctx);
    this.st = { items: {}, power: 1, dead: 0, won: 0 };
    this.beam = { x: 180, y: 300, on: 1 };      // Ivy: own; AJ: from the stream
    this.beamTrack = new Track(RENDER_DELAY);
    this.handTrack = new Track(RENDER_DELAY);
    this.hand = null;                            // AJ's finger as Ivy sees it
    this.carry = null;                           // AJ: { i, x, y, dark }
    this.falls = [];                             // items falling to the floor
    this.charge = 0;
    this.flicker = 0;
    this.lastPower = 1;
    this.dieAt = 0;
    this.dark = document.createElement('canvas');
    this.fxp = new Particles();
    this.punch = { ivy: new Punch(), aj: new Punch() };
    this.confettiAt = 0;
    this.ambience = null;
    this.touchBeam = null;                       // Ivy: where a finger on the screen puts the light
    this.mid = { ...MID };                       // Ivy: where the light sits when the phone is level
    this.calSeen = null;
    this.tooDarkT = 0;
    this.listen(ctx.net.watch('r1', v => this.onState(v || {})));
    this.listen(ctx.net.onLive(ctx.other, v => this.onLive(v)));
    if (this.role === 'ivy') {
      this.listen(ctx.sensors.on('shake', () => this.crank(0.13)));
    }
    this.pointer({
      down: p => this.down(p), move: p => this.move(p), up: p => this.up(p),
    });
  }

  async load() {
    const keys = ['r1_room', 'r1_front', 'r1_fig_ivy', 'r1_fig_aj', 'glove', 'paint_*', ...ITEMS.map(t => 'r1_' + t.k), ...ITEMS.map(t => 'r1_' + t.k + '_on')];
    await Promise.all([
      this.ctx.art.load(keys),
      this.ctx.fx.load(['wind_loop', 'torch_on', 'torch_off', 'flicker', 'crank1', 'crank2', 'crank3', 'grab', 'drop', 'wear', 'nope', 'power_on']),
    ]);
    if (await gl.init()) {
      try { await this.setup3d(await gl.load('room')); } catch (e) { console.warn('room model', e); this.g3 = null; }
    }
  }

  // ---------------------------------------------------------------- state
  item(i) { return (this.st.items && this.st.items['i' + i]) || 'h'; }
  worn() { return ITEMS.filter((_, i) => this.item(i) === 'ivy' || this.item(i) === 'aj').length; }

  onState(v) {
    const prev = this.st;
    this.st = { items: v.items || {}, power: v.power ?? 1, dead: v.dead || 0, won: v.won || 0 };
    // Sounds for changes the other phone made.
    for (let i = 0; i < ITEMS.length; i++) {
      const a = (prev.items && prev.items['i' + i]) || 'h', b = this.item(i);
      if (a === b) continue;
      if (this.role === 'ivy') {
        if (b === 'ivy' || b === 'aj') { this.ctx.fx.play('wear'); this.ctx.fx.buzz(15); this.gearOn(b); }
        else if (b[0] === 'f') {
          const from = this.hand && this.hand.i === i ? this.hand : this.posOf(i, a);
          this.falls.push({ i, x: +b.slice(1), y0: from.y, t: 0 });
          this.ctx.fx.play('drop', { vol: 0.8 });
        }
      }
    }
    if (this.st.power !== this.lastPower) {
      if (this.st.power === 0) { this.flicker = 0.9; this.ctx.fx.play('flicker'); }
      else { this.ctx.fx.play('torch_on'); this.flicker = 0; }
      this.lastPower = this.st.power;
    }
    if (v.won && !prev.won) {
      this.wonLocal = performance.now();
      this.confettiAt = performance.now() + 700;
      this.ctx.fx.play('power_on'); this.ctx.fx.buzz(40);
    }
  }

  onLive(v) {
    // ignore a stray sample left over from another round
    if (this.role === 'aj') { if ('on' in v) this.beamTrack.push({ t: v.t, x: v.x, y: v.y, on: v.on }); }
    else if ('i' in v) this.handTrack.push({ t: v.t, x: v.x, y: v.y, i: v.i, d: v.d });
  }

  phase(p) {
    if (p === 'play') {
      this.ctx.countTip(this.role === 'ivy'
        ? (this.ctx.motionOK() ? 'Hold your phone comfortably, then tilt to aim. You can drag the light too.' : 'Drag on your screen to aim.')
        : 'Get ready to grab.');
      this.buildControls();
      if (!this.ambience) this.ambience = this.ctx.fx.loop('wind_loop', 0.5).start();
    }
    if (p === 'clue') this.ctx.controls.innerHTML = '';
  }

  start() {
    this.ctx.countTip('');
    if (this.role === 'ivy' && this.ctx.answers) this.beam.on = 1;
  }

  stop() { if (this.ambience) this.ambience.stop(); }

  buildControls() {
    const c = this.ctx.controls;
    c.innerHTML = '';
    if (this.role !== 'ivy') {
      this.chip = document.createElement('div'); this.chip.className = 'ctl-row';
      c.append(this.chip);
      return;
    }
    const row = document.createElement('div'); row.className = 'ctl-row';
    row.innerHTML = `<div class="chip" id="r1-charge" hidden></div><button class="big-ctl" id="r1-crank" hidden>Wind it up</button>`;
    c.append(row);
    const crank = row.querySelector('#r1-crank');
    crank.onpointerdown = e => { e.preventDefault(); crank.classList.add('on'); this.crank(0.12); };
    crank.onpointerup = crank.onpointercancel = () => crank.classList.remove('on');
  }

  // Sparks and a little scale punch on the figure that just got dressed.
  gearOn(who) {
    const f = FIG[who];
    this.fxp.emit({ x: f.x, y: f.y - 90, n: 14, kind: 'spark', w: 18, h: 30 });
    this.punch[who].hit(0.12);
  }

  // ---------------------------------------------------------------- Ivy: flashlight
  crank(amount) {
    if (this.role !== 'ivy' || !this.running || this.st.power === 1 || this.flicker > 0) return;
    this.charge = Math.min(1, this.charge + amount);
    this.ctx.fx.pick('crank', 3, { rate: 0.9 + this.charge * 0.3 }); this.ctx.fx.buzz(12);
    if (this.charge >= 1) {
      this.charge = 0;
      this.ctx.net.patch('r1', { power: 1 });
    }
  }

  updateIvy(dt) {
    const s = this.ctx.sensors;
    if (this.touchBeam) {
      // A finger on the screen always wins: the light sits just above it.
      this.beam.x = this.touchBeam.x; this.beam.y = this.touchBeam.y;
    } else if (s.live()) {
      if (s.cal !== this.calSeen) { this.calSeen = s.cal; this.mid = { ...MID }; }   // re-centred: back to the middle
      const t = s.tilt();
      // About 21° of tilt reaches the floor and 13° the hooks, from any hold.
      const tx = clamp(this.mid.x + t.x * GAIN_X, 10, 350), ty = clamp(this.mid.y + t.y * GAIN_Y, 24, 630);
      this.beam.x += (tx - this.beam.x) * Math.min(1, dt * 18);
      this.beam.y += (ty - this.beam.y) * Math.min(1, dt * 18);
    }
    this.beam.on = this.st.power === 1 ? 1 : 0;
    this.ctx.net.live({ x: Math.round(this.beam.x), y: Math.round(this.beam.y), on: this.beam.on });

    // The flashlight dies after the 2nd and 4th item go on.
    const w = this.worn();
    const due = (w >= 2 && this.st.dead < 1) || (w >= 4 && this.st.dead < 2);
    if (due && w < ITEMS.length && this.st.power === 1) {
      if (!this.dieAt) this.dieAt = this.t + 1.3;
      if (this.t >= this.dieAt) {
        this.dieAt = 0; this.charge = 0;
        this.ctx.net.patch('r1', { power: 0, dead: this.st.dead + 1 });
      }
    }
    const dead = this.st.power === 0;
    const chip = document.getElementById('r1-charge'), crank = document.getElementById('r1-crank');
    if (chip) {
      chip.hidden = !dead;
      chip.textContent = this.ctx.motionOK() ? `Shake to wind it up · ${Math.round(this.charge * 100)}%` : `${Math.round(this.charge * 100)}%`;
      crank.hidden = !dead || this.ctx.motionOK();
    }
  }

  // ---------------------------------------------------------------- AJ: carrying
  lit(x, y, slack = 6) {
    const b = this.beamNow();
    if (this.ctx.answers) return true;
    return b.on && Math.hypot(x - b.x, y - b.y) < BEAM_R + slack;
  }

  beamNow() {
    if (this.role === 'ivy') return this.beam;
    const s = this.beamTrack.at(this.ctx.now(), ['x', 'y']);
    return s ? { x: s.x, y: s.y, on: s.on && this.st.power === 1 } : { x: -999, y: -999, on: 0 };
  }

  posOf(i, where = this.item(i)) {
    const t = ITEMS[i];
    if (where === 'h') return { x: hookX(i), y: HOOK_Y + t.h * (0.5 - t.ay) };
    if (where[0] === 'f') return { x: +where.slice(1), y: FLOOR_Y - 12 };
    const f = FIG[where];
    return { x: f.x, y: f.y - 84 };
  }

  hit(p) {
    for (let i = ITEMS.length - 1; i >= 0; i--) {
      const w = this.item(i);
      if (w === 'ivy' || w === 'aj') continue;
      const c = this.posOf(i), t = ITEMS[i];
      const hw = (w[0] === 'f' ? t.h : t.w) / 2 + 10, hh = (w[0] === 'f' ? t.w : t.h) / 2 + 10;
      if (Math.abs(p.x - c.x) < hw && Math.abs(p.y - c.y) < hh) return i;
    }
    return -1;
  }

  down(p) {
    if (!this.running) return;
    if (this.role === 'ivy') {
      // Dragging aims the light too, with or without motion.
      this.touchBeam = { x: clamp(p.x, 0, 360), y: clamp(p.y - 70, 20, 630) };
      return;
    }
    this.finger = { x: p.x, y: p.y, d: 1 };
    const i = this.hit(p);
    if (i < 0) return;
    const c = this.posOf(i);
    if (!this.lit(c.x, c.y, 14)) {
      this.ctx.fx.play('nope', { vol: 0.5 });
      if (this.t - this.tooDarkT > 3) { this.tooDarkT = this.t; this.ctx.toast("Too dark to grab that. Ivy, shine it here."); }
      return;
    }
    this.carry = { i, x: p.x, y: p.y - 30, dark: 0 };
    this.ctx.fx.play('grab'); this.ctx.fx.buzz(10);
  }

  move(p) {
    if (this.role === 'ivy') {
      if (this.touchBeam) this.touchBeam = { x: clamp(p.x, 0, 360), y: clamp(p.y - 70, 20, 630) };
      return;
    }
    if (this.finger) this.finger = { x: p.x, y: p.y, d: 1 };
    if (this.carry) { this.carry.x = clamp(p.x, 10, 350); this.carry.y = clamp(p.y - 30, 20, FLOOR_Y - 10); }
  }

  up(p) {
    if (this.role === 'ivy') {
      // With motion on, letting go hands the light back to tilt from where the finger
      // left it. Without motion it simply stays put.
      const s = this.ctx.sensors;
      if (this.touchBeam && s.live()) {
        const t = s.tilt();
        this.calSeen = s.cal;
        this.mid = { x: this.beam.x - t.x * GAIN_X, y: this.beam.y - t.y * GAIN_Y };
        this.touchBeam = null;
      }
      return;
    }
    this.finger = this.finger ? { ...this.finger, d: 0 } : null;
    if (!this.carry) return;
    const c = this.carry; this.carry = null;
    const t = ITEMS[c.i];
    for (const who of ['ivy', 'aj']) {
      const f = FIG[who];
      if (Math.hypot(c.x - f.x, c.y - (f.y - 95)) < 78) {
        if (who === t.who) {
          this.ctx.net.write(`r1/items/i${c.i}`, who);
          this.ctx.fx.play('wear'); this.ctx.fx.buzz(25);
          this.gearOn(who);
          this.checkWin(c.i, who);
        } else {
          this.ctx.fx.play('nope'); this.ctx.fx.buzz(30);
          this.ctx.toast(`That one's ${who === 'ivy' ? "AJ's" : "Ivy's"}. Match the colors.`);
          this.dropAt(c, f.x + (who === 'ivy' ? 60 : -60));
        }
        return;
      }
    }
    this.dropAt(c, c.x);
  }

  dropAt(c, x) {
    x = Math.round(clamp(x, 24, 336));
    this.falls.push({ i: c.i, x, y0: c.y, t: 0 });
    this.ctx.net.write(`r1/items/i${c.i}`, 'f' + x);
    this.ctx.fx.play('drop'); this.ctx.fx.buzz(15);
  }

  checkWin(justI, who) {
    let n = 0;
    for (let i = 0; i < ITEMS.length; i++) {
      const w = i === justI ? who : this.item(i);
      if (w === 'ivy' || w === 'aj') n++;
    }
    if (n === ITEMS.length && !this.st.won) {
      this.ctx.net.patch('r1', { won: Math.round(this.ctx.now()), power: 1 });
      setTimeout(() => this.ctx.complete(), 2900);
    }
  }

  updateAJ(dt) {
    if (this.carry) {
      if (this.lit(this.carry.x, this.carry.y)) this.carry.dark = 0;
      else {
        this.carry.dark += dt;
        if (this.carry.dark > (this.st.power ? 0.45 : 0.15)) {
          const c = this.carry; this.carry = null;
          this.dropAt(c, c.x);
          this.ctx.toast('It slipped in the dark. Light it up again.');
        }
      }
    }
    const f = this.finger || { x: -99, y: -99, d: 0 };
    const c = this.carry;
    this.ctx.net.live({ x: Math.round(c ? c.x : f.x), y: Math.round(c ? c.y : f.y), i: c ? c.i : -1, d: f.d || 0 });
    if (this.chip) {
      this.chip.innerHTML = this.st.power === 0 && !this.st.won
        ? '<div class="chip">The flashlight died. Ivy is winding it up…</div>' : '';
    }
  }

  update(dt) {
    if (this.flicker > 0) this.flicker = Math.max(0, this.flicker - dt);
    if (this.st.won) return;
    if (this.role === 'ivy') this.updateIvy(dt); else this.updateAJ(dt);
  }

  // ---------------------------------------------------------------- drawing
  // ---------------------------------------------------------------- live 3D
  // The room is a Blender model (assets/models/room.glb); the dolls and gear are
  // paper cut-outs standing in it. The flashlight is a real spotlight. The camera
  // matches the 2D board mapping at the back wall, so touches still line up.
  async setup3d(root) {
    const T = gl.T, sc = new T.Scene(), art = this.ctx.art, loader = new T.TextureLoader();
    sc.add(gl.shadows(root));
    const tex = async key => {
      const m = art.meta[key]; if (!m) return null;
      const base = await (TEXC[m.f] || (TEXC[m.f] = loader.loadAsync(asset('assets/art/' + m.f))));
      base.colorSpace = T.SRGBColorSpace;
      if (!m.sw) return base;
      const t = base.clone(); t.needsUpdate = true;
      t.repeat.set(m.sw / base.image.width, m.sh / base.image.height);
      t.offset.set(m.sx / base.image.width, 1 - (m.sy + m.sh) / base.image.height);
      return t;
    };
    const cut = async (key, w, h) => {
      const map = await tex(key);
      const mesh = new T.Mesh(new T.PlaneGeometry(w * U3, h * U3),
        new T.MeshStandardMaterial({ map, alphaTest: 0.5, roughness: 0.95, side: T.DoubleSide }));
      mesh.customDepthMaterial = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking, map, alphaTest: 0.5 });
      mesh.castShadow = true; mesh.receiveShadow = true; sc.add(mesh);
      return mesh;
    };
    const G = { sc, cam: new T.PerspectiveCamera(30, 1, 0.5, 40), items: [], worn: {}, figs: {}, letters: [] };
    for (const [i, t] of ITEMS.entries()) {
      G.items[i] = await cut('r1_' + t.k, t.w, t.h);
      G.worn[i] = await cut('r1_' + t.k + '_on', 96, 176);
    }
    for (const who of ['ivy', 'aj']) G.figs[who] = await cut('r1_fig_' + who, 96, 176);
    const word = this.ctx.text.word, step = 33, x0 = 180 - (word.length - 1) * step / 2;
    for (let k = 0; k < word.length; k++) {
      if (word[k] === ' ') continue;
      // Felt bunting, one pennant a letter. The pennants hang blank until the round is
      // won; the words must not be readable before then. (Older art: painted letters.)
      const flags = !!art.meta['flag_' + word[k]];
      const full = await cut((flags ? 'flag_' : 'paint_') + word[k], 40, 40);
      const blank = flags && art.meta.flagb_0 ? await cut('flagb_' + (word.charCodeAt(k) - 65) % 5, 40, 40) : null;
      const rot = -((k * 37) % 7 - 3) * 0.012;
      full.rotation.z = rot; full.visible = false;
      if (blank) { blank.rotation.z = rot; place(blank, x0 + k * step, 222, 0.03); }
      G.letters.push({ full, blank, x: x0 + k * step, n: G.letters.length });
    }
    G.amb = new T.AmbientLight(0x9fb4d8, 0.05); sc.add(G.amb);
    G.moon = new T.PointLight(0x9db8e8, 0.5, 7, 1.6); G.moon.position.set(0.7, -0.9, 0.9); sc.add(G.moon);
    G.lamp = new T.PointLight(0xffd9a0, 0, 16, 1.2); G.lamp.position.set(1.8, -1.6, 3.6); sc.add(G.lamp);
    sc.background = new T.Color(0x0b0806);
    root.traverse(o => { if (o.isMesh) for (const m of [].concat(o.material)) if (m.name === 'glow_#F6D58A') G.shade = m; });
    G.spot = new T.SpotLight(0xffe6b8, 0, 30, 0.12, 0.72, 1.0); G.spot.position.set(1.8, -4.4, 7.5);
    G.spot.castShadow = true; G.spot.shadow.mapSize.set(1024, 1024); G.spot.shadow.bias = -0.0006;
    sc.add(G.spot, G.spot.target);
    // a soft halo on every garland bulb (same places the Blender swag puts them)
    const hc = document.createElement('canvas'); hc.width = hc.height = 64;
    const hg = hc.getContext('2d'), gr = hg.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,226,160,0.95)'); gr.addColorStop(0.22, 'rgba(255,205,120,0.38)'); gr.addColorStop(1, 'rgba(255,190,100,0)');
    hg.fillStyle = gr; hg.fillRect(0, 0, 64, 64);
    const ht = new T.CanvasTexture(hc); ht.colorSpace = T.SRGBColorSpace;
    G.halos = [];
    for (let k = 2; k < 61; k += 4) {
      const x = -30 + 7 * k, y = 20 + 22 * Math.sin(Math.PI * (x + 20) / 400), kk = (D3 - 2.24) / D3;
      const h = new T.Sprite(new T.SpriteMaterial({ map: ht, blending: T.AdditiveBlending, depthWrite: false, transparent: true }));
      h.position.set((180 + (x - 180) * kk) * U3, -(320 + (y - 320) * kk) * U3, 2.27); h.scale.setScalar(0.34);
      sc.add(h); G.halos.push(h);
    }
    this.g3 = G;
  }

  view3d(dt) {
    const G = this.g3, st = this.ctx.stage, T = gl.T;
    // camera: the wall plane fills the same rectangle as the 2D board
    const visH = st.H / st.s * U3;
    G.cam.fov = 2 * Math.atan(visH / 2 / D3) * 180 / Math.PI;
    const t = this.ctx.sensors.live() && !this.ctx.fx.reduced ? this.ctx.sensors.tilt() : { x: 0, y: 0 };
    this.par = this.par || { x: 0, y: 0 };
    this.par.x += (clamp(t.x * 0.9, -0.3, 0.3) - this.par.x) * Math.min(1, dt * 5);
    this.par.y += (clamp(-t.y * 0.6, -0.2, 0.2) - this.par.y) * Math.min(1, dt * 5);
    G.cam.position.set(1.8 + this.par.x, -3.2 + this.par.y, D3);
    const f = 1 / Math.tan(G.cam.fov * Math.PI / 360), aspect = st.W / st.H;
    // a little life: the dolls breathe and sway about their feet, and bounce when dressed
    const now = performance.now() / 1000, calm = this.ctx.fx.reduced, sway = {};
    for (const [n, who] of ['ivy', 'aj'].entries()) {
      const r = calm ? 0 : 0.014 * Math.sin(now * 0.9 + n * 2.3), s = (calm ? 1 : 1 + 0.006 * Math.sin(now * 1.7 + n)) * this.punch[who].scale;
      sway[who] = { r, s, x: -88 * s * Math.sin(r), y: 88 * s * Math.cos(r) };
    }
    // gear
    const c = this.carriedNow();
    for (const [i, it] of ITEMS.entries()) {
      const w = this.item(i), mesh = G.items[i], worn = w === 'ivy' || w === 'aj';
      mesh.visible = !worn; G.worn[i].visible = worn;
      mesh.rotation.z = 0;
      if (worn) { const fg = FIG[w], sw = sway[w]; place(G.worn[i], fg.x + sw.x, fg.y - sw.y, 1.27, sw.s); G.worn[i].rotation.z = sw.r; continue; }
      if (c && c.i === i) { place(mesh, c.x, c.y, 0.7, 1.08); continue; }
      if (w === 'h') {
        const d = it.h * (0.5 - it.ay), th = calm ? 0 : 0.03 * Math.sin(now * 1.15 + i * 1.7);
        place(mesh, hookX(i) + d * Math.sin(th), HOOK_Y + d * Math.cos(th), 0.22); mesh.rotation.z = th;
        continue;
      }
      const fall = this.falls.find(q => q.i === i);
      let y = FLOOR_Y - 12, k = 1;
      if (fall) {
        fall.t += dt; k = Math.min(1, fall.t / 0.42);
        y = fall.y0 + (FLOOR_Y - 12 - fall.y0) * ease.out(k) ** 0.6;
        if (k >= 1) {
          this.fxp.emit({ x: +w.slice(1), y: FLOOR_Y - 4, n: 7, kind: 'snow', w: 14, h: 2, angle: -Math.PI / 2, cone: 2.4, speed: 0.9 });
          this.falls.splice(this.falls.indexOf(fall), 1);
        }
      }
      place(mesh, +w.slice(1), y, 1.2); mesh.rotation.z = -k * (i % 2 ? 1.2 : -1.2);
    }
    for (const who of ['ivy', 'aj']) {
      this.punch[who].update(dt);
      const sw = sway[who];
      place(G.figs[who], FIG[who].x + sw.x, FIG[who].y - sw.y, 1.25, sw.s); G.figs[who].rotation.z = sw.r;
    }
    // light: the beam, then the room lights when the round is won
    const b = this.beamNow();
    let on = b.on && !this.st.won;
    if (this.flicker > 0) on = on && Math.random() < 0.5;
    G.spot.intensity = on ? 15 : 0;      // 95 washed everything under the beam out to white
    G.spot.target.position.set(b.x * U3, -b.y * U3, 0);
    G.spot.angle = Math.atan(BEAM_R * 1.2 * U3 / G.spot.position.distanceTo(G.spot.target.position));
    let lightsOn = this.ctx.answers ? 0.45 : 0;
    if (this.st.won) {
      const s = this.wonLocal ? (performance.now() - this.wonLocal) / 1000 : 9;
      lightsOn = s < 0.25 ? 0.6 : s < 0.4 ? 0 : s < 0.55 ? 0.7 : s < 0.7 ? 0.1 : Math.min(1, (s - 0.7) / 1.1);
    }
    G.amb.intensity = 0.03 + lightsOn * 0.77; G.lamp.intensity = lightsOn * 26;
    // the words: lettered pennants pop in one by one once the lights are back
    const sWon = this.st.won ? (this.wonLocal ? (performance.now() - this.wonLocal) / 1000 : 9) : -1;
    for (const L of G.letters) {
      const t = sWon < 0 ? -1 : sWon - (1.0 + L.n * 0.11), show = !!this.ctx.answers || t >= 0;
      L.full.visible = show; if (L.blank) L.blank.visible = !show;
      if (show) place(L.full, L.x, 222, 0.03, t >= 0 && t < 0.6 ? 1 + 0.3 * Math.exp(-t * 7) * Math.cos(t * 20) : 1);
    }
    G.halos.forEach((h, i) => { h.material.opacity = 0.62 + 0.3 * Math.sin(now * 1.3 + i * 2.1) * Math.sin(now * 0.37 + i); });
    if (G.shade) G.shade.emissiveIntensity = lightsOn * 1.4;
    gl.render(G.sc, G.cam, st, 0, 0, [-(f / aspect) * this.par.x / D3, -f * this.par.y / D3]);
  }

  draw(dt) {
    const { stage, art } = this.ctx;
    const g = stage.g;
    stage.fit(0, 0);
    const live = !!this.g3;
    if (live) { stage.clear(); this.view3d(dt); stage.board(); this.drawAir(g, dt); }
    if (!live) {
    stage.clear('#1a120c');
    stage.board();
    const v = stage.view();
    g.fillStyle = '#2a1d14'; g.fillRect(v.x0, v.y0, v.x1 - v.x0, v.y1 - v.y0);
    art.draw(g, 'r1_room', 180, 320, { w: 360, h: 640, ph: '#3a2a1e' });
    if (!art.has('r1_room')) this.drawRoomStandIn(g);

    this.drawSign(g);
    // hooks and hanging gear
    for (let i = 0; i < ITEMS.length; i++) if (this.item(i) === 'h' && !this.isCarried(i)) this.drawItem(g, i, hookX(i), HOOK_Y, { ay: ITEMS[i].ay });
    // floor
    for (let i = 0; i < ITEMS.length; i++) {
      const w = this.item(i);
      if (w[0] !== 'f' || this.isCarried(i)) continue;
      const fall = this.falls.find(f => f.i === i);
      if (fall) {
        fall.t += dt;
        const k = Math.min(1, fall.t / 0.42);
        const y = fall.y0 + (FLOOR_Y - 12 - fall.y0) * ease.out(k) ** 0.6;
        this.drawItem(g, i, +w.slice(1), y, { rot: k * (i % 2 ? 1.2 : -1.2) });
        if (k >= 1) {
          this.fxp.emit({ x: +w.slice(1), y: FLOOR_Y - 4, n: 7, kind: 'snow', w: 14, h: 2, angle: -Math.PI / 2, cone: 2.4, speed: 0.9 });
          this.falls.splice(this.falls.indexOf(fall), 1);
        }
      } else this.drawItem(g, i, +w.slice(1), FLOOR_Y - 12, { rot: i % 2 ? 1.2 : -1.2 });
    }
    // figures with worn gear
    for (const who of ['ivy', 'aj']) {
      const f = FIG[who];
      this.punch[who].update(dt);
      punchAbout(g, this.punch[who], f.x, f.y, () => {
        art.draw(g, 'r1_fig_' + who, f.x, f.y, { w: 96, h: 176, ax: 0.5, ay: 1, ph: COLORS[who] });
        // worn gear: each piece is drawn in the doll's own frame, so it lands in place
        for (const part of ['scarf', 'mitts', 'hat']) {
          const i = ITEMS.findIndex(t => t.k === `${part}_${who}`);
          if (this.item(i) === who) art.draw(g, `r1_${part}_${who}_on`, f.x, f.y, { w: 96, h: 176, ax: 0.5, ay: 1, ph: 'rgba(0,0,0,0)' });
        }
      });
    }
    // carried gear
    const c = this.carriedNow();
    if (c) this.drawItem(g, c.i, c.x, c.y, { lift: true });
    // foreground garland, nearest the camera: drifts a little with tilt (parallax)
    if (art.has('r1_front')) {
      const t = this.ctx.sensors.live() ? this.ctx.sensors.tilt() : { x: 0, y: 0 };
      this.par = this.par || { x: 0, y: 0 };
      this.par.x += (Math.max(-9, Math.min(9, t.x * 22)) - this.par.x) * Math.min(1, dt * 6);
      this.par.y += (Math.max(-6, Math.min(6, t.y * 14)) - this.par.y) * Math.min(1, dt * 6);
      art.draw(g, 'r1_front', 180 + this.par.x, 320 + this.par.y, { w: 372, h: 662 });
    }

    this.drawDark(g, dt);
    }
    if (this.confettiAt && performance.now() >= this.confettiAt) {
      this.confettiAt = 0;
      this.fxp.emit({ x: 180, y: 150, n: 28, kind: 'paper', w: 150, h: 20, angle: -Math.PI / 2, cone: 1.6, speed: 0.8 });
      this.fxp.emit({ x: 180, y: 20, n: 16, kind: 'paper', w: 170, h: 10, drift: true });
    }
    this.fxp.update(dt);
    this.fxp.draw(g);

    // AJ's finger on Ivy's screen, so she can follow it over a call
    if (this.role === 'ivy' && this.running && !this.st.won) {
      const h = this.handTrack.at(this.ctx.now(), ['x', 'y']);
      this.hand = h;
      if (h && (h.d || h.i >= 0) && h.x > -50) {
        stage.board();
        art.draw(g, 'glove', h.x, h.y + (h.i >= 0 ? 30 : 0), { w: 34, h: 34, alpha: 0.9, ph: 'rgba(140,207,242,0.75)' });
      }
    }
  }

  // Snow falling outside the window, and dust drifting through the beam.
  drawAir(g, dt) {
    if (this.ctx.fx.reduced) return;
    const fl = this.flakes || (this.flakes = Array.from({ length: 22 }, () => ({ x: 33 + Math.random() * 72, y: 59 + Math.random() * 54, v: 5 + Math.random() * 7, r: 0.45 + Math.random() * 0.6, p: Math.random() * 7 })));
    g.save(); g.fillStyle = 'rgba(232,240,255,0.85)';
    for (const f of fl) {
      f.y += f.v * dt; f.p += dt; f.x += Math.sin(f.p) * 2 * dt;
      if (f.y > 113) { f.y = 59; f.x = 33 + Math.random() * 72; }
      if ((f.x > 65.5 && f.x < 72.5) || (f.y > 84.5 && f.y < 90.5)) continue;   // behind the glazing bars
      g.beginPath(); g.arc(f.x, f.y, f.r, 0, 7); g.fill();
    }
    g.restore();
    const b = this.beamNow();
    if (!b.on || this.st.won) return;
    const ms = this.motes || (this.motes = Array.from({ length: 60 }, () => ({ x: Math.random() * 360, y: Math.random() * 640, vx: (Math.random() - 0.5) * 5, vy: -1.5 - Math.random() * 4, r: 0.45 + Math.random() * 0.8, p: Math.random() * 7 })));
    g.save(); g.globalCompositeOperation = 'lighter'; g.fillStyle = '#fff1cf';
    for (const m of ms) {
      m.p += dt * 0.8; m.x += (m.vx + Math.sin(m.p) * 3) * dt; m.y += m.vy * dt;
      if (m.y < -10) { m.y = 650; m.x = Math.random() * 360; }
      if (m.x < -10) m.x = 370; else if (m.x > 370) m.x = -10;
      const d = Math.hypot(m.x - b.x, m.y - b.y) / (BEAM_R * 1.1);
      if (d >= 1) continue;
      g.globalAlpha = (1 - d * d) * 0.5 * (0.6 + 0.4 * Math.sin(m.p * 3));
      g.beginPath(); g.arc(m.x, m.y, m.r, 0, 7); g.fill();
    }
    g.restore();
  }

  isCarried(i) {
    if (this.role === 'aj') return !!(this.carry && this.carry.i === i);
    const h = this.handTrack.last();
    return !!(h && h.i === i && this.item(i) !== 'ivy' && this.item(i) !== 'aj' && this.ctx.now() - h.t < 1500);
  }

  carriedNow() {
    if (this.role === 'aj') return this.carry;
    const h = this.handTrack.at(this.ctx.now(), ['x', 'y']);
    if (!h || h.i < 0 || !this.isCarried(h.i)) return null;
    return { i: h.i, x: h.x, y: h.y };
  }

  drawItem(g, i, x, y, o = {}) {
    const t = ITEMS[i];
    const scale = o.lift ? 1.08 : 1;
    this.ctx.art.draw(g, 'r1_' + t.k, x, y, {
      w: t.w * scale, h: t.h * scale, ay: o.ay ?? 0.5, rot: o.rot || 0, ph: COLORS[t.who],
    });
  }

  drawSign(g) {
    // Cut-paper letters pinned to the planks behind the gear. Hidden until the round is won.
    if (!this.st.won && !this.ctx.answers) return;
    const word = this.ctx.text.word, art = this.ctx.art;
    const step = 33, x0 = 180 - (word.length - 1) * step / 2;
    if (art.has('paint_A')) {
      for (let k = 0; k < word.length; k++) {
        if (word[k] === ' ') continue;
        const rot = ((k * 37) % 7 - 3) * 0.02;
        g.save(); g.globalAlpha = 0.35;
        art.draw(g, 'paint_' + word[k], x0 + k * step + 1.5, 224, { w: 40, h: 40, rot, ph: 'rgba(0,0,0,0)' });
        g.restore();
        art.draw(g, 'paint_' + word[k], x0 + k * step, 222, { w: 40, h: 40, rot });
      }
      return;
    }
    g.save();
    g.font = '600 38px Fraunces, Georgia, serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = 'rgba(246, 236, 214, 0.9)';
    for (let k = 0; k < word.length; k++) {
      g.save(); g.translate(x0 + k * step, 222); g.rotate(((k * 37) % 7 - 3) * 0.012);
      g.fillText(word[k], 0, 0); g.restore();
    }
    g.restore();
  }

  drawRoomStandIn(g) {
    // Grey-box only (no art yet): planks, window, floor.
    g.fillStyle = '#3d2c1f';
    for (let y = 0; y < 640; y += 40) { g.fillRect(0, y, 360, 38); }
    g.fillStyle = '#1d2a3a'; g.fillRect(24, 40, 90, 80);
    g.fillStyle = '#2b1c12'; g.fillRect(0, FLOOR_Y, 360, 40);
  }

  drawDark(g, dt) {
    const { stage } = this.ctx;
    const W = stage.cv.width, H = stage.cv.height;
    const d = this.dark;
    if (d.width !== W || d.height !== H) { d.width = W; d.height = H; }
    const k = stage.dpr * stage.s;
    const dg = d.getContext('2d');
    dg.setTransform(1, 0, 0, 1, 0, 0);
    dg.clearRect(0, 0, W, H);
    let A = this.ctx.answers ? 0.55 : 0.975;
    if (this.st.won) {
      const t = this.wonLocal ? (performance.now() - this.wonLocal) / 1000 : 9;
      A *= t < 0.25 ? 0.4 : t < 0.4 ? 1 : t < 0.55 ? 0.3 : t < 0.7 ? 0.9 : Math.max(0, 1 - (t - 0.7) / 1.1);
    }
    if (A <= 0.01) return;
    dg.fillStyle = `rgba(3, 7, 9, ${A})`;
    dg.fillRect(0, 0, W, H);
    dg.setTransform(k, 0, 0, k, stage.dpr * stage.ox, stage.dpr * stage.oy);
    dg.globalCompositeOperation = 'destination-out';
    const hole = (x, y, r, a) => {
      const gr = dg.createRadialGradient(x, y, r * 0.2, x, y, r);
      gr.addColorStop(0, `rgba(0,0,0,${a})`); gr.addColorStop(0.6, `rgba(0,0,0,${a * 0.85})`); gr.addColorStop(1, 'rgba(0,0,0,0)');
      dg.fillStyle = gr; dg.beginPath(); dg.arc(x, y, r, 0, 7); dg.fill();
    };
    hole(70, 80, 120, 0.28);                       // moonlight through the window
    for (const who of ['ivy', 'aj']) hole(FIG[who].x, FIG[who].y - 90, 70, 0.2);
    const b = this.beamNow();
    let on = b.on;
    if (this.flicker > 0) on = Math.random() < this.flicker * 0.7;
    if (on && !this.st.won) hole(b.x, b.y, BEAM_R * 1.25, 1);
    dg.globalCompositeOperation = 'source-over';
    stage.screen();
    g.drawImage(d, 0, 0, W / stage.dpr, H / stage.dpr);
    stage.board();
    if (on && !this.st.won) {
      g.save(); g.globalCompositeOperation = 'lighter';
      const gr = g.createRadialGradient(b.x, b.y, 4, b.x, b.y, BEAM_R * 1.2);
      gr.addColorStop(0, 'rgba(255, 214, 150, 0.22)'); gr.addColorStop(1, 'rgba(255, 214, 150, 0)');
      g.fillStyle = gr; g.beginPath(); g.arc(b.x, b.y, BEAM_R * 1.2, 0, 7); g.fill();
      g.restore();
    }
  }
}
