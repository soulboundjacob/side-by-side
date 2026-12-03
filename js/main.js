// App shell: screens, the shared game state machine, hints, test mode.
//
// game.phase per round: 'intro' (both read the card, both tap Ready)
//   -> 'play' (countdown to game.at, then the round runs)
//   -> 'clue' (clue card, both tap Next) -> next round's 'intro'.
// Round 5 is the finale. Phase changes run in transactions, so when both
// phones try at once exactly one change lands.
import { TEXT } from './vault.js?v=2612022044';
import { NAMES, OTHER, CODE_LETTERS, ROUNDS, FINALE, asset } from './config.js?v=2612022044';
import { sensors, mic, keepAwake } from './sensors.js?v=2612022044';
import { fx } from './fx.js?v=2612022044';
import { stage, layout, art } from './stage.js?v=2612022044';
import { snow } from './snow.js?v=2612022044';
import { makeRound } from './rounds/index.js?v=2612022044';
import { bot } from './bot.js?v=2612022044';
import { gl } from './gl.js?v=2612022044';

const $ = id => document.getElementById(id);
const QS = new URLSearchParams(location.search);
const DEV = QS.has('dev');
const BOT = QS.get('bot');            // this page is the practice partner for that seat (hidden frame)
const PRACTICE = QS.has('practice');  // open straight into a room with a practice partner
const AUTOPLAY = QS.has('autoplay');
// which kind of phone and browser a comment came from (no personal details)
const DEVICE = (/iPhone|iPad|Android/.exec(navigator.userAgent) || ['other'])[0] + ' ' + (/CriOS|Chrome|Safari|Firefox/.exec(navigator.userAgent) || ['browser'])[0];  // self-test: this page plays its own seat too
let net = null;

const S = {
  screen: 'boot',        // title | join | role | getset | game
  set: false,            // this phone finished Get set
  resume: false,         // after a reload: one tap to turn motion and sound back on
  typed: '',
  round: null, roundKey: '',
  paused: false,
  hintSeen: {},
  lastPhase: '',
  countShown: -1,
};

// ------------------------------------------------------------------ boot
async function boot() {
  stage.init($('stage'));
  snow.init($('snow'));
  if (!BOT) requestAnimationFrame(loop);
  try {
    ({ net } = await import('./net.js?v=2612022044'));
  } catch (e) {
    console.error(e);
    $('boot-msg').textContent = "Couldn't reach the game server. Check your connection, then reload.";
    return;
  }
  net.on(onNet);
  if (BOT) return bootPartner();
  if (AUTOPLAY) bot.eager = true;
  wire();
  art.manifest().then(() => art.load(['fig_ivy', 'fig_aj', 'hero'])).then(() => {
    if (art.has('hero')) $('hero').innerHTML = `<img src="${asset(`assets/art/${art.meta.hero.f}`)}" alt="">`;
  });
  fx.load(['tap', 'ready', 'join', 'tick', 'go', 'clue', 'hint', 'wait']);

  if (PRACTICE || DEV) net.pref('tester', '1');
  $('fb-btn').hidden = !net.pref('tester');
  if (PRACTICE && !net.pref('practice')) net.forget();   // the practice link always starts its own room
  const saved = net.saved();
  if (saved.code && await net.roomExists(saved.code).catch(() => false)) {
    net.watchRoom(saved.code);
    await until(() => net.room.game, 4000);
    if (saved.role) {
      const st = net.seatState(saved.role);
      if (st !== 'taken' && await net.claim(saved.role, { force: true }).catch(() => false)) {
        S.set = true; S.resume = true;
        if (net.pref('practice')) { S.practice = true; spawnPartner(); }
        go('game');
        return;
      }
    }
    go('role');
    return;
  }
  net.forget();
  if (PRACTICE) {
    try {
      S.practice = true; net.pref('practice', '1');
      net.watchRoom(await net.createRoom());
      go('role');
      return;
    } catch (e) { console.error(e); }
  }
  go('title');
}

