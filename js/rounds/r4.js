// Round 4, the toss. One long grill counter split across both phones, seen
// from the side. The cook flicks their phone to flip the piece off the grill; it
// flies off their screen and onto the other one, where the catcher tilts to
// slide their bowl under it. Six catches, alternating, fill six trays on the
// shelf: three on Ivy's phone, three on AJ's, and a lantern over each lights
// with its letter. Twice the grill flares up and the cook blows on the phone
// (or holds the lid) to put it out.
//
// A toss is deterministic: { s, t0 } fixes the whole arc, so both phones draw
// it with no streaming. The catcher's phone judges the catch.
//
// r4 state: n plated, turn (who cooks), flares done, fire 1 while flaring,
//           toss { id, s, t0, from }, res { id, hit, x }, miss, won
import { asset } from '../config.js?v=2612041152';
import { Round } from './base.js?v=2612041152';
import { gl } from '../gl.js?v=2612041152';
import { clamp, ease } from '../stage.js?v=2612041152';
import { Particles } from '../juice.js?v=2612041152';

const PAN_Y = 492, PAN_HALF = 48, FLIGHT = 1.3, APEX = 250;
const G = 8 * APEX / (FLIGHT * FLIGHT), VY = G * FLIGHT / 2;
const COOK_S = 2.0;
const SLOTS = [70, 180, 290];
const SHELF_Y = 128, LAMP_Y = 53, COOK_X = 180, FLARE_DX = 55;
const BITE_R = 0.267;          // half the height of the piece, in model units
const TONES = { shell: [0xf7a583, 0xf4703a], belly: [0xfbe6d8, 0xfbe9dc], tail: [0xee7c5c, 0xe2452a], sear: [0xf7a583, 0x7a3f1c] };   // just on the grill, done
const CAM_D = 28, CAM_LIFT = 10.8, LANE = 1.2;   // the camera looks down across the counter; LANE is how far out from the wall the toss happens
const WARM = [[292, 0.4], [188, 0.38], [428, 0.4], [532, 0.38]];   // food keeping warm at the back of the plate (board x, depth)
// The turner swings from the hand that holds it. GRIP is the hand on the model (across, up) from the middle of
// the blade; a full flick pitches the blade up by PITCH and rolls its face toward the viewer by ROLL.
const GRIP = [-0.825, 0.258], PITCH = 0.95, ROLL = 0.5, REACH = 0.1;
const smooth = u => u * u * (3 - 2 * u);
// How far through a flick the turner is, 0 (flat on the plate) to 1 (blade thrown up), by the seconds since the piece left it.
const swing = t => t < -0.05 || t > 0.85 ? 0 : t < 0.1 ? smooth((t + 0.05) / 0.15) : t < 0.3 ? 1 - 0.1 * (t - 0.1) / 0.2 : 0.9 * (1 - smooth((t - 0.3) / 0.55));
// How high the middle of the blade is off the plate at that point of the swing (the piece rides it up).
const bladeUp = sw => sw * REACH + (-GRIP[0] * Math.sin(sw * PITCH) - GRIP[1] * Math.cos(sw * PITCH)) * Math.cos(sw * ROLL) + GRIP[1];

const U3 = 0.01, KTEX = {};
let KPROPS = null;

export class R4 extends Round {
  constructor(ctx) {
    super(ctx);
    this.st = { n: 0, turn: 'ivy', flares: 0, fire: 0, toss: null, res: null, miss: 0, won: 0 };
    this.ox = this.role === 'ivy' ? 0 : 360;
    this.pan = 180;                // this phone's bowl, local x
    this.cook = 0;                 // seconds cooked
    this.flight = null;            // { id, s, t0, from, x0, x1 }
    this.judged = new Set();
    this.lid = 0;                  // seconds the lid has been held
    this.blow = 0;
    this.swipe = null;
    this.touchPan = null;
    this.plateAnim = {};
    this.hop = 0;
    this.fxp = new Particles();
    this.steamAcc = 0;
    this.sparkAcc = 0;
    this.wasFire = false;
    this.dipT = 9;                 // seconds since a catch landed in this phone's bowl
    this.volc = 0;                 // 0..1, how far the flare-up's stack has popped up
    this.listen(ctx.net.watch('r4', v => this.onState(v || {})));
    this.listen(ctx.sensors.on('flick', s => this.flick(s)));
    this.pointer({
      down: (p, e) => {
        if (this.cooking() && this.ready()) this.swipe = { y: p.y, t: e.timeStamp };
        else if (!this.ctx.motionOK()) this.touchPan = clamp(p.x - this.ox, 50, 310);
      },
      move: p => { if (this.touchPan != null) this.touchPan = clamp(p.x - this.ox, 50, 310); },
      up: (p, e) => {
        if (this.swipe) {
          const dy = this.swipe.y - p.y, dt = Math.max(16, e.timeStamp - this.swipe.t);
          const speed = dy / dt * 1000;
          this.swipe = null;
          if (dy > 30) this.flick(clamp((speed - 250) / 1500, 0, 1), true);
        }
      },
    });
  }

