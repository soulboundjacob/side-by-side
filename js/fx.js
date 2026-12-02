// Sound and haptics. Sounds are small .m4a files decoded into Web Audio
// buffers; iOS needs a tap before any audio plays, so every tap calls unlock().
const BASE = 'assets/sfx/';

export const fx = {
  ctx: null, out: null, sfx: null, mus: null,
  buf: new Map(), pending: new Map(),
  muted: (() => { try { return localStorage.getItem('sbs.muted') === '1'; } catch { return false; } })(),
  music: null,
  reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.out = this.ctx.createGain(); this.out.connect(this.ctx.destination);
      this.sfx = this.ctx.createGain(); this.sfx.connect(this.out);
      this.mus = this.ctx.createGain(); this.mus.gain.value = 0.55; this.mus.connect(this.out);
      this.out.gain.value = this.muted ? 0 : 1;
    }
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
  },

  setMuted(m) {
    this.muted = m;
    try { localStorage.setItem('sbs.muted', m ? '1' : '0'); } catch { /* private mode */ }
    if (this.out) this.out.gain.setTargetAtTime(m ? 0 : 1, this.ctx.currentTime, 0.05);
  },

  load(names) {
    return Promise.all(names.map(n => this._get(n)));
  },

  _get(name) {
    if (this.buf.has(name)) return Promise.resolve(this.buf.get(name));
    if (this.pending.has(name)) return this.pending.get(name);
    const p = fetch(BASE + name + '.m4a')
      .then(r => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(name))))
      .then(ab => new Promise((res, rej) => {
        const ctx = this.ctx || new (window.AudioContext || window.webkitAudioContext)();
        if (!this.ctx) this._decoder = ctx;
        ctx.decodeAudioData(ab, res, rej);
      }))
      .then(b => { this.buf.set(name, b); return b; })
      .catch(() => null)
      .finally(() => this.pending.delete(name));
    this.pending.set(name, p);
    return p;
  },

  play(name, { vol = 1, rate = 1, pan = 0, at = 0 } = {}) {
    if (!this.ctx || this.muted) return null;
    const b = this.buf.get(name);
    if (!b) { this._get(name); return null; }
    const src = this.ctx.createBufferSource(); src.buffer = b; src.playbackRate.value = rate;
    const g = this.ctx.createGain(); g.gain.value = vol;
    let node = g;
    if (pan && this.ctx.createStereoPanner) {
      const p = this.ctx.createStereoPanner(); p.pan.value = pan; g.connect(p); node = p;
    }
    src.connect(g); node.connect(this.sfx);
    src.start(this.ctx.currentTime + at);
    return src;
  },

  // A one-shot with numbered variants: pick('knock', 4) plays knock1..knock4 at random.
  pick(name, n, opts) { return this.play(name + (1 + Math.floor(Math.random() * n)), opts); },

  // A looping sound whose volume and pitch the game can steer every frame.
  loop(name, vol = 0) {
    const self = this;
    let src = null, g = null;
    const h = {
      vol, rate: 1,
      start() {
        if (!self.ctx || src) return h;
        const b = self.buf.get(name);
        if (!b) { self._get(name).then(() => h.alive && h.start()); return h; }
        src = self.ctx.createBufferSource(); src.buffer = b; src.loop = true;
        g = self.ctx.createGain(); g.gain.value = h.vol;
        src.connect(g); g.connect(self.sfx); src.start();
        return h;
      },
      set(v, r) {
        if (!Number.isFinite(v) || (r != null && !Number.isFinite(r))) return;
        h.vol = v; if (r != null) h.rate = r;
        if (g) g.gain.setTargetAtTime(v, self.ctx.currentTime, 0.06);
        if (src && r != null) src.playbackRate.setTargetAtTime(r, self.ctx.currentTime, 0.08);
      },
      stop() {
        h.alive = false;
        if (src) { try { g.gain.setTargetAtTime(0, self.ctx.currentTime, 0.08); src.stop(self.ctx.currentTime + 0.4); } catch { /* already stopped */ } }
        src = null;
      },
      alive: true,
    };
    return h;
  },

  async playMusic(name, vol = 0.55) {
    if (this.music && this.music.name === name) return;
    this.stopMusic();
    if (!this.ctx) return;
    const b = await this._get(name);
    if (!b || !this.ctx) return;
    const src = this.ctx.createBufferSource(); src.buffer = b; src.loop = name.endsWith('lobby');
    const g = this.ctx.createGain(); g.gain.value = 0;
    g.gain.setTargetAtTime(vol, this.ctx.currentTime, 0.6);
    src.connect(g); g.connect(this.mus); src.start();
    this.music = { name, src, g };
  },

  stopMusic() {
    if (!this.music || !this.ctx) { this.music = null; return; }
    const { src, g } = this.music;
    g.gain.setTargetAtTime(0, this.ctx.currentTime, 0.4);
    try { src.stop(this.ctx.currentTime + 2); } catch { /* fine */ }
    this.music = null;
  },

  // Haptics: Android vibrates; iPhone Safari can't, so every buzz has a sound too.
  buzz(ms = 12) {
    if (navigator.vibrate) { try { navigator.vibrate(ms); } catch { /* blocked */ } }
  },
};
