// Shared constants. The Firebase web config is public by design: the database
// rules (database.rules.json) are what keep rooms safe, not this key.
export const FIREBASE = {
  apiKey: 'AIzaSyBUKUujdJDGU40nMAP0VsdjhR-yspVFYAA',
  authDomain: 'side-by-side-puzzle.firebaseapp.com',
  databaseURL: 'https://side-by-side-puzzle-default-rtdb.firebaseio.com',
  projectId: 'side-by-side-puzzle',
  storageBucket: 'side-by-side-puzzle.firebasestorage.app',
  messagingSenderId: '693902048813',
  appId: '1:693902048813:web:1ca69db7857b2d615182a4',
};

export const SDK = 'https://www.gstatic.com/firebasejs/12.8.0';

// Room codes: four consonants with no look-alikes (no B/8, S/5, Z/2, Q/O, L/I, Y)
// and no vowels, so a code never spells a word.
export const CODE_LETTERS = 'CDFGHJKMNPRTVWX';
export const CODE_RE = /^[CDFGHJKMNPRTVWX]{4}$/;

export const ROLES = ['ivy', 'aj'];
export const NAMES = { ivy: 'Ivy', aj: 'AJ' };
export const OTHER = { ivy: 'aj', aj: 'ivy' };

// One phone's play area in logical units. Ivy's phone is x 0..360 of the shared
// world, AJ's is 360..720, so things can travel from one screen to the other.
export const BW = 360;
export const BH = 640;

export const LIVE_HZ = 20;          // moving things stream this often
export const RENDER_DELAY = 110;    // ms the watching phone draws behind the live stream

export const ROUNDS = 4;
export const FINALE = 5;

// Pictures, models and data carry the same version stamp as the code, so a
// phone never mixes new code with a cached older asset.
export const V = new URL(import.meta.url).searchParams.get('v') || '';
export const asset = p => (V ? `${p}?v=${V}` : p);
