import { gl } from '../gl.js?v=2612021943';
// What every round shares. A round is created when its intro card shows (so
// its scene can sit behind the card), runs from game.at, and freezes under the
// clue card when it ends.
//
// Contract with main.js:
//   load()            async; fetch art and sounds
//   frame(dt)         every animation frame: update when running, always draw
//   phase(p, game)    the shared phase changed ('intro' | 'play' | 'clue')
//   resumed()         this phone came back from a reload (motion re-enabled)
//   introExtra(el)    optional extra controls on the intro card
//   destroy()
export class Round {
  constructor(ctx) {
    this.ctx = ctx;
    this.started = false;
    this.offs = [];
    this.t = 0;              // seconds this phone has run the round
    this.calibrated = false;
  }

  get g() { return this.ctx.game || {}; }
  get role() { return this.ctx.role; }
  get playing() { return this.g.phase === 'play'; }
  get running() { return this.playing && this.ctx.now() >= this.g.at && !this.ctx.paused; }
  get over() { return this.g.phase === 'clue'; }

  listen(off) { this.offs.push(off); return off; }

  async load() {}

  frame(dt, noDraw) {
    const g = this.g;
    if (g.phase === 'play' && !this.started && this.ctx.now() >= g.at - 30) {
      this.started = true;
      this.ctx.sensors.calibrate();
      this.calibrated = true;
      this.start?.();
    }
    if (this.running) { this.t += dt; this.update(dt); }
    if (!noDraw) this.draw(dt);
  }

  phase() {}
  resumed() { this.ctx.sensors.calibrate(); }
  update() {}
  draw() {}

  destroy() {
    gl.hide();
    for (const off of this.offs) { try { off(); } catch { /* already gone */ } }
    this.offs = [];
    this.stop?.();
    if (this._pointer) {
      const cv = this.ctx.stage.cv;
      for (const [ev, fn] of this._pointer) cv.removeEventListener(ev, fn);
    }
  }

  // Pointer input on the stage, in board units. handlers: { down, move, up }
  pointer(handlers) {
    const cv = this.ctx.stage.cv, st = this.ctx.stage;
    const at = e => st.toBoard(e.clientX, e.clientY);
    const map = [
      ['pointerdown', e => { try { cv.setPointerCapture(e.pointerId); } catch { /* synthetic or lost pointer */ } handlers.down?.(at(e), e); }],
      ['pointermove', e => handlers.move?.(at(e), e)],
      ['pointerup', e => handlers.up?.(at(e), e)],
      ['pointercancel', e => handlers.up?.(at(e), e)],
    ];
    for (const [ev, fn] of map) cv.addEventListener(ev, fn);
    this._pointer = (this._pointer || []).concat(map);
  }

  // A round's words come from the vault; letters read left to right.
  word() { return this.ctx.text.word.replace(/\s/g, ''); }
}
