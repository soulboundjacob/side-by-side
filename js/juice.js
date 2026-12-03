// Small visual effects: a pooled particle system, a screen shake and a scale
// punch. Everything draws in board units, so call draw(g) while the board
// transform is set. Effects only; nothing here changes how a round plays.
import { fx } from './fx.js?v=2612030908';

const PAPER = ['#F08FAA', '#8CCFF2', '#F4C76B', '#FBF7EE', '#2E7A5E'];
const WARM = ['#FFF3C4', '#F4C76B', '#FFE08A', '#FBF7EE'];
const WATER = ['#8CCFF2', '#BFE6FA', '#6FB8E6'];
const TAU = Math.PI * 2;
const rnd = (a, b) => a + Math.random() * (b - a);

const blank = () => ({
  on: false, kind: '', x: 0, y: 0, vx: 0, vy: 0, rot: 0, vr: 0, ph: 0,
  age: 0, life: 1, size: 3, grow: 0, col: '#fff', g: 0, drag: 0, sway: 0, a: 1,
});

let PUFF = null;
function puff() {
  if (!PUFF) {
    PUFF = document.createElement('canvas'); PUFF.width = PUFF.height = 64;
    const c = PUFF.getContext('2d'), gr = c.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(250,252,252,0.95)'); gr.addColorStop(0.45, 'rgba(250,252,252,0.4)'); gr.addColorStop(1, 'rgba(250,252,252,0)');
    c.fillStyle = gr; c.fillRect(0, 0, 64, 64);
  }
  return PUFF;
}

export class Particles {
  constructor(max = 300) {
    this.max = max;
    this.pool = Array.from({ length: max }, blank);
    this.n = 0;                 // live particles sit in pool[0..n)
    this.shk = 0;               // current shake amount, board units
    this.sx = 0; this.sy = 0;
  }

  // emit({ x, y, n, kind, w, h, angle, cone, speed, bx, by, life, size, flake })
  //   w, h: half-size of the box the particles start in (default 3)
  //   angle, cone: direction and spread, radians (default: any way)
  //   speed: scale on the kind's usual speed; bx, by: extra velocity
  emit(o) {
    let n = o.n ?? 1;
    if (fx.reduced) n = Math.floor(n * 0.2 + Math.random());
    const sp = o.speed ?? 1;
    for (let i = 0; i < n && this.n < this.max; i++) {
      const p = this.pool[this.n++];
      p.on = true; p.kind = o.kind; p.age = 0; p.a = 1; p.grow = 0; p.sway = 0; p.drag = 0; p.g = 0;
      p.x = o.x + rnd(-(o.w ?? 3), o.w ?? 3);
      p.y = o.y + rnd(-(o.h ?? 3), o.h ?? 3);
      const ang = o.angle != null ? o.angle + rnd(-0.5, 0.5) * (o.cone ?? 0) : rnd(0, TAU);
      p.rot = rnd(0, TAU); p.vr = 0; p.ph = rnd(0, TAU);
      let s;
      switch (o.kind) {
        case 'paper':
          s = rnd(110, 250) * sp;
          p.col = PAPER[(Math.random() * PAPER.length) | 0];
          p.size = rnd(3, 5.5) * (o.size ?? 1); p.vr = rnd(-7, 7);
          p.g = 230; p.drag = 1.6; p.sway = 22; p.life = o.life ?? rnd(1.5, 2.4);
          break;
        case 'snow':
          if (o.flake) {            // slow background flake
            s = 0; p.col = '#FFFFFF'; p.size = rnd(1.2, 2.6) * (o.size ?? 1);
            p.g = 0; p.sway = 10; p.life = o.life ?? rnd(7, 11); p.a = rnd(0.35, 0.75);
            p.vx = 0; p.vy = rnd(9, 20);
            p.drag = 0;
            p.x += 0; break;
          }
          s = rnd(14, 55) * sp; p.col = '#FFFFFF'; p.size = rnd(2, 4) * (o.size ?? 1);
          p.grow = 5; p.drag = 2.6; p.g = 10; p.life = o.life ?? rnd(0.45, 0.85);
          break;
        case 'spark':
          s = rnd(50, 150) * sp; p.col = WARM[(Math.random() * WARM.length) | 0];
          p.size = rnd(2.5, 4.5) * (o.size ?? 1); p.drag = 3; p.life = o.life ?? rnd(0.35, 0.6);
          p.vr = rnd(-4, 4);
          break;
        case 'drop':
          s = rnd(70, 170) * sp; p.col = WATER[(Math.random() * WATER.length) | 0];
          p.size = rnd(1.6, 3) * (o.size ?? 1); p.g = 420; p.life = o.life ?? rnd(0.55, 0.9);
          break;
        case 'steam':
          s = 0; p.col = '#F4F8F8'; p.size = rnd(4, 7) * (o.size ?? 1); p.grow = 7;
          p.sway = rnd(5, 11); p.life = o.life ?? rnd(1.0, 1.6);
          p.vx = 0; p.vy = -rnd(18, 34); p.a = 0.3;
          break;
        case 'ring':
          s = 0; p.col = o.color || '#F4C76B'; p.size = o.size ?? 6; p.grow = o.grow ?? 40;
          p.life = o.life ?? 0.7; p.vx = p.vy = 0; p.a = 0.8;
          break;
        default: s = 0; p.life = 0.5;
      }
      if (s) { p.vx = Math.cos(ang) * s; p.vy = Math.sin(ang) * s; }
      else if (o.kind === 'paper') { p.vx = 0; p.vy = 0; }
      p.vx += o.bx || 0; p.vy += o.by || 0;
      if (o.kind === 'paper' && o.drift) { p.vx = rnd(-8, 8); p.vy = rnd(24, 48); p.g = 0; p.drag = 0; p.life = o.life ?? rnd(5, 7); p.sway = 18; }
    }
  }

