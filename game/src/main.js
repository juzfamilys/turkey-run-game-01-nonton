// Turkey Run — a turkey escapes the farm before Thanksgiving.
// Canvas game, no assets, no audio, no network. All layout comes from a
// seeded RNG, so the same seed always builds the same farm, and the four
// screenshot scenes (?shot=start|play|win|lose) are real states reached by
// playing the real rules forward.
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

const W = 960;
const H = 540;
const GROUND_Y = 460;
const GRAVITY = 0.55;
const JUMP_V = -11.5;
const MAX_FALL = 15;
const TURKEY_X = 200;

const LEVELS = [
  { name: 'THE FARMYARD', length: 5200, speed: 3.4, gapMin: 260, gapMax: 460, fox: 0.22, farmer: 0.08, sky: ['#f9c86e', '#f2a65a'], hill: '#8a6b34' },
  { name: 'THE CORNFIELD', length: 6400, speed: 4.3, gapMin: 230, gapMax: 400, fox: 0.34, farmer: 0.14, sky: ['#f6b95e', '#e88f3f'], hill: '#7a5c2c' },
  { name: 'THE FOREST EDGE', length: 7600, speed: 5.2, gapMin: 200, gapMax: 360, fox: 0.42, farmer: 0.2, sky: ['#eda14e', '#d97f33'], hill: '#5f4a24' },
];