// ------------------------------------------------------------------ practice partner
// This page as the partner: no screen, no sound, on-screen-control inputs from bot.js.
async function bootPartner() {
  sensors.motion = 'none';
  fx.load = async () => {}; art.load = async () => {}; gl.ready = Promise.resolve(false);
  net.watchRoom(QS.get('room'));
  await until(() => net.room.game, 8000);
  await net.claim(BOT, { force: true });
  S.set = true; S.screen = 'game';
  render();
  window.__pump = frame;      // the visible page drives this one, frame by frame
}

// The visible page: start or stop a partner for the other seat.
function spawnPartner() {
  if (S.partner || !net.role || !net.code || BOT) return;
  const f = document.createElement('iframe');
  f.setAttribute('aria-hidden', 'true'); f.tabIndex = -1;
  f.style.cssText = 'position:fixed;left:0;top:0;width:4px;height:4px;opacity:0;border:0;pointer-events:none;';
  f.src = `${location.pathname}?dev=1&bot=${OTHER[net.role]}&room=${net.code}`;
  document.body.append(f);
  S.partner = f;
}
function dropPartner() { if (S.partner) S.partner.remove(); S.partner = null; }

function until(fn, ms) {
  return new Promise(res => {
    const t0 = performance.now();
    const tick = () => (fn() || performance.now() - t0 > ms ? res(fn()) : setTimeout(tick, 50));
    tick();
  });
}

// ------------------------------------------------------------------ screens
function go(screen) {
  S.screen = screen;
  render();
}

const REDUCED = matchMedia('(prefers-reduced-motion: reduce)');
// Cross-fade: the outgoing screen lingers (faded, inert) while the new one rises in.
function showScreen(id) {
  const next = document.getElementById('s-' + id);
  for (const s of document.querySelectorAll('.screen')) {
    if (s === next) { clearTimeout(s._t); s.classList.remove('leaving'); s.hidden = false; continue; }
    if (s.classList.contains('leaving')) continue;
    if (s.hidden || REDUCED.matches) { s.hidden = true; continue; }
    s.classList.add('leaving');
    s._t = setTimeout(() => { s.hidden = true; s.classList.remove('leaving'); }, 190);
  }
}

function render() {
  if (!net) return;
  const g = net.room.game;
  // testers get a button that moves both phones on a room
  const nx = $('nx-btn');
  nx.hidden = !(net.pref('tester') && S.screen === 'game' && g && net.role && !BOT);
  if (!nx.hidden) nx.textContent = g.round >= FINALE ? 'First room' : 'Next room';
  $('o-resume').hidden = !(S.screen === 'game' && S.resume);
  $('o-net').hidden = net.connected || S.screen === 'title' || S.screen === 'boot';

  if (S.screen !== 'game' || !g) {
    showScreen(S.screen === 'game' ? 'boot' : S.screen);
    setHud(false); snow.on = true;
    if (S.screen === 'role') renderRole();
    if (S.screen === 'getset') renderGetSet();
    return;
  }
  const r = Math.max(1, g.round), phase = g.phase;
  if (g.round !== r) g.round = r;
  ensureRound(g);

  if (phase === 'intro') {
    showScreen('intro'); renderIntro(g); setHud(false);
    snow.on = !S.round || r === 1;
  } else if (phase === 'clue') {
    showScreen('clue'); renderClue(g); setHud(false); snow.on = false;
  } else {
    showScreen('none'); setHud(r <= ROUNDS, g); snow.on = false;
  }
  renderWait(g);
  if (S.lastPhase !== `${g.epoch}:${r}:${phase}`) {
    S.lastPhase = `${g.epoch}:${r}:${phase}`;
    $('o-hint').hidden = true; $('o-menu').hidden = true;   // a new phase clears open sheets on both phones
    if (phase === 'clue') { fx.play('clue'); fx.buzz(30); }
    if (S.round && S.round.phase) S.round.phase(phase, g);
  }
}

