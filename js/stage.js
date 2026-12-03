// The canvas, the app's rotation lock, and sprite drawing.
import { BW, BH, asset } from './config.js?v=2612022056';

// ------------------------------------------------------------------ rotation lock
// iOS can't lock portrait. When the page turns to landscape (a steering turn,
// a tilt), the app box is rotated back so it stays fixed to the phone. Sensor
// readings are device-relative, so they keep matching what's on screen.
export const layout = {
  angle: 0, W: 0, H: 0,
  update() {
    const app = document.getElementById('app');
    const o = typeof window.orientation === 'number' ? window.orientation
      : (screen.orientation ? screen.orientation.angle : 0);
    const vw = innerWidth, vh = innerHeight;
    let a = 0;
    if (vw > vh && (o === 90 || o === -90 || o === 270)) a = o === 90 ? 90 : -90;
    this.angle = a;
    if (a === 0) {
      app.style.width = vw + 'px'; app.style.height = vh + 'px'; app.style.transform = '';
      this.W = vw; this.H = vh;
    } else {
      app.style.width = vh + 'px'; app.style.height = vw + 'px';
      app.style.transform = a === 90 ? `translateY(${vh}px) rotate(-90deg)` : `translateX(${vw}px) rotate(90deg)`;
      this.W = vh; this.H = vw;
    }
    document.body.classList.toggle('turned', a !== 0);
  },
  // Client (viewport) point to a point in the app box.
  toApp(x, y) {
    if (this.angle === 90) return { x: this.W - y, y: x };
    if (this.angle === -90) return { x: y, y: this.H - x };
    return { x, y };
  },
};

// ------------------------------------------------------------------ stage
export const stage = {
  cv: null, g: null, dpr: 1, W: 0, H: 0,
  s: 1, ox: 0, oy: 0,               // board placement in CSS px
  top: 0, bottom: 0,

  init(cv) {
    this.cv = cv; this.g = cv.getContext('2d');
    const r = () => { layout.update(); this.resize(); };
    addEventListener('resize', r);
    addEventListener('orientationchange', () => setTimeout(r, 60));
    r();
  },

  resize() {
    this.W = layout.W; this.H = layout.H;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.cv.width = Math.round(this.W * this.dpr); this.cv.height = Math.round(this.H * this.dpr);
    this.cv.style.width = this.W + 'px'; this.cv.style.height = this.H + 'px';
    this.fit(this.top, this.bottom);
  },

  // Fit the 360x640 board between `top` and `bottom` px of reserved space.
  fit(top = 0, bottom = 0) {
    this.top = top; this.bottom = bottom;
    const availH = Math.max(100, this.H - top - bottom);
    this.s = Math.min(this.W / BW, availH / BH);
    this.ox = (this.W - BW * this.s) / 2;
    this.oy = top + (availH - BH * this.s) / 2;
  },

  screen() { this.g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); },
  board() {
    const k = this.dpr * this.s;
    this.g.setTransform(k, 0, 0, k, this.dpr * this.ox, this.dpr * this.oy);
  },
  clear(color) {
    this.screen();
    if (color) { this.g.fillStyle = color; this.g.fillRect(0, 0, this.W, this.H); }
    else this.g.clearRect(0, 0, this.W, this.H);
  },
  // Visible board-space rect (the board plus whatever spills past its edges).
  view() {
    return { x0: -this.ox / this.s, y0: -this.oy / this.s, x1: (this.W - this.ox) / this.s, y1: (this.H - this.oy) / this.s };
  },
  toBoard(cx, cy) {
    const p = layout.toApp(cx, cy);
    return { x: (p.x - this.ox) / this.s, y: (p.y - this.oy) / this.s };
  },
};

