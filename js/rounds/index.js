import { R1 } from './r1.js?v=2612030908';
import { R2 } from './r2.js?v=2612030908';
import { R3 } from './r3.js?v=2612030908';
import { R4 } from './r4.js?v=2612030908';
import { Finale } from './finale.js?v=2612030908';

const ROUNDS = { 1: R1, 2: R2, 3: R3, 4: R4, 5: Finale };

export function makeRound(r, ctx) {
  const C = ROUNDS[r];
  if (!C) throw new Error('no round ' + r);
  return new C(ctx);
}