function setHud(on, g) {
  $('hud').hidden = !on;
  $('controls').hidden = !(S.round && g && g.phase === 'play');
  if (!on || !g) return;
  $('hud-round').textContent = `Round ${g.round}`;
  $('hud-name').textContent = TEXT.rounds[g.round].name;
  const used = hintsUsed(g);
  $('hud-hint').querySelector('.dot').hidden = used > 0;
}

// ------------------------------------------------------------------ title / join
function wire() {
  const tap = fn => e => { fx.unlock(); fx.play('tap', { vol: 0.6 }); fn(e); };
  $('b-start').onclick = tap(async () => {
    $('b-start').disabled = true;
    try {
      const code = await net.createRoom();
      net.watchRoom(code);
      go('role');
    } catch (e) { toast(e.message); }
    $('b-start').disabled = false;
  });
  $('b-join').onclick = tap(() => { S.typed = ''; renderCode(); go('join'); });
  for (const b of document.querySelectorAll('[data-back]')) b.onclick = tap(() => go(b.dataset.back));
  $('role-back').onclick = tap(() => { net.stopRoom(); net.forget(); go('title'); });

  // keypad
  const kp = $('keypad');
  kp.innerHTML = [...CODE_LETTERS].map(c => `<button data-k="${c}">${c}</button>`).join('')
    + '<button class="wide" data-k="del">Delete</button><button class="go" data-k="go" disabled>Join</button>';
  kp.onclick = tap(async e => {
    const k = e.target.closest('button')?.dataset.k;
    if (!k) return;
    $('join-err').textContent = '';
    if (k === 'del') S.typed = S.typed.slice(0, -1);
    else if (k === 'go') return joinTyped();
    else if (S.typed.length < 4) S.typed += k;
    renderCode();
    if (S.typed.length === 4) joinTyped();
  });

  for (const b of document.querySelectorAll('.seat')) b.onclick = tap(() => pickSeat(b.dataset.role));
  $('b-motion').onclick = tap(enableMotion);
  $('b-set').onclick = tap(() => { S.set = true; go('game'); });
  $('b-ready').onclick = tap(tapReady);
  $('b-next').onclick = tap(tapReady);
  $('b-resume').onclick = tap(async () => {
    await enableMotion(true);
    S.resume = false;
    if (S.round) S.round.resumed?.();
    render();
  });

  // HUD + menus
  $('hud-hint').onclick = tap(() => openHints(true));
  $('hud-menu').onclick = tap(openMenu);
  $('m-close').onclick = tap(() => ($('o-menu').hidden = true));
  $('o-menu').onclick = e => { if (e.target.id === 'o-menu') $('o-menu').hidden = true; };
  $('m-hint').onclick = tap(() => { $('o-menu').hidden = true; openHints(true); });
  $('m-sound').onclick = tap(() => { fx.setMuted(!fx.muted); openMenu(); });
  $('m-center').onclick = tap(() => { sensors.calibrate(); $('o-menu').hidden = true; toast('Motion re-centered.'); });
  $('m-how').onclick = tap(() => { $('o-menu').hidden = true; toast('Tap Hint for help with this round. Ivy sits on the left, AJ on the right.', 4200); });
  $('m-over').onclick = tap(() => confirmBox('Start over?', 'Both phones go back to round 1. Clues and hints reset.', async () => {
    $('o-menu').hidden = true; await net.goToRound(1);
  }));
  $('m-leave').onclick = tap(() => confirmBox('Leave this room?', 'The game stays saved. You can join again with the code.', async () => {
    $('o-menu').hidden = true; await leave();
  }));
  $('b-close-hint').onclick = tap(() => ($('o-hint').hidden = true));
  $('b-more-hint').onclick = tap(() => askHint());
  $('cf-no').onclick = tap(() => ($('o-confirm').hidden = true));

  holdable($('title'), 2000, openTest);
  holdable($('hud-title'), 2000, openTest);
  $('t-close').onclick = tap(() => ($('o-test').hidden = true));
  // tester comments: a note plus a small picture of the screen
  $('fb-btn').onclick = tap(() => { S.wantShot = true; $('fb-text').value = ''; $('o-fb').hidden = false; setTimeout(() => $('fb-text').focus(), 50); });
  $('nx-btn').onclick = tap(async () => {
    const g = net && net.room.game;
    if (!g) return;
    await net.goToRound(g.round >= FINALE ? 1 : g.round + 1, { keepHints: true });
  });
  $('fb-cancel').onclick = tap(() => ($('o-fb').hidden = true));
  $('fb-send').onclick = tap(async () => {
    const text = $('fb-text').value.trim();
    if (!text) { $('o-fb').hidden = true; return; }
    const g = net.room.game || {};
    $('fb-send').disabled = true;
    try {
      await net.feedback({
        text, t: Math.round(net.now()), room: net.code || '', seat: net.role || '', round: g.round || 0, phase: g.phase || '',
        screen: S.screen, practice: !!S.practice, motion: sensors.motion, ua: DEVICE,
        size: `${innerWidth}x${innerHeight}@${window.devicePixelRatio || 1}`,
        v: new URL(import.meta.url).searchParams.get('v') || 'dev', shot: S.shot || '',
      });
      $('o-fb').hidden = true; $('fb-text').blur(); toast('Comment sent.');
    } catch (e) { console.error(e); toast("Couldn't send. Check the connection and try again."); }
    $('fb-send').disabled = false;
  });
  $('t-partner').onclick = tap(() => {
    $('o-test').hidden = true;
    if (S.practice) { dropPartner(); S.practice = false; net.pref('practice', null); toast('Practice partner off.'); return; }
    S.practice = true; net.pref('practice', '1');
    if (net.role) spawnPartner(); else if (!net.code) $('b-start').click();
    toast('Practice partner on. It plays the other phone.', 3200);
  });
  $('t-answers').onclick = tap(async () => {
    const g = net.room.game; if (!g) return;
    await net.write('game/answers', !g.answers); openTest();
  });
  $('t-skip').onclick = tap(() => { $('o-test').hidden = true; finishRound(net.room.game?.round, { skipped: true }); });
  $('t-reset').onclick = tap(async () => { $('o-test').hidden = true; await net.goToRound(1); });
  $('t-forget').onclick = tap(async () => { $('o-test').hidden = true; await leave(); });

  document.addEventListener('pointerdown', () => { fx.unlock(); if (S.screen === 'game') keepAwake(); }, { passive: true });
}