  async load() {
    await Promise.all([
      this.ctx.art.load(['r4_kitchen_ivy', 'r4_kitchen_aj', 'r4_bowl', 'r4_tool', 'r4_bite', 'r4_bite_raw', 'r4_plate', 'r4_lamp', 'r4_lamp_on', 'r4_volc', 'r4_fire', 'r4_lid', 'choc_*']),
      this.ctx.fx.load(['sizzle_loop', 'toss', 'flop', 'splat', 'flare', 'fire_loop', 'puff', 'plate',
        'letter1', 'letter2', 'letter3', 'letter4', 'letter5', 'letter6']),
    ]);
    if (await gl.init()) {
      try { await this.setup3d(await gl.load('kitchen')); } catch (e) { console.warn('kitchen model', e); this.g3 = null; }
    }
  }

  introExtra(el) {
    el.innerHTML = '';
    const mic = this.ctx.mic;
    const b = document.createElement('button');
    b.className = 'btn small';
    b.style.width = '100%';
    b.textContent = mic.ok ? 'Mic is on' : 'Turn on the mic (for blowing out flames)';
    b.disabled = !!mic.ok;
    b.onclick = async () => {
      this.ctx.fx.unlock();
      const ok = await mic.open(this.ctx.fx.ctx);
      mic.ok = ok;
      mic.close();     // reopened only during a flare-up
      b.textContent = ok ? 'Mic is on' : "No mic. You'll hold the lid instead.";
      b.disabled = true;
    };
    el.append(b);
  }

  cooking() { return this.st.turn === this.role && !this.st.won; }
  inFlight() { return !!this.flight && this.ctx.now() < this.flight.t0 + (FLIGHT + 0.6) * 1000; }
  ready() { return this.cooking() && !this.st.fire && !this.inFlight() && this.cook >= COOK_S && this.flareDone(); }
  flareDue() { return (this.st.n === 2 && this.st.flares < 1) || (this.st.n === 4 && this.st.flares < 2); }
  flareDone() { return !this.flareDue(); }

  onState(v) {
    const prev = this.st;
    this.st = {
      n: v.n || 0, turn: v.turn || 'ivy', flares: v.flares || 0, fire: v.fire || 0,
      toss: v.toss || null, res: v.res || null, miss: v.miss || 0, won: v.won || 0,
    };
    const t = this.st.toss;
    if (t && (!this.flight || this.flight.id !== t.id) && !(this.st.res && this.st.res.id === t.id && this.ctx.now() > t.t0 + FLIGHT * 1000 + 800)) {
      this.flight = this.arc(t);
      if (t.from !== this.role) this.ctx.fx.play('toss', { vol: 0.6, at: Math.max(0, (t.t0 - this.ctx.now()) / 1000) });
    }
    if (this.st.res && (!prev.res || prev.res.id !== this.st.res.id)) {
      const r = this.st.res;
      if (this.flight && this.flight.id === r.id) this.flight.res = r;
      if (r.hit) {
        this.plateAnim[this.st.n - 1] = performance.now();
        if (this.flight && this.flight.id === r.id && this.flight.from !== this.role) this.dipT = 0;
        this.ctx.fx.play('plate', { at: 0.25 }); this.ctx.fx.play('letter' + Math.max(1, this.st.n), { at: 0.45 });
      }
    }
    if (this.st.fire && !prev.fire) { this.ctx.fx.play('flare'); this.ctx.fx.buzz(50); this.startFire(); }
    if (!this.st.fire && prev.fire) { this.ctx.fx.play('puff'); this.stopFire(); }
    if (this.st.turn !== prev.turn || this.st.n !== prev.n || (this.st.res && (!prev.res || prev.res.id !== this.st.res.id))) this.cook = 0;
    if (v.won && !prev.won) {
      this.wonLocal = performance.now();
      for (const x of SLOTS) this.fxp.emit({ x: this.ox + x, y: SHELF_Y - 20, n: 12, kind: 'paper', w: 16, h: 6, angle: -Math.PI / 2, cone: 1.8 });
      this.fxp.emit({ x: this.ox + 180, y: 40, n: 14, kind: 'paper', w: 160, h: 8, drift: true });
    }
  }

  // World-space arc for a toss.
  arc(t) {
    const fromIvy = t.from === 'ivy';
    const x0 = fromIvy ? 180 : 540;
    const x1 = fromIvy ? 400 + t.s * 290 : 320 - t.s * 290;
    return { id: t.id, s: t.s, t0: t.t0, from: t.from, x0, x1 };
  }

