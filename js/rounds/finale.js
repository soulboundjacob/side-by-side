// The finale. With the phones side by side, a string of lights runs across
// both screens and lights bulb by bulb from Ivy's left edge into AJ's right
// edge (both phones time it from game.at, so it flows across the gap).
// Then each phone shows its half of the closing words and its own ticket,
// and the sign-off spans both.
import { Round } from './base.js?v=2612030822';
import { clamp, ease } from '../stage.js?v=2612030822';
import { Particles } from '../juice.js?v=2612030822';
import { gl } from '../gl.js?v=2612030822';
import { asset } from '../config.js?v=2612030822';

const N = 12;                              // bulbs across both phones
const bulbX = i => 30 + i * 60;            // world x, 0..720
const wireY = x => 150 + 70 * Math.sin(Math.PI * x / 720);
const T_BULB0 = 0.5, T_STEP = 0.2;
const T_WORDS = T_BULB0 + N * T_STEP + 0.4;
const T_TICKET = T_WORDS + 1.2;
const T_SIGN = T_TICKET + 1.6;
const COLORS = ['#F4C76B', '#8CCFF2', '#F08FAA', '#FBF7EE'];
const BULBS = ['fin_bulb_gold', 'fin_bulb_blue', 'fin_bulb_rose', 'fin_bulb_white'];
const U3 = 0.01;
let BULB = null;                           // the glass bulb from the model, copied for each of the twelve

export class Finale extends Round {
  constructor(ctx) {
    super(ctx);
    this.ox = this.role === 'ivy' ? 0 : 360;
    this.lit = -1;
    this.flakes = new Particles(120);
    this.confetti = new Particles(90);
    this.flakeAcc = 0;
    this.confAcc = 0;
    this.el = null;
  }

  async load() {
    await Promise.all([
      this.ctx.art.load([...BULBS, 'fin_bulb_off', 'fin_bg_ivy', 'fin_bg_aj', 'fig_ivy', 'fig_aj']),
      this.ctx.fx.load(['bulb1', 'bulb2', 'bulb3', 'bulb4', 'bulb5', 'bulb6', 'ticket', 'music_finale']),
    ]);
    if (await gl.init()) {
      try { await this.setup3d(await gl.load('last')); } catch (e) { console.warn('ending model', e); this.g3 = null; }
    }
  }

  phase(p) {
    if (p === 'play' && !this.el) this.build();
  }

  start() {
    this.ctx.fx.stopMusic();
    this.ctx.fx.playMusic('music_finale', 0.7);
  }

  stop() {
    if (this.el) this.el.remove();
    this.el = null;
  }

  // Seconds since the finale began, on the shared clock.
  clock() { return (this.ctx.now() - (this.g.at || 0)) / 1000; }

  build() {
    const T = this.ctx.text, me = this.role;
    const t = T['ticket_' + me];
    const el = document.createElement('div');
    el.className = 'finale ' + me;
    el.innerHTML = `
      <h2 class="fin-words">${me === 'ivy' ? T.ivy : T.aj}</h2>
      <div class="ticket paper">
        <span class="t-kicker">${me === 'ivy' ? 'Admit two' : 'Table for two'}</span>
        <h3 class="t-title"></h3>
        <p class="t-body"></p>
        <span class="t-for">For Ivy &amp; AJ</span>
      </div>
      <p class="t-plus paper" hidden><span class="t-kicker">Plus</span><span class="t-plus-text"></span></p>
      <p class="fin-sign"></p>
      <div class="fin-actions">
        <button class="btn small" data-a="again">Back to the start</button>
      </div>`;
    el.querySelector('.t-title').textContent = t.title;
    el.querySelector('.t-body').textContent = t.body;
    const plus = T['plus_' + me];          // one more line under the ticket, when the copy has one
    if (plus) { el.querySelector('.t-plus').hidden = false; el.querySelector('.t-plus-text').textContent = plus; }
    el.querySelector('.fin-sign').textContent = me === 'ivy' ? T.sign_ivy : T.sign_aj;
    el.querySelector('[data-a=again]').onclick = () => {
      this.ctx.fx.play('tap');
      this.ctx.net.goToRound(1);
    };
    const st = this.ctx.stage;
    el.style.paddingTop = Math.round(st.oy + 262 * st.s) + 'px';
    document.getElementById('app').append(el);
    this.el = el;
  }