// ------------------------------------------------------------------ sprites
// Rendered art lives in assets/art/<key>.png, sized by assets/art/manifest.json
// ({ key: { w, h } } in board units). Missing art draws a labelled grey box so
// rounds can be built before their art is approved; nothing ships that way.
export const art = {
  img: new Map(), meta: {}, ready: null,

  manifest() {
    if (!this.ready) {
      this.ready = fetch(asset('assets/art/manifest.json')).then(r => (r.ok ? r.json() : {})).catch(() => ({}))
        .then(m => { this.meta = m; return m; });
    }
    return this.ready;
  },

  // Keys can share one atlas image ({ f, sx, sy, sw, sh } in the manifest).
  async load(keys) {
    await this.manifest();
    const files = new Map();
    for (const k of keys) { const m = this.meta[k]; if (m && !this.img.has(k)) files.set(m.f || k + '.png', true); }
    for (const k of Object.keys(this.meta)) {
      // letters: loading one letter key loads its whole atlas
      if (keys.some(q => q.endsWith('_*') && k.startsWith(q.slice(0, -1)))) files.set(this.meta[k].f, true);
    }
    const loaded = new Map();
    await Promise.all([...files.keys()].map(f => new Promise(res => {
      if (this.files && this.files.has(f)) { loaded.set(f, this.files.get(f)); return res(); }
      const im = new Image();
      im.onload = () => { loaded.set(f, im); res(); };
      im.onerror = () => res();
      im.src = asset(`assets/art/${f}`);
    })));
    this.files = this.files || new Map();
    for (const [f, im] of loaded) this.files.set(f, im);
    for (const [k, m] of Object.entries(this.meta)) {
      const im = this.files.get(m.f || k + '.png');
      if (im) this.img.set(k, im);
    }
  },

  has(k) { return this.img.has(k); },
  size(k) { const m = this.meta[k]; return m ? { w: m.w, h: m.h } : null; },

  // Draw centred at (x, y) unless ax/ay say otherwise (0..1 within the sprite).
  draw(g, k, x, y, o = {}) {
    const im = this.img.get(k);
    const m = this.meta[k] || {};
    const w = o.w ?? m.w ?? 40, h = o.h ?? m.h ?? (im ? w * (m.sh || im.height) / (m.sw || im.width) : 40);
    const ax = o.ax ?? m.ax ?? 0.5, ay = o.ay ?? m.ay ?? 0.5;
    g.save();
    g.translate(x, y);
    if (o.rot) g.rotate(o.rot);
    if (o.sx || o.sy) g.scale(o.sx ?? 1, o.sy ?? 1);
    if (o.alpha != null) g.globalAlpha *= o.alpha;
    if (im) {
      if (m.sw) g.drawImage(im, m.sx, m.sy, m.sw, m.sh, -ax * w, -ay * h, w, h);
      else g.drawImage(im, -ax * w, -ay * h, w, h);
    } else {
      g.fillStyle = o.ph || 'rgba(200,220,230,0.35)';
      g.strokeStyle = 'rgba(255,255,255,0.5)'; g.lineWidth = 1;
      const r = Math.min(w, h) * 0.2;
      g.beginPath(); g.roundRect(-ax * w, -ay * h, w, h, r); g.fill(); g.stroke();
      if (w > 30) {
        g.fillStyle = 'rgba(255,255,255,0.8)'; g.font = '9px Figtree, sans-serif'; g.textAlign = 'center';
        g.fillText(k, -ax * w + w / 2, -ay * h + h / 2 + 3);
      }
    }
    g.restore();
  },
};

// ------------------------------------------------------------------ helpers
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const ease = {
  out: t => 1 - (1 - t) ** 3,
  inOut: t => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2),
  back: t => 1 + 2.7 * (t - 1) ** 3 + 1.7 * (t - 1) ** 2,
};

// Interpolates a remote object's live samples, drawn RENDER_DELAY ms behind.
export class Track {
  constructor(delay) { this.d = delay; this.q = []; }
  push(s) {
    if (this.q.length && s.t <= this.q[this.q.length - 1].t) return;
    this.q.push(s); if (this.q.length > 30) this.q.shift();
  }
  clear() { this.q = []; }
  last() { return this.q[this.q.length - 1] || null; }
  at(now, keys) {
    const q = this.q;
    if (!q.length) return null;
    const t = now - this.d;
    if (t <= q[0].t) return q[0];
    for (let i = q.length - 1; i > 0; i--) {
      const a = q[i - 1], b = q[i];
      if (t >= a.t && t <= b.t) {
        const k = (t - a.t) / Math.max(1, b.t - a.t), o = { ...b };
        for (const key of keys) o[key] = a[key] + (b[key] - a[key]) * k;
        return o;
      }
    }
    // Past the newest sample: extrapolate a little, then hold.
    const b = q[q.length - 1], a = q[q.length - 2];
    if (!a) return b;
    const k = Math.min(1, (t - b.t) / Math.max(1, b.t - a.t)) * 0.5, o = { ...b };
    for (const key of keys) o[key] = b[key] + (b[key] - a[key]) * k;
    return o;
  }
}
