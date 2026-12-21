
// ============================================================
// IU ARENA RUNTIME — postlude (added by tools/build-arena.mjs)
// ============================================================

// ── Personal progress: load the 'progress.v1' checkpoint once at startup ──
const _vaultReady = (async () => {
  let raw = _storeRead(PROGRESS_KEY);
  if (raw && typeof raw.then === 'function') raw = await raw;
  const parsed = _vaultParse(raw);
  _vaultCache = parsed || _vaultEmpty();
  const ms = document.getElementById('meta-shop-overlay');
  if (ms && ms.style.display && ms.style.display !== 'none') renderMetaShop();
})().catch(() => { _vaultCache = _vaultEmpty(); });

// ── Restart in place (instead of reloading the page) ──
const _menuOriginalHTML = document.getElementById('menu').innerHTML;

function returnToMainMenu() {
  try { if (G && G.shopOpen) closeShop(); } catch (e) {}
  document.getElementById('shop-panel').style.display = 'none';
  const ms = document.getElementById('meta-shop-overlay');
  if (ms) ms.style.display = 'none';
  const adm = document.getElementById('admin-overlay');
  if (adm) adm.style.display = 'none';
  _adminUnlocked = false;
  _lastCrateResult = null;
  _shopTab = 'weapons';
  _msTab = 'crates';
  for (const k of Object.keys(keys)) keys[k] = false;
  mouse.down = false; mouse.spacePressed = false; mouse.justClicked = false;
  G = null;
  ctx.clearRect(0, 0, W, H);
  const menu = document.getElementById('menu');
  menu.innerHTML = _menuOriginalHTML;
  menu.style.display = 'flex';
  _touchRelease();
}

// ============================================================
// TOUCH CONTROLS (phones and tablets). Keyboard and mouse are unchanged.
// Joystick = WASD, touching the field = aim + attack, buttons = keys.
// ============================================================
let _touchMode = false;
const _touchUI = document.getElementById('touch-ui');
const _stick = document.getElementById('tc-stick');
const _knob = document.getElementById('tc-knob');
let _stickPointer = null;
let _atkHeld = false;

function _touchRelease() {
  keys.KeyW = keys.KeyA = keys.KeyS = keys.KeyD = false;
  _stickPointer = null;
  _atkHeld = false;
  if (_knob) _knob.style.transform = 'translate(-50%,-50%)';
}

function _enableTouch() {
  if (_touchMode) return;
  _touchMode = true;
  document.body.classList.add('touch');
}
if (globalThis.matchMedia && matchMedia('(pointer: coarse)').matches) _enableTouch();
window.addEventListener('touchstart', _enableTouch, { passive: true });

function _isPlaying() {
  return !!G && G.phase !== 'gameover' && G.phase !== 'victory' &&
    document.getElementById('menu').style.display === 'none';
}

setInterval(() => {
  const show = _touchMode && _isPlaying() && !G.shopOpen;
  document.body.classList.toggle('playing', show);
  if (!show && (_stickPointer !== null || _atkHeld)) _touchRelease();
}, 150);

function _stickMove(e) {
  const r = _stick.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  let dx = (e.clientX - cx) / (r.width / 2), dy = (e.clientY - cy) / (r.height / 2);
  const len = Math.hypot(dx, dy);
  if (len > 1) { dx /= len; dy /= len; }
  _knob.style.transform = `translate(calc(-50% + ${dx * r.width * 0.35}px), calc(-50% + ${dy * r.height * 0.35}px))`;
  keys.KeyA = dx < -0.35; keys.KeyD = dx > 0.35;
  keys.KeyW = dy < -0.35; keys.KeyS = dy > 0.35;
}
if (_stick) {
  _stick.addEventListener('pointerdown', e => {
    e.preventDefault();
    _stickPointer = e.pointerId;
    try { _stick.setPointerCapture(e.pointerId); } catch (err) {}
    _stickMove(e);
  });
  _stick.addEventListener('pointermove', e => { if (e.pointerId === _stickPointer) _stickMove(e); });
  const end = e => { if (e.pointerId === _stickPointer) { keys.KeyW = keys.KeyA = keys.KeyS = keys.KeyD = false; _stickPointer = null; _knob.style.transform = 'translate(-50%,-50%)'; } };
  _stick.addEventListener('pointerup', end);
  _stick.addEventListener('pointercancel', end);
}