function renderCode() {
  const boxes = $('code-boxes').children;
  for (let i = 0; i < 4; i++) {
    boxes[i].textContent = S.typed[i] || '';
    boxes[i].classList.toggle('on', i === S.typed.length);
  }
  $('keypad').querySelector('.go').disabled = S.typed.length !== 4;
}

async function joinTyped() {
  const code = S.typed;
  if (code.length !== 4) return;
  if (!(await net.roomExists(code).catch(() => false))) {
    $('join-err').textContent = 'No room with that code. Check the other phone.';
    $('code-boxes').classList.remove('shake'); void $('code-boxes').offsetWidth; $('code-boxes').classList.add('shake');
    fx.buzz(40);
    return;
  }
  net.watchRoom(code);
  fx.play('join');
  go('role');
}

// ------------------------------------------------------------------ seats
function renderRole() {
  $('role-code').textContent = net.code || '';
  for (const b of document.querySelectorAll('.seat')) {
    const st = net.seatState(b.dataset.role);
    b.classList.toggle('taken', st === 'taken');
    b.classList.toggle('mine', st === 'mine');
    b.querySelector('small').textContent = st === 'taken' ? 'On the other phone'
      : st === 'away' ? 'Away. Tap to take over.' : st === 'mine' ? 'This phone' : '';
  }
}