  posAt(f, tms) {
    const k = clamp((tms - f.t0) / 1000, 0, FLIGHT + 0.6);
    const tt = Math.min(k, FLIGHT);
    const x = f.x0 + (f.x1 - f.x0) * (tt / FLIGHT);
    let y = PAN_Y - 12 - VY * tt + 0.5 * G * tt * tt;
    let rot = (tt / FLIGHT) * Math.PI * 2 * (f.from === 'ivy' ? 1 : -1);
    if (k > FLIGHT) {
      const r = f.res;
      if (r && !r.hit) { y += 0.5 * G * (k - FLIGHT) ** 2 + 260 * (k - FLIGHT); rot += (k - FLIGHT) * 3; }
      if (r && r.hit) y = PAN_Y - 12;
    }
    return { x, y, rot, k };
  }

  // 0..1: the cook's turner mid-flick (a toss, or the small hop of a flick that was too soft).
  swingNow() {
    const f = this.flight, toss = f && f.from === this.role ? swing((this.ctx.now() - f.t0) / 1000) : 0;
    const soft = this.hop > 0 ? 0.3 * Math.sin(Math.min(1, (0.5 - this.hop) / 0.3) * Math.PI) : 0;
    return Math.max(toss, soft);
  }

  phase(p) {
    if (p === 'play') {
      this.ctx.countTip(this.ctx.motionOK() ? 'Hold your phone flat-ish, like a tray.' : 'Swipe up to toss. Drag the bowl to catch.');
      this.buildControls();
      if (!this.sizzle) this.sizzle = this.ctx.fx.loop('sizzle_loop', 0).start();
    }
    if (p === 'clue') { this.ctx.controls.innerHTML = ''; this.stop(); }
  }

  start() { this.ctx.countTip(''); }
  stop() {
    if (this.sizzle) { this.sizzle.stop(); this.sizzle = null; }
    this.stopFire();
    this.ctx.mic.close();
  }

  buildControls() {
    const c = this.ctx.controls;
    c.innerHTML = `<div class="ctl-row"><div class="chip" id="r4-say"></div></div>
      <div class="ctl-row" id="r4-lidrow" hidden><button class="big-ctl" id="r4-lid">Hold the lid</button></div>`;
    const lid = c.querySelector('#r4-lid');
    lid.onpointerdown = e => { e.preventDefault(); try { lid.setPointerCapture(e.pointerId); } catch { /* fine */ } this.lidDown = true; lid.classList.add('on'); this.ctx.fx.buzz(10); };
    lid.onpointerup = lid.onpointercancel = () => { this.lidDown = false; lid.classList.remove('on'); };
  }

  async startFire() {
    if (!this.cooking()) return;
    this.fireLoop = this.ctx.fx.loop('fire_loop', 0.55).start();
    if (this.ctx.mic.ok) {
      const ok = await this.ctx.mic.open(this.ctx.fx.ctx);
      if (!ok) this.ctx.mic.ok = false;
    }
  }

  stopFire() {
    if (this.fireLoop) { this.fireLoop.stop(); this.fireLoop = null; }
    this.ctx.mic.close();
    this.lid = 0; this.blow = 0; this.lidDown = false;
  }

  flick(s, touch) {
    if (!this.running || !this.ready()) return;
    if (!touch && !this.ctx.motionOK()) return;
    if (s < 0.1) {
      this.hop = 0.5; this.ctx.fx.play('toss', { vol: 0.4, rate: 1.3 });
      this.ctx.toast('A bit harder: send it across.');
      return;
    }
    const id = Math.round(this.ctx.now());
    const t0 = Math.round(this.ctx.now() + 150);
    this.ctx.net.patch('r4', { toss: { id, s: +s.toFixed(3), t0, from: this.role }, turn: this.role });
    this.flight = this.arc({ id, s, t0, from: this.role });
    this.ctx.fx.play('toss'); this.ctx.fx.buzz(25);
  }

