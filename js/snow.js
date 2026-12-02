// Soft snowfall behind the menus. Off for reduced motion.
export const snow = {
  cv: null, g: null, flakes: [], on: true, W: 0, H: 0, dpr: 1,
  reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
  init(cv) {
    this.cv = cv; this.g = cv.getContext('2d');
    const n = this.reduced ? 0 : 70;
    for (let i = 0; i < n; i++) this.flakes.push(this._flake(true));
  },
  _flake(any) {
    const z = Math.random();
    return { x: Math.random(), y: any ? Math.random() : -0.05, z, r: 0.8 + z * 2.4, s: 0.012 + z * 0.03, ph: Math.random() * 6.3 };
  },
  size(W, H, dpr) {
    if (W === this.W && H === this.H && dpr === this.dpr) return;
    this.W = W; this.H = H; this.dpr = dpr;
    this.cv.width = Math.round(W * dpr); this.cv.height = Math.round(H * dpr);
    this.cv.style.width = W + 'px'; this.cv.style.height = H + 'px';
  },
  frame(dt, W, H, dpr) {
    this.cv.style.display = this.on ? 'block' : 'none';
    if (!this.on) return;
    this.size(W, H, dpr);
    const g = this.g;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    for (const f of this.flakes) {
      f.y += f.s * dt; f.ph += dt * (0.6 + f.z);
      if (f.y > 1.05) Object.assign(f, this._flake(false));
      const x = (f.x + Math.sin(f.ph) * 0.012 * (1 + f.z)) * W;
      g.globalAlpha = 0.25 + f.z * 0.55;
      g.fillStyle = '#EEF6F8';
      g.beginPath(); g.arc(x, f.y * H, f.r, 0, 6.283); g.fill();
    }
    g.globalAlpha = 1;
  },
};