// Hold ATTACK: aim at the nearest enemy (like turret mode) and attack.
function _aimNearest() {
  if (!G || !G.enemies.length) return false;
  const p = G.player;
  let best = null, bd = Infinity;
  for (const e of G.enemies) {
    const d = Math.hypot(e.x - p.x, e.y - p.y);
    if (d < bd) { bd = d; best = e; }
  }
  if (best) { mouse.x = best.x; mouse.y = best.y; }
  return !!best;
}
setInterval(() => {
  if (_atkHeld && _isPlaying()) { _aimNearest(); mouse.spacePressed = true; }
}, 16);

function _tcButton(id, onDown, onUp) {
  const el = document.getElementById(id);
  if (!el) return;
  el.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); onDown(); });
  if (onUp) {
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
    el.addEventListener('pointerleave', onUp);
  }
}
_tcButton('tc-atk', () => { _atkHeld = true; }, () => { _atkHeld = false; mouse.spacePressed = false; });
_tcButton('tc-shop', () => {
  if (!_isPlaying()) return;
  const p = G.player;
  if (G.placing) { G.placing = null; return; }
  if (G.paused || Math.hypot(p.x - CX, p.y - CY) < 140) { if (G.shopOpen) closeShop(); else openShop(); }
  else showBanner('Walk to the statue to open the shop');
});
_tcButton('tc-wpn', () => {
  if (!_isPlaying()) return;
  const n = G.player.weapons.length;
  if (n > 1) G.player.selWeapon = (G.player.selWeapon + 1) % n;
});
_tcButton('tc-item', () => { if (_isPlaying() && G.phase === 'wave') { _aimNearest(); useConsumable(); } });
_tcButton('tc-pause', () => { if (_isPlaying()) onEscape(); });
_tcButton('tc-turret', () => { if (_isPlaying()) toggleTurretMode(); });
_tcButton('tc-speed', () => { if (_isPlaying()) cycleGameSpeed(); });

// Touching the battlefield: place a defense, or aim and attack at the finger.
function _canvasPoint(t) {
  const r = canvas.getBoundingClientRect();
  return { x: (t.clientX - r.left) * (W / r.width), y: (t.clientY - r.top) * (H / r.height) };
}
canvas.addEventListener('touchstart', e => {
  _enableTouch();
  if (!G) return;
  e.preventDefault();
  const pt = _canvasPoint(e.changedTouches[0]);
  mouse.x = pt.x; mouse.y = pt.y;
  if (G.placing && handlePlacementClick(pt.x, pt.y)) return;
  mouse.down = true;
  mouse.justClicked = true;
}, { passive: false });
canvas.addEventListener('touchmove', e => {
  if (!G) return;
  e.preventDefault();
  const pt = _canvasPoint(e.changedTouches[0]);
  mouse.x = pt.x; mouse.y = pt.y;
}, { passive: false });
const _canvasTouchEnd = e => { if (e.touches.length === 0) mouse.down = false; };
canvas.addEventListener('touchend', _canvasTouchEnd);
canvas.addEventListener('touchcancel', _canvasTouchEnd);

// ============================================================
// IU ARENA TEST HOOKS — observe the real game, never fake results
// ============================================================
globalThis.IUArenaTest = {
  state() {
    const menu = document.getElementById('menu');
    const screen = menu.style.display !== 'none' && getComputedStyle(menu).display !== 'none' ? 'menu'
      : document.getElementById('shop-panel').style.display === 'block' ? 'shop'
      : G ? 'play' : 'blank';
    if (!G) return screen;
    const p = G.player;
    return [screen, 'wave' + G.level, G.phase, Math.round(p.x) + ',' + Math.round(p.y),
            'weapon' + p.selWeapon, 'coins' + G.coins].join('|');
  },
  async save() {
    await _vaultReady;
    saveVault(loadVault());
    return _vaultSummary();
  },
  async progress() {
    await _vaultReady;
    return _vaultSummary();
  },
};

