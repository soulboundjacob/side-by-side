// Phone sensors: tilt, wheel angle, shake, flick and blowing into the mic.
// Every round also has an on-screen fallback; `sensors.motion` says which to use.
//
// Orientation comes from deviceorientation (beta, gamma), which reads the same
// on iOS and Android. devicemotion is used only for magnitudes (shake, flick),
// because iOS and Android disagree on its axis signs.

const D2R = Math.PI / 180;

export const sensors = {
  motion: 'unknown',       // 'granted' | 'denied' | 'none' | 'unknown'
  up: { x: 0, y: 0.7, z: 0.7 },   // world-up in device axes (x right, y toward the top edge, z out of the screen)
  cal: { x: 0, y: 0.7, z: 0.7 },  // the pose that counts as level
  wheel0: 0,
  pitch0: Math.PI / 4,
  dip0: 0,
  _pitch: Math.PI / 4,
  lastOrient: 0,
  lastMotion: 0,
  acc: 0,                  // latest shake/flick strength (m/s^2 of non-gravity acceleration)
  _handlers: { shake: new Set(), flick: new Set() },
  _shakeT: 0,
  _flick: null,
  _grav: null,

  needsPermission() {
    return typeof window.DeviceOrientationEvent !== 'undefined'
      && typeof DeviceOrientationEvent.requestPermission === 'function';
  },

  // Must run inside a tap on iOS. Resolves to the new `motion` state.
  async request() {
    try {
      if (this.needsPermission()) {
        const [o, m] = await Promise.all([
          DeviceOrientationEvent.requestPermission().catch(() => 'denied'),
          (typeof DeviceMotionEvent !== 'undefined' && DeviceMotionEvent.requestPermission)
            ? DeviceMotionEvent.requestPermission().catch(() => 'denied') : 'granted',
        ]);
        if (o !== 'granted') { this.motion = 'denied'; return this.motion; }
        if (m !== 'granted') this._noMotion = true;
      }
      this.start();
      this.motion = await this._probe();
    } catch {
      this.motion = 'denied';
    }
    return this.motion;
  },

  start() {
    if (this._started) return;
    this._started = true;
    addEventListener('deviceorientation', e => this._orient(e));
    addEventListener('devicemotion', e => this._motion(e));
  },

  // Wait briefly for a real reading; desktops fire one event full of nulls.
  _probe() {
    return new Promise(res => {
      if (this.lastOrient) return res('granted');
      const t0 = performance.now();
      const tick = () => {
        if (this.lastOrient) return res('granted');
        if (performance.now() - t0 > 1200) return res('none');
        setTimeout(tick, 60);
      };
      tick();
    });
  },

  _orient(e) {
    if (e.beta == null || e.gamma == null) return;
    const b = e.beta * D2R, g = e.gamma * D2R;
    const cb = Math.cos(b);
    const u = { x: -cb * Math.sin(g), y: Math.sin(b), z: cb * Math.cos(g) };
    // Light smoothing: sensors jitter, but aiming must still feel immediate.
    const k = this.lastOrient ? 0.45 : 1;
    this.up.x += (u.x - this.up.x) * k;
    this.up.y += (u.y - this.up.y) * k;
    this.up.z += (u.z - this.up.z) * k;
    this.lastOrient = performance.now();
  },

  _motion(e) {
    let a = e.acceleration;
    let m;
    if (a && a.x != null) {
      m = Math.hypot(a.x, a.y, a.z);
    } else if (e.accelerationIncludingGravity && e.accelerationIncludingGravity.x != null) {
      // No gravity-free reading: high-pass the raw one.
      const r = e.accelerationIncludingGravity;
      if (!this._grav) this._grav = { x: r.x, y: r.y, z: r.z };
      const G = this._grav, k = 0.12;
      G.x += (r.x - G.x) * k; G.y += (r.y - G.y) * k; G.z += (r.z - G.z) * k;
      m = Math.hypot(r.x - G.x, r.y - G.y, r.z - G.z);
    } else return;
    const rr = e.rotationRate;
    const spin = rr && rr.alpha != null ? Math.hypot(rr.alpha, rr.beta, rr.gamma) : 0;
    this.lastMotion = performance.now();
    this.acc = m;
    this._detect(m, spin);
  },

  _detect(m, spin) {
    const now = performance.now();
    if (m > 13 && now - this._shakeT > 110) {
      this._shakeT = now;
      for (const fn of this._handlers.shake) fn(m);
    }
    // Flick: a sharp jerk, measured as the peak over the next 160 ms.
    const score = m + spin / 90;
    if (!this._flick && score > 11 && now - (this._flickDone || 0) > 900) {
      this._flick = { t: now, peak: score };
    }
    if (this._flick) {
      this._flick.peak = Math.max(this._flick.peak, score);
      if (now - this._flick.t > 160) {
        const strength = Math.max(0, Math.min(1, (this._flick.peak - 11) / 24));
        this._flick = null; this._flickDone = now;
        for (const fn of this._handlers.flick) fn(strength);
      }
    }
  },

  on(type, fn) { this._handlers[type].add(fn); return () => this._handlers[type].delete(fn); },

  live() { return this.motion === 'granted' && performance.now() - this.lastOrient < 1500; },

  calibrate() {
    this.cal = { ...this.up };
    this.pitch0 = this.pitch();
    this.dip0 = this.dip();
    this.wheel0 = this.wheelRaw();
  },

  // How far the top edge is raised, in radians: 0 lying flat, π/2 upright, more
  // once the screen starts to face the floor. Held at its last value when the
  // phone is rolled right onto its side, where this angle means nothing.
  pitch() {
    const u = this.up;
    if (Math.hypot(u.y, u.z) > 0.35) this._pitch = Math.atan2(u.y, u.z);
    return this._pitch;
  },

  // How far the right side sits below the left, in radians.
  dip() { return Math.asin(Math.max(-1, Math.min(1, -this.up.x))); },

  // Tilt relative to the calibrated pose, in screen terms: +x rolls right,
  // +y rolls toward the bottom of the screen. Radians on both axes (0.3 ≈ 17°).
  // x is how much further the right side has dipped since calibrating; y is how
  // much further the top edge has been raised. Both are true angles, so the reach
  // is the same however the phone is held. (They used to be differences of sines,
  // which run out: from a 60° hold there was almost no "down" left, and a phone
  // leaned to one side had little travel left that way.)
  // What gravity cannot feel: a phone held upright being turned about its long
  // axis, like a door. Lowering one side works at every hold.
  tilt() {
    let y = this.pitch() - this.pitch0;
    if (y > Math.PI) y -= 2 * Math.PI; else if (y < -Math.PI) y += 2 * Math.PI;
    return { x: this.dip() - this.dip0, y };
  },

  // Steering-wheel reading in radians (+ = turned right). Held up, it is the true
  // angle the phone is turned about the middle of the screen. Laid flatter, that
  // turn fades from what gravity can feel, and the reading slides over to how far
  // the right side dips. The 0.5 sets how fast: with it a flat phone reads a dip
  // at twice its angle, and a phone at 45° reads a turn at 0.9 of its angle.
  // (It used to divide by the upright part alone, so a nearly flat phone read 20°
  // of dip as 77° of wheel, with a jump where it changed over to a flat rule.)
  wheelRaw() {
    const u = this.up;
    return Math.atan2(-u.x, Math.hypot(u.y, 0.5 * u.z));
  },

  // Steering-wheel angle in radians from the calibrated pose (+ = turned right).
  wheel() {
    let a = this.wheelRaw() - this.wheel0;
    while (a > Math.PI) a -= 2 * Math.PI;
    while (a < -Math.PI) a += 2 * Math.PI;
    return a;
  },

  upright() { return Math.hypot(this.up.x, this.up.y) > 0.3; },
};