async function pickSeat(role) {
  const st = net.seatState(role);
  if (st === 'taken') { $('role-err').textContent = `${NAMES[role]} is already on the other phone.`; return; }
  $('role-err').textContent = '';
  const ok = await net.claim(role, { force: st === 'away' }).catch(() => false);
  if (!ok) { $('role-err').textContent = 'That seat was just taken. Pick the other one.'; return; }
  fx.play('join'); fx.buzz(15);
  if (S.practice) spawnPartner();
  go(S.set ? 'game' : 'getset');
}

// ------------------------------------------------------------------ get set
function renderGetSet() {
  $('gs-hello').textContent = `Hi ${NAMES[net.role]}. One tap so the game can use motion and sound.`;
  if ($('b-motion').hidden === false) {
    $('gs-note').textContent = sensors.needsPermission() ? 'Your phone will ask for permission. Tap Allow.' : '';
  }
}

async function enableMotion(quiet) {
  fx.unlock();
  keepAwake();
  const m = await sensors.request();
  fx.play('ready');
  if (quiet === true) return;
  const note = $('gs-note');
  if (m === 'granted') note.textContent = 'Motion and sound are on.';
  else if (m === 'denied') note.textContent = "Motion is off, so you'll use on-screen controls. Sound is on.";
  else note.textContent = "This phone has no motion sensor, so you'll use on-screen controls. Sound is on.";
  $('b-motion').hidden = true;
  $('gs-seating').hidden = false;
  $('b-set').hidden = false;
  $('b-set').classList.add('primary', 'big');
}

// ------------------------------------------------------------------ intro / clue
function roundText(r) { return r <= ROUNDS ? TEXT.rounds[r] : TEXT.finale; }

// Strip of each round's art for the intro card: [file, vertical focus].
const CARD_PIC = {
  1: ['r1_room', '8%'], 2: ['r2_base', '53%'], 3: ['r3_ivy', '52%'], 4: ['r4_kitchen', '90%'],
};

function renderIntro(g) {
  const r = g.round, t = roundText(r), me = net.role;
  $('in-kicker').textContent = r <= ROUNDS ? `Round ${r} of ${ROUNDS}` : 'Last one';
  $('in-name').textContent = r <= ROUNDS ? t.name : 'Together';
  $('in-setup').textContent = t.setup;
  const pic = CARD_PIC[r];
  $('in-pic').hidden = !pic;
  $('in-lights').hidden = !!pic;
  if (pic) {
    const img = $('in-pic-img'), src = asset(`assets/art/${pic[0]}.webp`);
    if (img.getAttribute('src') !== src) img.src = src;
    img.style.objectPosition = `50% ${pic[1]}`;
  }
  const you = $('in-you');
  you.className = 'you ' + me;
  if (r <= ROUNDS) {
    const touch = sensors.motion !== 'granted' && t[me + '_touch'];
    you.innerHTML = `<b>${NAMES[me]}</b>`;
    you.append(document.createTextNode(touch || t[me]));
    you.hidden = false;
  } else you.hidden = true;
  if (S.round && S.round.introExtra) S.round.introExtra($('in-extra')); else $('in-extra').textContent = '';
  readyRow(g, $('b-ready'), $('in-wait'), 'Ready');
}

function renderClue(g) {
  const r = g.round, t = TEXT.rounds[r];
  $('cl-kicker').textContent = `Clue ${r} of ${ROUNDS}`;
  // Rebuild the words only for a new clue, so a state update never replays the reveal.
  const key = `${g.epoch}:${r}`;
  if (S.clueKey !== key) {
    S.clueKey = key;
    const words = $('cl-words');
    words.textContent = '';
    words.setAttribute('aria-label', t.clue);
    const letters = [...t.clue.replace(/\s+/g, ' ')].filter(c => c !== ' ').length;
    const step = Math.min(34, 420 / Math.max(1, letters));
    let i = 0;
    for (const word of t.clue.split(/\s+/)) {
      const w = document.createElement('span');
      w.className = 'w'; w.setAttribute('aria-hidden', 'true');
      for (const ch of word) {
        const l = document.createElement('span');
        l.className = 'l'; l.textContent = ch;
        l.style.animationDelay = `${(0.16 + i++ * step / 1000).toFixed(3)}s`;
        w.append(l);
      }
      words.append(w, ' ');
    }
    // The sheen and the fade-ins wait for the last letter to land.
    $('clue-card').style.setProperty('--after', `${(0.16 + letters * step / 1000 + 0.2).toFixed(3)}s`);
  }
  $('cl-sub').textContent = t.clue_sub || '';
  const prev = [];
  for (let i = 1; i < r; i++) prev.push(TEXT.rounds[i].clue + (TEXT.rounds[i].clue_sub ? ', ' + TEXT.rounds[i].clue_sub : ''));
  $('cl-list').innerHTML = prev.map(p => `<li>${p}</li>`).join('');
  readyRow(g, $('b-next'), $('cl-wait'), r === ROUNDS ? 'One more thing' : 'Next round');
}