// ============================================================
// IU ARENA RECORDING MODE — trailer frames from the real engine.
// Only active when globalThis.IUArenaRecording === true before startup.
// Inputs are simulated by a scripted bot; randomness is seeded per scene;
// time advances only through draw() calls (2 game ticks per 30 fps frame).
// No storage, rewards or sound playback happen in this mode.
// ============================================================
if (_IU_REC) (function setupRecording() {
  document.getElementById('menu').style.display = 'none';
  const OUT_W = 1280, OUT_H = 720;
  const out = document.createElement('canvas');
  out.width = OUT_W; out.height = OUT_H;
  const octx = out.getContext('2d', { alpha: false });
  const TICKS_PER_FRAME = 2;

  // Same update/draw order as loop() in the game.
  function tick() {
    G.frameCount++;
    updatePlayer();
    updateParticles();
    updateFarms();
    if (G.phase === 'wave') {
      updateSpawning();
      updateEnemies();
      resolveWallCollisions();
      updateTurrets();
      updateProjectiles();
      updateAreaEffects();
    } else if (G.phase === 'between') {
      G.betweenTimer--;
    }
  }
  function render() {
    drawMap(); drawFarms(); drawWalls(); drawMines(); drawStatue(); drawTurrets();
    drawEnemies(); drawProjectiles(); drawParticles(); drawPlayer(); drawPlacementPreview(); drawHUD();
  }

  // ── Scripted input helpers (they only set keys/mouse like a player would) ──
  function release() {
    for (const k of Object.keys(keys)) keys[k] = false;
    mouse.down = false; mouse.spacePressed = false;
  }
  function moveToward(x, y, dead) {
    const p = G.player, dx = x - p.x, dy = y - p.y;
    const d = dead || 8;
    keys.KeyA = dx < -d; keys.KeyD = dx > d; keys.KeyW = dy < -d; keys.KeyS = dy > d;
  }
  function nearestEnemy(fx, fy) {
    let best = null, bd = Infinity;
    for (const e of G.enemies) {
      const d = Math.hypot(e.x - fx, e.y - fy);
      if (d < bd) { bd = d; best = e; }
    }
    return best;
  }
  function attackNearest() {
    const p = G.player, e = nearestEnemy(p.x, p.y);
    if (e) { mouse.x = e.x; mouse.y = e.y; mouse.down = true; } else mouse.down = false;
    return e;
  }
  function equip(list, level) {
    const p = G.player;
    p.weapons = list.slice();
    for (const k of list) p.upgrades[k] = level;
    p.selWeapon = 0;
  }
  function selectWeapon(key) {
    const i = G.player.weapons.indexOf(key);
    if (i >= 0) switchWeapon(i);
  }
  function spawnAt(type, x, y) {
    const e = scaleEnemy(type, G.level);
    e.x = x; e.y = y;
    G.enemies.push(e);
    G.enemiesLeft++;
  }
  function ring(type, count, r, a0) {
    for (let i = 0; i < count; i++) {
      const a = (a0 || 0) + i * Math.PI * 2 / count;
      spawnAt(type, CX + Math.cos(a) * r, CY + Math.sin(a) * r);
    }
  }
  function newRun(level, coins) {
    G = createGame();
    G.level = level;
    G.coins = coins;
    startWave();
    G.player.armor = 'diamond';
  }

  // ── Scenes: keep in sync with IU-VIDEO.md ──
  // cam: [centerX, centerY, zoom] in game pixels (game field is 1280×960).
  const SCENES = [
    { tag: 'doom-cannon-open', act: 0, beats: 4, cues: [[0, 'hit'], [2, 'hit']], cam: [640, 480, 1.0],
      action: 'Wave 20: a boss and a crowd of zombies and skeletons close in on the statue; the hero fires the Doom Cannon and the shells blow the crowd apart.',
      setup() {
        newRun(20, 2400); G.spawnQueue = []; G.enemiesLeft = 0;
        equip(['doomcannon'], 4);
        G.player.x = CX + 30; G.player.y = CY - 100;
        ring('zombie', 10, 300, 0.2); ring('skeleton', 6, 400, 0.5); spawnAt('boss', CX + 330, CY + 170);
      },
      warmup: 24,
      input() { release(); attackNearest(); } },
    { tag: 'protect-the-statue', act: 0, beats: 8, cues: [[2, 'blade'], [4, 'blade'], [6, 'hit']], cam: [640, 480, 1.0],
      caption: 'PROTECT THE STATUE', action: 'Wave 1: zombies walk toward the statue from all sides; the hero meets them with the sword.',
      setup() { newRun(1, 100); G.player.y = CY - 70; ring('zombie', 6, 330, 0.4); },
      warmup: 20,
      input() {
        release();
        const e = nearestEnemy(CX, CY);
        if (e) { moveToward(e.x, e.y, 40); if (Math.hypot(e.x - G.player.x, e.y - G.player.y) < 90) attackNearest(); }
        else moveToward(CX, CY - 70);
      } },
    { tag: 'bow-kite', act: 1, beats: 8, cues: [[0, 'pass'], [2, 'pass'], [4, 'switch'], [6, 'pass']], cam: [640, 480, 1.0],
      action: 'Wave 6: skeletons shoot from range; the hero strafes and answers with bow arrows, then switches to the crossbow.',
      setup() { newRun(6, 300); equip(['bow', 'crossbow', 'sword'], 3); G.player.x = CX; G.player.y = CY - 150;
        ring('skeleton', 6, 360, 0.3); ring('zombie', 4, 440, 1.0); },
      warmup: 30,
      input(t) {
        release();
        if (t >= 120) selectWeapon('crossbow');
        const side = Math.floor(Math.max(0, t) / 60) % 2 === 0 ? 1 : -1;
        moveToward(CX + side * 170, CY - 150, 12);
        attackNearest();
      } },
    { tag: 'build-defenses', act: 1, beats: 8, cues: [[0, 'block'], [1, 'block'], [2, 'block'], [4, 'lift'], [5, 'lift'], [6, 'lift']], cam: [640, 480, 1.0],
      action: 'Wave 12: the hero places stone walls, two rapid turrets and a sniper turret with real placement clicks; the turrets open fire on wraiths.',
      setup() { newRun(12, 4000); equip(['bow'], 4); G.player.x = CX + 60; G.player.y = CY - 80; ring('wraith', 7, 470, 0.2); },
      warmup: 10,
      input(t) {
        release();
        const plan = [
          [2, 'wall', 'stone', CX - 40, CY - 120], [30, 'wall', 'stone', CX, CY - 120], [60, 'wall', 'stone', CX + 40, CY - 120],
          [120, 'turret', 'rapid', CX - 150, CY + 20], [150, 'turret', 'rapid', CX + 150, CY + 20], [180, 'turret', 'sniper', CX, CY + 140],
        ];
        for (const [at, mode, key, x, y] of plan) {
          if (t === at - 8) { startPlacing(mode, key); }
          if (t >= at - 8 && t < at) { mouse.x = x; mouse.y = y; }
          if (t === at) { handlePlacementClick(x, y); G.placing = null; }
        }
        if (t > 190) attackNearest();
      } },
    { tag: 'chain-storm', act: 2, beats: 8, cues: [[0, 'ring'], [3, 'ring'], [6, 'ring']], cam: [640, 480, 1.0],
      action: 'Wave 18: goblins and wraiths flood in; the Storm Staff chains lightning through the crowd.',
      setup() { newRun(18, 900); equip(['stormstaff', 'lightning'], 3); G.player.x = CX; G.player.y = CY + 90;
        ring('goblin', 10, 380, 0.1); ring('wraith', 6, 300, 0.6); },
      warmup: 60,
      input(t) { release(); moveToward(CX + Math.sin(t / 40) * 120, CY + 90); attackNearest(); } },
    { tag: 'statue-under-siege', act: 2, beats: 8, cues: [[0, 'hit'], [2, 'block'], [4, 'hit'], [6, 'boost']], cam: [640, 480, 1.2],
      action: 'Wave 26: orcs and dark mages pound the statue and its health bar drops; the hero drinks a Boost Elixir and fires fireballs into the pack.',
      setup() { newRun(26, 900); equip(['fireball', 'sword'], 3); G.player.consumables.boostElixir = 1;
        G.player.x = CX - 160; G.player.y = CY;
        ring('orc', 6, 120, 0.0); ring('darkmage', 4, 260, 0.4); },
      warmup: 60,
      input(t) {
        release();
        if (t === 180) useConsumable(); // beat 6 — "boost" cue
        moveToward(CX - 160, CY + Math.sin(t / 30) * 60);
        attackNearest();
      } },
    { tag: 'boss-turret-mode', act: 3, beats: 8, cues: [[0, 'lift'], [2, 'hit'], [4, 'hit'], [6, 'blade']], cam: [640, 480, 1.0],
      action: 'Wave 40: two bosses march in; the hero locks into Turret Mode with the Abyssal Storm while turrets and walls hold the line.',
      setup() {
        newRun(40, 6000); G.spawnQueue = []; G.enemiesLeft = 0;
        equip(['abyssalstorm', 'doomcannon'], 5);
        G.turrets.push({ key: 'rocket', x: CX - 170, y: CY - 60, ...TURRET_DEFS.rocket, atkCd: 0, upgrades: 2, id: 'demoA' });
        G.turrets.push({ key: 'laser', x: CX + 170, y: CY - 60, ...TURRET_DEFS.laser, atkCd: 0, upgrades: 2, id: 'demoB' });
        G.player.x = CX; G.player.y = CY + 100;
        spawnAt('boss', CX - 470, CY - 80); spawnAt('boss', CX + 470, CY + 60);
        ring('vampire', 6, 420, 0.5);
      },
      warmup: 30,
      input(t) { release(); if (t === 20) toggleTurretMode(); } },
    { tag: 'wave-cleared', act: 3, beats: 4, cues: [[0, 'hit'], [2, 'finish']], cam: [640, 480, 1.25],
      caption: null, action: 'The last boss falls to the Doom Cannon, the wave ends and the statue stands.',
      setup() {
        newRun(40, 8000); G.spawnQueue = []; G.enemiesLeft = 0;
        equip(['doomcannon'], 8);
        G.player.x = CX - 40; G.player.y = CY - 90;
        const b = scaleEnemy('boss', 40); b.x = CX + 250; b.y = CY - 150; b.hp = 900; G.enemies.push(b); G.enemiesLeft = 1;
      },
      warmup: 4,
      input() { release(); attackNearest(); } },
  ];

  let curScene = -1, curFrame = -1, sceneTick = 0;
  let imagesReady = null;
  function waitImages() {
    if (!imagesReady) {
      imagesReady = Promise.all(Object.values(IMG).map(img =>
        img.decode ? img.decode().catch(() => {}) : Promise.resolve()));
    }
    return imagesReady;
  }

  function startScene(i) {
    const sc = SCENES[i];
    _demoReseed(1000 + i * 7919);
    release();
    mouse.x = W / 2; mouse.y = H / 2;
    sc.setup();
    sceneTick = 0;
    for (let k = 0; k < (sc.warmup || 0); k++) { sc.input(-1); tick(); }
    curScene = i; curFrame = -1;
  }

  function stepFrame() {
    const sc = SCENES[curScene];
    for (let k = 0; k < TICKS_PER_FRAME; k++) {
      sc.input(sceneTick);
      tick();
      sceneTick++;
    }
    curFrame++;
  }

  function compose(sc, frameIndex, frameCount) {
    render();
    const [cx, cy, z] = sc.cam;
    const sw = OUT_W / z, sh = OUT_H / z;
    const sx = clamp(cx - sw / 2, 0, W - sw), sy = clamp(cy - sh / 2, 0, H - sh);
    octx.fillStyle = '#1a1c24';
    octx.fillRect(0, 0, OUT_W, OUT_H);
    octx.drawImage(canvas, sx, sy, sw, sh, 0, 0, OUT_W, OUT_H);
    let caption = sc.caption;
    if (sc.tag === 'wave-cleared' && G.phase === 'between') caption = `WAVE ${G.level} COMPLETE!`;
    if (caption) {
      const a = Math.min(1, frameIndex / 8, (frameCount - frameIndex) / 8);
      octx.save();
      octx.globalAlpha = Math.max(0, a);
      octx.fillStyle = 'rgba(0,0,0,0.55)';
      octx.fillRect(0, OUT_H - 120, OUT_W, 76);
      octx.fillStyle = '#f5c518';
      octx.font = 'bold 44px Courier New';
      octx.textAlign = 'center';
      octx.textBaseline = 'middle';
      octx.fillText(caption, OUT_W / 2, OUT_H - 82);
      octx.restore();
    }
    return out;
  }

  globalThis.IUArenaDemo = {
    bpm: 120,
    music: 'Original orchestral-rock instrumental, 120 BPM in D minor: taiko and low brass hit on the opening explosion, ' +
      'a driving string ostinato for the rules, electric guitar and snare build for the defenses, ' +
      'choir and brass swell for the boss wave, ending on one big drum hit and a held brass chord when the wave is cleared.',
    scenes: SCENES.map(s => ({ tag: s.tag, act: s.act, beats: s.beats, action: s.action, cues: s.cues.map(c => c.slice()) })),
    async draw(sceneIndex, frameIndex, frameCount) {
      await waitImages();
      if (sceneIndex !== curScene || frameIndex <= curFrame) startScene(sceneIndex);
      while (curFrame < frameIndex) stepFrame();
      return compose(SCENES[sceneIndex], frameIndex, frameCount);
    },
  };
}());