  update(dt) {
    if (this.st.won) return;
    const s = this.ctx.sensors;
    // the bowl follows tilt (or a finger); it waits mid-counter while this phone cooks
    const target = this.cooking() && !this.inFlight() ? 180
      : (this.ctx.motionOK() ? clamp(180 + s.tilt().x * 430, 50, 310) : (this.touchPan ?? this.pan));
    this.pan += (target - this.pan) * Math.min(1, dt * 14);
    if (this.hop > 0) this.hop = Math.max(0, this.hop - dt);

    if (this.cooking() && !this.inFlight()) {
      if (this.flareDue() && !this.st.fire) {
        this.ctx.net.patch('r4', { fire: 1 });
        this.st.fire = 1;
      } else if (this.st.fire) {
        let out = false;
        if (this.lidDown) { this.lid += dt; out = this.lid > 1.1; }
        if (this.ctx.mic.an) { this.blow = this.ctx.mic.sample(dt); out = out || this.blow > 0.8; }
        if (out) {
          this.ctx.net.patch('r4', { fire: 0, flares: this.st.flares + 1 });
          this.st.fire = 0; this.st.flares += 1;
          this.ctx.fx.buzz(30);
        }
      } else this.cook += dt;
    }
    // the catcher judges a toss coming its way when it reaches pan height
    const f = this.flight;
    if (f && f.from !== this.role && !this.judged.has(f.id) && this.ctx.now() >= f.t0 + FLIGHT * 1000) {
      this.judged.add(f.id);
      const panW = this.ox + this.pan;
      const hit = Math.abs(f.x1 - panW) < PAN_HALF || this.ctx.answers;
      const me = this.role, id = f.id, now = Math.round(this.ctx.now());
      this.ctx.net.tx('r4', cur => {
        cur = cur || {};
        if (!cur.toss || cur.toss.id !== id || (cur.res && cur.res.id === id)) return undefined;
        cur.res = { id, hit, x: Math.round(f.x1) };
        if (hit) { cur.n = (cur.n || 0) + 1; cur.turn = me; if (cur.n >= 6) cur.won = now; }
        else cur.miss = (cur.miss || 0) + 1;
        return cur;
      }).then(r => {
        if (r.committed && r.snapshot.val().won === now) setTimeout(() => this.ctx.complete(), 2800);
      }).catch(() => {});
      this.ctx.fx.play(hit ? 'flop' : 'splat'); this.ctx.fx.buzz(hit ? 30 : 15);
      if (!hit) this.ctx.toast(Math.abs(f.x1 - panW) < PAN_HALF * 2 ? 'So close! Another one is coming.' : 'Missed. Another one is coming.');
    }
    this.say();
  }

  say() {
    const el = document.getElementById('r4-say'), row = document.getElementById('r4-lidrow');
    if (!el) return;
    const other = this.role === 'ivy' ? 'AJ' : 'Ivy';
    let msg = '';
    if (this.cooking()) {
      if (this.st.fire) msg = this.ctx.mic.an ? this.ctx.text.flare : this.ctx.text.flare_touch;
      else if (this.inFlight()) msg = 'In the air…';
      else if (this.cook < COOK_S) msg = 'Cooking…';
      else msg = this.ctx.motionOK() ? `Flick your phone up to toss it to ${other}!` : `Swipe up to toss it to ${other}!`;
    } else if (this.st.fire) msg = `${other}'s grill is flaring up!`;
    else if (this.inFlight()) msg = 'Catch it!';
    else msg = `${other} is cooking. Get your bowl ready.`;
    el.textContent = msg;
    row.hidden = !(this.cooking() && this.st.fire);
  }