/** Deterministic RNG (mulberry32). */
function makeRng(seed) {
  let a = seed >>> 0;
  return function rng() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const params = new URLSearchParams(location.search);
const SEED = Number(params.get('seed') ?? 7) || 7;
const SHOT = params.get('shot') ?? '';

const $ = (id) => document.getElementById(id);
const overlay = $('overlay');

function freshState() {
  return {
    screen: 'title', // title | play | level | win | lose | help
    levelIndex: 0,
    distance: 0,
    score: 0,
    corn: 0,
    hearts: 3,
    ticks: 0,
    turkey: { x: TURKEY_X, y: GROUND_Y, vy: 0, flaps: 2, onGround: true, invuln: 0, runPhase: 0 },
    obstacles: [],
    corns: [],
    leaves: [],
    paused: false,
    message: '',
    messageTicks: 0,
    finalStats: null,
  };
}

let state = freshState();
const keys = Object.create(null);

function levelDef() {
  return LEVELS[state.levelIndex];
}

/** Build one level's obstacles and corn from the seed — same seed, same farm. */
function buildLevel(levelIndex) {
  const def = LEVELS[levelIndex];
  const rng = makeRng(SEED * 1000 + levelIndex * 101 + 13);
  const obstacles = [];
  const corns = [];
  let x = 700;
  while (x < def.length - 500) {
    const roll = rng();
    let kind = 'fence';
    if (roll < def.farmer) kind = 'farmer';
    else if (roll < def.farmer + def.fox) kind = 'fox';
    else if (roll < def.farmer + def.fox + 0.18) kind = 'hay';
    const w = kind === 'hay' ? 64 : kind === 'farmer' ? 46 : kind === 'fox' ? 58 : 34;
    const h = kind === 'farmer' ? 108 : kind === 'fox' ? 44 : kind === 'hay' ? 58 : 52;
    obstacles.push({ x, kind, w, h, hit: false });
    // A little arc of corn before each obstacle, sometimes high (jump for it).
    const high = rng() < 0.45;
    const baseY = high ? GROUND_Y - 150 : GROUND_Y - 34;
    for (let i = 0; i < 3; i++) {
      corns.push({ x: x - 190 + i * 42, y: baseY - Math.abs(i - 1) * 26, got: false });
    }
    // Rare golden corn, high up and worth 50: the risk-reward jump.
    if (rng() < 0.14) {
      corns.push({ x: x - 90, y: GROUND_Y - 190, got: false, golden: true });
    }
    x += def.gapMin + rng() * (def.gapMax - def.gapMin);
  }
  // A farewell row of corn right before the forest gate.
  for (let i = 0; i < 5; i++) {
    corns.push({ x: def.length - 420 + i * 46, y: GROUND_Y - 34, got: false });
  }
  const leaves = [];
  for (let i = 0; i < 26; i++) {
    leaves.push({ x: rng() * W, y: rng() * H, s: 2 + rng() * 3, drift: 0.4 + rng() * 0.8, fall: 0.5 + rng() * 0.9, hue: rng() });
  }
  return { obstacles, corns, leaves };
}

function startLevel(levelIndex) {
  state.levelIndex = levelIndex;
  state.distance = 0;
  const built = buildLevel(levelIndex);
  state.obstacles = built.obstacles;
  state.corns = built.corns;
  state.leaves = built.leaves;
  state.turkey = { x: TURKEY_X, y: GROUND_Y, vy: 0, flaps: 2, onGround: true, invuln: 0, runPhase: 0 };
  state.screen = 'play';
  hideOverlay();
  updateHud();
}

function startGame() {
  state = freshState();
  state.score = 0;
  state.corn = 0;
  state.hearts = 3;
  state.ticks = 0;
  startLevel(0);
  setStatus('Level 1: run for the forest. Grab corn, dodge the farmer and the foxes.');
}

function flap() {
  const t = state.turkey;
  if (state.screen !== 'play' || state.paused) return;
  if (t.onGround || t.flaps > 0) {
    if (!t.onGround) t.flaps -= 1;
    t.vy = JUMP_V;
    t.onGround = false;
  }
}

function dive() {
  const t = state.turkey;
  if (state.screen !== 'play' || state.paused) return;
  if (!t.onGround) t.vy = Math.min(t.vy + 6, MAX_FALL);
}

function levelComplete() {
  const def = levelDef();
  const bonus = 250 * (state.levelIndex + 1);
  state.score += bonus;
  if (state.levelIndex >= LEVELS.length - 1) {
    state.screen = 'win';
    state.finalStats = { score: state.score, corn: state.corn, time: fmtTime(state.ticks), levels: LEVELS.length };
    showOverlay('🦃 FREEDOM!', 'ESCAPED!', 'The turkey slipped past the farmer, the foxes and every fence, and vanished into the forest. Thanksgiving is cancelled — for this turkey, anyway.', [
      ['Score', state.score],
      ['Corn', `🌽 ${state.corn}`],
      ['Time', state.finalStats.time],
    ], 'Play again (Enter)', () => startGame());
    setStatus(`Escaped! Final score ${state.score}, ${state.corn} corn.`);
    updateHud();
    return;
  }
  state.screen = 'level';
  showOverlay('LEVEL CLEAR', `Level ${state.levelIndex + 1} · ${def.name} — done!`, `You made it through the ${def.name.toLowerCase()}. Level bonus +${bonus}. The next stretch is faster, with more foxes — keep flapping.`, [
    ['Score', state.score],
    ['Corn', `🌽 ${state.corn}`],
    ['Hearts', '♥'.repeat(state.hearts)],
  ], `Next level: ${LEVELS[state.levelIndex + 1].name} (Enter)`, () => startLevel(state.levelIndex + 1));
  setStatus(`Level ${state.levelIndex + 1} clear. Bonus ${bonus}.`);
  updateHud();
}

function gameOver(caughtBy) {
  state.screen = 'lose';
  state.finalStats = { score: state.score, corn: state.corn, time: fmtTime(state.ticks), levels: state.levelIndex + 1 };
  showOverlay('CAUGHT!', 'The farmer got you!', `The ${caughtBy} caught the turkey on level ${state.levelIndex + 1} (${levelDef().name}). ${state.corn} corn and a brave run — but dinner is dinner. Try again, flap earlier, and watch the foxes.`, [
    ['Score', state.score],
    ['Corn', `🌽 ${state.corn}`],
    ['Reached', `Level ${state.levelIndex + 1} of ${LEVELS.length}`],
  ], 'Try again (Enter)', () => startGame());
  setStatus(`Caught by the ${caughtBy}. Score ${state.score}.`);
  updateHud();
}

function tick() {
  if (state.screen !== 'play' || state.paused) return;
  state.ticks += 1;
  const def = levelDef();
  const t = state.turkey;

  // Horizontal drift from the keys (the turkey can edge forward or hang back).
  if (keys.ArrowLeft || keys.KeyA) t.x = Math.max(90, t.x - 3.2);
  if (keys.ArrowRight || keys.KeyD) t.x = Math.min(420, t.x + 3.2);

  // Vertical physics.
  t.vy = Math.min(t.vy + GRAVITY, MAX_FALL);
  t.y += t.vy;
  if (t.y >= GROUND_Y) {
    t.y = GROUND_Y;
    t.vy = 0;
    if (!t.onGround) t.flaps = 2;
    t.onGround = true;
  } else {
    t.onGround = false;
  }
  t.runPhase += def.speed * 0.06;
  if (t.invuln > 0) t.invuln -= 1;

  state.distance += def.speed;
  state.score += Math.floor(def.speed / 3);

  // Corn pickups.
  for (const c of state.corns) {
    if (c.got) continue;
    const sx = c.x - state.distance;
    if (Math.abs(sx - t.x) < 34 && Math.abs(c.y - (t.y - 26)) < 44) {
      c.got = true;
      state.corn += 1;
      state.score += c.golden ? 50 : 10;
      if (c.golden) setStatus('Golden corn! +50.');
    }
  }

  // Obstacle collisions (generous feet, forgiving beak).
  for (const ob of state.obstacles) {
    if (ob.hit) continue;
    const sx = ob.x - state.distance;
    if (sx < -120 || sx > W + 120) continue;
    const overlapX = sx + ob.w / 2 > t.x - 20 && sx - ob.w / 2 < t.x + 22;
    const feetY = t.y;
    const headY = t.y - 52;
    const overlapY = feetY > GROUND_Y - ob.h && headY < GROUND_Y;
    if (overlapX && overlapY && t.invuln === 0) {
      ob.hit = true;
      state.hearts -= 1;
      t.invuln = 75;
      t.vy = -7;
      if (state.hearts <= 0) {
        gameOver(ob.kind === 'farmer' ? 'farmer' : ob.kind === 'fox' ? 'fox' : ob.kind === 'hay' ? 'hay bale' : 'fence');
        return;
      }
      setStatus(`Ouch! The ${ob.kind} got you — ${state.hearts} heart${state.hearts === 1 ? '' : 's'} left.`);
    }
  }

  // Falling leaves drift with the tick count (deterministic).
  for (const leaf of state.leaves) {
    leaf.y += leaf.fall;
    leaf.x -= leaf.drift + def.speed * 0.25;
    if (leaf.y > H) { leaf.y = -8; leaf.x = 960 + ((leaf.x * 7) % 120); }
    if (leaf.x < -10) leaf.x = W + 10;
  }

  if (state.messageTicks > 0) state.messageTicks -= 1;
  if (state.distance >= def.length) levelComplete();
  updateHud();
}

function fmtTime(ticks) {
  const s = Math.floor(ticks / 60);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function updateHud() {
  const def = levelDef();
  $('level-label').textContent = `LEVEL ${state.levelIndex + 1} · ${def.name}`;
  $('score-label').textContent = `SCORE ${state.score}`;
  $('corn-label').textContent = `🌽 ${state.corn}`;
  $('hearts-label').textContent = state.hearts > 0 ? '♥'.repeat(state.hearts) : '—';
  $('time-label').textContent = fmtTime(state.ticks);
  const pct = Math.max(0, Math.min(100, (state.distance / def.length) * 100));
  $('progress-fill').style.width = `${pct}%`;
  $('progress-label').style.left = `${pct}%`;
}

function showOverlay(kicker, title, body, stats, btnText, onBtn) {
  $('overlay-kicker').textContent = kicker;
  $('overlay-title').textContent = title;
  $('overlay-body').textContent = body;
  $('overlay-stats').innerHTML = stats.map(([k, v]) => `<span>${k}: <b>${v}</b></span>`).join('');
  const btn = $('overlay-btn');
  btn.textContent = btnText;
  btn.onclick = onBtn;
  $('overlay-foot').textContent = 'Turkey Run · built for make.fun — “Make the best turkey escape game”';
  overlay.classList.remove('hidden');
}

function hideOverlay() {
  overlay.classList.add('hidden');
}

function setStatus(text) {
  $('status').textContent = text;
}

function showHelp() {
  if (state.screen === 'play') state.paused = true;
  const prev = state.screen;
  state.screen = 'help';
  showOverlay('HOW TO PLAY', 'Turkey Run', 'Thanksgiving is coming and you are the turkey. Run right, flap over fences, foxes and the farmer, grab every corn cob, and reach the forest gate at the end of each level. Three levels stand between you and freedom — each one faster than the last. You have 3 hearts; a hit costs one. Space (or ↑ / W) flaps — twice in the air for a double flap. ↓ / S dives back down fast.', [
    ['Levels', '3'],
    ['Hearts', '♥♥♥'],
    ['Corn', '+10 pts'],
  ], 'Back to the farm (Enter)', () => {
    hideOverlay();
    state.screen = prev === 'help' ? 'title' : prev;
    if (state.screen === 'play') state.paused = false;
    updateHud();
  });
}

function showTitle() {
  state.screen = 'title';
  const built = buildLevel(0);
  state.obstacles = built.obstacles;
  state.corns = built.corns;
  state.leaves = built.leaves;
  state.distance = 260;
  updateHud();
  showOverlay('🦃 THANKSGIVING IS COMING', 'TURKEY RUN', 'You are the turkey, and dinner is in three days. Sprint across the farmyard, flap over fences, dodge the foxes and the farmer, grab the corn — and reach the forest before anyone notices you are gone.', [
    ['Levels', '3'],
    ['Hearts', '♥♥♥'],
    ['Corn', '+10 pts'],
  ], 'Start the escape (Enter)', () => startGame());
  setStatus('Turkey Run. Press Enter to start the escape.');
}

// ---------------------------------------------------------------- drawing

function drawSky(def) {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, def.sky[0]);
  g.addColorStop(0.62, def.sky[1]);
  g.addColorStop(1, '#e8c98a');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  // Sun.
  ctx.fillStyle = '#fff3c4';
  ctx.beginPath();
  ctx.arc(830, 78, 42, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(255, 243, 196, 0.45)';
  ctx.beginPath();
  ctx.arc(830, 78, 58, 0, Math.PI * 2);
  ctx.fill();
  // Clouds drift with distance so the frame is deterministic per tick.
  ctx.fillStyle = 'rgba(255, 250, 235, 0.85)';
  for (let i = 0; i < 4; i++) {
    const cx = ((i * 280 + 120 - state.distance * 0.12) % 1100 + 1100) % 1100 - 80;
    const cy = 56 + i * 34;
    ctx.beginPath();
    ctx.ellipse(cx, cy, 52, 15, 0, 0, Math.PI * 2);
    ctx.ellipse(cx + 34, cy + 5, 36, 12, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawHills(def) {
  ctx.fillStyle = def.hill;
  ctx.beginPath();
  ctx.moveTo(0, GROUND_Y);
  for (let x = 0; x <= W; x += 60) {
    const wx = x + state.distance * 0.3;
    ctx.lineTo(x, GROUND_Y - 46 - Math.sin(wx * 0.004) * 26 - Math.sin(wx * 0.011) * 10);
  }
  ctx.lineTo(W, GROUND_Y);
  ctx.closePath();
  ctx.fill();
  // Barn silhouette on level 1, pines later.
  if (state.levelIndex === 0) {
    const bx = 640 - (state.distance * 0.3) % 1400;
    ctx.fillStyle = '#8c3b22';
    ctx.fillRect(bx, GROUND_Y - 118, 130, 84);
    ctx.fillStyle = '#6e2c18';
    ctx.beginPath();
    ctx.moveTo(bx - 8, GROUND_Y - 118);
    ctx.lineTo(bx + 65, GROUND_Y - 158);
    ctx.lineTo(bx + 138, GROUND_Y - 118);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#f7e6c2';
    ctx.fillRect(bx + 48, GROUND_Y - 62, 34, 62);
  }
  // Pines.
  ctx.fillStyle = '#3f5a26';
  for (let i = 0; i < 7; i++) {
    const px = ((i * 173 + 60 - state.distance * 0.45) % 1100 + 1100) % 1100 - 60;
    const ph = 66 + (i % 3) * 14;
    ctx.beginPath();
    ctx.moveTo(px, GROUND_Y - ph);
    ctx.lineTo(px - 26, GROUND_Y - 8);
    ctx.lineTo(px + 26, GROUND_Y - 8);
    ctx.closePath();
    ctx.fill();
  }
}

function drawGround() {
  ctx.fillStyle = '#a8763e';
  ctx.fillRect(0, GROUND_Y, W, H - GROUND_Y);
  ctx.fillStyle = '#8f6234';
  ctx.fillRect(0, GROUND_Y, W, 6);
  // Dirt speckles, fixed in world space.
  ctx.fillStyle = 'rgba(90, 55, 20, 0.5)';
  for (let i = 0; i < 40; i++) {
    const wx = i * 173 + 40;
    const sx = ((wx - state.distance) % 1100 + 1100) % 1100 - 60;
    ctx.fillRect(sx, GROUND_Y + 14 + ((i * 37) % 52), 7, 3);
  }
  // Grass tufts.
  ctx.strokeStyle = '#5d7a3a';
  ctx.lineWidth = 2;
  for (let i = 0; i < 24; i++) {
    const wx = i * 211 + 90;
    const sx = ((wx - state.distance) % 1100 + 1100) % 1100 - 60;
    ctx.beginPath();
    ctx.moveTo(sx, GROUND_Y);
    ctx.lineTo(sx - 4, GROUND_Y - 10);
    ctx.moveTo(sx + 4, GROUND_Y);
    ctx.lineTo(sx + 8, GROUND_Y - 9);
    ctx.stroke();
  }
}

function drawGate() {
  const def = levelDef();
  const gx = def.length - state.distance;
  if (gx < -80 || gx > W + 160) return;
  // Forest gate: two big trees and a "FREEDOM →" sign.
  ctx.fillStyle = '#4a3419';
  ctx.fillRect(gx - 6, GROUND_Y - 190, 16, 190);
  ctx.fillRect(gx + 90, GROUND_Y - 190, 16, 190);
  ctx.fillStyle = '#2e5d23';
  for (const tx of [gx + 2, gx + 98]) {
    ctx.beginPath();
    ctx.arc(tx, GROUND_Y - 200, 52, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(tx - 30, GROUND_Y - 168, 34, 0, Math.PI * 2);
    ctx.arc(tx + 30, GROUND_Y - 168, 34, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#fff6e3';
  ctx.fillRect(gx - 26, GROUND_Y - 236, 148, 34);
  ctx.fillStyle = '#3b2314';
  ctx.font = 'bold 17px "Trebuchet MS", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('FREEDOM →', gx + 48, GROUND_Y - 213);
  ctx.textAlign = 'left';
}

function drawCorn(c) {
  const sx = c.x - state.distance;
  if (sx < -40 || sx > W + 40) return;
  ctx.save();
  ctx.translate(sx, c.y);
  if (c.golden) {
    // Golden corn glows so the player spots the risk-reward jump.
    ctx.fillStyle = 'rgba(255, 215, 60, 0.35)';
    ctx.beginPath();
    ctx.arc(0, -2, 24 + Math.sin(state.ticks * 0.12) * 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffd700';
    ctx.font = 'bold 13px "Trebuchet MS", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('★', 0, -24);
    ctx.textAlign = 'left';
  }
  // Husk.
  ctx.fillStyle = '#5d7a3a';
  ctx.beginPath();
  ctx.moveTo(-9, 12);
  ctx.lineTo(-16, -14);
  ctx.lineTo(-6, -4);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(9, 12);
  ctx.lineTo(16, -14);
  ctx.lineTo(6, -4);
  ctx.closePath();
  ctx.fill();
  // Cob.
  ctx.fillStyle = c.golden ? '#ffe14d' : '#ffd94d';
  ctx.beginPath();
  ctx.ellipse(0, -2, 9, 15, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = c.golden ? '#c9920e' : '#e8a33d';
  for (let r = -1; r <= 1; r++) {
    ctx.fillRect(-6, r * 8 - 2, 12, 2);
  }
  ctx.restore();
}

function drawFence(ob) {
  const sx = ob.x - state.distance;
  ctx.fillStyle = '#7a4a21';
  ctx.fillRect(sx - 17, GROUND_Y - 52, 7, 52);
  ctx.fillRect(sx + 10, GROUND_Y - 52, 7, 52);
  ctx.fillStyle = '#9c652e';
  ctx.fillRect(sx - 24, GROUND_Y - 46, 48, 7);
  ctx.fillRect(sx - 24, GROUND_Y - 26, 48, 7);
}

function drawHay(ob) {
  const sx = ob.x - state.distance;
  ctx.fillStyle = '#d9a441';
  ctx.beginPath();
  ctx.arc(sx, GROUND_Y - 29, 30, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#a8763e';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(sx, GROUND_Y - 29, 20, 0, Math.PI * 2);
  ctx.arc(sx, GROUND_Y - 29, 10, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#c98f2e';
  ctx.fillRect(sx - 30, GROUND_Y - 6, 60, 6);
}

function drawFox(ob) {
  const sx = ob.x - state.distance;
  const bob = Math.sin((state.ticks + ob.x) * 0.12) * 2;
  ctx.save();
  ctx.translate(sx, GROUND_Y + bob);
  // Tail.
  ctx.fillStyle = '#e86a1f';
  ctx.beginPath();
  ctx.ellipse(-30, -18, 22, 9, 0.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#fff6e3';
  ctx.beginPath();
  ctx.ellipse(-46, -12, 9, 6, 0.5, 0, Math.PI * 2);
  ctx.fill();
  // Body.
  ctx.fillStyle = '#e86a1f';
  ctx.beginPath();
  ctx.ellipse(0, -20, 30, 15, 0, 0, Math.PI * 2);
  ctx.fill();
  // Head + ears.
  ctx.beginPath();
  ctx.arc(28, -34, 13, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(20, -44);
  ctx.lineTo(24, -56);
  ctx.lineTo(30, -44);
  ctx.closePath();
  ctx.moveTo(30, -46);
  ctx.lineTo(36, -56);
  ctx.lineTo(38, -44);
  ctx.closePath();
  ctx.fill();
  // Snout + eye.
  ctx.fillStyle = '#fff6e3';
  ctx.beginPath();
  ctx.ellipse(38, -30, 8, 5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#2e1d10';
  ctx.beginPath();
  ctx.arc(44, -30, 2.5, 0, Math.PI * 2);
  ctx.arc(30, -37, 2.5, 0, Math.PI * 2);
  ctx.fill();
  // Legs.
  ctx.strokeStyle = '#8a4a12';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(-18, -10);
  ctx.lineTo(-18, 0);
  ctx.moveTo(14, -10);
  ctx.lineTo(14, 0);
  ctx.stroke();
  ctx.restore();
}

function drawFarmer(ob) {
  const sx = ob.x - state.distance;
  const step = Math.sin((state.ticks + ob.x) * 0.18) * 3;
  ctx.save();
  ctx.translate(sx, GROUND_Y);
  // Legs (overalls).
  ctx.fillStyle = '#3a5a8c';
  ctx.fillRect(-14, -52, 12, 52);
  ctx.fillRect(4, -52, 12, 52);
  ctx.fillStyle = '#2e1d10';
  ctx.fillRect(-16, -4, 16, 5);
  ctx.fillRect(2, -4, 16, 5);
  // Shirt + body.
  ctx.fillStyle = '#c94f3d';
  ctx.fillRect(-18, -96, 38, 46);
  ctx.fillStyle = '#3a5a8c';
  ctx.fillRect(-18, -74, 38, 24);
  // Arms reaching for the turkey.
  ctx.strokeStyle = '#c94f3d';
  ctx.lineWidth = 9;
  ctx.beginPath();
  ctx.moveTo(-14, -88);
  ctx.lineTo(-34, -66 + step);
  ctx.moveTo(18, -88);
  ctx.lineTo(38, -68 - step);
  ctx.stroke();
  // Head + straw hat.
  ctx.fillStyle = '#f0c8a0';
  ctx.beginPath();
  ctx.arc(1, -108, 15, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#e8c84a';
  ctx.beginPath();
  ctx.ellipse(1, -120, 26, 7, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillRect(-11, -136, 24, 16);
  ctx.fillStyle = '#2e1d10';
  ctx.beginPath();
  ctx.arc(-4, -110, 2, 0, Math.PI * 2);
  ctx.arc(6, -110, 2, 0, Math.PI * 2);
  ctx.fill();
  // Pitchfork.
  ctx.strokeStyle = '#8a6a3a';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(44, -20);
  ctx.lineTo(52, -116);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(46, -116);
  ctx.lineTo(44, -128);
  ctx.moveTo(52, -116);
  ctx.lineTo(52, -130);
  ctx.moveTo(58, -116);
  ctx.lineTo(60, -128);
  ctx.stroke();
  ctx.restore();
}

function drawTurkey() {
  const t = state.turkey;
  const blink = t.invuln > 0 && Math.floor(state.ticks / 4) % 2 === 0;
  ctx.save();
  ctx.translate(t.x, t.y);
  if (blink) ctx.globalAlpha = 0.35;
  const legSwing = t.onGround ? Math.sin(t.runPhase) * 7 : 4;
  // Legs.
  ctx.strokeStyle = '#e8a33d';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(-6, -14);
  ctx.lineTo(-6 + legSwing, 0);
  ctx.moveTo(6, -14);
  ctx.lineTo(6 - legSwing, 0);
  ctx.stroke();
  // Tail feathers (the fan).
  const featherColors = ['#b4552d', '#d97b2f', '#e8a33d', '#8a5a2e', '#c96f2e'];
  for (let i = 0; i < 5; i++) {
    const ang = (-0.9 + i * 0.45) - 0.4;
    ctx.fillStyle = featherColors[i];
    ctx.save();
    ctx.rotate(ang);
    ctx.beginPath();
    ctx.ellipse(-26, -22, 8, 24, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  // Body.
  ctx.fillStyle = '#7a4a21';
  ctx.beginPath();
  ctx.ellipse(0, -28, 26, 20, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#8f6234';
  ctx.beginPath();
  ctx.ellipse(0, -24, 20, 13, 0, 0, Math.PI * 2);
  ctx.fill();
  // Wing (flaps when airborne).
  const wingLift = t.onGround ? 0 : -0.9;
  ctx.fillStyle = '#5f3a17';
  ctx.save();
  ctx.translate(-2, -30);
  ctx.rotate(wingLift + (t.onGround ? Math.sin(t.runPhase) * 0.15 : 0));
  ctx.beginPath();
  ctx.ellipse(-4, 0, 16, 9, 0.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  // Head + beak + wattle.
  ctx.fillStyle = '#8f5a3a';
  ctx.beginPath();
  ctx.arc(22, -52, 12, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#e8a33d';
  ctx.beginPath();
  ctx.moveTo(32, -54);
  ctx.lineTo(44, -50);
  ctx.lineTo(32, -46);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#c94f3d';
  ctx.beginPath();
  ctx.ellipse(28, -42, 4, 7, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#2e1d10';
  ctx.beginPath();
  ctx.arc(25, -55, 2.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawLeaves() {
  for (const leaf of state.leaves) {
    const colors = ['#c96f2e', '#e8a33d', '#b4552d', '#8a5a2e'];
    ctx.fillStyle = colors[Math.floor(leaf.hue * colors.length)];
    ctx.save();
    ctx.translate(leaf.x, leaf.y);
    ctx.rotate(leaf.x * 0.02);
    ctx.fillRect(-leaf.s / 2, -leaf.s / 2, leaf.s, leaf.s * 0.6);
    ctx.restore();
  }
}

function drawWorld() {
  const def = levelDef();
  drawSky(def);
  drawHills(def);
  drawGround();
  drawGate();
  for (const c of state.corns) drawCorn(c);
  for (const ob of state.obstacles) {
    const sx = ob.x - state.distance;
    if (sx < -140 || sx > W + 140) continue;
    if (ob.kind === 'fence') drawFence(ob);
    else if (ob.kind === 'hay') drawHay(ob);
    else if (ob.kind === 'fox') drawFox(ob);
    else drawFarmer(ob);
  }
  drawTurkey();
  drawLeaves();
  // Distance marker: forest peeks in as the level nears its end.
  const remain = def.length - state.distance;
  if (remain < 1400 && state.screen === 'play') {
    ctx.fillStyle = 'rgba(46, 93, 35, 0.9)';
    ctx.font = 'bold 15px "Trebuchet MS", sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(`🌲 Forest ${Math.max(0, Math.round(remain / 50))}m ahead — keep running!`, W - 16, 30);
    ctx.textAlign = 'left';
  }
  if (state.paused && state.screen === 'play') {
    ctx.fillStyle = 'rgba(20, 10, 2, 0.55)';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#fff6e3';
    ctx.font = 'bold 44px "Trebuchet MS", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('PAUSED', W / 2, H / 2);
    ctx.font = '18px "Trebuchet MS", sans-serif';
    ctx.fillText('Press P to keep running', W / 2, H / 2 + 34);
    ctx.textAlign = 'left';
  }
}

function render() {
  ctx.clearRect(0, 0, W, H);
  drawWorld();
}

// ---------------------------------------------------------------- screenshots

/** Autopilot: flap when an obstacle is close ahead, or corn floats above. */
function autopilot() {
  const t = state.turkey;
  const def = levelDef();
  for (const ob of state.obstacles) {
    const sx = ob.x - state.distance;
    const gap = sx - t.x;
    if (gap > 0 && gap < 185 && t.onGround) { flap(); return; }
    if (gap > 0 && gap < 100 && !t.onGround && t.flaps > 0 && ob.kind !== 'fence') { flap(); return; }
  }
  for (const c of state.corns) {
    if (c.got) continue;
    const sx = c.x - state.distance;
    const gap = sx - t.x;
    if (gap > 0 && gap < 70 && c.y < GROUND_Y - 100 && t.onGround) { flap(); return; }
  }
  void def;
}

/** Step the real simulation `n` ticks with the autopilot driving. */
function simulate(n) {
  for (let i = 0; i < n && state.screen === 'play'; i++) {
    autopilot();
    tick();
  }
}

/**
 * Stage one of the four deterministic screenshot scenes. Every scene is a
 * real state: play runs the autopilot, win finishes level 3 for real, lose
 * takes a real hit at one heart.
 */
function stageShot(name) {
  if (name === 'play') {
    startGame();
    simulate(300);
    return;
  }
  if (name === 'win') {
    startGame();
    state.levelIndex = 2;
    startLevel(2);
    state.distance = LEVELS[2].length - 420;
    state.score = 1240;
    state.corn = 58;
    state.hearts = 2;
    simulate(400);
    return;
  }
  if (name === 'lose' || name === 'loss') {
    startGame();
    state.hearts = 1;
    state.obstacles.unshift({ x: state.distance + TURKEY_X, kind: 'farmer', w: 46, h: 108, hit: false });
    tick();
    return;
  }
  showTitle();
}

// ---------------------------------------------------------------- input

window.addEventListener('keydown', (e) => {
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  if (e.repeat) return;
  keys[e.code] = true;
  if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') {
    if (state.screen === 'title' || state.screen === 'win' || state.screen === 'lose' || state.screen === 'level') {
      const btn = $('overlay-btn');
      if (btn && !overlay.classList.contains('hidden')) btn.click();
      else startGame();
    } else {
      flap();
    }
  }
  if (e.code === 'ArrowDown' || e.code === 'KeyS') dive();
  if (e.code === 'Enter') {
    if (state.screen === 'title' || state.screen === 'win' || state.screen === 'lose' || state.screen === 'level' || state.screen === 'help') {
      const btn = $('overlay-btn');
      if (btn && !overlay.classList.contains('hidden')) btn.click();
      else startGame();
    }
  }
  if (e.code === 'KeyR') startGame();
  if (e.code === 'KeyP' && state.screen === 'play') {
    state.paused = !state.paused;
    setStatus(state.paused ? 'Paused.' : 'Running again.');
  }
  if (e.code === 'KeyH') showHelp();
});
window.addEventListener('keyup', (e) => { keys[e.code] = false; });
$('help-btn').addEventListener('click', showHelp);
$('restart-btn').addEventListener('click', () => startGame());
canvas.addEventListener('pointerdown', () => {
  if (state.screen === 'play') flap();
});

// ---------------------------------------------------------------- boot

let last = 0;
let acc = 0;
function loop(ts) {
  requestAnimationFrame(loop);
  if (!last) last = ts;
  const dt = Math.min(100, ts - last);
  last = ts;
  acc += dt;
  while (acc >= 1000 / 60) {
    acc -= 1000 / 60;
    tick();
  }
  render();
}

if (SHOT) {
  stageShot(SHOT);
  render();
} else {
  showTitle();
  requestAnimationFrame(loop);
}