function readyRow(g, btn, wait, label) {
  const me = net.role, other = OTHER[me];
  const mine = !!(g.ready && g.ready[me]), theirs = !!(g.ready && g.ready[other]);
  const p = net.room.players[other];
  btn.textContent = mine ? 'Ready ✓' : label;
  btn.classList.toggle('done', mine);
  btn.classList.toggle('primary', !mine);
  btn.classList.toggle('waiting', mine && !theirs);
  if (!p) wait.textContent = `Waiting for ${NAMES[other]} to join with code ${net.code}.`;
  else if (!p.online) wait.textContent = `${NAMES[other]}'s phone is away. It can rejoin with code ${net.code}.`;
  else wait.textContent = theirs ? `${NAMES[other]} is ready.` : mine ? `Waiting for ${NAMES[other]}…` : '';
}

async function tapReady() {
  const g = net.room.game;
  if (!g) return;
  const mine = g.ready && g.ready[net.role];
  await net.setReady(!mine);
  fx.play('ready'); fx.buzz(12);
  tryAdvance();
}

function tryAdvance() {
  const g = net.room.game;
  if (!g || !g.ready || !g.ready.ivy || !g.ready.aj) return;
  if (g.phase !== 'intro' && g.phase !== 'clue') return;
  net.gameTx(x => {
    if (!x.ready || !x.ready.ivy || !x.ready.aj) return undefined;
    if (x.phase === 'intro') { x.phase = 'play'; x.at = Math.round(net.now() + (x.round === FINALE ? 1500 : 3600)); }
    else if (x.phase === 'clue') { x.round += 1; x.phase = 'intro'; x.at = 0; }
    else return undefined;
    x.ready = { ivy: false, aj: false };
    return x;
  }).catch(() => {});
}

async function finishRound(r, extra = {}) {
  if (!r) return;
  if (r === FINALE) return;
  await net.gameTx(x => {
    if (x.round !== r || x.phase !== 'play') return undefined;
    x.phase = 'clue';
    x.ready = { ivy: false, aj: false };
    x.t = { ...(x.t || {}), ['r' + r]: Math.max(0, Math.round(extra.time ?? (net.now() - x.at))) };
    return x;
  }).catch(() => {});
}

// ------------------------------------------------------------------ rounds
function ensureRound(g) {
  const key = `${g.epoch}:${g.round}`;
  if (S.roundKey === key) return;
  destroyRound();
  S.roundKey = key;
  const r = g.round;
  const ctx = {
    r, role: net.role, other: OTHER[net.role], net, sensors, mic, fx, stage, art,
    text: roundText(r),
    controls: $('controls'),
    get game() { return net.room.game; },
    get answers() { return !!(net.room.game && net.room.game.answers); },
    get paused() { return S.paused || S.resume; },
    now: () => net.now(),
    hud(txt) { $('hud-mid').textContent = txt; },
    toast,
    complete: extra => finishRound(r, extra),
    motionOK: () => sensors.live(),
    countTip: txt => { $('count-tip').textContent = txt || ''; },
  };
  try {
    S.round = makeRound(r, ctx);
    S.round.load?.().then(() => render());
  } catch (e) { console.error('round failed to start', e); S.round = null; }
  $('hud-mid').textContent = '';
}

