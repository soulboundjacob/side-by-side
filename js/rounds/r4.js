// Round 4, crêpe toss. A kitchen split across both phones, seen from
// the side. The cook flicks their phone to toss the crêpe; it flies off their
// screen and onto the other one, where the catcher tilts to slide their pan
// under it. Six catches, alternating, plate D-I-N-N-E-R across the pass:
// three plates on Ivy's phone, three on AJ's. Twice the pan flares up and the
// cook blows on the phone (or holds the lid) to put it out.
//
// A toss is deterministic: { s, t0 } fixes the whole arc, so both phones draw
// it with no streaming. The catcher's phone judges the catch.
//
// r4 state: n plated, turn (who cooks), flares done, fire 1 while flaring,
//           toss { id, s, t0, from }, res { id, hit, x }, miss, won
import { Round } from './base.js?v=2612021847';
import { clamp, ease } from '../stage.js?v=2612021847';
import { Particles } from '../juice.js?v=2612021847';

const PAN_Y = 492, PAN_HALF = 48, FLIGHT = 1.3, APEX = 250;
const G = 8 * APEX / (FLIGHT * FLIGHT), VY = G * FLIGHT / 2;
const COOK_S = 2.0;
const SLOTS = [70, 180, 290];
const SHELF_Y = 128;