// ------------------------------------------------------------------ microphone
// Blowing on the phone reads as loud, steady, low-frequency noise. The mic is
// opened only while it's needed (iOS lowers playback volume while recording).
export const mic = {
  stream: null, ctx: null, an: null, buf: null, fbuf: null,
  level: 0, blowing: 0,

  async open(ctx) {
    if (this.stream) return true;
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
    } catch { return false; }
    this.ctx = ctx;
    const src = ctx.createMediaStreamSource(this.stream);
    this.an = ctx.createAnalyser(); this.an.fftSize = 1024; this.an.smoothingTimeConstant = 0.3;
    src.connect(this.an);
    this.buf = new Float32Array(this.an.fftSize);
    this.fbuf = new Uint8Array(this.an.frequencyBinCount);
    return true;
  },

  // Call every frame while listening; returns seconds of steady blowing.
  sample(dt) {
    if (!this.an) return 0;
    this.an.getFloatTimeDomainData(this.buf);
    let s = 0; for (const v of this.buf) s += v * v;
    const rms = Math.sqrt(s / this.buf.length);
    this.an.getByteFrequencyData(this.fbuf);
    const hz = this.ctx.sampleRate / this.an.fftSize;
    let lo = 0, hi = 0;
    for (let i = 1; i < this.fbuf.length; i++) (i * hz < 700 ? (lo += this.fbuf[i]) : (hi += this.fbuf[i]));
    const lowShare = lo / Math.max(1, lo + hi * 0.35);
    this.level = rms;
    const blow = rms > 0.08 && lowShare > 0.45;
    this.blowing = blow ? this.blowing + dt : Math.max(0, this.blowing - dt * 2);
    return this.blowing;
  },

  close() {
    if (this.stream) for (const t of this.stream.getTracks()) t.stop();
    this.stream = null; this.an = null; this.blowing = 0;
  },
};

// ------------------------------------------------------------------ screen
// Keep the screen awake during play.
let lock = null;
export async function keepAwake() {
  try {
    if ('wakeLock' in navigator && !lock) {
      lock = await navigator.wakeLock.request('screen');
      lock.addEventListener('release', () => { lock = null; });
    }
  } catch { /* not allowed right now; try again on the next tap */ }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) keepAwake(); });
