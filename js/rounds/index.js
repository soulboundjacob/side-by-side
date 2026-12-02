import { R1 } from './r1.js';
import { R2 } from './r2.js';
import { R3 } from './r3.js';
import { R4 } from './r4.js';
import { Finale } from './finale.js';

const ROUNDS = { 1: R1, 2: R2, 3: R3, 4: R4, 5: Finale };

export function makeRound(r, ctx) {
  const C = ROUNDS[r];
  if (!C) throw new Error('no round ' + r);
  return new C(ctx);
}