export class R4 extends Round {
  constructor(ctx) {
    super(ctx);
    this.st = { n: 0, turn: 'ivy', flares: 0, fire: 0, toss: null, res: null, miss: 0, won: 0 };
    this.ox = this.role === 'ivy' ? 0 : 360;
    this.pan = 180;                // this phone's pan, local x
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
    this.dipT = 9;                 // seconds since a crêpe landed in this phone's pan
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
      this.ctx.art.load(['r4_kitchen_ivy', 'r4_kitchen_aj', 'r4_pan', 'r4_crepe', 'r4_crepe_raw', 'r4_plate', 'r4_fire', 'r4_lid', 'choc_*']),
      this.ctx.fx.load(['sizzle_loop', 'toss', 'flop', 'splat', 'flare', 'fire_loop', 'puff', 'plate',
        'letter1', 'letter2', 'letter3', 'letter4', 'letter5', 'letter6']),
    ]);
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

  phase(p) {
    if (p === 'play') {
      this.ctx.countTip(this.ctx.motionOK() ? 'Hold your phone flat-ish, like a pan.' : 'Swipe up to toss. Drag the pan to catch.');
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
    // the pan follows tilt (or a finger); the cook's pan stays on the burner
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
      if (!hit) this.ctx.toast(Math.abs(f.x1 - panW) < PAN_HALF * 2 ? 'So close! Fresh crêpe coming.' : 'Missed. Fresh crêpe coming.');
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
    } else if (this.st.fire) msg = `${other}'s pan is on fire!`;
    else if (this.inFlight()) msg = 'Catch it!';
    else msg = `${other} is cooking. Get your pan ready.`;
    el.textContent = msg;
    row.hidden = !(this.cooking() && this.st.fire);
  }

  // ---------------------------------------------------------------- drawing
  draw(dt) {
    const { stage, art } = this.ctx;
    const g = stage.g;
    stage.fit(52, 96);
    stage.clear('#2a1f1a');
    stage.board();
    const v = stage.view();
    g.fillStyle = '#3b2a22'; g.fillRect(v.x0, v.y0, v.x1 - v.x0, v.y1 - v.y0);
    g.save(); g.translate(-this.ox, 0);
    const key = 'r4_kitchen_' + this.role;
    if (art.has(key)) art.draw(g, key, this.ox + 180, 320, { w: 360, h: 640 });
    else this.drawStandIn(g);

    // plates on the pass: Ivy shows 1-3, AJ 4-6
    const word = this.ctx.text.word;
    for (let k = 0; k < 3; k++) {
      const i = (this.role === 'ivy' ? 0 : 3) + k;
      const x = this.ox + SLOTS[k];
      art.draw(g, 'r4_plate', x, SHELF_Y, { w: 92, h: 30, ph: '#f4efe4' });
      if (i < this.st.n) {
        const t0 = this.plateAnim[i];
        const a = t0 ? clamp((performance.now() - t0) / 700, 0, 1) : 1;
        art.draw(g, 'r4_crepe', x, SHELF_Y - 8 - (1 - ease.out(a)) * 30, { w: 74, h: 16, alpha: a, ph: '#e6b26a' });
        g.save(); g.globalAlpha = a;
        if (art.has('choc_' + word[i])) art.draw(g, 'choc_' + word[i], x, SHELF_Y - 34, { w: 36, h: 36 });
        else {
          g.font = '700 30px Fraunces, Georgia, serif'; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
          g.fillStyle = '#4a2512'; g.fillText(word[i], x, SHELF_Y - 22);
        }
        g.restore();
      }
    }

    // pans: draw this phone's pan, plus the crêpe in it while cooking
    const px = this.ox + this.pan;
    const cookingHere = this.cooking() && !this.inFlight();
    this.dipT += dt;
    const dip = this.dipT < 0.6 ? 5.5 * Math.exp(-this.dipT * 7) * Math.sin(this.dipT * 24) : 0;
    const panY = PAN_Y + dip;
    // steam over the pan while it cooks; sparks and a puff around a flare-up
    const fireHere = cookingHere && !!this.st.fire;
    if (cookingHere && !fireHere && this.cook > 0.2) {
      this.steamAcc += dt * 6;
      while (this.steamAcc >= 1) { this.steamAcc -= 1; this.fxp.emit({ x: px, y: PAN_Y - 20, n: 1, kind: 'steam', w: 22, h: 3 }); }
    }
    if (fireHere) {
      if (!this.wasFire) this.fxp.emit({ x: px, y: PAN_Y - 44, n: 16, kind: 'spark', w: 22, h: 14 });
      this.sparkAcc += dt * 12;
      while (this.sparkAcc >= 1) { this.sparkAcc -= 1; this.fxp.emit({ x: px, y: PAN_Y - 52, n: 1, kind: 'spark', w: 20, h: 12, angle: -Math.PI / 2, cone: 1.4, size: 0.8 }); }
    } else if (this.wasFire && cookingHere && !this.st.fire) {
      this.fxp.emit({ x: px, y: PAN_Y - 40, n: 10, kind: 'snow', w: 22, h: 8, angle: -Math.PI / 2, cone: 1.8, size: 1.3 });
    }
    this.wasFire = fireHere;
    if (cookingHere) {
      const k = clamp(this.cook / COOK_S, 0, 1);
      const hopY = this.hop > 0 ? -Math.sin((0.5 - this.hop) / 0.5 * Math.PI) * 40 : 0;
      art.draw(g, k < 1 ? 'r4_crepe_raw' : 'r4_crepe', px, PAN_Y - 15 + hopY, { w: 90, h: 16, alpha: 0.5 + k * 0.5, ph: k < 1 ? '#f1dca8' : '#e2a85c' });
    }
    art.draw(g, 'r4_pan', px, panY, { w: 138, h: 39, ax: 0.42, ph: '#2d2d33' });
    if (this.st.fire && cookingHere) {
      const fl = 1 + Math.sin(performance.now() / 70) * 0.08;
      art.draw(g, 'r4_fire', px, PAN_Y - 30, { w: 90 * fl, h: 80 * fl, ay: 0.9, ph: 'rgba(255,140,40,0.7)' });
      if (this.lid > 0 || this.lidDown) art.draw(g, 'r4_lid', px, PAN_Y - 30, { w: 104, h: 40, ph: '#9aa3ad' });
    }
    if (cookingHere && !this.st.fire) {
      // cooking ring
      const k = clamp(this.cook / COOK_S, 0, 1);
      g.strokeStyle = k < 1 ? 'rgba(244,199,107,0.85)' : 'rgba(140,220,160,0.95)'; g.lineWidth = 5; g.lineCap = 'round';
      g.beginPath(); g.arc(px, PAN_Y - 70, 16, -Math.PI / 2, -Math.PI / 2 + k * Math.PI * 2); g.stroke();
    }
    if (this.sizzle) this.sizzle.set(cookingHere && !this.st.fire ? 0.5 : this.cooking() ? 0 : 0.12);

    // the crêpe in flight
    const f = this.flight;
    if (f) {
      const p = this.posAt(f, this.ctx.now());
      if (p.k > 0 && p.k < FLIGHT + 0.6) {
        if (this.ctx.answers && f.from !== this.role && p.k < FLIGHT) {
          g.fillStyle = 'rgba(244,199,107,0.5)'; g.beginPath(); g.ellipse(f.x1, PAN_Y + 4, 30, 6, 0, 0, 7); g.fill();
        }
        g.fillStyle = 'rgba(0,0,0,0.18)';
        g.beginPath(); g.ellipse(p.x, PAN_Y + 40, 30 * (0.5 + p.y / PAN_Y * 0.5), 5, 0, 0, 7); g.fill();
        art.draw(g, 'r4_crepe', p.x, p.y, { w: 90, h: 18, rot: p.rot, ph: '#e2a85c' });
      }
    }
    this.fxp.update(dt);
    this.fxp.draw(g);
    g.restore();

    if (this.st.won) {
      const k = this.wonLocal ? clamp((performance.now() - this.wonLocal) / 900, 0, 1) : 1;
      stage.board();
      g.save(); g.globalAlpha = k * 0.9;
      g.fillStyle = 'rgba(244,199,107,0.25)'; g.fillRect(0, SHELF_Y - 70, 360, 100);
      g.restore();
    }
  }

  drawStandIn(g) {
    g.fillStyle = '#efe6d6'; g.fillRect(0, 0, 720, 640);
    g.fillStyle = '#d8ccb6';
    for (let x = 0; x < 720; x += 30) for (let y = 0; y < 460; y += 30) if ((x + y) % 60 === 0) g.fillRect(x, y, 30, 30);
    g.fillStyle = '#6b4a35'; g.fillRect(0, SHELF_Y + 10, 720, 14);
    g.fillStyle = '#3a3a40'; g.fillRect(0, 520, 720, 120);
    g.fillStyle = '#1e1e22'; g.fillRect(130, 516, 100, 8); g.fillRect(490, 516, 100, 8);
  }
}
