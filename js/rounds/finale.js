// The finale. With the phones side by side, a string of lights runs across
// both screens and lights bulb by bulb from Ivy's left edge into AJ's right
// edge (both phones time it from game.at, so it flows across the gap).
// Then each phone shows its half of the closing words and its own ticket,
// and the sign-off spans both.
import { Round } from './base.js?v=2612021957';
import { clamp, ease } from '../stage.js?v=2612021957';
import { Particles } from '../juice.js?v=2612021957';

const N = 12;                              // bulbs across both phones
const bulbX = i => 30 + i * 60;            // world x, 0..720
const wireY = x => 150 + 70 * Math.sin(Math.PI * x / 720);
const T_BULB0 = 0.5, T_STEP = 0.2;
const T_WORDS = T_BULB0 + N * T_STEP + 0.4;
const T_TICKET = T_WORDS + 1.2;
const T_SIGN = T_TICKET + 1.6;
const COLORS = ['#F4C76B', '#8CCFF2', '#F08FAA', '#FBF7EE'];
const BULBS = ['fin_bulb_gold', 'fin_bulb_blue', 'fin_bulb_rose', 'fin_bulb_white'];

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
      this.ctx.art.load([...BULBS, 'fin_bulb_off', 'fin_bg_ivy', 'fin_bg_aj']),
      this.ctx.fx.load(['bulb1', 'bulb2', 'bulb3', 'bulb4', 'bulb5', 'bulb6', 'ticket', 'music_finale']),
    ]);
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
      <p class="fin-sign"></p>
      <div class="fin-actions">
        <button class="btn small" data-a="save">Save my ticket</button>
        <button class="btn small" data-a="again">Back to the start</button>
      </div>`;
    el.querySelector('.t-title').textContent = t.title;
    el.querySelector('.t-body').textContent = t.body;
    el.querySelector('.fin-sign').textContent = me === 'ivy' ? T.sign_ivy : T.sign_aj;
    el.querySelector('[data-a=save]').onclick = () => this.save();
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

  draw(dt = 0.016) {
    const { stage, art } = this.ctx;
    const g = stage.g;
    stage.fit(0, 0);
    stage.clear('#0A261E');
    stage.board();
    const v = stage.view();
    const bg = g.createLinearGradient(0, v.y0, 0, v.y1);
    bg.addColorStop(0, '#0E3428'); bg.addColorStop(1, '#071C16');
    g.fillStyle = bg; g.fillRect(v.x0, v.y0, v.x1 - v.x0, v.y1 - v.y0);
    const bgk = 'fin_bg_' + this.role;
    if (art.has(bgk)) art.draw(g, bgk, 180, 320, { w: 360, h: 640 });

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

  async save() {
    this.ctx.fx.play('tap');
    const T = this.ctx.text, me = this.role, t = T['ticket_' + me];
    const W = 1080, H = 1350, cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const g = cv.getContext('2d');
    g.fillStyle = '#0E3428'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#FBF7EE';
    g.beginPath(); g.roundRect(90, 220, W - 180, H - 420, 40); g.fill();
    g.fillStyle = me === 'ivy' ? '#C24F74' : '#3F8FD0';
    g.font = '700 34px Figtree, sans-serif'; g.textAlign = 'center';
    g.fillText((me === 'ivy' ? 'ADMIT TWO' : 'TABLE FOR TWO'), W / 2, 330);
    g.fillStyle = '#1D2B27';
    g.font = '600 64px Fraunces, Georgia, serif';
    this.wrap(g, t.title, W / 2, 430, W - 300, 74);
    g.font = '500 40px Figtree, sans-serif'; g.fillStyle = '#3b4a45';
    this.wrap(g, t.body, W / 2, 610, W - 300, 56);
    g.fillStyle = '#EEF6F8'; g.font = '600 58px Fraunces, Georgia, serif';
    g.fillText(me === 'ivy' ? T.ivy : T.aj, W / 2, 140);
    g.font = '500 38px Figtree, sans-serif';
    g.fillText(me === 'ivy' ? T.sign_ivy : T.sign_aj, W / 2, H - 90);
    const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
    const file = new File([blob], 'ticket.png', { type: 'image/png' });
    try {
      if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file] }); return; }
    } catch { /* cancelled */ }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'ticket.png'; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  wrap(g, text, x, y, maxW, lh) {
    const words = text.split(' ');
    let line = '';
    for (const w of words) {
      const test = line ? line + ' ' + w : w;
      if (g.measureText(test).width > maxW && line) { g.fillText(line, x, y); y += lh; line = w; }
      else line = test;
    }
    if (line) g.fillText(line, x, y);
  }
}