  update() {
    const c = this.clock();
    const idx = Math.floor((c - T_BULB0) / T_STEP);
    if (idx > this.lit && idx < N) {
      for (let i = this.lit + 1; i <= idx; i++) {
        const local = bulbX(i) - this.ox;
        if (local > -10 && local < 370) { this.ctx.fx.play('bulb' + (1 + (i % 6)), { vol: 0.8 }); this.ctx.fx.buzz(8); }
      }
      this.lit = idx;
    }
    if (this.el) {
      this.el.classList.toggle('words', c >= T_WORDS);
      this.el.classList.toggle('ticket-in', c >= T_TICKET);
      this.el.classList.toggle('sign-in', c >= T_SIGN);
      this.el.classList.toggle('done', c >= T_SIGN + 1.2);
      if (c >= T_TICKET && !this.ticketSound) { this.ticketSound = true; this.ctx.fx.play('ticket'); this.ctx.fx.buzz(20); }
    }
  }

  // ---------------------------------------------------------------- live 3D
  // The night scene is a Blender model (assets/models/last.glb) across both phones:
  // a pond rink on the left, a lit shopfront on the right. The twelve bulbs are real
  // glass; as they light, the lamps and windows come up with them.
  async setup3d(root) {
    const T = gl.T, sc = new T.Scene(), art = this.ctx.art;
    if (!BULB) { BULB = root.getObjectByName('bulb'); if (BULB) BULB.removeFromParent(); }
    sc.add(gl.shadows(root));
    const sk = document.createElement('canvas'); sk.width = 4; sk.height = 256;
    const sg = sk.getContext('2d'), sky = sg.createLinearGradient(0, 0, 0, 256);
    sky.addColorStop(0, '#092720'); sky.addColorStop(0.7, '#11392E'); sky.addColorStop(1, '#1A4D3F');
    sg.fillStyle = sky; sg.fillRect(0, 0, 4, 256);
    const skyTex = new T.CanvasTexture(sk); skyTex.colorSpace = T.SRGBColorSpace; sc.background = skyTex;
    const G = { sc, cam: new T.PerspectiveCamera(30, 1, 0.5, 60), win: [], lampg: [], bulbs: [], dolls: [] };
    root.traverse(o => { if (o.isMesh) for (const m of [].concat(o.material)) { if (m.name === 'winglow') G.win.push(m); if (m.name === 'lampglow') G.lampg.push(m); } });
    G.hemi = new T.HemisphereLight(0x6f8ad8, 0x0c1a16, 0.2); sc.add(G.hemi);
    const moon = new T.DirectionalLight(0x9db6ff, 0.34); moon.position.set(8, 6, 6); sc.add(moon);
    G.shop = new T.PointLight(0xffc98a, 0, 5, 1.6); G.shop.position.set(6.45, -5.75, -0.3); sc.add(G.shop);
    G.fill = new T.PointLight(0xffe2bd, 0, 4, 1.5); G.fill.position.set(0.82, -5.5, 0.9); sc.add(G.fill);       // on the skaters' faces
    const mh = new T.Sprite(new T.SpriteMaterial({ map: null, color: 0xf7f1da, blending: T.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.5 }));
    G.moonHalo = mh; mh.position.set(7.42, 0.96, -8.9); mh.scale.setScalar(2.6); sc.add(mh);
    G.lamps = [[0.08, -4.98, -1.15], [1.5, -4.97, -1.2], [7.26, -5.07, -0.65]].map(q => {
      const l = new T.PointLight(0xffd9a0, 0, 4, 1.7); l.position.set(q[0], q[1], q[2]); sc.add(l); return l;
    });
    const hc = document.createElement('canvas'); hc.width = hc.height = 64;
    const hg = hc.getContext('2d'), gr = hg.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,255,255,0.95)'); gr.addColorStop(0.25, 'rgba(255,255,255,0.36)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    hg.fillStyle = gr; hg.fillRect(0, 0, 64, 64);
    const ht = new T.CanvasTexture(hc); ht.colorSpace = T.SRGBColorSpace;
    G.moonHalo.material.map = ht; G.moonHalo.material.needsUpdate = true;
    for (let i = 0; i < N; i++) {
      const x = bulbX(i), y = wireY(x) + 24, col = new T.Color(COLORS[i % COLORS.length]);
      const b = BULB.clone(), glass = [];
      b.traverse(q => { if (q.isMesh) { q.material = q.material.clone(); q.castShadow = false; if (q.material.name === 'bulbglass') glass.push(q.material); } });
      b.position.set(x * U3, -y * U3, 0); sc.add(b);
      const halo = new T.Sprite(new T.SpriteMaterial({ map: ht, color: col, blending: T.AdditiveBlending, depthWrite: false, transparent: true }));
      halo.position.set(x * U3, -y * U3, 0.06); halo.scale.setScalar(0.001); sc.add(halo);
      let light = null;
      if (x > this.ox - 50 && x < this.ox + 410) { light = new T.PointLight(col, 0, 3.4, 1.7); light.position.set(x * U3, -y * U3, 0.3); sc.add(light); }
      G.bulbs.push({ glass, halo, light, col });
    }
    // the two of them, out on the ice
    const loader = new T.TextureLoader();
    for (const [who, x, ph] of [['ivy', 58, 0], ['aj', 104, 1.9]]) {
      const m = art.meta['fig_' + who]; if (!m) continue;
      const tex = await loader.loadAsync(asset('assets/art/' + m.f)); tex.colorSpace = T.SRGBColorSpace;
      const h = 0.78, mesh = new T.Mesh(new T.PlaneGeometry(h * 96 / 176, h), new T.MeshStandardMaterial({ map: tex, alphaTest: 0.5, roughness: 0.95, side: T.DoubleSide }));
      sc.add(mesh); G.dolls.push({ mesh, x, h, ph });
    }
    this.g3 = G;
  }

  view3d(c) {
    const G = this.g3, st = this.ctx.stage, D = 12, now = performance.now() / 1000;
    G.cam.fov = 2 * Math.atan(st.H / st.s * U3 / 2 / D) * 180 / Math.PI;
    G.cam.position.set((this.ox + (st.W / 2 - st.ox) / st.s) * U3, -(st.H / 2 - st.oy) / st.s * U3, D);
    let lit = 0;
    G.bulbs.forEach((b, i) => {
      const k = c >= T_BULB0 + i * T_STEP ? clamp((c - T_BULB0 - i * T_STEP) / 0.35, 0, 1) : 0;
      const fl = k ? 0.92 + Math.sin(now * 3.3 + i * 1.7) * 0.08 : 0, e = ease.out(k) * fl;
      for (const m of b.glass) { m.emissive.copy(b.col); m.emissiveIntensity = 0.04 + 1.5 * e; }
      b.halo.scale.setScalar(Math.max(0.001, 1.05 * e)); b.halo.material.opacity = 0.85 * k;
      if (b.light) b.light.intensity = 1.2 * e;
      lit += k;
    });
    const on = ease.out(clamp(lit / N, 0, 1));          // the whole place wakes as the string lights up
    for (const m of G.win) m.emissiveIntensity = 0.03 + 1.5 * on;
    for (const m of G.lampg) m.emissiveIntensity = 0.04 + 1.8 * on;
    G.shop.intensity = 2.4 * on; G.fill.intensity = 1.5 * on; for (const l of G.lamps) l.intensity = 1.5 * on;
    G.hemi.intensity = 0.2 + 0.18 * on;
    const calm = this.ctx.fx.reduced;
    for (const d of G.dolls) {                           // a slow glide, a little lean into it
      const s = calm ? 0 : Math.sin(now * 0.55 + d.ph), v = calm ? 0 : Math.cos(now * 0.55 + d.ph);
      d.mesh.position.set((d.x + s * 9) * U3, -6.154 + d.h / 2 + 0.012, -0.5 + v * 0.1); d.mesh.rotation.z = -v * 0.06;
    }
    gl.render(G.sc, G.cam, st);
  }

  draw(dt = 0.016) {
    const { stage, art } = this.ctx;
    const g = stage.g;
    stage.fit(0, 0);
    const live = !!this.g3;
    if (live) { stage.clear(); this.view3d(this.playing ? this.clock() : -1); } else stage.clear('#0A261E');
    stage.board();
    if (!live) {
      const v = stage.view();
      const bg = g.createLinearGradient(0, v.y0, 0, v.y1);
      bg.addColorStop(0, '#0E3428'); bg.addColorStop(1, '#071C16');
      g.fillStyle = bg; g.fillRect(v.x0, v.y0, v.x1 - v.x0, v.y1 - v.y0);
      const bgk = 'fin_bg_' + this.role;
      if (art.has(bgk)) art.draw(g, bgk, 180, 320, { w: 360, h: 640 });
    }

    g.save(); g.translate(-this.ox, 0);
    const c = this.playing ? this.clock() : -1;
    // soft snow behind the lights, then paper drifting down once the words are in
    if (c >= 0) {
      this.flakeAcc += dt * 4;
      while (this.flakeAcc >= 1) { this.flakeAcc -= 1; this.flakes.emit({ x: this.ox + 180, y: 250, n: 1, kind: 'snow', flake: true, w: 190, h: 260 }); }
    }
    if (c >= T_WORDS) {
      this.confAcc += dt * 3.2;
      while (this.confAcc >= 1) { this.confAcc -= 1; this.confetti.emit({ x: this.ox + 180, y: -8, n: 1, kind: 'paper', drift: true, w: 190, h: 4, size: 0.85 }); }
    }
    this.flakes.update(dt); this.confetti.update(dt);
    this.flakes.draw(g);
    if (live) { this.confetti.draw(g); g.restore(); return; }      // the wire and bulbs are in the 3D scene
    // wire
    g.strokeStyle = '#1b2a24'; g.lineWidth = 3;
    g.beginPath();
    for (let x = this.ox - 20; x <= this.ox + 380; x += 8) (x === this.ox - 20 ? g.moveTo(x, wireY(x)) : g.lineTo(x, wireY(x)));
    g.stroke();
    // bulbs
    for (let i = 0; i < N; i++) {
      const x = bulbX(i), y = wireY(x) + 14;
      if (x < this.ox - 30 || x > this.ox + 390) continue;
      const on = c >= T_BULB0 + i * T_STEP;
      const k = on ? clamp((c - T_BULB0 - i * T_STEP) / 0.35, 0, 1) : 0;
      const col = COLORS[i % COLORS.length];
      if (on) {
        const flick = 0.92 + Math.sin(performance.now() / 300 + i * 1.7) * 0.08;
        const r = 46 * ease.out(k) * flick;
        const gr = g.createRadialGradient(x, y + 6, 2, x, y + 6, r);
        gr.addColorStop(0, col + 'aa'); gr.addColorStop(1, col + '00');
        g.fillStyle = gr; g.beginPath(); g.arc(x, y + 6, r, 0, 7); g.fill();
      }
      g.fillStyle = '#2b3a33'; g.fillRect(x - 4, y - 8, 8, 8);
      art.draw(g, on ? BULBS[i % BULBS.length] : 'fin_bulb_off', x, y + 8, { w: 20, h: 29, ph: on ? col : '#3d4c46' });
    }
    this.confetti.draw(g);
    g.restore();
  }
}