  shake(amount) { if (!fx.reduced) this.shk = Math.max(this.shk, amount); }

  update(dt) {
    dt = Math.min(dt, 0.05);
    for (let i = 0; i < this.n; i++) {
      const p = this.pool[i];
      p.age += dt;
      if (p.age >= p.life) {
        const last = this.pool[--this.n];
        this.pool[this.n] = p; this.pool[i] = last; p.on = false; i--;
        continue;
      }
      if (p.drag) { const k = Math.max(0, 1 - p.drag * dt); p.vx *= k; if (p.kind !== 'paper') p.vy *= k; else p.vy *= Math.max(0, 1 - p.drag * 0.35 * dt); }
      p.vy += p.g * dt;
      p.ph += dt * 3.2;
      p.x += (p.vx + (p.sway ? Math.sin(p.ph) * p.sway : 0)) * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
      p.size += p.grow * dt;
    }
    if (this.shk > 0.05) {
      this.shk *= Math.max(0, 1 - 9 * dt);
      this.sx = (Math.random() * 2 - 1) * this.shk; this.sy = (Math.random() * 2 - 1) * this.shk;
    } else { this.shk = 0; this.sx = this.sy = 0; }
  }

  // Apply the current shake to the board transform (call after stage.board()).
  begin(g) { if (this.sx || this.sy) g.translate(this.sx, this.sy); }

  draw(g) {
    const prev = g.globalAlpha;
    for (let i = 0; i < this.n; i++) {
      const p = this.pool[i], k = p.age / p.life;
      let a;
      switch (p.kind) {
        case 'paper': a = k > 0.75 ? (1 - k) * 4 : 1; break;
        case 'snow': a = p.a * (p.size < 3 && p.life > 5 ? Math.min(1, k * 8, (1 - k) * 8) : 1 - k); break;
        case 'steam': a = p.a * Math.sin(k * Math.PI); break;
        case 'ring': a = p.a * (1 - k); break;
        default: a = 1 - k * k;
      }
      if (a <= 0.01) continue;
      g.globalAlpha = prev * a;
      g.fillStyle = p.col;
      if (p.kind === 'paper') {
        g.save(); g.translate(p.x, p.y); g.rotate(p.rot);
        const h = p.size * 0.7 * Math.abs(Math.cos(p.ph * 1.7)) + 0.4;
        g.fillRect(-p.size, -h, p.size * 2, h * 2);
        g.restore();
      } else if (p.kind === 'spark') {
        const s = p.size * (1 - k * 0.6), c = Math.cos(p.rot), d = Math.sin(p.rot);
        g.beginPath();
        g.moveTo(p.x + c * s, p.y + d * s); g.lineTo(p.x - d * s * 0.28, p.y + c * s * 0.28);
        g.lineTo(p.x - c * s, p.y - d * s); g.lineTo(p.x + d * s * 0.28, p.y - c * s * 0.28);
        g.closePath();
        g.moveTo(p.x - d * s, p.y + c * s); g.lineTo(p.x - c * s * 0.28, p.y - d * s * 0.28);
        g.lineTo(p.x + d * s, p.y - c * s); g.lineTo(p.x + c * s * 0.28, p.y + d * s * 0.28);
        g.closePath();
        g.fill();
      } else if (p.kind === 'steam') {
        const r = p.size * 2.3; g.drawImage(puff(), p.x - r, p.y - r, r * 2, r * 2);     // a soft puff, not a disc
      } else if (p.kind === 'ring') {
        g.strokeStyle = p.col; g.lineWidth = 2.5 * (1 - k) + 0.5;
        g.beginPath(); g.arc(p.x, p.y, p.size, 0, TAU); g.stroke();
      } else {
        g.beginPath(); g.arc(p.x, p.y, p.size, 0, TAU); g.fill();
      }
    }
    g.globalAlpha = prev;
  }

  clear() { this.n = 0; this.shk = 0; this.sx = this.sy = 0; }
}

// A quick scale tween: hit() kicks it, scale() eases back to 1 with a small spring.
export class Punch {
  constructor() { this.t = 9; this.amp = 0; }
  hit(amp = 0.2) { this.t = 0; this.amp = fx.reduced ? amp * 0.4 : amp; }
  update(dt) { if (this.t < 2) this.t += dt; }
  get scale() {
    if (this.t >= 0.55) return 1;
    return 1 + this.amp * Math.exp(-this.t * 7) * Math.cos(this.t * 20);
  }
}

// Draw something punched about a pivot: punchAbout(g, punch, x, y, () => ...).
export function punchAbout(g, punch, x, y, fn) {
  const s = punch.scale;
  if (s === 1) { fn(); return; }
  g.save(); g.translate(x, y); g.scale(s, 1 / s * 0.5 + s * 0.5); g.translate(-x, -y); fn(); g.restore();
}