function destroyRound() {
  if (S.round) { try { S.round.destroy?.(); } catch (e) { console.error(e); } }
  S.round = null; S.roundKey = '';
  $('controls').innerHTML = '';
  $('count-tip').textContent = '';
}

// ------------------------------------------------------------------ waiting / hints
function renderWait(g) {
  const other = OTHER[net.role];
  const away = !!net.room.players[other] && !net.otherOnline();
  S.paused = g.phase === 'play' && (away || !net.room.players[other]);
  const show = g.phase === 'play' && S.paused && !S.resume;
  if (show && $('o-wait').hidden) fx.play('wait');
  $('o-wait').hidden = !show;
  $('wait-msg').textContent = `Waiting for ${NAMES[other]}'s phone…`;
}

function hintsUsed(g) { return (g && g.hints && g.hints['r' + g.round]) || 0; }

function openHints(ask) {
  const g = net.room.game;
  if (!g || g.round > ROUNDS) return;
  const used = hintsUsed(g);
  if (ask && used === 0) { askHint(); return; }
  showHints(g);
}

function showHints(g) {
  const used = hintsUsed(g);
  const hints = TEXT.rounds[g.round].hints;
  $('hint-kicker').textContent = `Hint ${used} of ${hints.length}`;
  $('hint-list').innerHTML = hints.slice(0, used).map(h => `<li>${h}</li>`).join('');
  $('b-more-hint').hidden = used >= hints.length;
  $('o-hint').hidden = false;
}

function askHint() {
  const r = net.room.game && net.room.game.round;
  if (!r || r > ROUNDS) return;
  net.gameTx(x => {
    const k = 'r' + x.round, h = (x.hints && x.hints[k]) || 0;
    if (x.round !== r || h >= TEXT.rounds[r].hints.length) return undefined;
    x.hints = { ...(x.hints || {}), [k]: h + 1 };
    return x;
  }).catch(() => {});
}

function checkHints(g) {
  const k = g.epoch + ':' + g.round, used = hintsUsed(g);
  if ((S.hintSeen[k] || 0) < used) {
    S.hintSeen[k] = used;
    if (g.phase === 'play' || g.phase === 'intro') { fx.play('hint'); showHints(g); }
  }
}

// ------------------------------------------------------------------ menus
function openMenu() {
  $('m-sound').textContent = `Sound: ${fx.muted ? 'off' : 'on'}`;
  $('m-center').hidden = sensors.motion !== 'granted';
  $('o-menu').hidden = false;
}

function confirmBox(title, msg, yes) {
  $('cf-title').textContent = title; $('cf-msg').textContent = msg;
  $('cf-yes').onclick = () => { fx.play('tap'); $('o-confirm').hidden = true; yes(); };
  $('o-confirm').hidden = false;
}

function openTest() {
  fx.buzz(30);
  net.pref('tester', '1'); $('fb-btn').hidden = false; render();
  const g = net && net.room.game;
  $('t-info').textContent = net && net.code ? `Room ${net.code} · this phone: ${net.role ? NAMES[net.role] : 'no seat'}` : 'Not in a room yet.';
  const box = $('t-rounds');
  box.innerHTML = [1, 2, 3, 4, 5].map(r => `<button data-r="${r}">${r === 5 ? 'End' : r}</button>`).join('');
  box.onclick = async e => {
    const r = +e.target.dataset.r;
    if (!r || !net || !net.code) return;
    $('o-test').hidden = true;
    await net.goToRound(r, { keepHints: true });
  };
  for (const id of ['t-rounds', 't-answers', 't-skip', 't-reset', 't-forget']) $(id).hidden = !(net && net.code && net.role);
  $('t-partner').textContent = `Practice partner: ${S.practice ? 'on' : 'off'}`;
  $('t-answers').textContent = `Show answers: ${g && g.answers ? 'on' : 'off'}`;
  const t = sensors.tilt();
  $('t-sense').textContent = `motion ${sensors.motion} · tilt ${t.x.toFixed(2)}, ${t.y.toFixed(2)} · wheel ${(sensors.wheel() * 57.3).toFixed(0)}°`;
  $('o-test').hidden = false;
}