  // ---------------------------------------------------------------- drawing
  // ---------------------------------------------------------------- live 3D
  // The counter and everything on it are Blender models (assets/models/
  // kitchen.glb), one counter across both phones. The camera sits a little high
  // and its projection is skewed so the back wall still matches the 2D board.
  async setup3d(root) {
    const T = gl.T, sc = new T.Scene(), art = this.ctx.art, loader = new T.TextureLoader();
    if (!KPROPS) {
      const take = n => { const o = root.getObjectByName(n); if (o) o.removeFromParent(); return o; };
      KPROPS = {};
      for (const n of ['bowl', 'tool', 'bite', 'plate', 'lid', 'volcano', 'lantern', 'flame']) KPROPS[n] = take(n);
    }
    sc.add(gl.shadows(root)); sc.background = new T.Color(0x14100d);
    sc.add(new T.HemisphereLight(0xfff0d8, 0x5a4a3c, 1.9));
    const key = new T.DirectionalLight(0xffe6c4, 2.3), cx = (this.ox + 180) * U3;
    key.position.set(cx - 2, 3.5, 9); key.target.position.set(cx, -3.4, 0); sc.add(key, key.target);
    key.castShadow = true; key.shadow.mapSize.set(2048, 2048);
    Object.assign(key.shadow.camera, { left: -4, right: 4, top: 5, bottom: -5, near: 1, far: 20 });
    key.shadow.bias = -0.0005; key.shadow.normalBias = 0.02; key.shadow.intensity = 0.5;      // soft shadows
    const tex = async k => {
      const m = art.meta[k]; if (!m) return null;
      const base = await (KTEX[m.f] || (KTEX[m.f] = loader.loadAsync(asset('assets/art/' + m.f))));
      base.colorSpace = T.SRGBColorSpace;
      if (!m.sw) return base;
      const t = base.clone(); t.needsUpdate = true;
      t.repeat.set(m.sw / base.image.width, m.sh / base.image.height);
      t.offset.set(m.sx / base.image.width, 1 - (m.sy + m.sh) / base.image.height);
      return t;
    };
    const own = o => { const c = gl.shadows(o.clone()); c.traverse(q => { if (q.isMesh) q.material = q.material.clone(); }); sc.add(c); return c; };
    const G = { sc, cam: new T.PerspectiveCamera(30, 1, 0.5, 60), bowl: own(KPROPS.bowl), tool: own(KPROPS.tool), cook: own(KPROPS.bite), fly: own(KPROPS.bite),
      lid: own(KPROPS.lid), volc: own(KPROPS.volcano), plates: [], tones: {} };
    for (const n in TONES) G.tones[n] = TONES[n].map(c => new T.Color(c));
    // the piece never sits in shadow, and only the one in the air casts any
    const bright = (o, cast) => o.traverse(q => { if (q.isMesh) { q.receiveShadow = false; q.castShadow = cast; } });
    bright(G.cook, false); bright(G.fly, true);
    // a warm halo behind a lit lantern
    const hc = document.createElement('canvas'); hc.width = hc.height = 64;
    const hg = hc.getContext('2d'), gr = hg.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,214,150,0.9)'); gr.addColorStop(0.4, 'rgba(255,190,110,0.35)'); gr.addColorStop(1, 'rgba(255,170,80,0)');
    hg.fillStyle = gr; hg.fillRect(0, 0, 64, 64);
    const halo = new T.CanvasTexture(hc); halo.colorSpace = T.SRGBColorSpace;
    const word = this.ctx.text.word;
    for (let k = 0; k < 3; k++) {
      const i = (this.role === 'ivy' ? 0 : 3) + k, x = (this.ox + SLOTS[k]) * U3, ly = -LAMP_Y * U3;
      const plate = own(KPROPS.plate); plate.position.set(x, -1.43, 0.26);
      const bite = own(KPROPS.bite); bite.scale.setScalar(0.62); bright(bite, false);
      const lamp = own(KPROPS.lantern); lamp.position.set(x, ly, 0.26);
      const paper = []; lamp.traverse(q => { if (q.isMesh && q.material.name === 'lantern') paper.push(q.material); });
      const letter = new T.Mesh(new T.PlaneGeometry(0.36, 0.36), new T.MeshBasicMaterial({ map: await tex('choc_' + word[i]), transparent: true, depthWrite: false }));
      sc.add(letter);
      const glow = new T.Sprite(new T.SpriteMaterial({ map: halo, blending: T.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0 }));
      glow.position.set(x, ly, 0.2); glow.scale.set(1.5, 1.5, 1); sc.add(glow);
      G.plates.push({ i, x, ly, bite, letter, paper, glow });
    }
    G.fire = own(KPROPS.flame); bright(G.fire, false);
    G.fireLight = new T.PointLight(0xff8a3a, 0, 4.5, 1.6); sc.add(G.fireLight);
    G.fireGlow = new T.Sprite(new T.SpriteMaterial({ map: halo, blending: T.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.32 })); sc.add(G.fireGlow);
    const over = new T.PointLight(0xffe2b8, 7, 9, 1.4); over.position.set(cx, -5.05 + 2.4, 1.7); sc.add(over);   // a lamp over the plate: a sheen on the steel
    G.aim = new T.Vector3();
    // the turner hangs from the hand: 'hold' sits at the grip, so a flick swings the blade up from there
    G.hold = new T.Group(); G.side = new T.Group(); G.side.add(G.hold); G.hold.add(G.tool); sc.add(G.side);
    G.tool.position.set(-GRIP[0], -GRIP[1], 0);
    if (this.role === 'aj') G.side.rotation.y = Math.PI;      // the handle on the far side from where the toss goes
    this.g3 = G;
  }

  // Where a point of the 3D scene (board x, board y, depth) lands on the 2D board, through view3d's camera.
  onBoard(x, y, z) {
    const st = this.ctx.stage, cxb = this.ox + (st.W / 2 - st.ox) / st.s, cyb = (st.H / 2 - st.oy) / st.s;
    const k = CAM_D / (CAM_D - z), up = CAM_LIFT / U3;
    return { x: cxb + (x - cxb) * k, y: cyb - up + (y - cyb + up) * k };
  }

  // How hard the flames are being smothered, 0..1 (the lid coming down, or breath on the mic).
  smother() { return clamp(Math.max(this.lid / 1.1, this.blow / 0.8), 0, 1); }

  view3d(dt, s) {
    const G = this.g3, st = this.ctx.stage, D = CAM_D, lift = CAM_LIFT, top = -5.05, z = LANE;   // the toss rides the clear lane across the plate
    const cxb = this.ox + (st.W / 2 - st.ox) / st.s, cyb = (st.H / 2 - st.oy) / st.s;
    G.cam.fov = 2 * Math.atan(st.H / st.s * U3 / 2 / D) * 180 / Math.PI;
    G.cam.position.set(cxb * U3, -cyb * U3 + lift, D);
    const f = 1 / Math.tan(G.cam.fov * Math.PI / 360);
    const kx = (this.ox + COOK_X) * U3, py = top + 0.01 - s.dip * U3;
    // the cook's turner (flicked up from the hand on a toss), or the catcher's bowl
    const sw = this.swingNow(), up = bladeUp(sw), face = this.role === 'aj' ? -1 : 1;
    G.side.visible = s.mine; G.bowl.visible = !s.mine;
    G.side.position.set(kx, top + 0.01, z);
    G.hold.position.set(GRIP[0] + sw * REACH, GRIP[1] + sw * REACH, 0);
    G.hold.rotation.set(sw * ROLL * face, 0, sw * PITCH);
    G.bowl.position.set(s.px * U3, py, z);
    // the piece cooking on the plate
    const k = clamp(this.cook / COOK_S, 0, 1);
    const hop = this.hop > 0 ? Math.sin((0.5 - this.hop) / 0.5 * Math.PI) * 0.4 : 0;
    G.cook.visible = s.cookingHere;
    G.cook.position.set(kx + 0.02, top + 0.03 + BITE_R + Math.max(hop, up), z);   // standing on the turner's blade, never through it
    G.cook.traverse(q => { const c = q.isMesh && G.tones[q.material.name]; if (c) q.material.color.lerpColors(c[0], c[1], k); });
    // the piece in the air; a catch rests a little high in the bowl so it shows over the rim
    const fl = this.flight, p = fl ? this.posAt(fl, this.ctx.now()) : null, own = !!fl && fl.from === this.role;
    G.fly.visible = !!p && (p.k > 0 || own) && p.k < FLIGHT + 0.6;      // the cook's own piece rides the blade through the wind-up
    if (G.fly.visible) {
      const rest = p.k > FLIGHT && fl.res && fl.res.hit ? 0.1 : 0;
      let y = -(p.y + 22) * U3 + BITE_R - 0.015 + rest;
      if (own && p.k < 0.2) y = Math.max(y, top + 0.03 + BITE_R + up);   // thrown by the blade, never passed through by it
      G.fly.position.set(p.x * U3, y, z); G.fly.rotation.z = -p.rot;
    }
    // trays on the shelf, and the lantern over each
    for (const pl of G.plates) {
      const on = pl.i < this.st.n, t0 = this.plateAnim[pl.i];
      const a = on ? (t0 ? clamp((performance.now() - t0) / 700, 0, 1) : 1) : 0;
      pl.bite.visible = on; pl.letter.visible = on;
      pl.bite.position.set(pl.x - 0.1, -1.43 + 0.125 + BITE_R * 0.62 + (1 - ease.out(a)) * 0.3, 0.26);
      pl.letter.material.opacity = a; pl.glow.material.opacity = a * 0.5;
      // the letter sits on the side of the lantern that faces the camera
      G.aim.set(G.cam.position.x - pl.x, G.cam.position.y - pl.ly, G.cam.position.z - 0.26).normalize();
      pl.letter.position.set(pl.x, pl.ly, 0.26).addScaledVector(G.aim, 0.266); pl.letter.lookAt(G.cam.position);
      for (const m of pl.paper) m.emissiveIntensity = 0.03 + a * 0.95;
    }
    // a flare-up: a stack pops up beside the cook's spot and burns until it is smothered
    const fire = !!this.st.fire && s.cookingHere, vx = kx + FLARE_DX * U3 * face;   // on the blade's side, clear of the handle
    this.volc = clamp(this.volc + ((fire ? 1 : 0) - this.volc) * Math.min(1, dt * 9), 0, 1);
    G.volc.visible = this.volc > 0.03; G.volc.position.set(vx, top + 0.01, z); G.volc.scale.setScalar(Math.max(0.001, ease.out(this.volc)));
    const now = performance.now(), sm = 1 - 0.7 * this.smother();
    G.fire.visible = G.fireGlow.visible = fire; G.fireLight.intensity = fire ? (2.4 + Math.sin(now / 53) * 0.6) * sm : 0;
    if (fire) {
      G.fire.position.set(vx, top + 0.01 + 0.26 * ease.out(this.volc), z);
      G.fire.scale.set(sm * (1 + Math.sin(now / 61) * 0.07), sm * (1.3 + Math.sin(now / 83) * 0.16 + Math.sin(now / 37) * 0.07), sm);
      G.fire.rotation.z = Math.sin(now / 140) * 0.07;
      G.fireLight.position.set(vx, top + 0.75, z + 0.45);
      G.fireGlow.position.set(vx, top + 0.55, z - 0.1); G.fireGlow.scale.setScalar(1.7 * sm);
    }
    G.lid.visible = fire && (this.lid > 0 || !!this.lidDown);
    G.lid.position.set(vx, top + 0.012 + (1 - clamp(this.lid / 0.25, 0, 1)) * 0.5, z);
    gl.render(G.sc, G.cam, st, 0, 0, [0, -f * lift / D]);
  }

  draw(dt) {
    const { stage, art } = this.ctx;
    const g = stage.g;
    stage.fit(52, 96);
    const live = !!this.g3;
    if (live) stage.clear(); else stage.clear('#1f1712');
    stage.board();
    const v = stage.view();
    if (!live) { g.fillStyle = '#2b2019'; g.fillRect(v.x0, v.y0, v.x1 - v.x0, v.y1 - v.y0); }
    g.save(); g.translate(-this.ox, 0);
    const key = 'r4_kitchen_' + this.role;
    if (live) { /* the 3D scene draws the counter */ } else if (art.has(key)) art.draw(g, key, this.ox + 180, 320, { w: 360, h: 640 });
    else this.drawStandIn(g);

    // the shelf: Ivy shows trays 1-3, AJ 4-6, a lantern over each
    const word = this.ctx.text.word;
    for (let k = 0; k < (live ? 0 : 3); k++) {
      const i = (this.role === 'ivy' ? 0 : 3) + k;
      const x = this.ox + SLOTS[k];
      const on = i < this.st.n, t0 = this.plateAnim[i];
      const a = on ? (t0 ? clamp((performance.now() - t0) / 700, 0, 1) : 1) : 0;
      art.draw(g, 'r4_lamp', x, LAMP_Y - 2, { w: 60, h: 84, ph: '#e9dfc8' });
      art.draw(g, 'r4_plate', x, SHELF_Y + 8, { w: 92, h: 20, ph: '#1b1a1d' });
      if (on) {
        art.draw(g, 'r4_lamp_on', x, LAMP_Y - 2, { w: 60, h: 84, alpha: a, ph: '#ffe9c0' });
        art.draw(g, 'r4_bite', x - 10, SHELF_Y - 16 - (1 - ease.out(a)) * 30, { w: 37, h: 37, alpha: a, ph: '#ff8a5b' });
        g.save(); g.globalAlpha = a;
        if (art.has('choc_' + word[i])) art.draw(g, 'choc_' + word[i], x, LAMP_Y, { w: 34, h: 34 });
        else {
          g.font = '700 30px Fraunces, Georgia, serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
          g.fillStyle = '#4a2512'; g.fillText(word[i], x, LAMP_Y);
        }
        g.restore();
      }
    }

    // this phone's bowl, or (while it cooks) the turner and the piece on the plate
    const px = this.ox + this.pan, kx = this.ox + COOK_X, vx = kx + FLARE_DX * (this.role === 'aj' ? -1 : 1);
    const cookingHere = this.cooking() && !this.inFlight();
    const f = this.flight;
    const mine = this.cooking() && !(f && f.from !== this.role && this.inFlight());   // a catch stays in the bowl until it has settled
    this.dipT += dt;
    const dip = this.dipT < 0.6 ? 5.5 * Math.exp(-this.dipT * 7) * Math.sin(this.dipT * 24) : 0;
    const panY = PAN_Y + dip;
    // steam while it cooks; sparks and a puff around a flare-up
    const fireHere = cookingHere && !!this.st.fire;
    const at = (x, y, z = LANE) => live ? this.onBoard(x, y, z) : { x, y };     // effects drawn in 2D follow the 3D camera
    if (cookingHere && !fireHere && this.cook > 0.2) {
      this.steamAcc += dt * 6;
      while (this.steamAcc >= 1) { this.steamAcc -= 1; this.fxp.emit({ ...at(kx, PAN_Y - 20), n: 1, kind: 'steam', w: 22, h: 3 }); }
    }
    if (live && !this.ctx.fx.reduced) {                                              // the food at the back of the plate steams gently
      this.warmAcc = (this.warmAcc || 0) + dt * 2.2;
      while (this.warmAcc >= 1) { this.warmAcc -= 1; const w = WARM[Math.floor(Math.random() * WARM.length)]; this.fxp.emit({ ...at(w[0], PAN_Y - 4, w[1]), n: 1, kind: 'steam', w: 30, h: 3 }); }
    }
    if (fireHere) {
      if (!this.wasFire) this.fxp.emit({ ...at(vx, PAN_Y - 44), n: 16, kind: 'spark', w: 22, h: 14 });
      this.sparkAcc += dt * 12;
      while (this.sparkAcc >= 1) { this.sparkAcc -= 1; this.fxp.emit({ ...at(vx, PAN_Y - 52), n: 1, kind: 'spark', w: 20, h: 12, angle: -Math.PI / 2, cone: 1.4, size: 0.8 }); }
    } else if (this.wasFire && cookingHere && !this.st.fire) {
      this.fxp.emit({ ...at(vx, PAN_Y - 40), n: 10, kind: 'snow', w: 22, h: 8, angle: -Math.PI / 2, cone: 1.8, size: 1.3 });
    }
    this.wasFire = fireHere;
    if (!live) {
      const sw = this.swingNow(), dir = this.role === 'aj' ? -1 : 1;      // the picture swings from the hand too
      if (mine) art.draw(g, 'r4_tool', kx + dir * (GRIP[0] + sw * REACH) * 100, PAN_Y + 13 - (GRIP[1] + sw * REACH) * 100, { w: 150, h: 50, ax: 0.242, ay: 0.36, rot: -dir * sw * PITCH, sx: dir, ph: '#c3c9ce' });
      else art.draw(g, 'r4_bowl', px, panY, { w: 92, h: 30, ph: '#f6f1e6' });
      if (cookingHere) {
        const k = clamp(this.cook / COOK_S, 0, 1);
        const hopY = -Math.max(this.hop > 0 ? Math.sin((0.5 - this.hop) / 0.5 * Math.PI) * 40 : 0, bladeUp(sw) * 100);
        art.draw(g, 'r4_bite_raw', kx + 2, PAN_Y - 14 + hopY, { w: 60, h: 60, ph: '#a9b4ba' });
        if (k > 0) art.draw(g, 'r4_bite', kx + 2, PAN_Y - 14 + hopY, { w: 60, h: 60, alpha: k, ph: '#ff8a5b' });
      }
      if (fireHere) {
        const fl = (1 + Math.sin(performance.now() / 70) * 0.08) * (1 - 0.6 * this.smother());
        art.draw(g, 'r4_volc', vx, PAN_Y - 2, { w: 44, h: 36, ph: '#f3ead5' });
        art.draw(g, 'r4_fire', vx, PAN_Y - 12, { w: 72 * fl, h: 64 * fl, ay: 0.9, ph: 'rgba(255,140,40,0.7)' });
        if (this.lid > 0 || this.lidDown) art.draw(g, 'r4_lid', vx, PAN_Y - 7, { w: 60, h: 44, ph: '#9aa3ad' });
      }
    }
    if (cookingHere && !this.st.fire) {
      // cooking ring
      const k = clamp(this.cook / COOK_S, 0, 1);
      g.strokeStyle = k < 1 ? 'rgba(244,199,107,0.85)' : 'rgba(140,220,160,0.95)'; g.lineWidth = 5; g.lineCap = 'round';
      const c = at(kx, PAN_Y - 74);
      g.beginPath(); g.arc(c.x, c.y, 16, -Math.PI / 2, -Math.PI / 2 + k * Math.PI * 2); g.stroke();
    }
    if (this.sizzle) this.sizzle.set(cookingHere && !this.st.fire ? 0.5 : this.cooking() ? 0 : 0.12);

    // the piece in flight
    if (f) {
      const p = this.posAt(f, this.ctx.now());
      const own = f.from === this.role;
      if ((p.k > 0 || own) && p.k < FLIGHT + 0.6) {
        if (this.ctx.answers && f.from !== this.role && p.k < FLIGHT) {
          const m = at(f.x1, PAN_Y + 12);
          g.fillStyle = 'rgba(244,199,107,0.5)'; g.beginPath(); g.ellipse(m.x, m.y, 30, 6, 0, 0, 7); g.fill();
        }
        if (!live) {
          g.fillStyle = 'rgba(0,0,0,0.18)';
          g.beginPath(); g.ellipse(p.x, PAN_Y + 40, 30 * (0.5 + p.y / PAN_Y * 0.5), 5, 0, 0, 7); g.fill();
          const ride = own && p.k < 0.2 ? PAN_Y - 14 - bladeUp(this.swingNow()) * 100 : 1e9;
          art.draw(g, 'r4_bite', p.x, Math.min(p.y - 2, ride), { w: 60, h: 60, rot: p.rot, ph: '#ff8a5b' });
        }
      }
    }
    if (live) this.view3d(dt, { px, cookingHere, mine, dip });
    this.fxp.update(dt);
    this.fxp.draw(g);
    g.restore();

    if (this.st.won) {
      const k = this.wonLocal ? clamp((performance.now() - this.wonLocal) / 900, 0, 1) : 1;
      stage.board();
      g.save(); g.globalAlpha = k * 0.9;
      g.fillStyle = 'rgba(244,199,107,0.22)'; g.fillRect(0, 4, 360, 150);
      g.restore();
    }
  }

  drawStandIn(g) {
    g.fillStyle = '#4a3a30'; g.fillRect(0, 0, 720, 640);
    g.fillStyle = '#f4e9cf'; g.fillRect(0, 190, 720, 240);
    g.fillStyle = '#6b4a35'; g.fillRect(0, SHELF_Y + 10, 720, 14);
    g.fillStyle = '#3a3a40'; g.fillRect(0, 520, 720, 120);
    g.fillStyle = '#1e1e22'; g.fillRect(130, 516, 100, 8); g.fillRect(490, 516, 100, 8);
  }
}