function holdable(el, ms, fn) {
  let timer = null;
  const start = () => { clearTimeout(timer); timer = setTimeout(() => { timer = null; fn(); }, ms); };
  const stop = () => { clearTimeout(timer); timer = null; };
  el.addEventListener('pointerdown', start);
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(ev, stop);
  el.addEventListener('contextmenu', e => e.preventDefault());
}

async function leave() {
  destroyRound();
  dropPartner(); S.practice = false; net.pref('practice', null);
  await net.leaveSeat();
  net.stopRoom(); net.forget();
  S.set = false; S.resume = false;
  go('title');
}

let toastT = 0;
function toast(msg, ms = 2600) {
  const t = $('toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), ms);
}

// ------------------------------------------------------------------ net events
function onNet(type, data) {
  if (type === 'game' && data) {
    checkHints(data);
    tryAdvance();
  }
  if (type === 'players' && S.screen === 'game') {
    const other = OTHER[net.role];
    const p = data && data[other];
    if (p && p.online && !S._otherWas) { fx.play('join'); }
    S._otherWas = !!(p && p.online);
  }
  if (type === 'seat-lost') {
    destroyRound(); dropPartner();
    S.set = false;
    toast(`${NAMES[data]}'s seat moved to another phone.`, 3500);
    go('role');
    return;
  }
  render();
}

// ------------------------------------------------------------------ frame loop
let last = performance.now();
function frame(t) {
  const dt = Math.min(0.05, Math.max(0, (t - last) / 1000));
  last = t;
  if (!BOT) snow.frame(dt, stage.W, stage.H, stage.dpr);
  const g = net && net.room.game;
  if ((BOT || AUTOPLAY) && net) { try { bot.tick(dt, S, net); } catch (e) { console.error(e); } }
  if (S.round && S.screen === 'game') {
    try { S.round.frame(dt, !!BOT); } catch (e) { console.error(e); }
  } else if (stage.g && !BOT) stage.clear();
  if (g && S.screen === 'game' && !BOT) countdown(g);
  if (S.wantShot) { S.wantShot = false; S.shot = snap(); }
  if (S.partner) { try { S.partner.contentWindow.__pump?.(t); } catch { /* still loading */ } }
}
function loop(t) { frame(t); requestAnimationFrame(loop); }

// A small picture of the game canvases, taken right after they were drawn.
function snap() {
  try {
    const w = 360, h = Math.round(w * stage.H / stage.W), c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d');
    g.fillStyle = '#0A261E'; g.fillRect(0, 0, w, h);
    const glc = $('gl');
    if (glc && glc.style.display === 'block' && glc.width) g.drawImage(glc, 0, 0, w, h);
    g.drawImage($('stage'), 0, 0, w, h);
    return c.toDataURL('image/jpeg', 0.55);
  } catch { return ''; }
}

function countdown(g) {
  const o = $('o-count');
  if (g.phase !== 'play' || !g.at || g.round === FINALE) { o.hidden = true; S.countShown = -1; return; }
  const left = g.at - net.now();
  if (left > 3200 || left < -700 || S.resume) { o.hidden = true; return; }
  const n = left > 0 ? Math.ceil(left / 1000) : 0;
  o.hidden = false;
  if (n !== S.countShown) {
    S.countShown = n;
    const el = $('count-n');
    el.textContent = n > 0 ? n : 'Go!';
    el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop');
    fx.play(n > 0 ? 'tick' : 'go'); fx.buzz(n > 0 ? 10 : 35);
  }
}

// iOS ignores user-scalable=no; stop pinch-zoom from moving the game.
for (const ev of ['gesturestart', 'gesturechange']) document.addEventListener(ev, e => e.preventDefault());

if (DEV) window.__sbs = { S, get net() { return net; }, sensors, fx, stage };
boot();
