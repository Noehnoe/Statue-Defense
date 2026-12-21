'use strict';
// ============================================================
// IU ARENA RUNTIME — prelude (added by tools/build-arena.mjs)
// Only the Arena build (arena/) contains this file's code.
// The GitHub Pages game (root index.html) is not changed by the build.
// ============================================================

// Recording mode: only when the recorder sets the flag before startup.
const _IU_REC = globalThis.IUArenaRecording === true;
// Personal progress API. Absent on GitHub Pages and in preview, ignored in recording mode.
const _iu = _IU_REC ? null : (globalThis.IUArena || null);

// Seeded randomness for the recording mode, so two recordings match frame for frame.
let _demoSeed = 1;
function _demoReseed(seed) { _demoSeed = seed >>> 0; }
if (_IU_REC) {
  Math.random = function seededRandom() {
    let t = (_demoSeed = (_demoSeed + 0x6D2B79F5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ------------------------------------------------------------
// Storage: IUArena.storage when published, temporary memory otherwise.
// Recording mode never writes.
// ------------------------------------------------------------
const PROGRESS_KEY = 'progress.v1';
const _memStore = new Map();
let _iuSavedRev = null;

function _storeRead(key) {
  try {
    if (_iu && _iu.storage) return _iu.storage.getItem(key);
    return _memStore.has(key) ? _memStore.get(key) : null;
  } catch (e) { return null; }
}

function _storeWrite(key, value) {
  if (_IU_REC) return;
  try {
    if (_iu && _iu.storage) {
      const r = _iu.storage.setItem(key, value);
      if (r && typeof r.catch === 'function') r.catch(() => {});
    } else {
      _memStore.set(key, value);
    }
  } catch (e) {}
}

if (_iu && typeof _iu.on === 'function') {
  try { _iu.on('saved', (info) => { _iuSavedRev = info && info.rev; }); } catch (e) {}
}

// ------------------------------------------------------------
// In-game dialogs (replace alert / confirm / prompt — no browser dialogs)
// ------------------------------------------------------------
function _uiDialog(opts) {
  return new Promise(resolve => {
    const wrap = document.createElement('div');
    wrap.className = 'iu-dialog';
    const box = document.createElement('div');
    box.className = 'iu-dialog-box';
    if (opts.title) {
      const h = document.createElement('h2');
      h.textContent = opts.title;
      box.appendChild(h);
    }
    if (opts.text) {
      const p = document.createElement('p');
      p.textContent = opts.text;
      box.appendChild(p);
    }
    let area = null;
    if (opts.textarea) {
      area = document.createElement('textarea');
      area.className = 'iu-dialog-text';
      area.spellcheck = false;
      area.value = opts.textarea.value || '';
      area.readOnly = !!opts.textarea.readonly;
      if (opts.textarea.placeholder) area.placeholder = opts.textarea.placeholder;
      box.appendChild(area);
    }
    const row = document.createElement('div');
    row.className = 'iu-dialog-buttons';
    const finish = value => {
      wrap.remove();
      document.removeEventListener('keydown', onKey, true);
      resolve(value);
    };
    for (const b of opts.buttons) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'menu-btn' + (b.cls ? ' ' + b.cls : '');
      btn.textContent = b.label;
      btn.onclick = () => {
        if (b.action) { b.action(area); return; }
        finish(b.value === 'text' ? (area ? area.value : '') : b.value);
      };
      row.appendChild(btn);
    }
    box.appendChild(row);
    wrap.appendChild(box);
    document.body.appendChild(wrap);
    function onKey(e) {
      if (e.code === 'Escape') { e.stopPropagation(); e.preventDefault(); finish(opts.cancelValue); }
    }
    document.addEventListener('keydown', onKey, true);
    const focusEl = area && !area.readOnly ? area : row.querySelector('button');
    if (focusEl) setTimeout(() => focusEl.focus(), 0);
  });
}

function uiAlert(text) {
  return _uiDialog({ text, buttons: [{ label: 'OK', value: true, cls: 'green' }], cancelValue: true });
}

function uiConfirm(text) {
  return _uiDialog({
    text,
    buttons: [{ label: 'YES', value: true, cls: 'green' }, { label: 'CANCEL', value: false, cls: 'red' }],
    cancelValue: false,
  });
}

// ============================================================
// CANVAS SETUP
// ============================================================
const TILE = 40;
const COLS = 32, ROWS = 24;
const W = COLS * TILE;   // 1280
const H = ROWS * TILE;   // 960

const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');
canvas.width = W;
canvas.height = H;

function resizeCanvas() {
  const s = Math.min(window.innerWidth / W, window.innerHeight / H);
  canvas.style.width  = (W * s) + 'px';
  canvas.style.height = (H * s) + 'px';
}
window.addEventListener('resize', resizeCanvas);
resizeCanvas();

const CX = W / 2, CY = H / 2; // arena center

// ============================================================
// IMAGE LOADER
// ============================================================
const IMG = {};
(function loadImages() {
  // IU Arena: sprites are declared in index.html as hidden <img data-sprite> elements
  for (const el of document.querySelectorAll('img[data-sprite]')) IMG[el.dataset.sprite] = el;
}());

// ============================================================
// AUDIO SYSTEM
// ============================================================
const SFX = {};
(function loadSounds() {
  const files = {
    swordSwing: 'Sword Swing',
    swordHit:   'Sword Hit',
    itemUpgrade:'Item Upgrade',
  };
  for (const [key, file] of Object.entries(files)) {
    const a = document.getElementById('sfx-' + key); // IU Arena: declared <audio> element
    if (!a) continue;
    a.preload = 'auto';
    a.volume = 0.5;
    SFX[key] = a;
  }
}());

function playSfx(key) {
  if (_IU_REC) return;
  const src = SFX[key];
  if (!src) return;
  try {
    const clone = src.cloneNode();
    clone.volume = src.volume;
    clone.play().catch(() => {});
  } catch (e) {}
}

// ============================================================
// GAME STATE
// ============================================================
let G = null;

function createGame() {
  return {
    level: 1,
    phase: 'prep',        // 'prep' | 'wave' | 'between' | 'gameover' | 'victory'
    coins: 100,
    diamonds: 0,
    score: 0,
    enemies: [],
    projectiles: [],
    particles: [],
    areaEffects: [],
    mines: [],
    spawnQueue: [],
    spawnTimer: 0,
    enemiesLeft: 0,
    frameCount: 0,
    paused: false,
    shopOpen: false,
    betweenTimer: 0,
    gameSpeed: 1,
    _speedAcc: 0,
    revives: 1,
    shopTab: 'weapons',
    statue: { x: CX, y: CY, hp: 1000, maxHp: 1000 },
    player: createPlayer(),
    enchants: {
      damageMult: 1.0, _damageMult: 0,
      maxHp: 0,         _maxHp: 0,
      hpRegen: 0,       _hpRegen: 0,
      statueHp: 0,      _statueHp: 0,
      critChance: 0,    _critChance: 0,
      atkSpeed: 1.0,    _atkSpeed: 0,
      moveSpeed: 0,     _moveSpeed: 0,
      knockback: 1.0,   _knockback: 0,
    },
    portals: [
      { x: CX,       y: 0         },
      { x: CX,       y: H - 1     },
      { x: 0,        y: CY        },
      { x: W - 1,    y: CY        },
    ],
    turrets: [],   // placed turrets
    walls: [],     // placed walls
    farms: [],     // placed farms
    placing: null, // { mode:'turret'|'wall'|'farm', key:... }
  };
}

function createPlayer() {
  return {
    x: CX, y: CY - 110,
    w: 28, h: 28,
    hp: 100, maxHp: 100,
    speed: 6,
    hpRegenAccum: 0,
    invincible: 0,
    weapons: ['sword'],
    upgrades: { sword:0, bow:0, crossbow:0, fireball:0, molotov:0, icestaff:0, lightning:0, flail:0, chakram:0 },
    selWeapon: 0,
    atkCd: 0,
    consumables: { grenade:0, enderPearl:0, smokeBomb:0, mine:0,
                   healPotion:0, healPotionL:0, regenPotion:0, dmgPotion:0,
                   speedPotion:0, shieldPotion:0, berserkPotion:0, poisonFlask:0, boostElixir:0 },
    boosted: 0,       // frames of boost elixir
    stealthed: 0,
    aimAngle: 0,
    // Potion effects (frames remaining)
    regenBuff: 0, regenAmt: 0,
    dmgBuff: 0, dmgBuffMult: 0,
    speedBuff: 0, speedBuffAmt: 0,
    shield: 0,        // absorb HP
    berserk: 0,
    armor: 'none',    // equipped armor key
    turretMode: false,
    turretX: 0, turretY: 0,  // position locked when turret
    turretWeapon: null,       // weapon key used as turret
  };
}

// ============================================================
// WEAPON & ENEMY DEFINITIONS
// ============================================================
const WD = { // Weapon Definitions
  sword:    { name:'Sword',      icon:'⚔',  type:'melee',  baseDmg:20, range:58,  cd:22, color:'#ddd',  cost:0,   desc:'Reliable melee weapon' },
  bow:      { name:'Bow',        icon:'🏹', type:'ranged', baseDmg:22, range:360, cd:35, speed:7,  color:'#c93',  cost:80,  desc:'Fires arrows at range' },
  crossbow: { name:'Crossbow',   icon:'🎯', type:'ranged', baseDmg:32, range:390, cd:20, speed:11, color:'#a75',  cost:160, desc:'Faster, harder arrows' },
  fireball: { name:'Fireball',   icon:'🔥', type:'aoe',   baseDmg:50, range:300, cd:55, speed:6,  color:'#f84',  cost:190, desc:'Explosive — damages nearby enemies', aoeR:55 },
  molotov:  { name:'Fire Flask',    icon:'🍾', type:'dot',   baseDmg:8,  range:260, cd:80, speed:5,  color:'#fa0',  cost:130, desc:'Burns area for 3 seconds', aoeR:48, dotDur:180 },
  icestaff: { name:'Ice Staff',  icon:'❄',  type:'freeze',baseDmg:20, range:330, cd:50, speed:7,  color:'#8cf',  cost:210, desc:'Freezes enemy for 2.5 seconds' },
  lightning:{ name:'Lightning',  icon:'⚡', type:'chain', baseDmg:38, range:290, cd:65, speed:8,  color:'#ff8',  cost:260, desc:'Chains lightning to nearby enemies', chainR:130, chains:3 },
  flail:    { name:'Flail',      icon:'🔗', type:'spin',  baseDmg:30, range:72,  cd:18, color:'#a88',  cost:170, desc:'Wide AOE spin attack' },
  chakram:  { name:'Chakram',    icon:'💿', type:'bounce',baseDmg:28, range:330, cd:38, speed:9,  color:'#8df',  cost:200, desc:'Bouncing blade — hits multiple enemies', bounces:4 },
};

const CD = { // Consumable Definitions
  grenade:      { name:'Grenade',        icon:'💣', color:'#8b6', cost:30,  desc:'Thrown explosive (AOE)', dmg:85,  aoeR:72 },
  enderPearl:   { name:'Warp Pearl',    icon:'🔮', color:'#96e', cost:40,  desc:'Teleport to cursor' },
  smokeBomb:    { name:'Smoke Bomb',     icon:'💨', color:'#aaa', cost:35,  desc:'3s invincibility + stealth' },
  mine:         { name:'Mine',           icon:'🔩', color:'#b96', cost:25,  desc:'Contact detonation trap', dmg:110, aoeR:52 },
  // ── Potions ──
  healPotion:   { name:'Heal Potion',    icon:'🧪', color:'#f44', cost:30,  desc:'Instantly restore 50 HP', potion:'heal',    healAmt:50 },
  healPotionL:  { name:'Greater Heal',   icon:'🍶', color:'#f88', cost:70,  desc:'Restore full HP',          potion:'healFull' },
  regenPotion:  { name:'Regen Potion',   icon:'🌿', color:'#4c4', cost:45,  desc:'Regenerate 3 HP/s for 15s', potion:'regen',   regenAmt:3, regenDur:900 },
  dmgPotion:    { name:'Damage Potion',  icon:'🔴', color:'#f00', cost:55,  desc:'+75% damage for 12s',       potion:'damage',  dmgMult:0.75, dur:720 },
  speedPotion:  { name:'Speed Potion',   icon:'💨', color:'#0cf', cost:45,  desc:'+2 move speed for 10s',     potion:'speed',   speedAmt:2,   dur:600 },
  shieldPotion: { name:'Shield Potion',  icon:'🛡', color:'#88f', cost:60,  desc:'Absorb up to 80 damage',    potion:'shield',  shieldAmt:80 },
  berserkPotion:{ name:'Berserk Potion', icon:'⚡', color:'#f50', cost:80,  desc:'+100% dmg & speed, -50% defense for 8s', potion:'berserk', dur:480 },
  poisonFlask:  { name:'Poison Flask',   icon:'☠',  color:'#4a0', cost:40,  desc:'Throw — poisons all nearby enemies for 5s', potion:'poisonThrow', dmg:4, dur:300, aoeR:80 },
  boostElixir:  { name:'Boost Elixir',   icon:'⚗',  color:'#f5c', cost:50,  desc:'+50% damage & speed for 10s', potion:'boost' },
};

// ============================================================
// DEFENSE DEFINITIONS (turrets & walls)
// ============================================================
const TURRET_DEFS = {
  basic:    { name:'Basic Turret',   icon:'🗼', color:'#8af', cost:400,  dmg:18, range:160, cd:55,  projSpeed:8,  desc:'Slow single-shot turret' },
  rapid:    { name:'Rapid Turret',   icon:'⚙',  color:'#fa8', cost:750,  dmg:12, range:140, cd:22,  projSpeed:10, desc:'Fast-firing low damage' },
  sniper:   { name:'Sniper Turret',  icon:'🎯', color:'#f8f', cost:1000, dmg:60, range:300, cd:90,  projSpeed:14, desc:'Long range, high damage' },
  laser:    { name:'Laser Turret',   icon:'🔴', color:'#f44', cost:1250, dmg:5,  range:180, cd:20,  projSpeed:16, desc:'Rapid-fire beam, chains targets', isLaser:true },
  freeze:   { name:'Freeze Turret',  icon:'❄',  color:'#8cf', cost:900,  dmg:5,  range:170, cd:60,  projSpeed:7,  desc:'Slows and freezes enemies', isFreeze:true },
  rocket:   { name:'Rocket Turret',  icon:'🚀', color:'#f84', cost:1500, dmg:80, range:220, cd:120, projSpeed:6,  desc:'AOE explosive rockets', isRocket:true, aoeR:65 },
};

function farmIncome(f) {
  const fd = FARM_DEFS[f.key];
  const base = fd.income + (f.upgrades || 0) * fd.incomePerUpgrade;
  return Math.floor(base * (G && G._farmBonusMult || 1));
}

// income = coins paid per wave. upgradeCost = cost per level (3 levels max). incomePerUpgrade = bonus per level.
const FARM_DEFS = {
  crop:     { name:'Crop Field',    icon:'🌾', color:'#7a9e50', borderColor:'#4a7a20', cost:150,  income:15,  upgradeCost:75,  incomePerUpgrade:12,  desc:'Basic field. Earns coins each wave.' },
  orchard:  { name:'Orchard',       icon:'🍎', color:'#c06030', borderColor:'#804020', cost:350,  income:35,  upgradeCost:165, incomePerUpgrade:27, desc:'Fruit trees. Decent income.' },
  ranch:    { name:'Ranch',         icon:'🐄', color:'#c8a060', borderColor:'#906030', cost:700,  income:70,  upgradeCost:315, incomePerUpgrade:52, desc:'Livestock ranch. Strong income.' },
  mine:     { name:'Gold Mine',     icon:'⛏',  color:'#b8a020', borderColor:'#806000', cost:1400, income:140, upgradeCost:600, incomePerUpgrade:105, desc:'Precious metals. High income.' },
  treasury: { name:'Treasury',      icon:'🏦', color:'#d4a000', borderColor:'#a07000', cost:3000, income:300, upgradeCost:1125,incomePerUpgrade:225,desc:'Maximum income. Very expensive.' },
};

const WALL_DEFS = {
  wood:     { name:'Wood Wall',      icon:'🪵', color:'#7a3e08', borderColor:'#b86418', cost:150,  hp:150,  maxHp:150,  desc:'Basic wooden barrier. Low HP.' },
  stone:    { name:'Stone Wall',     icon:'🧱', color:'#686868', borderColor:'#999999', cost:300,  hp:500,  maxHp:500,  desc:'Solid stone. Hard to break.' },
  iron:     { name:'Iron Wall',      icon:'🔩', color:'#4a7a9a', borderColor:'#78aed8', cost:600,  hp:1200, maxHp:1200, desc:'Heavy iron plating.' },
  obsidian: { name:'Obsidian Wall',  icon:'⬛', color:'#1a0a2a', borderColor:'#6633aa', cost:1200, hp:3000, maxHp:3000, desc:'Nearly indestructible dark crystal.' },
  gold:     { name:'Gold Wall',      icon:'🟨', color:'#b89010', borderColor:'#f5c518', cost:2000, hp:5000, maxHp:5000, desc:'Legendary gold-forged barrier.' },
  crystal:  { name:'Crystal Wall',   icon:'💎', color:'#206080', borderColor:'#40d0ff', cost:800,  hp:1800, maxHp:1800, desc:'Reflects 20% damage back at enemies.', reflect:0.2 },
  thorns:   { name:'Thorn Wall',     icon:'🌿', color:'#1a4a1a', borderColor:'#44aa44', cost:500,  hp:800,  maxHp:800,  desc:'Damages enemies that touch it.', thornDmg:15 },
  lava:     { name:'Lava Wall',      icon:'🔥', color:'#8a2000', borderColor:'#ff6020', cost:1000, hp:2000, maxHp:2000, desc:'Burns enemies standing nearby.', lavaDmg:5 },
};

// ============================================================
// CRATE WEAPONS  (unlocked via Vault Shop, carried into runs)
// ============================================================
// weight = relative drop chance. pools: which crates can drop it ('standard','mythic', or both)
const CRATE_WD = {
  sunlance:     { name:'Sun Lance',     icon:'☀',  type:'ranged', baseDmg:95,  range:520, cd:18, speed:14, color:'#ff8',  desc:'Solar javelin with extreme range.',                         crate:true, weight:75,  mythicWeight:0,    rarity:'Common',    rarityColor:'#aaa' },
  infernobow:   { name:'Inferno Bow',   icon:'🔥',  type:'ranged', baseDmg:80,  range:460, cd:22, speed:12, color:'#f50',  desc:'Flaming arrow with AoE explosion.',                         crate:true, weight:60,  mythicWeight:0,    rarity:'Common',    rarityColor:'#aaa',    aoeR:70 },
  shadowchain:  { name:'Shadow Chain',  icon:'⛓',  type:'bounce', baseDmg:70,  range:480, cd:28, speed:11, color:'#a0f',  desc:'Bouncing spectral chain — 8 bounces.',                      crate:true, weight:20,  mythicWeight:60,   rarity:'Uncommon',  rarityColor:'#4d4' },
  stormstaff:   { name:'Storm Staff',   icon:'🌩',  type:'chain',  baseDmg:85,  range:400, cd:30, speed:10, color:'#8ff',  desc:'Chains lightning through 6 enemies.',                       crate:true, weight:15,  mythicWeight:45,   rarity:'Uncommon',  rarityColor:'#4d4',    chains:6, chainR:180 },
  reaperblade:  { name:'Reaper Blade',  icon:'💀',  type:'spin',   baseDmg:110, range:120, cd:16, color:'#0f8',  desc:'Wide spin that melts everything nearby.',                   crate:true, weight:6,   mythicWeight:18,   rarity:'Rare',      rarityColor:'#48f' },
  voidblade:    { name:'Void Blade',    icon:'🌑',  type:'melee',  baseDmg:120, range:85,  cd:14, color:'#c0f',  desc:'Tears through reality. Huge melee damage.',                 crate:true, weight:1.5, mythicWeight:4.5,  rarity:'Epic',      rarityColor:'#c0f' },
  soulreaper:   { name:'Soul Reaper',   icon:'☠',  type:'bounce', baseDmg:200, range:600, cd:20, speed:13, color:'#f00',  desc:'Legendary scythe. Devastating bouncing blades.',           crate:true, weight:0.5, mythicWeight:1.5,  rarity:'Legendary', rarityColor:'#f5c518', bounces:12 },
  abyssalstorm: { name:'Abyssal Storm', icon:'🌀',  type:'chain',  baseDmg:180, range:500, cd:22, speed:12, color:'#08f',  desc:'Tears open a rift — chains through ALL enemies in range.',  crate:true, weight:0,   mythicWeight:3,    rarity:'Mythic',    rarityColor:'#f0a',    chains:20, chainR:260 },
  doomcannon:   { name:'Doom Cannon',   icon:'💥',  type:'ranged', baseDmg:350, range:580, cd:45, speed:16, color:'#f84',  desc:'Fires a massive shell with colossal AoE explosion.',        crate:true, weight:0,   mythicWeight:2,    rarity:'Mythic',    rarityColor:'#f0a',    aoeR:130 },
  godslancer:   { name:"God's Lance",   icon:'✨',  type:'ranged', baseDmg:280, range:700, cd:25, speed:20, color:'#fff',  desc:'Divine spear — blazing fast with infinite piercing range.',  crate:true, weight:0,   mythicWeight:1,    rarity:'Mythic',    rarityColor:'#f0a' },
};

function rollCrateWeapon(crateId) {
  const isMythic = crateId === 'mythic';
  const pool = Object.entries(CRATE_WD).filter(([,w]) => (isMythic ? w.mythicWeight : w.weight) > 0);
  const total = pool.reduce((s,[,w]) => s + (isMythic ? w.mythicWeight : w.weight), 0);
  let r = Math.random() * total;
  for (const [key, w] of pool) {
    r -= isMythic ? w.mythicWeight : w.weight;
    if (r <= 0) return key;
  }
  return pool[pool.length - 1][0];
}

// Crate definitions
const CRATE_DEFS = [
  { id:'standard', name:'Standard Crate', icon:'📦', cost:10,  desc:'1 random Vault weapon. Includes Commons.' },
  { id:'mythic',   name:'Mythic Crate',   icon:'🔮', cost:50,  desc:'No Commons. 3× better odds + 3 exclusive Mythic weapons.' },
];

// Food for statue HP restoration and buffing
const FOOD_DEFS = {
  apple:       { name:'Apple',          icon:'🍎', cost:150,   heal:10,   desc:'Restore 10 Statue HP.' },
  bread:       { name:'Bread',          icon:'🍞', cost:240,   heal:20,   desc:'Restore 20 Statue HP.' },
  steak:       { name:'Steak',          icon:'🥩', cost:450,  heal:40,   desc:'Restore 40 Statue HP.' },
  goldApple:   { name:'Golden Apple',   icon:'🍎✨', cost:900,  heal:80,  maxHpBoost:5, desc:'Restore 80 HP. +5 Max HP permanently.' },
  ambrosia:    { name:'Ambrosia',       icon:'🌟', cost:1800,  heal:200, maxHpBoost:20, desc:'Restore 200 HP. +20 Max HP permanently. Divine sustenance.' },
  holyFruit:   { name:'Holy Fruit',     icon:'✨🍇', cost:3600, heal:500, maxHpBoost:50, desc:'Restore 500 HP. +50 Max HP permanently. Legendary artifact.' },
};

// ============================================================
// ARMOR DEFINITIONS
// ============================================================
const ARMOR_DEFS = {
  leather: { name:'Leather Armor', icon:'🥋', color:'#8a5a2a', cost:120,  reduction:0.10, desc:'10% damage reduction. Light & cheap.' },
  chain:   { name:'Chain Mail',    icon:'⛓',  color:'#778899', cost:300,  reduction:0.20, desc:'20% damage reduction. Balanced.' },
  iron:    { name:'Iron Armor',    icon:'🛡',  color:'#5a8ab0', cost:600,  reduction:0.30, desc:'30% damage reduction. Heavy iron.' },
  gold:    { name:'Gold Armor',    icon:'👑',  color:'#c8a800', cost:1200, reduction:0.40, desc:'40% reduction. Also looks great.' },
  diamond: { name:'Diamond Armor', icon:'💎',  color:'#4ac8e0', cost:2500, reduction:0.55, desc:'55% reduction. Near-invulnerable.' },
  shadow:  { name:'Shadow Armor',  icon:'🌑',  color:'#222244', cost:800,  reduction:0.25, desc:'25% reduction + 20% longer stealth.' },
};

const ED = { // Enemy Definitions
  zombie:  { name:'Zombie',    color:'#3a8',  outlineColor:'#1a6',  baseHp:60,  baseDmg:10, baseSpeed:0.57, baseCoins:10, statueDmg:8,  size:20, score:10 },
  skeleton:{ name:'Skeleton',  color:'#e0d8c0',outlineColor:'#a09080',baseHp:40,baseDmg:14, baseSpeed:0.75, baseCoins:25, statueDmg:16, size:18, score:25, ranged:true, projSpeed:3.5, range:200 },
  wraith:  { name:'Wraith',    color:'#a0c8ff',outlineColor:'#6080cc',baseHp:55, baseDmg:18, baseSpeed:1.08, baseCoins:40, statueDmg:20, size:19, score:40, ranged:true, projSpeed:5.0, range:260 },
  goblin:  { name:'Goblin',    color:'#7d4',  outlineColor:'#4b2',  baseHp:36,  baseDmg:12, baseSpeed:1.20, baseCoins:30, statueDmg:14, size:14, score:30 },
  orc:     { name:'Orc',       color:'#964020',outlineColor:'#5a2010',baseHp:200,baseDmg:28, baseSpeed:0.45, baseCoins:55, statueDmg:24, size:30, score:50 },
  darkmage:{ name:'Dark Mage', color:'#77f',  outlineColor:'#44b',  baseHp:76,  baseDmg:32, baseSpeed:0.63, baseCoins:65, statueDmg:28, size:21, score:65, ranged:true, projSpeed:4.5, range:300 },
  troll:   { name:'Troll',     color:'#6a5',  outlineColor:'#3a2',  baseHp:380, baseDmg:42, baseSpeed:0.42, baseCoins:85, statueDmg:40, size:36, score:85 },
  vampire: { name:'Vampire',   color:'#c00',  outlineColor:'#700',  baseHp:130, baseDmg:30, baseSpeed:1.05, baseCoins:95, statueDmg:34, size:22, score:95, lifeSteal:0.3 },
  demon:   { name:'Demon',     color:'#e33',  outlineColor:'#a00',  baseHp:520, baseDmg:62, baseSpeed:0.68, baseCoins:160,statueDmg:54, size:40, score:160 },
  lich:    { name:'Lich',      color:'#c9f',  outlineColor:'#86c',  baseHp:270, baseDmg:52, baseSpeed:0.57, baseCoins:130,statueDmg:48, size:31, score:130, ranged:true, projSpeed:5, range:340, aoeProj:true },
  boss:    { name:'BOSS',      color:'#e00',  outlineColor:'#900',  baseHp:2200,baseDmg:84, baseSpeed:0.53, baseCoins:550,statueDmg:70, size:52, score:550, isBoss:true },
};

// Returns weighted pool: [type, weight] pairs. Zombies fade out after wave 8, gone by wave 12.
function enemyPool(level) {
  const p = [];
  // Zombie: dominant wave 1-4, fading 5-11, gone at 12+
  if (level < 12) {
    const w = level <= 4 ? 100 : Math.max(0, 100 - (level - 4) * 14);
    if (w > 0) p.push(['zombie', w]);
  }
  // Skeleton: enters wave 5, fades after wave 20
  if (level >= 5) {
    const w = Math.max(5, 80 - Math.max(0, level - 20) * 6);
    p.push(['skeleton', w]);
  }
  // Wraith: enters wave 10, stays strong through mid-game
  if (level >= 10) {
    const w = Math.min(90, 40 + (level - 10) * 4);
    p.push(['wraith', w]);
  }
  // Goblin: enters wave 15
  if (level >= 15) p.push(['goblin', Math.min(70, 30 + (level - 15) * 3)]);
  // Orc: enters wave 20
  if (level >= 20) p.push(['orc', Math.min(60, 20 + (level - 20) * 3)]);
  // Dark Mage: enters wave 25
  if (level >= 25) p.push(['darkmage', Math.min(60, 20 + (level - 25) * 3)]);
  // Troll: enters wave 35
  if (level >= 35) p.push(['troll', Math.min(55, 15 + (level - 35) * 3)]);
  // Vampire: enters wave 45
  if (level >= 45) p.push(['vampire', Math.min(55, 15 + (level - 45) * 3)]);
  // Demon: enters wave 60
  if (level >= 60) p.push(['demon', Math.min(60, 20 + (level - 60) * 3)]);
  // Lich: enters wave 75
  if (level >= 75) p.push(['lich', Math.min(60, 20 + (level - 75) * 3)]);
  return p;
}

function buildSpawnQueue(level) {
  const queue = [];
  const pool = enemyPool(level);

  // Boss every 20 levels (faster boss cadence)
  if (level % 20 === 0) {
    for (let i = 0; i < Math.ceil(level / 20); i++) queue.push('boss');
  }

  // Total enemies — ramps up faster
  let total = level <= 4 ? [4,7,10,14][level-1] : Math.min(10 + level * 2.5, 80);
  total = Math.floor(total);

  // Elite wave every 5 levels — spike of the newest enemy type
  if (level >= 5 && level % 5 === 0) {
    const eliteType = pool[pool.length - 1][0];
    const eliteCount = Math.floor(total * 0.3);
    for (let i = 0; i < eliteCount; i++) queue.push(eliteType);
    total -= eliteCount;
  }

  // Weighted random fill
  const totalWeight = pool.reduce((s, [,w]) => s + w, 0);
  for (let i = 0; i < total; i++) {
    let r = Math.random() * totalWeight;
    for (const [type, w] of pool) {
      r -= w;
      if (r <= 0) { queue.push(type); break; }
    }
  }

  // Shuffle
  for (let i = queue.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [queue[i], queue[j]] = [queue[j], queue[i]];
  }
  return queue;
}

function scaleEnemy(type, level) {
  const base = ED[type];
  const s = 1 + (level - 1) * (base.isBoss ? 0.18 : 0.11);
  return {
    ...base,
    hp: Math.floor(base.baseHp * s),
    maxHp: Math.floor(base.baseHp * s),
    dmg: Math.floor(base.baseDmg * s),
    speed: base.baseSpeed + (level - 1) * 0.009,
    coins: Math.floor(base.baseCoins * (1 + (level-1) * 0.05)),
    x: 0, y: 0, vx: 0, vy: 0,
    frozen: 0, stunned: 0,
    burning: 0, burnTick: 0,
    atkCd: 0,
    kb: { x: 0, y: 0 },
    id: Math.random().toString(36).slice(2),
    eyeDir: Math.random() * Math.PI * 2,
    eyeChangeTimer: 0,
  };
}

// ============================================================
// INPUT
// ============================================================
const keys = {};
const mouse = { x: W/2, y: H/2, down: false, justClicked: false, spacePressed: false };

window.addEventListener('keydown', e => {
  // Skip all game key handling if user is typing in an input/textarea
  const t = e.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) {
    if (e.code === 'Escape') { t.blur(); }
    return;
  }
  if (keys[e.code]) return; // ignore repeat
  keys[e.code] = true;
  if (!G) return;
  if (e.code === 'Escape') onEscape();
  if (e.code === 'KeyE') {
    if (G.placing) { G.placing = null; e.preventDefault(); return; }
    e.preventDefault();
  }
  if (e.code === 'KeyF') {
    e.preventDefault();
    if (G.placing) { G.placing = null; return; }
    // Open crafting table if near statue center, or anywhere when soft paused
    const p = G.player;
    const dist = Math.hypot(p.x - CX, p.y - CY);
    if (G.paused || dist < 140) {
      if (G.shopOpen) closeShop();
      else openShop();
    }
  }
  if (e.code === 'Tab')    { e.preventDefault(); if (G.phase !== 'gameover' && G.phase !== 'victory') cycleGameSpeed(); }
  // Number row — switch weapons
  if (e.code === 'Digit1') switchWeapon(0);
  if (e.code === 'Digit2') switchWeapon(1);
  if (e.code === 'Digit3') switchWeapon(2);
  if (e.code === 'Digit4') switchWeapon(3);
  if (e.code === 'Digit5') switchWeapon(4);
  if (e.code === 'Digit6') switchWeapon(5);
  if (e.code === 'Digit7') switchWeapon(6);
  if (e.code === 'Digit8') switchWeapon(7);
  if (e.code === 'Digit9') switchWeapon(8);
  // Numpad — use specific consumable by slot index
  const numpadMatch = e.code.match(/^Numpad(\d)$/);
  if (numpadMatch && G.phase === 'wave') {
    useConsumableBySlot(parseInt(numpadMatch[1]) - 1);
    e.preventDefault();
  }
  // Turret mode
  if (e.code === 'Period') {
    e.preventDefault();
    toggleTurretMode();
  }
  // Space attack
  if (e.code === 'Space') {
    mouse.spacePressed = true;
    e.preventDefault();
  }
  // Admin panel
  if (e.key === '*') { openAdmin(); e.preventDefault(); }
});
window.addEventListener('keyup', e => {
  keys[e.code] = false;
  if (e.code === 'Space') mouse.spacePressed = false;
});
canvas.addEventListener('wheel', e => {
  if (!G) return;
  e.preventDefault();
  const weapons = G.player.weapons;
  if (weapons.length < 2) return;
  G.player.selWeapon = (G.player.selWeapon + (e.deltaY > 0 ? 1 : -1) + weapons.length) % weapons.length;
}, { passive: false });

// Drag state for hotbar reordering
let _dragIdx = null;      // index of slot being dragged
let _dragHoverIdx = null; // index of slot being hovered over during drag

function hotbarSlotAt(mx, my) {
  if (!G || !G._hotbar) return null;
  const { slotW, slotH, gap, slotStartX, slotY, count } = G._hotbar;
  if (my < slotY || my > slotY + slotH) return null;
  for (let i = 0; i < count; i++) {
    const sx = slotStartX + i * (slotW + gap);
    if (mx >= sx && mx <= sx + slotW) return i;
  }
  return null;
}

canvas.addEventListener('mousemove', e => {
  const r = canvas.getBoundingClientRect();
  mouse.x = (e.clientX - r.left) * (W / r.width);
  mouse.y = (e.clientY - r.top)  * (H / r.height);
  if (_dragIdx !== null) {
    _dragHoverIdx = hotbarSlotAt(mouse.x, mouse.y);
    canvas.style.cursor = 'grabbing';
  } else {
    const overSlot = hotbarSlotAt(mouse.x, mouse.y);
    canvas.style.cursor = overSlot !== null ? 'grab' : 'crosshair';
  }
});
canvas.addEventListener('mousedown', e => {
  if (e.button !== 0) return;
  const r = canvas.getBoundingClientRect();
  const wx = (e.clientX - r.left) * (W / r.width);
  const wy = (e.clientY - r.top)  * (H / r.height);
  if (G && G.placing && handlePlacementClick(wx, wy)) return;
  // Start drag if clicking on a hotbar slot
  const slot = hotbarSlotAt(wx, wy);
  if (slot !== null && G && G.player.weapons[slot]) {
    _dragIdx = slot;
    _dragHoverIdx = slot;
    return; // don't also set mouse.down / fire weapon
  }
  mouse.down = true;
  mouse.justClicked = true;
});
canvas.addEventListener('mouseup', e => {
  if (e.button !== 0) return;
  // Finish drag — swap weapons
  if (_dragIdx !== null && _dragHoverIdx !== null && _dragHoverIdx !== _dragIdx && G) {
    const w = G.player.weapons;
    [w[_dragIdx], w[_dragHoverIdx]] = [w[_dragHoverIdx], w[_dragIdx]];
    // Keep selected weapon index pointing at same weapon
    if (G.player.selWeapon === _dragIdx) G.player.selWeapon = _dragHoverIdx;
    else if (G.player.selWeapon === _dragHoverIdx) G.player.selWeapon = _dragIdx;
  }
  _dragIdx = null;
  _dragHoverIdx = null;
  mouse.down = false;
});

function switchWeapon(idx) {
  if (G && G.player.weapons[idx]) G.player.selWeapon = idx;
}

function toggleTurretMode() {
  if (!G || G.phase !== 'wave') return;
  const p = G.player;
  if (p.turretMode) {
    p.turretMode = false;
  } else {
    p.turretMode = true;
    p.turretX = p.x;
    p.turretY = p.y;
    p.turretWeapon = p.weapons[p.selWeapon];
  }
}

function onEscape() {
  if (document.getElementById('admin-overlay').style.display !== 'none') { closeAdmin(); return; }
  if (G.phase === 'gameover' || G.phase === 'victory') return;
  if (G.placing) { G.placing = null; return; }
  if (G.shopOpen) { closeShop(); return; }
  G.paused = !G.paused;
  G.gameSpeed = 1;
  G._speedAcc = 0;
}

// ============================================================
// SHOP
// ============================================================
let _shopTab = 'weapons';

function openShop() {
  G.shopOpen = true;
  document.getElementById('shop-panel').style.display = 'block';
  renderShop();
}

function closeShop() {
  G.shopOpen = false;
  document.getElementById('shop-panel').style.display = 'none';
}

function switchShopTab(tab, el) {
  _shopTab = tab;
  document.querySelectorAll('.shop-tab').forEach(t => t.classList.remove('active'));
  if (el) el.classList.add('active');
  renderShop();
}

function renderShop() {
  const p = G.player, coins = G.coins, diamonds = G.diamonds;
  const enc = G.enchants;
  const content = document.getElementById('shop-content');
  const title   = document.getElementById('shop-title');
  content.innerHTML = '';

  if (_shopTab === 'weapons') {
    title.textContent = `WEAPONS SHOP  🪙 ${coins}`;
    content.className = 'shop-grid';
    for (const [key, w] of Object.entries(WD)) {
      if (key === 'sword') continue;
      const owned = p.weapons.includes(key);
      const lv = p.upgrades[key] || 0;
      const cost = owned ? 60 + lv * 45 : w.cost;
      const affordable = coins >= cost;
      const div = mkShopItem(
        `${w.icon} ${w.name}`,
        owned ? `<span class="level-badge">Lv${lv+1}</span>` : '',
        w.desc,
        `DMG ${w.baseDmg + lv*8} | CD ${Math.max(8, w.cd - lv*4)}f`,
        `🪙 ${owned ? 'Upgrade: '+cost : cost}`,
        false,
        owned,
        affordable
      );
      if (affordable) div.onclick = () => buyWeapon(key);
      content.appendChild(div);
    }

    // Vault weapons section
    const vaultKeys = getVaultWeaponsForRun();
    if (vaultKeys.length > 0) {
      const hdr = document.createElement('div');
      hdr.style.cssText = 'grid-column:1/-1;color:#0af;font-size:11px;letter-spacing:2px;padding:10px 0 4px;border-top:1px solid #1a2030;margin-top:4px;';
      hdr.textContent = '◈ VAULT WEAPONS';
      content.appendChild(hdr);
      for (const key of vaultKeys) {
        const cw = CRATE_WD[key];
        if (!cw) continue;
        const owned = p.weapons.includes(key);
        const lv = p.upgrades[key] || 0;
        const cost = owned ? 80 + lv * 55 : 0;
        const affordable = owned ? coins >= cost : true;
        const div = mkShopItem(
          `${cw.icon} ${cw.name}`,
          owned ? `<span class="level-badge">Lv${lv+1}</span>` : '<span style="color:#50fa7b;font-size:10px;">VAULT</span>',
          cw.desc,
          `DMG ${cw.baseDmg + lv*8} | CD ${Math.max(8, cw.cd - lv*4)}f`,
          owned ? `🪙 Upgrade: ${cost}` : `FREE (from vault)`,
          false,
          owned,
          affordable
        );
        if (affordable) div.onclick = () => buyVaultWeapon(key);
        content.appendChild(div);
      }
    }

  } else if (_shopTab === 'upgrades') {
    title.textContent = `UPGRADES  🪙 ${coins}`;
    content.className = 'shop-grid';

    const upgList = [];
    // Sword upgrades
    const sw = p.upgrades.sword || 0;
    upgList.push({ name:'Sharper Blade', desc:`+8 sword dmg per level`, baseCost:40, costPerLv:30, action:(n)=>{ p.upgrades.sword=(p.upgrades.sword||0)+n; } });
    upgList.push({ name:'Swift Strikes',  desc:`-4 sword cooldown per level`, baseCost:50, costPerLv:35, action:(n)=>{ p.upgrades.sword=(p.upgrades.sword||0)+n; } });
    upgList.push({ name:'Long Reach',     desc:'+12 sword range per level', baseCost:45, costPerLv:28, action:(n)=>{ p.upgrades.sword=(p.upgrades.sword||0)+n; } });
    // Owned weapon upgrades
    p.weapons.filter(k=>k!=='sword').forEach(key=>{
      const lv = p.upgrades[key] || 0;
      const wd = WD[key] || CRATE_WD[key];
      if (!wd) return;
      upgList.push({ name:`${wd.icon} ${wd.name}`, desc:`+8 dmg, -4 cd per level (currently Lv${lv})`, baseCost:65, costPerLv:48, lv, action:(n)=>{ p.upgrades[key]=(p.upgrades[key]||0)+n; } });
    });

    upgList.forEach(u => {
      const lv = u.lv || sw;
      const cost1   = u.baseCost + lv * u.costPerLv;
      // For multi-buy, sum the costs across the next N levels
      let cost10 = 0; for (let i=0;i<10;i++)  cost10 += u.baseCost + (lv+i)*u.costPerLv;
      let cost100= 0; for (let i=0;i<100;i++) cost100 += u.baseCost + (lv+i)*u.costPerLv;

      const can1   = coins >= cost1;
      const can10  = coins >= cost10;
      const can100 = coins >= cost100;

      const div = document.createElement('div');
      div.className = 'shop-item' + (can1 ? '' : ' cant-afford');
      div.style.cssText = 'display:flex; flex-direction:column; gap:6px;';
      div.innerHTML = `
        <h4 style="margin:0">${u.name}</h4>
        <p style="color:#99a;font-size:11px">${u.desc}</p>
        <div style="display:flex;gap:6px;margin-top:4px;flex-wrap:wrap">
          <button class="upg-btn${can1?'':' off'}"   data-n="1"   data-cost="${cost1}"  >1x  🪙${cost1}</button>
          <button class="upg-btn${can10?'':' off'}"  data-n="10"  data-cost="${cost10}" >10x 🪙${cost10}</button>
          <button class="upg-btn${can100?'':' off'}" data-n="100" data-cost="${cost100}">100x 🪙${cost100}</button>
        </div>`;
      div.querySelectorAll('.upg-btn').forEach(btn => {
        if (!btn.classList.contains('off')) {
          btn.addEventListener('click', e => {
            e.stopPropagation();
            const n    = parseInt(btn.dataset.n);
            const cost = parseInt(btn.dataset.cost);
            if (G.coins < cost) return;
            G.coins -= cost;
            u.action(n);
            playSfx('itemUpgrade');
            renderShop();
          });
        }
      });
      content.appendChild(div);
    });

  } else if (_shopTab === 'consumables') {
    title.textContent = `ITEMS  🪙 ${coins}`;
    content.className = 'shop-grid';
    for (const [key, c] of Object.entries(CD)) {
      const count = p.consumables[key] || 0;
      const affordable = coins >= c.cost;
      const div = mkShopItem(
        `${c.icon} ${c.name}`,
        `<span class="level-badge">x${count}</span>`,
        c.desc, '',
        `🪙 ${c.cost}`, false, false, affordable
      );
      if (affordable) div.onclick = () => buyConsumable(key);
      content.appendChild(div);
    }

  } else if (_shopTab === 'potions') {
    title.textContent = `POTIONS  🪙 ${coins}`;
    content.className = 'shop-grid';
    const potionKeys = ['healPotion','healPotionL','regenPotion','dmgPotion',
                        'speedPotion','shieldPotion','berserkPotion','poisonFlask','boostElixir'];
    potionKeys.forEach(key => {
      const c = CD[key];
      const count = p.consumables[key] || 0;
      const affordable = coins >= c.cost;
      const div = mkShopItem(
        `${c.icon} ${c.name}`,
        `<span class="level-badge">x${count}</span>`,
        c.desc, '', `🪙 ${c.cost}`, false, false, affordable
      );
      if (affordable) div.onclick = () => buyConsumable(key);
      content.appendChild(div);
    });

  } else if (_shopTab === 'food') {
    const s = G.statue;
    title.textContent = `FOOD  🪙 ${coins}  |  Statue HP: ${s.hp}/${s.maxHp}`;
    content.className = 'shop-grid';
    for (const [key, f] of Object.entries(FOOD_DEFS)) {
      const affordable = coins >= f.cost;
      const hpText = f.heal + (f.maxHpBoost ? ` HP, +${f.maxHpBoost} Max` : ' HP');
      const div = mkShopItem(
        `${f.icon} ${f.name}`,
        ``,
        f.desc, '',
        `🪙 ${f.cost}`, false, false, affordable
      );
      if (affordable) div.onclick = () => buyFood(key);
      content.appendChild(div);
    }

  } else if (_shopTab === 'armor') {
    title.textContent = `ARMOR  🪙 ${coins}`;
    content.className = 'shop-grid';
    const equipped = p.armor;

    // Unequip option
    if (equipped !== 'none') {
      const un = document.createElement('div');
      un.className = 'shop-item owned';
      un.innerHTML = `<h4>Remove Armor</h4><p>Unequip current armor (${ARMOR_DEFS[equipped]?.name})</p><div class="cost">Free</div>`;
      un.onclick = () => { p.armor = 'none'; renderShop(); };
      content.appendChild(un);
    }

    for (const [key, a] of Object.entries(ARMOR_DEFS)) {
      const isEquipped = equipped === key;
      const affordable = coins >= a.cost;
      const div = mkShopItem(
        `${a.icon} ${a.name}`,
        isEquipped ? `<span class="level-badge" style="color:#f5c518">EQUIPPED</span>` : '',
        a.desc,
        `${Math.round(a.reduction*100)}% dmg reduction`,
        isEquipped ? 'Equipped' : `🪙 ${a.cost}`,
        false, isEquipped, affordable || isEquipped
      );
      if (!isEquipped && affordable) div.onclick = () => {
        G.coins -= a.cost;
        p.armor = key;
        renderShop();
      };
      content.appendChild(div);
    }

  } else if (_shopTab === 'defenses') {
    title.textContent = `DEFENSES  🪙 ${coins}`;
    content.className = 'shop-grid';

    // Section header — turrets
    const th = document.createElement('div');
    th.style.cssText = 'grid-column:1/-1; color:#f5c518; font-size:13px; font-weight:bold; padding:4px 0 2px; border-bottom:1px solid #333; margin-bottom:4px;';
    th.textContent = '⚙ TURRETS — buy then click on map to place';
    content.appendChild(th);

    for (const [key, td] of Object.entries(TURRET_DEFS)) {
      const affordable = coins >= td.cost;
      const placing = G.placing && G.placing.mode==='turret' && G.placing.key===key;
      const div = mkShopItem(
        `${td.icon} ${td.name}`, placing ? `<span class="level-badge" style="color:#f5c518">PLACING</span>` : '',
        td.desc,
        `DMG ${td.dmg} | Range ${td.range} | CD ${td.cd}f`,
        `🪙 ${td.cost}`, false, placing, affordable
      );
      if (placing) div.style.borderColor = '#f5c518';
      if (affordable || placing) div.onclick = () => startPlacing('turret', key);
      content.appendChild(div);
    }

    // Section header — walls
    const wh = document.createElement('div');
    wh.style.cssText = 'grid-column:1/-1; color:#f5c518; font-size:13px; font-weight:bold; padding:8px 0 2px; border-bottom:1px solid #333; margin-bottom:4px; margin-top:8px;';
    wh.textContent = '🧱 WALLS — click on map to place, enemies cannot pass (you can)';
    content.appendChild(wh);

    for (const [key, wd] of Object.entries(WALL_DEFS)) {
      const affordable = coins >= wd.cost;
      const placing = G.placing && G.placing.mode==='wall' && G.placing.key===key;
      const div = mkShopItem(
        `${wd.icon} ${wd.name}`, placing ? `<span class="level-badge" style="color:#f5c518">PLACING</span>` : '',
        wd.desc,
        `HP ${wd.hp}`,
        `🪙 ${wd.cost}`, false, placing, affordable
      );
      if (placing) div.style.borderColor = '#f5c518';
      if (affordable || placing) div.onclick = () => startPlacing('wall', key);
      content.appendChild(div);
    }

    // Cancel button
    if (G.placing) {
      const cancel = document.createElement('div');
      cancel.style.cssText = 'grid-column:1/-1; text-align:center; margin-top:8px;';
      const btn = document.createElement('button');
      btn.className = 'menu-btn red';
      btn.style.cssText = 'padding:8px 20px; font-size:13px; min-width:0;';
      btn.textContent = 'Cancel Placement';
      btn.onclick = () => { G.placing = null; renderShop(); };
      cancel.appendChild(btn);
      content.appendChild(cancel);
    }

    // Show placed counts
    const info = document.createElement('div');
    info.style.cssText = 'grid-column:1/-1; color:#555; font-size:11px; margin-top:8px;';
    info.textContent = `Placed: ${G.turrets.length} turret(s), ${G.walls.length} wall(s)`;
    content.appendChild(info);

  } else if (_shopTab === 'farms') {
    title.textContent = `🌾 FARMS  🪙 ${coins}`;
    content.className = 'shop-grid';

    const totalIncome = G.farms.reduce((s, f) => s + farmIncome(f), 0);
    const hdr = document.createElement('div');
    hdr.style.cssText = 'grid-column:1/-1; color:#aaa; font-size:12px; margin-bottom:6px;';
    hdr.textContent = `Farms earn coins at the end of each wave. Total per wave: 🪙 ${totalIncome}  •  ${G.farms.length} farm(s) placed`;
    content.appendChild(hdr);

    // Buy new farm
    const bh = document.createElement('div');
    bh.style.cssText = 'grid-column:1/-1; color:#f5c518; font-size:13px; font-weight:bold; padding:4px 0 2px; border-bottom:1px solid #333; margin-bottom:4px;';
    bh.textContent = '🌱 BUY — click to place on map';
    content.appendChild(bh);

    for (const [key, fd] of Object.entries(FARM_DEFS)) {
      const affordable = coins >= fd.cost;
      const placing = G.placing && G.placing.mode==='farm' && G.placing.key===key;
      const maxIncome = fd.income + fd.incomePerUpgrade * 3;
      const div = mkShopItem(
        `${fd.icon} ${fd.name}`, placing ? `<span class="level-badge" style="color:#f5c518">PLACING</span>` : '',
        fd.desc,
        `Base: ${fd.income}🪙/wave → Max Lv3: ${maxIncome}🪙/wave`,
        `🪙 ${fd.cost}`, false, placing, affordable
      );
      if (placing) div.style.borderColor = '#f5c518';
      if (affordable || placing) div.onclick = () => startPlacing('farm', key);
      content.appendChild(div);
    }

    // Upgrade placed farms
    if (G.farms.length > 0) {
      const uh = document.createElement('div');
      uh.style.cssText = 'grid-column:1/-1; color:#f5c518; font-size:13px; font-weight:bold; padding:8px 0 2px; border-bottom:1px solid #333; margin-bottom:4px; margin-top:8px;';
      uh.textContent = '⬆ UPGRADE PLACED FARMS';
      content.appendChild(uh);

      G.farms.forEach((f, idx) => {
        const fd = FARM_DEFS[f.key];
        const lvl = f.upgrades || 0;
        const maxed = lvl >= 3;
        const upCost = fd.upgradeCost * (lvl + 1);
        const curIncome = farmIncome(f);
        const affordable2 = !maxed && coins >= upCost;
        const div = mkShopItem(
          `${fd.icon} ${fd.name}`,
          `<span class="level-badge">Lv ${lvl}/3</span>`,
          `Earns ${curIncome}🪙/wave${maxed ? ' (MAX)' : ` → ${curIncome + fd.incomePerUpgrade}🪙 after upgrade`}`,
          `Placed farm #${idx + 1}`,
          maxed ? 'MAXED' : `🪙 ${upCost}`,
          false, false, affordable2
        );
        if (!maxed && affordable2) div.onclick = () => {
          G.coins -= upCost;
          f.upgrades = (f.upgrades || 0) + 1;
          playSfx('itemUpgrade');
          renderShop();
        };
        content.appendChild(div);
      });
    }

    if (G.placing && G.placing.mode === 'farm') {
      const cancel = document.createElement('div');
      cancel.style.cssText = 'grid-column:1/-1; text-align:center; margin-top:8px;';
      const btn = document.createElement('button');
      btn.className = 'menu-btn red';
      btn.style.cssText = 'padding:8px 20px; font-size:13px; min-width:0;';
      btn.textContent = 'Cancel Placement';
      btn.onclick = () => { G.placing = null; renderShop(); };
      cancel.appendChild(btn);
      content.appendChild(cancel);
    }

  } else if (_shopTab === 'enchants') {
    title.textContent = `ENCHANTMENTS  ◆ ${diamonds}`;
    content.className = 'shop-grid';
    const defs = [
      { key:'_damageMult', icon:'⚔',  name:'Power Boost',    desc:'+15% all damage',       baseCost:2, effect:()=>{ enc.damageMult+=0.15; } },
      { key:'_maxHp',      icon:'❤',  name:'Vitality',        desc:'+20 max HP',             baseCost:1, effect:()=>{ enc.maxHp+=20; G.player.maxHp+=20; G.player.hp=Math.min(G.player.hp+20,G.player.maxHp); } },
      { key:'_hpRegen',    icon:'🌿', name:'Regeneration',   desc:'+0.5 HP/s regen',        baseCost:2, effect:()=>{ enc.hpRegen+=0.5; } },
      { key:'_statueHp',   icon:'🗿', name:'Fortify Statue', desc:'+200 statue max HP',     baseCost:3, effect:()=>{ enc.statueHp+=200; G.statue.maxHp+=200; G.statue.hp=Math.min(G.statue.hp+200,G.statue.maxHp); } },
      { key:'_critChance', icon:'🎯', name:'Critical Eye',   desc:'+5% crit chance',        baseCost:2, effect:()=>{ enc.critChance+=0.05; } },
      { key:'_atkSpeed',   icon:'🌀', name:'Swift Hands',    desc:'+10% attack speed',      baseCost:2, effect:()=>{ enc.atkSpeed+=0.1; } },
      { key:'_moveSpeed',  icon:'👟', name:'Fleet Feet',     desc:'+0.5 movement speed',    baseCost:1, effect:()=>{ enc.moveSpeed+=0.5; } },
      { key:'_knockback',  icon:'💥', name:'Force Strike',   desc:'+20% knockback power',   baseCost:2, effect:()=>{ enc.knockback+=0.2; } },
    ];
    defs.forEach(d => {
      const lv = enc[d.key];
      const cost = d.baseCost + Math.floor(lv * 1.5);
      const affordable = diamonds >= cost;
      const div = mkShopItem(
        `${d.icon} ${d.name}`,
        `<span class="level-badge">Lv${lv}</span>`,
        d.desc, '',
        `◆ ${cost}`, true, false, affordable
      );
      if (affordable) div.onclick = () => { G.diamonds -= cost; d.effect(); enc[d.key]++; playSfx('itemUpgrade'); renderShop(); };
      content.appendChild(div);
    });
  }
}

function mkShopItem(titleText, badgeHTML, desc, stats, costText, isDiamond, isOwned, affordable) {
  const div = document.createElement('div');
  div.className = 'shop-item' + (isOwned ? ' owned' : '') + (!affordable ? ' cant-afford' : '');
  div.innerHTML = `
    <h4>${titleText} ${badgeHTML}</h4>
    <p>${desc}</p>
    ${stats ? `<p class="stats">${stats}</p>` : ''}
    <div class="cost${isDiamond?' diamond':''}">${costText}</div>`;
  return div;
}

function buyWeapon(key) {
  const p = G.player;
  const owned = p.weapons.includes(key);
  const lv = p.upgrades[key] || 0;
  const cost = owned ? 60 + lv * 45 : WD[key].cost;
  if (G.coins < cost) return;
  G.coins -= cost;
  if (!owned) { p.weapons.push(key); p.upgrades[key] = 1; }
  else { p.upgrades[key]++; playSfx('itemUpgrade'); }
  renderShop();
}

function buyVaultWeapon(key) {
  const p = G.player;
  const owned = p.weapons.includes(key);
  const lv = p.upgrades[key] || 0;
  if (!owned) {
    // equip for free — vault weapons are permanent, never consumed
    const vk = getVaultWeaponsForRun();
    if (!vk.includes(key)) return;
    p.weapons.push(key);
    p.upgrades[key] = 1;
  } else {
    // upgrade costs coins
    const cost = 80 + lv * 55;
    if (G.coins < cost) return;
    G.coins -= cost;
    p.upgrades[key]++;
  }
  renderShop();
}

function buyConsumable(key) {
  const cost = CD[key].cost;
  if (G.coins < cost) return;
  G.coins -= cost;
  G.player.consumables[key] = (G.player.consumables[key] || 0) + 1;
  renderShop();
}

function buyFood(key) {
  const f = FOOD_DEFS[key];
  if (G.coins < f.cost) return;
  G.coins -= f.cost;
  const s = G.statue;
  s.hp = Math.min(s.maxHp, s.hp + f.heal);
  if (f.maxHpBoost) {
    s.maxHp += f.maxHpBoost;
    s.hp = Math.min(s.hp, s.maxHp);
  }
  renderShop();
}

// ============================================================
// PLACEMENT MODE
// ============================================================
function startPlacing(mode, key) {
  // Toggle off if already placing same item
  if (G.placing && G.placing.mode === mode && G.placing.key === key) {
    G.placing = null;
  } else {
    G.placing = { mode, key };
    // Close shop so player can see the map and click to place
    G.shopOpen = false;
    document.getElementById('shop-panel').style.display = 'none';
  }
  if (G.placing) renderShop(); // update button states if shop stays open
}

function handlePlacementClick(wx, wy) {
  if (!G.placing) return false;
  const { mode, key } = G.placing;

  if (mode === 'turret') {
    const def = TURRET_DEFS[key];
    if (G.coins < def.cost) { G.placing = null; return true; }
    G.coins -= def.cost;
    G.turrets.push({
      key, x: wx, y: wy,
      ...def,
      atkCd: 0,
      upgrades: 0,
      id: Math.random().toString(36).slice(2),
    });
  } else if (mode === 'wall') {
    const def = WALL_DEFS[key];
    if (G.coins < def.cost) { G.placing = null; return true; }
    G.coins -= def.cost;
    // Snap to grid
    const sx = Math.round(wx / TILE) * TILE;
    const sy = Math.round(wy / TILE) * TILE;
    G.walls.push({
      key, x: sx, y: sy,
      hp: def.hp, maxHp: def.maxHp,
      w: TILE, h: TILE,
      color: def.color, borderColor: def.borderColor,
      icon: def.icon,
    });
  } else if (mode === 'farm') {
    const def = FARM_DEFS[key];
    if (G.coins < def.cost) { G.placing = null; return true; }
    G.coins -= def.cost;
    const sx = Math.round(wx / TILE) * TILE;
    const sy = Math.round(wy / TILE) * TILE;
    G.farms.push({
      key, x: sx, y: sy,
      upgrades: 0,
      id: Math.random().toString(36).slice(2),
    });
  }

  // Keep placing same type as long as player has coins
  const costCheck = mode === 'turret' ? TURRET_DEFS[key].cost
                  : mode === 'farm'   ? FARM_DEFS[key].cost
                  : WALL_DEFS[key].cost;
  if (G.coins < costCheck) G.placing = null;
  return true;
}

// ============================================================
// CONSUMABLE USE
// ============================================================
const CONSUMABLE_ORDER = ['healPotion','healPotionL','regenPotion','shieldPotion',
                          'dmgPotion','speedPotion','berserkPotion','boostElixir',
                          'smokeBomb','poisonFlask','grenade','mine','enderPearl'];

function useConsumableBySlot(idx) {
  const p = G.player;
  // Find the idx-th consumable the player actually owns (skip empty slots)
  let found = 0;
  for (const k of CONSUMABLE_ORDER) {
    if ((p.consumables[k] || 0) > 0) {
      if (found === idx) { p.consumables[k]--; applyConsumable(k); return; }
      found++;
    }
  }
}

function useConsumable() {
  const p = G.player;
  for (const k of CONSUMABLE_ORDER) {
    if ((p.consumables[k] || 0) > 0) {
      p.consumables[k]--;
      applyConsumable(k);
      return;
    }
  }
}

function applyConsumable(key) {
  const p = G.player;
  const def = CD[key];

  // Handle all potions via the potion field
  if (def && def.potion) {
    switch (def.potion) {
      case 'heal':
        p.hp = Math.min(p.maxHp, p.hp + def.healAmt);
        spawnBurst(p.x, p.y, '#f55', 14);
        floatText(p.x, p.y - 30, `+${def.healAmt} HP`, '#f88');
        break;
      case 'healFull':
        p.hp = p.maxHp;
        spawnBurst(p.x, p.y, '#f88', 20);
        floatText(p.x, p.y - 30, 'FULL HEAL', '#f88');
        break;
      case 'regen':
        p.regenBuff = def.regenDur;
        p.regenAmt = def.regenAmt;
        spawnBurst(p.x, p.y, '#4c4', 16);
        floatText(p.x, p.y - 30, 'REGEN', '#4d4');
        break;
      case 'damage':
        p.dmgBuff = def.dur;
        p.dmgBuffMult = def.dmgMult;
        spawnBurst(p.x, p.y, '#f00', 16);
        floatText(p.x, p.y - 30, 'DAMAGE UP!', '#f44');
        break;
      case 'speed':
        p.speedBuff = def.dur;
        p.speedBuffAmt = def.speedAmt;
        spawnBurst(p.x, p.y, '#0cf', 16);
        floatText(p.x, p.y - 30, 'SPEED UP!', '#0cf');
        break;
      case 'shield':
        p.shield = (p.shield || 0) + def.shieldAmt;
        spawnBurst(p.x, p.y, '#88f', 18);
        floatText(p.x, p.y - 30, `SHIELD +${def.shieldAmt}`, '#aaf');
        break;
      case 'berserk':
        p.berserk = def.dur;
        spawnBurst(p.x, p.y, '#f50', 22);
        floatText(p.x, p.y - 30, 'BERSERK!', '#f80');
        break;
      case 'poisonThrow':
        fireProjectileAt(p.x, p.y, mouse.x, mouse.y, {
          type:'poisonFlask', speed:6, color:'#4a0', size:9,
          dmg: def.dmg, aoeR: def.aoeR, dotDur: def.dur,
          timer: 80, owner:'player', hitIds: new Set(),
        });
        break;
      case 'boost':
        p.boosted = 600;
        spawnBurst(p.x, p.y, '#f5c518', 18);
        floatText(p.x, p.y - 30, 'BOOST!', '#f5c518');
        break;
    }
    return;
  }

  // Non-potion consumables
  switch (key) {
    case 'smokeBomb':
      p.stealthed = 180;
      p.invincible = 180;
      spawnBurst(p.x, p.y, '#bbb', 25);
      break;
    case 'grenade':
      fireProjectileAt(p.x, p.y, mouse.x, mouse.y, {
        type:'grenade', speed:7.5, color:'#8b6', size:8,
        dmg: CD.grenade.dmg * G.enchants.damageMult, aoeR: CD.grenade.aoeR,
        timer: 95, owner:'player', hitIds: new Set(),
      });
      break;
    case 'mine':
      G.mines.push({ x:p.x, y:p.y, dmg: CD.mine.dmg * G.enchants.damageMult, aoeR:CD.mine.aoeR, armed:65 });
      break;
    case 'enderPearl':
      G.player.x = clamp(mouse.x, 20, W-20);
      G.player.y = clamp(mouse.y, 20, H-20);
      spawnBurst(p.x, p.y, '#96e', 22);
      break;
  }
}

// ============================================================
// ATTACK
// ============================================================
function weaponStats(key) {
  const base = WD[key] || CRATE_WD[key];
  const lv = G.player.upgrades[key] || 0;
  const enc = G.enchants;
  const p = G.player;
  const potionMult = (p.boosted > 0 ? 1.5 : 1)
                   * (p.dmgBuff > 0 ? 1 + p.dmgBuffMult : 1)
                   * (p.berserk > 0 ? 2.0 : 1);
  return {
    ...base,
    dmg: (base.baseDmg + lv * 8) * enc.damageMult * potionMult,
    cd:  Math.max(8, Math.floor((base.cd - lv * 4) / enc.atkSpeed)),
    range: base.type==='melee'||base.type==='spin'
      ? Math.min(base.range + lv * 12, 300)
      : base.range + lv * 22,
    bounces: base.bounces != null ? base.bounces + lv * 2 : undefined,
  };
}

function doAttack() {
  const p = G.player;
  if (p.atkCd > 0) return;
  const key = p.turretMode ? p.turretWeapon : p.weapons[p.selWeapon];
  const ws = weaponStats(key);
  const dx = mouse.x - p.x, dy = mouse.y - p.y;
  const dist = Math.hypot(dx, dy) || 1;
  const nx = dx/dist, ny = dy/dist;
  p.atkCd = ws.cd;
  p.aimAngle = Math.atan2(dy, dx);

  const crit = Math.random() < G.enchants.critChance;
  const dmg = ws.dmg * (crit ? 2 : 1);
  if (crit) spawnBurst(p.x + nx*30, p.y + ny*30, '#ff8', 5);

  switch (ws.type) {
    case 'melee': {
      const hit = doMelee(p.x, p.y, nx, ny, ws.range, dmg, false);
      if (key === 'sword') playSfx(hit ? 'swordHit' : 'swordSwing');
      break;
    }
    case 'spin':  doMelee(p.x, p.y, nx, ny, ws.range, dmg, true);  break;
    case 'ranged':
    case 'aoe':
    case 'dot':
    case 'freeze':
    case 'chain':
    case 'bounce':
      fireProjectileAt(p.x, p.y, mouse.x, mouse.y, {
        type: key, speed: ws.speed || 7, color: ws.color,
        size: key==='chakram'?10:7,
        dmg, timer: Math.ceil(ws.range / (ws.speed||7)),
        owner:'player',
        bounces: ws.bounces || 0,
        targetId: null,
        chains:  ws.chains  || 0,
        chainR:  ws.chainR  || 0,
        aoeR:    ws.aoeR    || 0,
        dotDur:  ws.dotDur  || 0,
        hitIds: new Set(),
      });
      break;
  }
}

function doMelee(ox, oy, nx, ny, range, dmg, isAoe) {
  let hit = false;
  for (const e of G.enemies) {
    const dx = e.x - ox, dy = e.y - oy;
    const d = Math.hypot(dx, dy);
    if (d > range) continue;
    if (!isAoe) {
      const dot = (dx/d)*nx + (dy/d)*ny;
      if (dot < 0.25) continue;
    }
    applyHit(e, dmg, dx/d, dy/d);
    hit = true;
  }
  spawnBurst(ox + nx*38, oy + ny*38, hit ? '#f84' : '#666', hit ? 8 : 3);
  return hit;
}

function fireProjectileAt(sx, sy, tx, ty, opts) {
  let dx = tx - sx, dy = ty - sy;
  const d = Math.hypot(dx, dy);
  // If target is basically on top of source (mouse not moved yet), use player aim angle
  if (d < 10) {
    dx = Math.cos(G.player.aimAngle);
    dy = Math.sin(G.player.aimAngle);
  } else {
    dx /= d; dy /= d;
  }
  const spd = opts.speed || 7;
  G.projectiles.push({
    ...opts,
    x: sx, y: sy,
    vx: dx * spd,
    vy: dy * spd,
  });
}

// ============================================================
// DAMAGE & DEATH
// ============================================================
function applyHit(e, dmg, nx, ny) {
  e.hp -= dmg;
  spawnBurst(e.x, e.y, '#f33', 4);
  const kbPow = 6 * G.enchants.knockback;
  e.kb.x = nx * kbPow;
  e.kb.y = ny * kbPow;
  if (e.hp <= 0) killEnemy(e);
}

function killEnemy(e) {
  const idx = G.enemies.indexOf(e);
  if (idx < 0) return;
  G.enemies.splice(idx, 1);
  G.enemiesLeft = Math.max(0, G.enemiesLeft - 1);
  G.coins += e.coins;
  G.score += e.score;
  if (Math.random() < 0.03) {
    G.diamonds++;
    spawnBurst(e.x, e.y, '#99f', 16);
    floatText(e.x, e.y - 20, '◆ +1', '#99f');
  }
  floatText(e.x, e.y - 14, `+${e.coins}🪙`, '#f5c518');
  spawnBurst(e.x, e.y, e.color, 14);
  checkWaveEnd();
}

function checkWaveEnd() {
  if (G.enemiesLeft <= 0 && G.spawnQueue.length === 0 && G.phase === 'wave') {
    waveComplete();
  }
}

function damagePlayer(dmg) {
  const p = G.player;
  if (p.invincible > 0 || p.stealthed > 0) return;
  // Armor damage reduction
  const armorDef = ARMOR_DEFS[p.armor];
  if (armorDef) dmg = dmg * (1 - armorDef.reduction);
  // Berserk halves defense
  if (p.berserk > 0) dmg *= 2;
  // Shield absorbs first
  if (p.shield > 0) {
    const absorbed = Math.min(p.shield, dmg);
    p.shield -= absorbed;
    dmg -= absorbed;
    spawnBurst(p.x, p.y, '#88f', 4);
    if (dmg <= 0) { p.invincible = 30; return; }
  }
  p.hp = Math.max(0, p.hp - dmg);
  p.invincible = 30;
  spawnBurst(p.x, p.y, '#f00', 7);
  if (p.hp <= 0) {
    if (G.revives > 0) {
      G.revives--;
      p.hp = Math.floor(p.maxHp * 0.5);
      p.invincible = 180;
      showBanner('REVIVED!');
    } else {
      triggerGameOver();
    }
  }
}

function damageStatue(dmg) {
  G.statue.hp = Math.max(0, G.statue.hp - dmg);
  spawnBurst(G.statue.x, G.statue.y, '#f00', 10);
  if (G.statue.hp <= 0) triggerGameOver();
}

// ============================================================
// FLOATING TEXT
// ============================================================
function floatText(x, y, text, color) {
  G.particles.push({ float:true, x, y, vy:-1.2, life:60, maxLife:60, text, color, size:12 });
}

// ============================================================
// PARTICLES
// ============================================================
function spawnBurst(x, y, color, count) {
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2;
    const s = Math.random() * 4 + 0.5;
    G.particles.push({
      float:false, x, y,
      vx: Math.cos(a)*s, vy: Math.sin(a)*s - 1,
      life: 28 + Math.random()*28,
      maxLife: 56,
      color, size: 2 + Math.random()*3,
    });
  }
}

function updateParticles() {
  for (let i = G.particles.length-1; i >= 0; i--) {
    const p = G.particles[i];
    p.life--;
    if (p.float) { p.y += p.vy; }
    else { p.x += p.vx; p.y += p.vy; p.vx *= 0.9; p.vy += 0.12; }
    if (p.life <= 0) G.particles.splice(i, 1);
  }
}

function drawParticles() {
  for (const p of G.particles) {
    ctx.save();
    ctx.globalAlpha = p.life / p.maxLife;
    if (p.float) {
      ctx.fillStyle = p.color;
      ctx.font = `bold ${p.size}px Courier New`;
      ctx.textAlign = 'center';
      ctx.fillText(p.text, p.x, p.y);
    } else {
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI*2);
      ctx.fill();
    }
    ctx.restore();
  }
}

// ============================================================
// ENEMY AI
// ============================================================
function updateEnemies() {
  const statue = G.statue, player = G.player;

  for (let i = G.enemies.length - 1; i >= 0; i--) {
    const e = G.enemies[i];
    if (!e) continue;

    // Frozen / stunned — skip movement
    if (e.frozen > 0) { e.frozen--; if (e.atkCd > 0) e.atkCd--; continue; }
    if (e.stunned > 0) { e.stunned--; continue; }

    // Knockback decay
    if (Math.abs(e.kb.x) > 0.05 || Math.abs(e.kb.y) > 0.05) {
      e.x += e.kb.x; e.y += e.kb.y;
      e.kb.x *= 0.72; e.kb.y *= 0.72;
    }

    // Burn DoT
    if (e.burning > 0) {
      e.burning--;
      e.burnTick++;
      if (e.burnTick % 30 === 0 && e.hp > 0) {
        e.hp -= 9;
        spawnBurst(e.x, e.y, '#f84', 2);
        if (e.hp <= 0) { killEnemy(e); continue; }
      }
    }

    // Vector to statue
    const dsx = statue.x - e.x, dsy = statue.y - e.y;
    const distS = Math.hypot(dsx, dsy);
    const arrivalR = e.size + 42;

    if (distS > arrivalR) {
      // Move toward statue
      e.x += (dsx/distS) * e.speed;
      e.y += (dsy/distS) * e.speed;

    } else {
      // Attack statue
      if (e.atkCd <= 0) {
        damageStatue(e.statueDmg);
        e.atkCd = 110;
      }
    }

    // Separation
    for (const other of G.enemies) {
      if (other === e) continue;
      const sdx = e.x - other.x, sdy = e.y - other.y;
      const sd = Math.hypot(sdx, sdy);
      const minD = e.size + other.size;
      if (sd < minD && sd > 0.01) {
        const push = (minD - sd) * 0.4 / sd;
        e.x += sdx * push; e.y += sdy * push;
      }
    }

    // Melee player contact
    const dpx = player.x - e.x, dpy = player.y - e.y;
    if (Math.hypot(dpx, dpy) < e.size + player.w/2 && e.atkCd <= 0) {
      damagePlayer(e.dmg);
      e.atkCd = 65;
      if (e.lifeSteal) e.hp = Math.min(e.maxHp, e.hp + e.dmg * e.lifeSteal);
    }

    // Clamp
    e.x = clamp(e.x, e.size, W - e.size);
    e.y = clamp(e.y, e.size, H - e.size);
    if (e.atkCd > 0) e.atkCd--;
  }
}

function spawnEnemyProjectile(e, nx, ny) {
  G.projectiles.push({
    type: 'enemy_proj', owner: 'enemy',
    x: e.x, y: e.y,
    vx: nx * (e.projSpeed || 4.5),
    vy: ny * (e.projSpeed || 4.5),
    dmg: e.dmg,
    timer: 130,
    color: e.type === 'lich' ? '#c9f' : e.type === 'darkmage' ? '#88f' : '#fb0',
    size: e.aoeProj ? 10 : 6,
    aoeProj: e.aoeProj || false,
    aoeR: 65,
    hitIds: new Set(),
  });
}

// ============================================================
// PROJECTILES
// ============================================================
function updateProjectiles() {
  for (let i = G.projectiles.length - 1; i >= 0; i--) {
    const proj = G.projectiles[i];

    // Chakram homing: steer toward locked target each frame
    if (proj.type === 'chakram' && proj.targetId != null) {
      const tgt = G.enemies.find(e => e.id === proj.targetId);
      if (!tgt) {
        proj.targetId = null;
      } else {
        const tdx = tgt.x - proj.x, tdy = tgt.y - proj.y;
        const td = Math.hypot(tdx, tdy) || 1;
        const spd = proj.speed || 9;
        proj.vx = (tdx / td) * spd;
        proj.vy = (tdy / td) * spd;
        // Close enough — apply hit directly without waiting for overlap check
        if (td < tgt.size + proj.size + spd) {
          proj.targetId = null;
          if (!proj.hitIds.has(tgt.id)) {
            proj.hitIds.add(tgt.id);
            applyHit(tgt, proj.dmg, tdx / td, tdy / td);
            proj.dmg *= 0.95;
            proj.bounces--;
            if (proj.bounces <= 0) {
              G.projectiles.splice(i, 1);
              continue;
            }
            bounceChakram(proj, tgt);
          }
        }
      }
    }

    proj.x += proj.vx;
    proj.y += proj.vy;
    proj.timer--;

    const oob = proj.x < -20 || proj.x > W+20 || proj.y < -20 || proj.y > H+20;
    if (proj.timer <= 0 || oob) {
      if (proj.type === 'grenade') explodeAoe(proj.x, proj.y, proj.aoeR, proj.dmg);
      G.projectiles.splice(i, 1);
      continue;
    }

    if (proj.owner === 'turret') {
      if (processTurretProjectile(proj, i)) continue;
      continue;
    }

    if (proj.owner === 'player') {
      let consumed = false;
      for (let j = G.enemies.length - 1; j >= 0; j--) {
        const e = G.enemies[j];
        if (proj.hitIds && proj.hitIds.has(e.id)) continue;
        const dx = e.x - proj.x, dy = e.y - proj.y;
        if (Math.hypot(dx, dy) > e.size + proj.size) continue;

        // Hit!
        if (proj.hitIds) proj.hitIds.add(e.id);
        const nd = Math.hypot(dx, dy) || 1;

        switch (proj.type) {
          case 'fireball':
            explodeAoe(proj.x, proj.y, proj.aoeR || 55, proj.dmg);
            consumed = true; break;
          case 'molotov':
            createFirePatch(proj.x, proj.y, proj.aoeR || 48, proj.dotDur || 180);
            consumed = true; break;
          case 'poisonFlask':
            createPoisonPatch(proj.x, proj.y, proj.aoeR || 80, proj.dotDur || 300, proj.dmg || 4);
            consumed = true; break;
          case 'icestaff':
            applyHit(e, proj.dmg, dx/nd, dy/nd);
            e.frozen = 155;
            spawnBurst(e.x, e.y, '#8cf', 12);
            consumed = true; break;
          case 'lightning':
            chainLightning(e, proj.dmg, proj.chains || 3, proj.chainR || 130, new Set([e.id]));
            consumed = true; break;
          case 'chakram':
            applyHit(e, proj.dmg, dx/nd, dy/nd);
            proj.dmg *= 0.95;
            proj.bounces--;
            if (proj.bounces <= 0) { consumed = true; break; }
            bounceChakram(proj, e);
            break;
          default:
            applyHit(e, proj.dmg, dx/nd, dy/nd);
            consumed = true; break;
        }
        if (consumed) { G.projectiles.splice(i, 1); break; }
        break; // non-bounce weapons hit once
      }
    } else {
      // Enemy projectile
      const p = G.player;
      if (p.invincible <= 0 && p.stealthed <= 0) {
        const dx = p.x - proj.x, dy = p.y - proj.y;
        if (Math.hypot(dx, dy) < p.w/2 + proj.size) {
          if (proj.aoeProj) {
            explodeAoeOnPlayer(proj.x, proj.y, proj.aoeR, proj.dmg);
          } else {
            damagePlayer(proj.dmg);
          }
          G.projectiles.splice(i, 1);
        }
      }
    }
  }

  // Mines
  for (let i = G.mines.length - 1; i >= 0; i--) {
    const m = G.mines[i];
    if (m.armed > 0) { m.armed--; continue; }
    for (const e of G.enemies) {
      if (Math.hypot(e.x - m.x, e.y - m.y) < m.aoeR) {
        explodeAoe(m.x, m.y, m.aoeR, m.dmg);
        G.mines.splice(i, 1);
        break;
      }
    }
  }
}

function bounceChakram(proj, fromEnemy) {

  let best = null, bestD = Infinity;
  for (const e of G.enemies) {
    if (proj.hitIds.has(e.id)) continue;
    const d = Math.hypot(e.x - fromEnemy.x, e.y - fromEnemy.y);
    if (d < bestD) { best = e; bestD = d; }
  }
  if (!best) { proj.bounces = 0; proj.targetId = null; return; }

  // Lock onto target — homing block will steer each frame for guaranteed hit
  proj.targetId = best.id;
  const spd = proj.speed || 9;
  const dx = best.x - proj.x, dy = best.y - proj.y, d = Math.hypot(dx, dy) || 1;
  proj.vx = (dx / d) * spd;
  proj.vy = (dy / d) * spd;
}

function explodeAoe(x, y, r, dmg) {
  spawnBurst(x, y, '#f84', 22);
  spawnBurst(x, y, '#ff4', 10);
  for (const e of G.enemies) {
    const dx = e.x - x, dy = e.y - y, d = Math.hypot(dx, dy);
    if (d < r) {
      const f = 1 - d/r;
      applyHit(e, dmg * f, dx/d || 0, dy/d || 0);
    }
  }
}

function explodeAoeOnPlayer(x, y, r, dmg) {
  spawnBurst(x, y, '#88f', 14);
  const p = G.player;
  if (Math.hypot(p.x-x, p.y-y) < r) damagePlayer(dmg * 0.5);
}

function createFirePatch(x, y, r, dur) {
  G.areaEffects.push({ type:'fire', x, y, r, dur, maxDur:dur, tick:0 });
  spawnBurst(x, y, '#f84', 16);
}

function createPoisonPatch(x, y, r, dur, dmg) {
  G.areaEffects.push({ type:'poison', x, y, r, dur, maxDur:dur, tick:0, dmg });
  spawnBurst(x, y, '#4a0', 18);
}

function chainLightning(target, dmg, chains, range, hitSet) {
  if (!G.enemies.includes(target)) return;
  applyHit(target, dmg, 0, 0);
  spawnBurst(target.x, target.y, '#ff8', 8);
  if (chains <= 0) return;
  let best = null, bestD = range;
  for (const e of G.enemies) {
    if (hitSet.has(e.id)) continue;
    const d = Math.hypot(e.x-target.x, e.y-target.y);
    if (d < bestD) { best = e; bestD = d; }
  }
  if (best) { hitSet.add(best.id); chainLightning(best, dmg*0.7, chains-1, range, hitSet); }
}

function updateAreaEffects() {
  for (let i = G.areaEffects.length-1; i >= 0; i--) {
    const ef = G.areaEffects[i];
    ef.dur--;
    if (ef.dur <= 0) { G.areaEffects.splice(i, 1); continue; }
    ef.tick++;
    if (ef.type === 'fire' && ef.tick % 28 === 0) {
      for (const e of G.enemies) {
        if (Math.hypot(e.x-ef.x, e.y-ef.y) < ef.r) e.burning = Math.max(e.burning, 65);
      }
    }
    if (ef.type === 'fire' && Math.random() < 0.25) {
      spawnBurst(
        ef.x + (Math.random()-.5)*ef.r,
        ef.y + (Math.random()-.5)*ef.r,
        Math.random()<.5 ? '#f84' : '#ff4', 1
      );
    }
    if (ef.type === 'poison') {
      if (ef.tick % 40 === 0) {
        for (const e of G.enemies) {
          if (Math.hypot(e.x-ef.x, e.y-ef.y) < ef.r) {
            e.hp -= ef.dmg;
            if (e.hp <= 0) killEnemy(e);
          }
        }
      }
      if (Math.random() < 0.2) {
        spawnBurst(
          ef.x + (Math.random()-.5)*ef.r,
          ef.y + (Math.random()-.5)*ef.r,
          '#3a0', 1
        );
      }
    }
  }
}

// ============================================================
// TURRETS
// ============================================================
function updateTurrets() {
  for (const t of G.turrets) {
    if (t.atkCd > 0) { t.atkCd--; continue; }
    // Find nearest enemy in range
    let target = null, bestDist = t.range;
    for (const e of G.enemies) {
      const d = Math.hypot(e.x - t.x, e.y - t.y);
      if (d < bestDist) { target = e; bestDist = d; }
    }
    if (!target) continue;
    t.atkCd = t.cd;
    const dx = target.x - t.x, dy = target.y - t.y;
    const d = Math.hypot(dx, dy) || 1;

    if (t.isLaser) {
      // Instant hit along ray — hit up to 3 enemies on the line
      let hits = 0;
      const nx = dx/d, ny = dy/d;
      for (const e of G.enemies) {
        if (hits >= 3) break;
        // Project enemy onto ray
        const ex = e.x - t.x, ey = e.y - t.y;
        const proj = ex*nx + ey*ny;
        if (proj < 0 || proj > t.range) continue;
        const perp = Math.abs(ex*ny - ey*nx);
        if (perp < e.size + 4) {
          applyHit(e, t.dmg, nx, ny);
          hits++;
        }
      }
      // Draw a laser flash particle line
      for (let i = 0; i < 4; i++) {
        const f = i / 4;
        spawnBurst(t.x + nx*t.range*f, t.y + ny*t.range*f, '#f44', 1);
      }
    } else if (t.isFreeze) {
      G.projectiles.push({
        type:'freeze_turret', owner:'turret',
        x:t.x, y:t.y,
        vx:(dx/d)*t.projSpeed, vy:(dy/d)*t.projSpeed,
        dmg:t.dmg, timer:Math.ceil(t.range/t.projSpeed),
        color:'#8cf', size:7, hitIds: new Set(),
        isFreeze:true,
      });
    } else if (t.isRocket) {
      G.projectiles.push({
        type:'rocket_turret', owner:'turret',
        x:t.x, y:t.y,
        vx:(dx/d)*t.projSpeed, vy:(dy/d)*t.projSpeed,
        dmg:t.dmg, timer:Math.ceil(t.range/t.projSpeed),
        color:'#f84', size:9, hitIds: new Set(),
        aoeR: t.aoeR || 65,
      });
    } else {
      G.projectiles.push({
        type:'turret_proj', owner:'turret',
        x:t.x, y:t.y,
        vx:(dx/d)*t.projSpeed, vy:(dy/d)*t.projSpeed,
        dmg:t.dmg, timer:Math.ceil(t.range/t.projSpeed),
        color:t.color, size:5, hitIds: new Set(),
      });
    }
  }
}

function updateFarms() {
  // Income is paid per wave in waveComplete(), nothing to tick here
}

function collectFarmIncome() {
  let total = 0;
  for (const f of G.farms) {
    const earned = farmIncome(f);
    total += earned;
    spawnBurst(f.x, f.y, '#f5c518', 4);
  }
  if (total > 0) G.coins += total;
}

// Handle turret & freeze projectile hits (called inside updateProjectiles)
function processTurretProjectile(proj, i) {
  for (let j = G.enemies.length - 1; j >= 0; j--) {
    const e = G.enemies[j];
    if (proj.hitIds && proj.hitIds.has(e.id)) continue;
    const dx = e.x - proj.x, dy = e.y - proj.y;
    if (Math.hypot(dx, dy) > e.size + proj.size) continue;
    const nd = Math.hypot(dx, dy) || 1;
    if (proj.isFreeze) {
      applyHit(e, proj.dmg, dx/nd, dy/nd);
      e.frozen = Math.max(e.frozen, 100);
      spawnBurst(e.x, e.y, '#8cf', 6);
    } else if (proj.type === 'rocket_turret') {
      explodeAoe(proj.x, proj.y, proj.aoeR, proj.dmg);
    } else {
      applyHit(e, proj.dmg, dx/nd, dy/nd);
    }
    G.projectiles.splice(i, 1);
    return true;
  }
  return false;
}

// ============================================================
// WALL COLLISION FOR ENEMIES
// ============================================================
function resolveWallCollisions() {
  for (const e of G.enemies) {
    for (const w of G.walls) {
      if (w.hp <= 0) continue;
      const hw = w.w/2, hh = w.h/2;
      const ox = e.x - w.x, oy = e.y - w.y;
      const overlapX = (e.size + hw) - Math.abs(ox);
      const overlapY = (e.size + hh) - Math.abs(oy);
      if (overlapX > 0 && overlapY > 0) {
        // Push enemy out along smallest axis
        if (overlapX < overlapY) {
          e.x += overlapX * Math.sign(ox);
        } else {
          e.y += overlapY * Math.sign(oy);
        }
        // Wall takes ramming damage
        if (e.atkCd <= 0) {
          let ramDmg = e.statueDmg * 0.3;
          // Crystal wall reflects damage back
          if (w.reflect) {
            applyHit(e, ramDmg * w.reflect, ox/Math.abs(ox)||0, oy/Math.abs(oy)||0);
          }
          w.hp -= ramDmg;
          if (w.hp <= 0) spawnBurst(w.x, w.y, w.borderColor, 20);
        }
        // Thorn wall damages on contact
        if (w.thornDmg && e.atkCd <= 0) {
          applyHit(e, w.thornDmg, ox/Math.abs(ox)||1, oy/Math.abs(oy)||0);
        }
      }
      // Lava wall burns nearby enemies
      if (w.lavaDmg) {
        const dist = Math.hypot(e.x - w.x, e.y - w.y);
        if (dist < e.size + hw + 8) {
          e.burning = Math.max(e.burning, 40);
        }
      }
    }
  }
}

// ============================================================
// PLAYER UPDATE
// ============================================================
function updatePlayer() {
  const p = G.player, enc = G.enchants;

  // Tick potion buffs
  if (p.regenBuff > 0) {
    p.regenBuff--;
    p.hpRegenAccum += p.regenAmt / 60;
  }
  if (p.dmgBuff > 0)   p.dmgBuff--;
  if (p.speedBuff > 0) p.speedBuff--;
  if (p.berserk > 0)   p.berserk--;
  if (p.boosted > 0)   p.boosted--;

  const speedMult = (p.boosted > 0 ? 1.5 : 1) * (p.berserk > 0 ? 1.5 : 1) * (p.speedBuff > 0 ? 1 + p.speedBuffAmt/p.speed : 1);
  const spd = (p.speed + enc.moveSpeed) * speedMult;

  // Turret mode or soft pause: locked position, can't move
  if (!p.turretMode && !G.paused) {
    let mx = 0, my = 0;
    if (keys['KeyW']||keys['ArrowUp'])    my--;
    if (keys['KeyS']||keys['ArrowDown'])  my++;
    if (keys['KeyA']||keys['ArrowLeft'])  mx--;
    if (keys['KeyD']||keys['ArrowRight']) mx++;
    if (mx && my) { mx *= 0.7071; my *= 0.7071; }

    p.x = clamp(p.x + mx*spd, p.w/2, W - p.w/2);
    p.y = clamp(p.y + my*spd, p.h/2, H - p.h/2);
  }
  p.aimAngle = Math.atan2(mouse.y - p.y, mouse.x - p.x);

  if (p.atkCd > 0) p.atkCd--;
  if (p.invincible > 0) p.invincible--;
  if (p.stealthed > 0) p.stealthed--;

  // HP regen
  if (enc.hpRegen > 0) {
    p.hpRegenAccum += enc.hpRegen / 60;
    if (p.hpRegenAccum >= 1) {
      p.hp = Math.min(p.maxHp, p.hp + Math.floor(p.hpRegenAccum));
      p.hpRegenAccum %= 1;
    }
  }

  // Attack — blocked while paused, or auto if in turret mode, or with space key
  if (!G.paused) {
    if (p.turretMode) {
      // Turret: auto-attack nearest enemy
      if (G.enemies.length > 0) {
        let nearest = null, minDist = Infinity;
        for (const e of G.enemies) {
          const d = Math.hypot(e.x - p.x, e.y - p.y);
          if (d < minDist) { minDist = d; nearest = e; }
        }
        if (nearest) {
          mouse.x = nearest.x;
          mouse.y = nearest.y;
          doAttack();
        }
      }
    } else if (mouse.down || mouse.spacePressed) {
      doAttack();
    }
  }
  mouse.justClicked = false;
}

// ============================================================
// SPAWN
// ============================================================
function spawnEnemy(type) {
  const portal = G.portals[Math.floor(Math.random() * G.portals.length)];
  const e = scaleEnemy(type, G.level);
  e.x = portal.x + (Math.random()-.5)*30;
  e.y = portal.y + (Math.random()-.5)*30;
  e.x = clamp(e.x, e.size, W-e.size);
  e.y = clamp(e.y, e.size, H-e.size);
  G.enemies.push(e);
}

function updateSpawning() {
  if (G.spawnQueue.length === 0) return;
  G.spawnTimer++;
  const interval = Math.max(12, 70 - G.level * 0.8);
  if (G.spawnTimer >= interval) {
    G.spawnTimer = 0;
    spawnEnemy(G.spawnQueue.shift());
  }
}

// ============================================================
// DRAW
// ============================================================
function drawMap() {
  // Brighter background
  ctx.fillStyle = '#1e2130';
  ctx.fillRect(0, 0, W, H);

  // Visible grid
  ctx.strokeStyle = '#2e3248';
  ctx.lineWidth = 1;
  for (let x = 0; x <= W; x += TILE) { ctx.beginPath(); ctx.moveTo(x,0); ctx.lineTo(x,H); ctx.stroke(); }
  for (let y = 0; y <= H; y += TILE) { ctx.beginPath(); ctx.moveTo(0,y); ctx.lineTo(W,y); ctx.stroke(); }

  // Path tiles (slightly lighter strip from each portal to center)
  ctx.fillStyle = '#262a40';
  for (const port of G.portals) {
    const steps = 30;
    for (let s = 0; s <= steps; s++) {
      const t = s/steps;
      const px = port.x + (CX-port.x)*t;
      const py = port.y + (CY-port.y)*t;
      ctx.fillRect(px - TILE*0.5, py - TILE*0.5, TILE, TILE);
    }
  }

  // Area effects (fire / poison patches)
  for (const ef of G.areaEffects) {
    const alpha = ef.dur / ef.maxDur;
    ctx.save();
    const grad = ctx.createRadialGradient(ef.x, ef.y, 0, ef.x, ef.y, ef.r);
    if (ef.type === 'poison') {
      grad.addColorStop(0, `rgba(60,180,20,${alpha*0.7})`);
      grad.addColorStop(1, 'rgba(20,80,0,0)');
    } else {
      grad.addColorStop(0, `rgba(255,110,20,${alpha*0.65})`);
      grad.addColorStop(1, 'rgba(200,60,0,0)');
    }
    ctx.fillStyle = grad;
    ctx.beginPath(); ctx.arc(ef.x, ef.y, ef.r, 0, Math.PI*2); ctx.fill();
    ctx.restore();
  }

  // Portals
  const t = G.frameCount * 0.04;
  for (const port of G.portals) {
    const pulse = 0.55 + 0.45*Math.sin(t);
    ctx.save();
    const grad = ctx.createRadialGradient(port.x, port.y, 0, port.x, port.y, 38);
    grad.addColorStop(0, `rgba(130,60,240,${pulse*0.85})`);
    grad.addColorStop(0.6, `rgba(80,20,160,${pulse*0.5})`);
    grad.addColorStop(1, 'rgba(60,10,120,0)');
    ctx.fillStyle = grad;
    ctx.beginPath(); ctx.arc(port.x, port.y, 38, 0, Math.PI*2); ctx.fill();
    // Ring
    ctx.strokeStyle = `rgba(190,110,255,${pulse})`;
    ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(port.x, port.y, 32, 0, Math.PI*2); ctx.stroke();
    // Inner ring spinning
    ctx.strokeStyle = `rgba(220,160,255,${pulse*0.7})`;
    ctx.lineWidth = 1.5;
    ctx.save(); ctx.translate(port.x, port.y); ctx.rotate(G.frameCount*0.06);
    ctx.strokeRect(-14, -14, 28, 28);
    ctx.restore();
    // Label
    ctx.fillStyle = `rgba(200,160,255,${pulse*0.8})`;
    ctx.font = 'bold 10px Courier New'; ctx.textAlign = 'center';
    const labelY = port.y === 0 ? port.y + 52 : port.y === H-1 ? port.y - 42 : port.y + 52;
    ctx.fillText('PORTAL', port.x, labelY);
    ctx.restore();
  }

  // Statue platform glow
  const sg = ctx.createRadialGradient(CX, CY, 0, CX, CY, 90);
  sg.addColorStop(0, 'rgba(40,30,15,0.9)');
  sg.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = sg;
  ctx.beginPath(); ctx.arc(CX, CY, 90, 0, Math.PI*2); ctx.fill();
}

function drawMines() {
  for (const m of G.mines) {
    const armed = m.armed <= 0;
    ctx.save();
    ctx.fillStyle = armed ? (G.frameCount%30<15?'#f55':'#c33') : '#b96';
    ctx.strokeStyle = armed ? '#f99' : '#d9a';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(m.x, m.y, 8, 0, Math.PI*2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.font = '7px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('!', m.x, m.y + 3);
    ctx.restore();
  }
}

function drawStatue() {
  const s = G.statue;
  const hpR = s.hp / s.maxHp;
  const frame = G.frameCount;

  ctx.save();
  ctx.translate(s.x, s.y);

  // Low-hp warning pulse
  if (hpR < 0.3) {
    const p = 0.4 + 0.6*Math.sin(frame*0.18);
    ctx.shadowColor = `rgba(255,50,0,${p})`;
    ctx.shadowBlur = 30;
  }

  // Pedestal
  ctx.fillStyle = '#4a3a20';
  ctx.strokeStyle = '#c8982a';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.ellipse(0, 22, 38, 11, 0, 0, Math.PI*2); ctx.fill(); ctx.stroke();
  ctx.fillRect(-30, 14, 60, 12);

  // Body
  ctx.fillStyle = hpR > 0.3 ? '#c8a84a' : '#a87030';
  ctx.fillRect(-11, -36, 22, 42);
  // Head
  ctx.beginPath(); ctx.arc(0, -46, 14, 0, Math.PI*2); ctx.fill();
  // Arms
  ctx.fillRect(-28, -30, 17, 9);
  ctx.fillRect(11, -30, 17, 9);
  // Raised hand / staff detail
  ctx.fillStyle = '#e8c060';
  ctx.fillRect(-3, -70, 6, 30);
  ctx.beginPath(); ctx.arc(0, -74, 7, 0, Math.PI*2); ctx.fill();

  // Golden outline
  ctx.strokeStyle = hpR > 0.3 ? '#f5c518' : '#f04000';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(-11, -36, 22, 42);
  ctx.beginPath(); ctx.arc(0, -46, 14, 0, Math.PI*2); ctx.stroke();

  // Cracks at low HP
  if (hpR < 0.55) {
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-6,-18); ctx.lineTo(5,-2);
    ctx.moveTo(-9,-8); ctx.lineTo(-3,6);
    ctx.stroke();
    if (hpR < 0.25) {
      ctx.beginPath();
      ctx.moveTo(5,-28); ctx.lineTo(-4,-14);
      ctx.moveTo(8,-20); ctx.lineTo(2,-5);
      ctx.stroke();
    }
  }

  ctx.restore();
  ctx.shadowBlur = 0;

  // HP Bar
  const bW=130, bH=13, bx=s.x-bW/2, by=s.y-90;
  ctx.fillStyle = 'rgba(0,0,0,0.75)';
  ctx.fillRect(bx-2, by-2, bW+4, bH+4);
  ctx.fillStyle = hpR>0.5?'#4d4':'#e00';
  if (hpR>0.5&&hpR<=0.75) ctx.fillStyle='#da0';
  ctx.fillRect(bx, by, bW*hpR, bH);
  ctx.strokeStyle='#555'; ctx.lineWidth=1; ctx.strokeRect(bx,by,bW,bH);
  ctx.fillStyle='#fff'; ctx.font='10px Courier New'; ctx.textAlign='center';
  ctx.fillText(`${Math.ceil(s.hp)} / ${s.maxHp}`, s.x, by+10);
  ctx.fillStyle='#aaa'; ctx.font='9px Courier New';
  ctx.fillText('STATUE', s.x, by-5);
}

function drawPlayer() {
  const p = G.player;
  ctx.save();
  if (p.stealthed > 0) ctx.globalAlpha = 0.28;

  // Invincibility flash
  if (p.invincible > 0 && G.frameCount%6 < 3) { ctx.restore(); return; }

  ctx.translate(p.x, p.y);

  // Boost aura
  if (p.boosted > 0) {
    const pa = 0.4 + 0.4*Math.sin(G.frameCount*0.25);
    ctx.strokeStyle = `rgba(255,220,0,${pa})`;
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(0, 0, p.w/2+7, 0, Math.PI*2); ctx.stroke();
  }

  // Shadow
  ctx.globalAlpha *= 0.5;
  ctx.fillStyle = '#000';
  ctx.beginPath(); ctx.ellipse(2, p.h/2+2, 11, 4, 0, 0, Math.PI*2); ctx.fill();
  ctx.globalAlpha = p.stealthed>0 ? 0.28 : 1;

  // Body — always faces up, use sprite if loaded
  if (IMG.player?.complete && IMG.player.naturalWidth) {
    const ds = p.w * 2.5; // draw larger than hitbox
    ctx.drawImage(IMG.player, -ds/2, -ds/2, ds, ds);
  } else {
    ctx.fillStyle = '#3a7fff';
    ctx.strokeStyle = '#1a5fdd';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(0, 0, p.w/2, 0, Math.PI*2); ctx.fill(); ctx.stroke();
    // Visor / eye
    ctx.fillStyle = '#a0d0ff';
    ctx.beginPath(); ctx.arc(p.w/4, -2, 5, 0, Math.PI*2); ctx.fill();
  }

  // Armor ring
  const armorDef = ARMOR_DEFS[p.armor];
  if (armorDef) {
    ctx.strokeStyle = armorDef.color;
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(0, 0, p.w/2 + 4, 0, Math.PI*2); ctx.stroke();
  }

  // Turret mode indicator
  if (p.turretMode) {
    ctx.strokeStyle = '#f0f';
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.arc(0, 0, p.w/2 + 12, 0, Math.PI*2); ctx.stroke();
    ctx.setLineDash([]);
  }

  // Weapon — positioned at right hand, follows mouse but clamped near player
  const wKey = p.turretMode ? p.turretWeapon : p.weapons[p.selWeapon];
  // Calculate direction to mouse
  const dx = mouse.x - p.x, dy = mouse.y - p.y;
  const dist = Math.hypot(dx, dy) || 1;
  const nx = dx / dist, ny = dy / dist;
  // Weapon distance from player (clamped to 20px max)
  const weaponDist = Math.min(20, Math.max(10, dist * 0.3));
  const handX = nx * weaponDist;
  const handY = ny * weaponDist;
  // Attack swing: when cooldown is active (just attacked), arm extends
  const attackProg = Math.max(0, 1 - p.atkCd / (weaponStats(wKey)?.cooldown || 100));
  const ox = handX + (attackProg > 0.1 ? nx * attackProg * 8 : 0);
  const oy = handY + (attackProg > 0.1 ? ny * attackProg * 8 : 0);
  if (WD[wKey] || CRATE_WD[wKey]) {
    switch(wKey) {
      case 'sword':
        if (IMG.sword?.complete && IMG.sword.naturalWidth)
          ctx.drawImage(IMG.sword, ox-2, oy-10, 28, 20);
        else {
          ctx.strokeStyle='#d0d8e8'; ctx.lineWidth=3;
          ctx.beginPath(); ctx.moveTo(ox-2,oy); ctx.lineTo(ox+20,oy); ctx.stroke();
          ctx.strokeStyle='#888'; ctx.lineWidth=2;
          ctx.beginPath(); ctx.moveTo(ox+2,oy-5); ctx.lineTo(ox+2,oy+5); ctx.stroke();
        }
        break;
      case 'flail':
        if (IMG.flail?.complete && IMG.flail.naturalWidth)
          ctx.drawImage(IMG.flail, ox-2, oy-10, 30, 20);
        else {
          ctx.strokeStyle='#8B4513'; ctx.lineWidth=3;
          ctx.beginPath(); ctx.moveTo(ox,oy); ctx.lineTo(ox+10,oy); ctx.stroke();
          ctx.strokeStyle='#aaa'; ctx.lineWidth=1.5;
          ctx.beginPath(); ctx.moveTo(ox+10,oy); ctx.lineTo(ox+18,oy-6); ctx.stroke();
          ctx.fillStyle='#888'; ctx.strokeStyle='#555'; ctx.lineWidth=1.5;
          ctx.beginPath(); ctx.arc(ox+18,oy-6,5,0,Math.PI*2); ctx.fill(); ctx.stroke();
          for(let i=0;i<4;i++){const a=i*Math.PI/2;ctx.beginPath();ctx.moveTo(ox+18+Math.cos(a)*5,oy-6+Math.sin(a)*5);ctx.lineTo(ox+18+Math.cos(a)*8,oy-6+Math.sin(a)*8);ctx.strokeStyle='#ccc';ctx.lineWidth=1;ctx.stroke();}
        }
        break;
      case 'bow': {
        if (IMG.bow?.complete && IMG.bow.naturalWidth)
          ctx.drawImage(IMG.bow, ox-4, oy-12, 30, 24);
        else {
          ctx.strokeStyle='#c8a060'; ctx.lineWidth=1.5;
          ctx.beginPath(); ctx.moveTo(ox-4,oy); ctx.lineTo(ox+20,oy); ctx.stroke();
          ctx.fillStyle='#bbb';
          ctx.beginPath(); ctx.moveTo(ox+20,oy); ctx.lineTo(ox+14,oy-3); ctx.lineTo(ox+14,oy+3); ctx.closePath(); ctx.fill();
          ctx.strokeStyle='#e55'; ctx.lineWidth=1.5;
          ctx.beginPath(); ctx.moveTo(ox-4,oy); ctx.lineTo(ox+1,oy-4); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(ox-4,oy); ctx.lineTo(ox+1,oy+4); ctx.stroke();
          ctx.strokeStyle='#8B4513'; ctx.lineWidth=2.5;
          ctx.beginPath(); ctx.arc(ox+8,oy,12,-Math.PI*0.55,Math.PI*0.55); ctx.stroke();
          ctx.strokeStyle='#ddd'; ctx.lineWidth=1;
          const bx=ox+8, blen=12, ba=Math.PI*0.55;
          ctx.beginPath();
          ctx.moveTo(bx+blen*Math.cos(Math.PI-ba),oy+blen*Math.sin(ba));
          ctx.lineTo(ox-4,oy);
          ctx.lineTo(bx+blen*Math.cos(Math.PI+ba),oy-blen*Math.sin(ba));
          ctx.stroke();
        }
        break; }
      case 'crossbow': {
        if (IMG.crossbow?.complete && IMG.crossbow.naturalWidth)
          ctx.drawImage(IMG.crossbow, ox-2, oy-12, 32, 24);
        else {
          ctx.strokeStyle='#c8a060'; ctx.lineWidth=1.5;
          ctx.beginPath(); ctx.moveTo(ox-2,oy); ctx.lineTo(ox+22,oy); ctx.stroke();
          ctx.fillStyle='#ccc';
          ctx.beginPath(); ctx.moveTo(ox+22,oy); ctx.lineTo(ox+16,oy-3); ctx.lineTo(ox+16,oy+3); ctx.closePath(); ctx.fill();
          ctx.strokeStyle='#88f'; ctx.lineWidth=1.5;
          ctx.beginPath(); ctx.moveTo(ox-2,oy); ctx.lineTo(ox+3,oy-4); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(ox-2,oy); ctx.lineTo(ox+3,oy+4); ctx.stroke();
          ctx.fillStyle='#5a3010'; ctx.strokeStyle='#3a1808'; ctx.lineWidth=1.5;
          ctx.fillRect(ox,oy-3,14,6);
          ctx.strokeStyle='#8B4513'; ctx.lineWidth=2.5;
          ctx.beginPath(); ctx.moveTo(ox+8,oy-10); ctx.lineTo(ox+8,oy+10); ctx.stroke();
          ctx.strokeStyle='#ddd'; ctx.lineWidth=1;
          ctx.beginPath(); ctx.moveTo(ox+8,oy-10); ctx.lineTo(ox+3,oy); ctx.lineTo(ox+8,oy+10); ctx.stroke();
        }
        break; }
      case 'fireball':
        // Staff with glowing orb
        ctx.strokeStyle='#8B4513'; ctx.lineWidth=2.5;
        ctx.beginPath(); ctx.moveTo(ox,oy); ctx.lineTo(ox+14,oy); ctx.stroke();
        ctx.shadowColor='#f84'; ctx.shadowBlur=8;
        ctx.fillStyle='#f84';
        ctx.beginPath(); ctx.arc(ox+18,oy,6,0,Math.PI*2); ctx.fill();
        ctx.shadowBlur=0;
        break;
      case 'molotov':
        // Bottle shape
        ctx.fillStyle='#6a9'; ctx.strokeStyle='#3a6'; ctx.lineWidth=1.5;
        ctx.beginPath(); ctx.ellipse(ox+14,oy,6,4,0,0,Math.PI*2); ctx.fill(); ctx.stroke();
        ctx.fillStyle='#fa0';
        ctx.fillRect(ox+9,oy-2,5,4); // neck
        ctx.fillStyle='#f60';
        ctx.beginPath(); ctx.arc(ox+8,oy,3,0,Math.PI*2); ctx.fill(); // flame
        break;
      case 'icestaff':
        if (IMG.icestaff?.complete && IMG.icestaff.naturalWidth) {
          ctx.shadowColor='#8cf'; ctx.shadowBlur=10;
          ctx.drawImage(IMG.icestaff, ox-2, oy-12, 30, 24); ctx.shadowBlur=0;
        } else {
          ctx.strokeStyle='#6af'; ctx.lineWidth=2.5;
          ctx.beginPath(); ctx.moveTo(ox,oy); ctx.lineTo(ox+14,oy); ctx.stroke();
          ctx.shadowColor='#8cf'; ctx.shadowBlur=10; ctx.strokeStyle='#cef'; ctx.lineWidth=2;
          for(let i=0;i<4;i++){const a=i*Math.PI/2;ctx.beginPath();ctx.moveTo(ox+18,oy);ctx.lineTo(ox+18+Math.cos(a)*7,oy+Math.sin(a)*7);ctx.stroke();}
          ctx.shadowBlur=0;
        }
        break;
      case 'lightning':
        if (IMG.lightning?.complete && IMG.lightning.naturalWidth) {
          ctx.shadowColor='#ff8'; ctx.shadowBlur=10;
          ctx.drawImage(IMG.lightning, ox-2, oy-12, 30, 24); ctx.shadowBlur=0;
        } else {
          ctx.strokeStyle='#8B4513'; ctx.lineWidth=2;
          ctx.beginPath(); ctx.moveTo(ox,oy); ctx.lineTo(ox+12,oy); ctx.stroke();
          ctx.shadowColor='#ff8'; ctx.shadowBlur=10; ctx.strokeStyle='#ff8'; ctx.lineWidth=2;
          ctx.beginPath(); ctx.moveTo(ox+12,oy-4); ctx.lineTo(ox+16,oy); ctx.lineTo(ox+13,oy+2); ctx.lineTo(ox+20,oy+5); ctx.stroke();
          ctx.shadowBlur=0;
        }
        break;
      case 'chakram':
        if (IMG.chakram?.complete && IMG.chakram.naturalWidth) {
          ctx.rotate(G.frameCount * 0.1);
          ctx.shadowColor='#8df'; ctx.shadowBlur=8;
          ctx.drawImage(IMG.chakram, -10, -10, 20, 20); ctx.shadowBlur=0;
        } else {
          ctx.strokeStyle='#8df'; ctx.lineWidth=3;
          ctx.beginPath(); ctx.arc(ox+10,oy,8,0,Math.PI*2); ctx.stroke();
          ctx.strokeStyle='rgba(200,240,255,0.6)'; ctx.lineWidth=1;
          ctx.beginPath(); ctx.moveTo(ox+2,oy); ctx.lineTo(ox+18,oy);
          ctx.moveTo(ox+10,oy-8); ctx.lineTo(ox+10,oy+8); ctx.stroke();
        }
        break;
      // ── Crate weapon sprites ──────────────────────────
      case 'sunlance': case 'infernobow': case 'shadowchain':
      case 'stormstaff': case 'reaperblade': case 'voidblade':
      case 'soulreaper': case 'abyssalstorm': case 'doomcannon':
      case 'godslancer': {
        const wi = IMG[wKey];
        if (wi && wi.complete && wi.naturalWidth) {
          const cw = CRATE_WD[wKey];
          ctx.shadowColor = cw.color; ctx.shadowBlur = 10;
          ctx.drawImage(wi, ox - 2, oy-10, 32, 20);
          ctx.shadowBlur = 0;
        } else {
          const cw = CRATE_WD[wKey];
          ctx.fillStyle = cw.color; ctx.shadowColor = cw.color; ctx.shadowBlur = 8;
          ctx.fillRect(ox-2,oy-3,16,6); ctx.shadowBlur=0;
        }
        break; }
      default:
        ctx.fillStyle=(WD[wKey]||CRATE_WD[wKey])?.color||'#aaa';
        ctx.shadowColor=(WD[wKey]||CRATE_WD[wKey])?.color||'#aaa';
        ctx.shadowBlur=8;
        ctx.fillRect(ox-2,oy-3,16,6);
        ctx.shadowBlur=0;
    }
  }

  ctx.restore();

  // HP pip
  const hr = p.hp/p.maxHp;
  const bw=34, bh=5;
  ctx.fillStyle='#111'; ctx.fillRect(p.x-bw/2, p.y+p.h/2+3, bw, bh);
  ctx.fillStyle = hr>0.5?'#4d4':hr>0.25?'#fa0':'#f33';
  ctx.fillRect(p.x-bw/2, p.y+p.h/2+3, bw*hr, bh);
}

function drawEnemies() {
  for (const e of G.enemies) {
    ctx.save(); ctx.translate(e.x, e.y);

    // Freeze ring
    if (e.frozen > 0) {
      ctx.strokeStyle = `rgba(100,200,255,${Math.min(1,e.frozen/40)})`;
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(0,0,e.size+5,0,Math.PI*2); ctx.stroke();
    }

    // Body shape
    ctx.fillStyle = e.color;
    ctx.strokeStyle = e.outlineColor;
    ctx.lineWidth = 2;

    if (e.isBoss) {
      // Star shape
      ctx.beginPath();
      for (let k=0;k<10;k++) {
        const a = (k*Math.PI/5) - Math.PI/2;
        const r = k%2===0 ? e.size : e.size*0.42;
        k===0 ? ctx.moveTo(Math.cos(a)*r,Math.sin(a)*r) : ctx.lineTo(Math.cos(a)*r,Math.sin(a)*r);
      }
      ctx.closePath(); ctx.fill(); ctx.stroke();
    } else if (e.type==='wraith') {
      // Ghostly wispy shape: glowing soft diamond with shimmer
      ctx.globalAlpha = 0.82;
      const g = ctx.createRadialGradient(0, -e.size*0.2, 0, 0, 0, e.size*1.2);
      g.addColorStop(0, '#d0eeff');
      g.addColorStop(0.5, e.color);
      g.addColorStop(1, 'rgba(80,120,220,0)');
      ctx.fillStyle = g;
      ctx.shadowColor = '#90c8ff'; ctx.shadowBlur = 14;
      ctx.beginPath();
      ctx.moveTo(0, -e.size*1.1);
      ctx.bezierCurveTo(e.size*0.7, -e.size*0.4, e.size*0.7, e.size*0.4, 0, e.size*0.9);
      ctx.bezierCurveTo(-e.size*0.7, e.size*0.4, -e.size*0.7, -e.size*0.4, 0, -e.size*1.1);
      ctx.fill();
      ctx.shadowBlur = 0; ctx.globalAlpha = 1;
    } else if (e.type==='orc'||e.type==='troll'||e.type==='demon') {
      // Chunky square body
      const s = e.size*0.85;
      ctx.fillRect(-s,-s,s*2,s*2);
      ctx.strokeRect(-s,-s,s*2,s*2);
    } else {
      ctx.beginPath(); ctx.arc(0,0,e.size,0,Math.PI*2); ctx.fill(); ctx.stroke();
    }

    // Eyes — look in random directions
    const ew = e.size*0.22;
    e.eyeChangeTimer++;
    if (e.eyeChangeTimer > 60) {
      e.eyeDir = Math.random() * Math.PI * 2;
      e.eyeChangeTimer = 0;
    }
    const eyePupilOffX = Math.cos(e.eyeDir) * ew * 0.3;
    const eyePupilOffY = Math.sin(e.eyeDir) * ew * 0.3;

    if (e.type === 'wraith') {
      ctx.shadowColor = '#60aaff'; ctx.shadowBlur = 10;
      ctx.fillStyle = '#b0dfff';
      ctx.beginPath(); ctx.arc(-ew*1.0,-ew*0.6,ew*0.7,0,Math.PI*2);
      ctx.arc(ew*1.0,-ew*0.6,ew*0.7,0,Math.PI*2); ctx.fill();
      ctx.shadowBlur = 0;
    } else {
      ctx.fillStyle='#fff';
      ctx.beginPath(); ctx.arc(-ew*1.1,-ew*0.9,ew,0,Math.PI*2);
      ctx.arc(ew*1.1,-ew*0.9,ew,0,Math.PI*2); ctx.fill();
      ctx.fillStyle='#111';
      ctx.beginPath(); ctx.arc(-ew*0.9-eyePupilOffX,-ew*0.9-eyePupilOffY,ew*0.5,0,Math.PI*2);
      ctx.arc(ew*1.3+eyePupilOffX,-ew*0.9-eyePupilOffY,ew*0.5,0,Math.PI*2); ctx.fill();
    }

    // Tiny hands with 3 fingers — swinging up and down
    const handSwing = Math.sin(G.frameCount * 0.12) * e.size * 0.5;
    const handDist = e.size * 1.3; // distance from center to hand
    const fingerLen = e.size * 0.35;
    const fingerW = e.size * 0.1;

    ctx.fillStyle = e.color;

    // Left hand
    const lhx = -handDist;
    const lhy = e.size * 0.1 + handSwing;
    ctx.beginPath(); ctx.arc(lhx, lhy, fingerW, 0, Math.PI*2); ctx.fill();
    for (let f = 0; f < 3; f++) {
      const ang = (f - 1) * 0.5 - Math.PI / 2;
      const fx = lhx + Math.cos(ang) * fingerLen;
      const fy = lhy + Math.sin(ang) * fingerLen;
      ctx.beginPath(); ctx.arc(fx, fy, fingerW*0.7, 0, Math.PI*2); ctx.fill();
    }

    // Right hand
    const rhx = handDist;
    const rhy = e.size * 0.1 + handSwing;
    ctx.beginPath(); ctx.arc(rhx, rhy, fingerW, 0, Math.PI*2); ctx.fill();
    for (let f = 0; f < 3; f++) {
      const ang = Math.PI + (f - 1) * 0.5 - Math.PI / 2;
      const fx = rhx + Math.cos(ang) * fingerLen;
      const fy = rhy + Math.sin(ang) * fingerLen;
      ctx.beginPath(); ctx.arc(fx, fy, fingerW*0.7, 0, Math.PI*2); ctx.fill();
    }

    // Boss label
    if (e.isBoss) {
      ctx.fillStyle='#ff4444'; ctx.font='bold 13px Courier New'; ctx.textAlign='center';
      ctx.fillText('BOSS', 0, -e.size-10);
    }

    ctx.restore();

    // HP bar
    const hr=e.hp/e.maxHp;
    const bw=e.size*2.8, bh=4;
    ctx.fillStyle='#111'; ctx.fillRect(e.x-bw/2,e.y-e.size-11,bw,bh);
    ctx.fillStyle=hr>0.5?'#5d5':hr>0.25?'#fa0':'#f33';
    ctx.fillRect(e.x-bw/2,e.y-e.size-11,bw*hr,bh);
  }
}

function drawProjectiles() {
  for (const proj of G.projectiles) {
    ctx.save(); ctx.translate(proj.x, proj.y);

    switch(proj.type) {
      case 'bow':
      case 'crossbow': {
        const angle = Math.atan2(proj.vy, proj.vx);
        ctx.rotate(angle);
        if (IMG.arrow?.complete && IMG.arrow.naturalWidth) {
          ctx.drawImage(IMG.arrow, -13, -5, 26, 10);
        } else {
          const len = proj.type === 'crossbow' ? 14 : 11;
          ctx.strokeStyle='#c8a060'; ctx.lineWidth=1.5;
          ctx.beginPath(); ctx.moveTo(-len,0); ctx.lineTo(len,0); ctx.stroke();
          ctx.fillStyle=proj.type==='crossbow'?'#ccc':'#bbb';
          ctx.beginPath(); ctx.moveTo(len,0); ctx.lineTo(len-5,-3); ctx.lineTo(len-5,3); ctx.closePath(); ctx.fill();
          ctx.strokeStyle=proj.type==='crossbow'?'#88f':'#e55'; ctx.lineWidth=1.5;
          ctx.beginPath(); ctx.moveTo(-len,0); ctx.lineTo(-len+5,-4); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(-len,0); ctx.lineTo(-len+5, 4); ctx.stroke();
        }
        break; }
      case 'fireball': {
        // Glowing fire orb with trail
        const g=ctx.createRadialGradient(0,0,0,0,0,proj.size*2.5);
        g.addColorStop(0,'#fff'); g.addColorStop(0.2,'#ff8'); g.addColorStop(0.5,'#f84'); g.addColorStop(1,'rgba(200,60,0,0)');
        ctx.fillStyle=g; ctx.beginPath(); ctx.arc(0,0,proj.size*2.5,0,Math.PI*2); ctx.fill();
        ctx.shadowColor='#f84'; ctx.shadowBlur=14;
        ctx.fillStyle='#f84'; ctx.beginPath(); ctx.arc(0,0,proj.size,0,Math.PI*2); ctx.fill();
        break; }
      case 'molotov': {
        // Tumbling bottle
        ctx.rotate(G.frameCount * 0.2);
        // Bottle body
        ctx.fillStyle='#5a9a6a'; ctx.strokeStyle='#2a6a3a'; ctx.lineWidth=1.5;
        ctx.beginPath(); ctx.ellipse(0,0,5,7,0,0,Math.PI*2); ctx.fill(); ctx.stroke();
        // Neck
        ctx.fillStyle='#4a8a5a';
        ctx.fillRect(-2,-9,4,4);
        // Flame wick
        ctx.strokeStyle='#f60'; ctx.lineWidth=2;
        ctx.beginPath(); ctx.moveTo(0,-9); ctx.quadraticCurveTo(3,-13,0,-15); ctx.stroke();
        ctx.fillStyle='#ff8';
        ctx.beginPath(); ctx.arc(0,-15,2.5,0,Math.PI*2); ctx.fill();
        break; }
      case 'icestaff': {
        // Ice crystal shard
        ctx.shadowColor='#8cf'; ctx.shadowBlur=10;
        ctx.fillStyle='#cef'; ctx.strokeStyle='#8cf'; ctx.lineWidth=1;
        ctx.beginPath();
        ctx.moveTo(0,-proj.size*1.6); ctx.lineTo(proj.size*0.6,0);
        ctx.lineTo(0,proj.size*1.6);  ctx.lineTo(-proj.size*0.6,0);
        ctx.closePath(); ctx.fill(); ctx.stroke();
        // Inner shine
        ctx.fillStyle='rgba(255,255,255,0.5)';
        ctx.beginPath(); ctx.moveTo(0,-proj.size); ctx.lineTo(proj.size*0.3,0); ctx.lineTo(0,proj.size*0.4); ctx.closePath(); ctx.fill();
        break; }
      case 'lightning': {
        // Zigzag bolt
        ctx.shadowColor='#ff8'; ctx.shadowBlur=14;
        ctx.strokeStyle='#fff'; ctx.lineWidth=2.5;
        const angle2 = Math.atan2(proj.vy, proj.vx);
        ctx.rotate(angle2);
        ctx.beginPath();
        ctx.moveTo(-8,-3); ctx.lineTo(-2,3); ctx.lineTo(2,-3); ctx.lineTo(8,3);
        ctx.stroke();
        ctx.strokeStyle='#ff8'; ctx.lineWidth=1.5;
        ctx.beginPath();
        ctx.moveTo(-8,-3); ctx.lineTo(-2,3); ctx.lineTo(2,-3); ctx.lineTo(8,3);
        ctx.stroke();
        break; }
      case 'grenade': {
        // Round grenade
        ctx.fillStyle='#5a7a40'; ctx.strokeStyle='#3a5a20'; ctx.lineWidth=2;
        ctx.beginPath(); ctx.arc(0,0,proj.size,0,Math.PI*2); ctx.fill(); ctx.stroke();
        // Band
        ctx.strokeStyle='#2a4a10'; ctx.lineWidth=1.5;
        ctx.beginPath(); ctx.moveTo(-proj.size,0); ctx.lineTo(proj.size,0); ctx.stroke();
        // Pin/handle
        ctx.strokeStyle='#aaa'; ctx.lineWidth=1.5;
        ctx.beginPath(); ctx.moveTo(0,-proj.size); ctx.lineTo(2,-proj.size-5); ctx.stroke();
        ctx.strokeStyle='#888';
        ctx.beginPath(); ctx.arc(3,-proj.size-5,2,0,Math.PI*2); ctx.stroke();
        break; }
      case 'chakram': {
        ctx.rotate(G.frameCount*0.35);
        ctx.shadowColor='#8df'; ctx.shadowBlur=8;
        if (IMG.disc?.complete && IMG.disc.naturalWidth) {
          ctx.drawImage(IMG.disc, -proj.size, -proj.size, proj.size*2, proj.size*2);
        } else {
          ctx.strokeStyle='#8df'; ctx.lineWidth=3;
          ctx.beginPath(); ctx.arc(0,0,proj.size,0,Math.PI*2); ctx.stroke();
          ctx.strokeStyle='#cef'; ctx.lineWidth=1.5;
          ctx.beginPath(); ctx.arc(0,0,proj.size*0.5,0,Math.PI*2); ctx.stroke();
          for(let i=0;i<4;i++){
            const a=i*Math.PI/2;
            ctx.strokeStyle='rgba(200,240,255,0.8)'; ctx.lineWidth=2;
            ctx.beginPath(); ctx.moveTo(Math.cos(a)*proj.size*0.5,Math.sin(a)*proj.size*0.5);
            ctx.lineTo(Math.cos(a)*proj.size,Math.sin(a)*proj.size); ctx.stroke();
          }
        }
        ctx.shadowBlur=0;
        break; }
      // ── Crate weapon projectiles ──────────────────────
      case 'sunlance': {
        const angle = Math.atan2(proj.vy, proj.vx);
        ctx.rotate(angle);
        ctx.shadowColor='#ff8'; ctx.shadowBlur=12;
        if (IMG.solar_bolt?.complete && IMG.solar_bolt.naturalWidth)
          ctx.drawImage(IMG.solar_bolt, -14, -6, 28, 12);
        else { ctx.fillStyle='#ff8'; ctx.fillRect(-14,-4,28,8); }
        ctx.shadowBlur=0; break; }
      case 'infernobow': {
        const angle = Math.atan2(proj.vy, proj.vx);
        ctx.rotate(angle);
        ctx.shadowColor='#f50'; ctx.shadowBlur=10;
        if (IMG.fire_arrow?.complete && IMG.fire_arrow.naturalWidth)
          ctx.drawImage(IMG.fire_arrow, -12, -5, 24, 10);
        else { ctx.fillStyle='#f50'; ctx.fillRect(-12,-3,24,6); }
        ctx.shadowBlur=0; break; }
      case 'stormstaff': case 'abyssalstorm': {
        ctx.shadowColor='#8ff'; ctx.shadowBlur=14;
        if (IMG.lightning_orb?.complete && IMG.lightning_orb.naturalWidth)
          ctx.drawImage(IMG.lightning_orb, -proj.size, -proj.size, proj.size*2, proj.size*2);
        else {
          ctx.fillStyle='#8ff';
          ctx.beginPath(); ctx.arc(0,0,proj.size,0,Math.PI*2); ctx.fill();
        }
        ctx.shadowBlur=0; break; }
      case 'doomcannon': {
        ctx.shadowColor='#f84'; ctx.shadowBlur=14;
        if (IMG.cannonball?.complete && IMG.cannonball.naturalWidth)
          ctx.drawImage(IMG.cannonball, -proj.size, -proj.size, proj.size*2, proj.size*2);
        else {
          ctx.fillStyle='#888';
          ctx.beginPath(); ctx.arc(0,0,proj.size,0,Math.PI*2); ctx.fill();
        }
        ctx.shadowBlur=0; break; }
      case 'soulreaper': {
        ctx.rotate(G.frameCount*0.25);
        ctx.shadowColor='#f00'; ctx.shadowBlur=12;
        if (IMG.disc?.complete && IMG.disc.naturalWidth)
          ctx.drawImage(IMG.disc, -proj.size, -proj.size, proj.size*2, proj.size*2);
        else {
          ctx.strokeStyle='#f00'; ctx.lineWidth=3;
          ctx.beginPath(); ctx.arc(0,0,proj.size,0,Math.PI*2); ctx.stroke();
        }
        ctx.shadowBlur=0; break; }
      case 'godslancer': {
        const angle = Math.atan2(proj.vy, proj.vx);
        ctx.rotate(angle);
        ctx.shadowColor='#fff'; ctx.shadowBlur=16;
        if (IMG.solar_bolt?.complete && IMG.solar_bolt.naturalWidth)
          ctx.drawImage(IMG.solar_bolt, -16, -5, 32, 10);
        else { ctx.fillStyle='#fff'; ctx.fillRect(-16,-4,32,8); }
        ctx.shadowBlur=0; break; }
      case 'voidblade': case 'reaperblade': {
        ctx.rotate(G.frameCount*0.2);
        const cw2 = CRATE_WD[proj.type];
        ctx.shadowColor=cw2?.color||'#c0f'; ctx.shadowBlur=12;
        ctx.fillStyle=cw2?.color||'#c0f';
        ctx.beginPath();
        ctx.moveTo(0,-proj.size*1.4); ctx.lineTo(proj.size*0.5,proj.size*0.8);
        ctx.lineTo(-proj.size*0.5,proj.size*0.8); ctx.closePath(); ctx.fill();
        ctx.shadowBlur=0; break; }
      case 'shadowchain': {
        const angle = Math.atan2(proj.vy, proj.vx);
        ctx.rotate(angle);
        ctx.shadowColor='#a0f'; ctx.shadowBlur=10;
        ctx.strokeStyle='#a0f'; ctx.lineWidth=3;
        for(let i=-2;i<=2;i++) {
          ctx.beginPath(); ctx.arc(i*6,0,3,0,Math.PI*2); ctx.stroke();
        }
        ctx.shadowBlur=0; break; }
      default:
        ctx.fillStyle=proj.color||'#ff0';
        ctx.beginPath(); ctx.arc(0,0,proj.size,0,Math.PI*2); ctx.fill();
    }

    ctx.restore(); ctx.shadowBlur=0;
  }
}

function drawFarms() {
  for (const f of G.farms) {
    const def = FARM_DEFS[f.key];
    const lvl = f.upgrades || 0;
    ctx.fillStyle = def.color;
    ctx.strokeStyle = lvl > 0 ? '#f5c518' : def.borderColor;
    ctx.lineWidth = lvl > 0 ? 2.5 : 1.5;
    ctx.fillRect(f.x - TILE/2, f.y - TILE/2, TILE, TILE);
    ctx.strokeRect(f.x - TILE/2, f.y - TILE/2, TILE, TILE);
    ctx.font = '18px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(def.icon, f.x, f.y + 7);
    // Income label
    ctx.fillStyle = '#f5c518'; ctx.font = 'bold 9px Courier New';
    ctx.fillText(`${farmIncome(f)}🪙`, f.x, f.y - TILE/2 - 3);
    // Upgrade stars
    if (lvl > 0) {
      ctx.fillStyle = '#f5c518'; ctx.font = '10px sans-serif';
      ctx.fillText('★'.repeat(lvl), f.x, f.y + TILE/2 - 3);
    }
  }
}

function drawWalls() {
  for (const w of G.walls) {
    if (w.hp <= 0) continue;
    const hpR = w.hp / w.maxHp;
    const hw = w.w/2, hh = w.h/2;
    ctx.save();

    // Special glow effects
    if (w.lavaDmg) {
      const pulse = 0.5 + 0.5 * Math.sin(G.frameCount * 0.12);
      ctx.shadowColor = '#ff6020'; ctx.shadowBlur = 14 * pulse;
    } else if (w.reflect) {
      const pulse = 0.4 + 0.4 * Math.sin(G.frameCount * 0.08);
      ctx.shadowColor = '#40d0ff'; ctx.shadowBlur = 10 * pulse;
    } else if (w.thornDmg) {
      ctx.shadowColor = '#44aa44'; ctx.shadowBlur = 6;
    }

    ctx.fillStyle = w.color;
    ctx.strokeStyle = w.borderColor;
    ctx.lineWidth = 2;
    ctx.fillRect(w.x - hw, w.y - hh, w.w, w.h);
    ctx.strokeRect(w.x - hw, w.y - hh, w.w, w.h);
    ctx.shadowBlur = 0;

    // Icon label
    ctx.font = '16px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(w.icon, w.x, w.y + 6);

    // HP bar
    if (hpR < 1) {
      const bw = w.w - 6;
      ctx.fillStyle = 'rgba(0,0,0,0.7)';
      ctx.fillRect(w.x - bw/2, w.y - hh - 7, bw, 5);
      ctx.fillStyle = hpR > 0.5 ? '#4d4' : hpR > 0.25 ? '#fa0' : '#f33';
      ctx.fillRect(w.x - bw/2, w.y - hh - 7, bw * hpR, 5);
    }

    // Cracks at low HP
    if (hpR < 0.5) {
      ctx.strokeStyle = 'rgba(0,0,0,0.55)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(w.x - 7, w.y - 9); ctx.lineTo(w.x + 5, w.y + 7);
      ctx.moveTo(w.x + 7, w.y - 5); ctx.lineTo(w.x - 3, w.y + 9);
      ctx.stroke();
    }
    ctx.restore();
  }
}

function drawTurrets() {
  for (const t of G.turrets) {
    ctx.save();
    ctx.translate(t.x, t.y);

    // Range ring (faint)
    ctx.strokeStyle = 'rgba(100,160,255,0.1)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(0, 0, t.range, 0, Math.PI*2); ctx.stroke();

    // Base plate
    ctx.fillStyle = '#2a2a3a';
    ctx.strokeStyle = '#4a4a6a';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(0, 0, 18, 0, Math.PI*2); ctx.fill(); ctx.stroke();

    // Find target angle
    let angle = G.frameCount * 0.02; // idle spin
    let nearest = null, nearD = t.range;
    for (const e of G.enemies) {
      const d = Math.hypot(e.x - t.x, e.y - t.y);
      if (d < nearD) { nearest = e; nearD = d; }
    }
    if (nearest) angle = Math.atan2(nearest.y - t.y, nearest.x - t.x);

    // Barrel
    ctx.rotate(angle);
    ctx.fillStyle = t.color;
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 1.5;
    ctx.fillRect(6, -5, 18, 10);
    ctx.strokeRect(6, -5, 18, 10);

    // Center dome
    ctx.fillStyle = t.color;
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(0, 0, 10, 0, Math.PI*2); ctx.fill(); ctx.stroke();

    // Icon label
    ctx.rotate(-angle);
    ctx.font = '12px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(t.icon, 0, 4);

    ctx.restore();

    // Cooldown ring
    if (t.atkCd > 0) {
      const frac = 1 - t.atkCd / t.cd;
      ctx.save();
      ctx.strokeStyle = 'rgba(255,255,100,0.5)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(t.x, t.y, 20, -Math.PI/2, -Math.PI/2 + Math.PI*2*frac);
      ctx.stroke();
      ctx.restore();
    }
  }
}

function drawPlacementPreview() {
  if (!G.placing) return;
  const { mode, key } = G.placing;
  ctx.save();
  ctx.globalAlpha = 0.65;

  if (mode === 'turret') {
    const def = TURRET_DEFS[key];
    // Range ring
    ctx.strokeStyle = 'rgba(100,200,255,0.4)';
    ctx.lineWidth = 1;
    ctx.setLineDash([6,4]);
    ctx.beginPath(); ctx.arc(mouse.x, mouse.y, def.range, 0, Math.PI*2); ctx.stroke();
    ctx.setLineDash([]);
    // Preview turret
    ctx.fillStyle = '#2a2a3a';
    ctx.strokeStyle = def.color;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(mouse.x, mouse.y, 18, 0, Math.PI*2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = def.color;
    ctx.font = '14px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(def.icon, mouse.x, mouse.y + 5);
  } else if (mode === 'wall') {
    const def = WALL_DEFS[key];
    const sx = Math.round(mouse.x / TILE) * TILE;
    const sy = Math.round(mouse.y / TILE) * TILE;
    ctx.fillStyle = def.color;
    ctx.strokeStyle = def.borderColor;
    ctx.lineWidth = 2;
    ctx.fillRect(sx - TILE/2, sy - TILE/2, TILE, TILE);
    ctx.strokeRect(sx - TILE/2, sy - TILE/2, TILE, TILE);
    ctx.font = '16px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(def.icon, sx, sy + 6);
  } else if (mode === 'farm') {
    const def = FARM_DEFS[key];
    const sx = Math.round(mouse.x / TILE) * TILE;
    const sy = Math.round(mouse.y / TILE) * TILE;
    ctx.fillStyle = def.color;
    ctx.strokeStyle = def.borderColor;
    ctx.lineWidth = 2;
    ctx.fillRect(sx - TILE/2, sy - TILE/2, TILE, TILE);
    ctx.strokeRect(sx - TILE/2, sy - TILE/2, TILE, TILE);
    ctx.font = '16px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(def.icon, sx, sy + 6);
  }

  // Cost label at cursor
  const cost = mode === 'turret' ? TURRET_DEFS[key].cost
             : mode === 'farm'   ? FARM_DEFS[key].cost
             : WALL_DEFS[key].cost;
  ctx.globalAlpha = 1;
  ctx.fillStyle = G.coins >= cost ? '#5d5' : '#f33';
  ctx.font = 'bold 12px Courier New'; ctx.textAlign = 'center';
  ctx.fillText(`🪙 ${cost}`, mouse.x, mouse.y - 28);

  ctx.restore();

  // Placement mode indicator top-center
  ctx.fillStyle = 'rgba(0,0,0,0.75)';
  ctx.fillRect(W/2 - 160, 12, 320, 30);
  ctx.fillStyle = '#f5c518'; ctx.font = 'bold 13px Courier New'; ctx.textAlign = 'center';
  const label = mode === 'turret' ? TURRET_DEFS[key].name : mode === 'farm' ? FARM_DEFS[key].name : WALL_DEFS[key].name;
  ctx.fillText(`PLACING: ${label}  |  Click to place  |  E to cancel`, W/2, 32);
}

function drawHUD() {
  const p = G.player;
  const m = 12; // margin

  // ─── Wave + enemy count (top left)
  ctx.fillStyle='rgba(0,0,0,0.7)';
  ctx.fillRect(m, m, 170, 52);
  ctx.fillStyle='#f5c518'; ctx.font='bold 18px Courier New'; ctx.textAlign='left';
  ctx.fillText(`WAVE ${G.level} / 100`, m+8, m+22);
  ctx.fillStyle='#888'; ctx.font='11px Courier New';
  const rem = G.enemies.length + G.spawnQueue.length;
  // Revive indicator
  if (G.revives > 0) {
    ctx.fillStyle = '#5d5'; ctx.font = 'bold 11px Courier New';
    ctx.fillText(`✚ REVIVE x${G.revives}`, m+8, m+52);
  }
  ctx.fillText(`Enemies: ${rem}   Score: ${G.score}`, m+8, m+40);

  // ─── Coins & Diamonds (top right)
  ctx.fillStyle='rgba(0,0,0,0.7)';
  ctx.fillRect(W-188, m, 176, 52);
  ctx.fillStyle='#f5c518'; ctx.font='bold 16px Courier New'; ctx.textAlign='right';
  ctx.fillText(`🪙 ${G.coins}`, W-m-6, m+22);
  ctx.fillStyle='#99aaff';
  ctx.fillText(`◆ ${G.diamonds}`, W-m-6, m+42);

  // ─── Speed button (top right, below coins)
  const spd = G.gameSpeed;
  const spdLabel = `⏩ ${spd}x`;
  const spdX = W - 188, spdY = m + 58, spdW = 176, spdH = 26;
  ctx.fillStyle = spd > 1 ? 'rgba(245,100,20,0.85)' : 'rgba(0,0,0,0.7)';
  ctx.fillRect(spdX, spdY, spdW, spdH);
  ctx.strokeStyle = spd > 1 ? '#f64' : '#444'; ctx.lineWidth = 1;
  ctx.strokeRect(spdX, spdY, spdW, spdH);
  ctx.fillStyle = spd > 1 ? '#fff' : '#888';
  ctx.font = 'bold 13px Courier New'; ctx.textAlign = 'center';
  ctx.fillText(`${spdLabel}  [TAB to change]`, spdX + spdW/2, spdY + 17);

  // ─── Player HP bar (bottom left)
  const hr = p.hp / p.maxHp;
  const pbW=200, pbH=18, pbX=m, pbY=H-m-pbH;
  ctx.fillStyle='rgba(0,0,0,0.72)';
  ctx.fillRect(pbX-2, pbY-20, pbW+4, pbH+24);
  ctx.fillStyle='#666'; ctx.font='11px Courier New'; ctx.textAlign='left';
  ctx.fillText('PLAYER HP', pbX, pbY-7);
  ctx.fillStyle='#1a1a1a'; ctx.fillRect(pbX, pbY, pbW, pbH);
  ctx.fillStyle=hr>0.5?'#4d4':hr>0.25?'#fa0':'#f33';
  ctx.fillRect(pbX, pbY, pbW*hr, pbH);
  ctx.strokeStyle='#444'; ctx.lineWidth=1; ctx.strokeRect(pbX, pbY, pbW, pbH);
  ctx.fillStyle='#fff'; ctx.font='10px Courier New'; ctx.textAlign='center';
  ctx.fillText(`${Math.ceil(p.hp)} / ${p.maxHp}`, pbX+pbW/2, pbY+13);

  // ─── Weapon slots (bottom center) — all weapons, shrink to fit
  const weapons = p.weapons;
  const maxSlotW = 72, slotH = 56, gap = 4;
  const maxBarW = W - 200; // leave room for consumables
  const slotW = Math.min(maxSlotW, Math.floor((maxBarW - gap*(weapons.length-1)) / weapons.length));
  const totalSlotW = weapons.length*(slotW+gap)-gap;
  const slotStartX = (W-totalSlotW)/2;
  const slotY = H-m-slotH;

  // Store hotbar geometry for drag detection (global so mouse handlers can read it)
  G._hotbar = { slotW, slotH, gap, slotStartX, slotY, count: weapons.length };

  for (let i=0; i<weapons.length; i++) {
    if (i === _dragIdx) continue; // skip slot being dragged (draw ghost instead)
    const wKey=weapons[i], w=WD[wKey]||CRATE_WD[wKey];
    if (!w) continue;
    const sx=slotStartX+i*(slotW+gap);
    const sel=i===p.selWeapon;
    const isDropTarget = _dragIdx !== null && i === _dragHoverIdx;
    const isCrate = !!CRATE_WD[wKey];
    ctx.fillStyle=isDropTarget?'rgba(100,200,100,0.3)':sel?'rgba(245,197,24,0.22)':isCrate?'rgba(0,10,30,0.85)':'rgba(0,0,0,0.75)';
    ctx.strokeStyle=isDropTarget?'#8f8':sel?'#f5c518':isCrate?'#0af':'#333';
    ctx.lineWidth=sel?2:isCrate?1.5:1;
    ctx.fillRect(sx,slotY,slotW,slotH);
    ctx.strokeRect(sx,slotY,slotW,slotH);
    ctx.font='24px sans-serif'; ctx.textAlign='center';
    ctx.fillText(w.icon, sx+slotW/2, slotY+28);
    ctx.fillStyle=sel?'#f5c518':isCrate?'#0af':'#777';
    ctx.font='9px Courier New';
    ctx.fillText(w.name, sx+slotW/2, slotY+40);
    const lv=p.upgrades[wKey]||0;
    if (lv>0) {
      ctx.fillStyle='#5d5'; ctx.font='9px Courier New';
      ctx.fillText(`Lv${lv}`, sx+slotW/2, slotY+52);
    }
    ctx.fillStyle='#555'; ctx.font='9px Courier New'; ctx.textAlign='left';
    ctx.fillText(`${i+1}`, sx+4, slotY+12);
    // Cooldown overlay
    if (sel && p.atkCd > 0) {
      const maxCd = (WD[wKey]||CRATE_WD[wKey]).cd;
      ctx.fillStyle='rgba(0,0,0,0.52)';
      const cdH = slotH*(p.atkCd/maxCd);
      ctx.fillRect(sx, slotY+slotH-cdH, slotW, cdH);
    }
  }

  // Drag ghost
  if (_dragIdx !== null && (WD[weapons[_dragIdx]]||CRATE_WD[weapons[_dragIdx]])) {
    const w = WD[weapons[_dragIdx]]||CRATE_WD[weapons[_dragIdx]];
    const gx = mouse.x - slotW/2, gy = mouse.y - slotH/2;
    ctx.globalAlpha = 0.75;
    ctx.fillStyle='rgba(245,197,24,0.3)'; ctx.strokeStyle='#f5c518'; ctx.lineWidth=2;
    ctx.fillRect(gx,gy,slotW,slotH); ctx.strokeRect(gx,gy,slotW,slotH);
    ctx.font='24px sans-serif'; ctx.textAlign='center';
    ctx.fillText(w.icon, gx+slotW/2, gy+28);
    ctx.fillStyle='#f5c518'; ctx.font='9px Courier New';
    ctx.fillText(w.name, gx+slotW/2, gy+40);
    ctx.globalAlpha=1;
  }

  // ─── Consumables (right of weapon bar)
  const conKeys = CONSUMABLE_ORDER.filter(k=>(p.consumables[k]||0)>0);
  if (conKeys.length) {
    const cW=46, cH=46;
    const cStartX=slotStartX+weapons.length*(slotW+gap)+8;
    conKeys.forEach((k,i) => {
      const c=CD[k];
      const cx=cStartX+i*(cW+3);
      const cy=H-m-cH;
      ctx.fillStyle='rgba(0,0,0,0.75)'; ctx.strokeStyle='#444'; ctx.lineWidth=1;
      ctx.fillRect(cx,cy,cW,cH); ctx.strokeRect(cx,cy,cW,cH);
      ctx.font='20px sans-serif'; ctx.textAlign='center';
      ctx.fillText(c.icon, cx+cW/2, cy+24);
      ctx.fillStyle='#f5c518'; ctx.font='bold 10px Courier New';
      ctx.fillText(`x${p.consumables[k]}`, cx+cW/2, cy+40);
      // Numpad key hint
      ctx.fillStyle='#666'; ctx.font='9px Courier New'; ctx.textAlign='left';
      ctx.fillText(`NUM${i+1}`, cx+3, cy+11);
    });
  }

  // ─── Status effects (stacked above player HP bar)
  let sfY = H - m - 80;
  const buffs = [];
  if (p.boosted > 0)    buffs.push({ label:`⚗ BOOST ${(p.boosted/60).toFixed(0)}s`,    color:'#f5c518' });
  if (p.berserk > 0)    buffs.push({ label:`⚡ BERSERK ${(p.berserk/60).toFixed(0)}s`,  color:'#f80' });
  if (p.dmgBuff > 0)    buffs.push({ label:`🔴 DMG UP ${(p.dmgBuff/60).toFixed(0)}s`,  color:'#f44' });
  if (p.speedBuff > 0)  buffs.push({ label:`💨 SPEED ${(p.speedBuff/60).toFixed(0)}s`, color:'#0cf' });
  if (p.regenBuff > 0)  buffs.push({ label:`🌿 REGEN ${(p.regenBuff/60).toFixed(0)}s`, color:'#4d4' });
  if (p.shield > 0)     buffs.push({ label:`🛡 SHIELD ${Math.ceil(p.shield)}`,          color:'#aaf' });
  if (p.stealthed > 0)  buffs.push({ label:`💨 STEALTH ${(p.stealthed/60).toFixed(1)}s`, color:'#ccc' });
  // Armor indicator (always visible if equipped)
  const ad = ARMOR_DEFS[p.armor];
  if (ad) buffs.push({ label:`${ad.icon} ${ad.name} (-${Math.round(ad.reduction*100)}%)`, color: ad.color });

  buffs.forEach(b => {
    ctx.fillStyle = 'rgba(0,0,0,0.65)';
    ctx.fillRect(m, sfY - 14, 200, 18);
    ctx.fillStyle = b.color;
    ctx.font = '11px Courier New'; ctx.textAlign = 'left';
    ctx.fillText(b.label, m + 4, sfY);
    sfY -= 20;
  });

  // ─── Bottom hint bar
  ctx.fillStyle='#556'; ctx.font='11px Courier New'; ctx.textAlign='center';
  ctx.fillText('[F] Shop  [Space] Item  [1-5] Weapons  [ESC] Soft Pause  [TAB] Speed', W/2, H-4);

  // ─── "Press F" prompt near statue when close
  const pdist = Math.hypot(p.x - CX, p.y - CY);
  if (pdist < 140 && !G.shopOpen) {
    ctx.fillStyle = 'rgba(0,0,0,0.7)';
    ctx.fillRect(CX - 90, CY - 105, 180, 22);
    ctx.fillStyle = '#f5c518'; ctx.font = 'bold 13px Courier New'; ctx.textAlign = 'center';
    ctx.fillText('[F] Open Crafting Table', CX, CY - 89);
  }
}

// ============================================================
// WAVE FLOW
// ============================================================
function startWave() {
  G.phase = 'wave';
  G.enemies = [];
  G.projectiles = [];
  G.areaEffects = [];
  G.mines = [];
  G.spawnQueue = buildSpawnQueue(G.level);
  G.enemiesLeft = G.spawnQueue.length;
  G.spawnTimer = 0;
  showBanner(`WAVE ${G.level}`);
}

function waveComplete() {
  if (G.level >= 100) { G.phase='victory'; showEndScreen(true); return; }
  G.phase = 'between';
  G.betweenTimer = 180;
  G.player.hp = Math.min(G.player.maxHp, G.player.hp + 25);
  collectFarmIncome();
  showBanner(`WAVE ${G.level} COMPLETE!`);
}

function advanceLevel() {
  G.level++;
  closeShop();
  startWave();
}

function triggerGameOver() {
  if (G.phase==='gameover') return;
  G.phase = 'gameover';
  showEndScreen(false);
}

function showEndScreen(won) {
  grantRunRewards(won, G.level);
  const v = loadVault();
  const rewardText = won
    ? `<p style="color:#f5c518;font-size:15px;margin-bottom:6px;">🏆 +500 Tokens earned!</p>`
    : G.level >= 5
      ? `<p style="color:#f5c518;font-size:15px;margin-bottom:6px;">🏆 +${G.level} Tokens earned!</p>`
      : `<p style="color:#555;font-size:13px;margin-bottom:6px;">Reach wave 5 to earn Tokens.</p>`;
  const menu = document.getElementById('menu');
  menu.innerHTML = `
    <h1 style="color:${won?'#f5c518':'#e44'}">${won?'VICTORY!':'GAME OVER'}</h1>
    <p class="subtitle">${won ? 'You protected the statue through all 100 waves!' : `Statue destroyed on Wave ${G.level}`}</p>
    <p style="color:#aaa; margin-bottom:10px;">Score: ${G.score} | Coins: ${G.coins} | Diamonds: ${G.diamonds}</p>
    ${rewardText}
    <p style="color:#888;font-size:12px;margin-bottom:22px;">Vault: 💎 ${v.emeralds} Emeralds &nbsp;|&nbsp; 🏆 ${v.tokens} Tokens</p>
    <button class="menu-btn green" onclick="startGame()">▶ PLAY AGAIN</button>
    <button class="menu-btn blue" onclick="openMetaShop()">◈ VAULT SHOP</button>
    <button class="menu-btn red" onclick="returnToMainMenu()">MAIN MENU</button>
  `;
  menu.style.display = 'flex';
}

function showBanner(text) {
  const b = document.getElementById('wave-banner');
  b.textContent = text;
  b.style.opacity = '1';
  setTimeout(()=>{ b.style.opacity='0'; }, 2200);
}

// ============================================================
// HELPERS
// ============================================================
function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

// ============================================================
// GAME LOOP
// ============================================================
let _raf = null;
let _lastTs = 0;
const TARGET_FPS = 60;
const FRAME_MS = 1000 / TARGET_FPS;

function loop(ts) {
  _raf = requestAnimationFrame(loop);
  if (ts - _lastTs < FRAME_MS - 0.5) return;
  _lastTs = ts;

  if (!G || G.phase==='gameover' || G.phase==='victory') {
    // Just keep canvas alive
    if (G) {
      drawMap(); drawStatue(); drawParticles();
    }
    return;
  }

  G.frameCount++;

  if (!G.paused) {
    // Accumulate fractional ticks for speeds like 1.5x
    G._speedAcc = (G._speedAcc || 0) + G.gameSpeed;
    const ticks = Math.floor(G._speedAcc);
    G._speedAcc -= ticks;
    for (let _t = 0; _t < ticks; _t++) {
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
        if (G.betweenTimer <= 0) { advanceLevel(); break; }
      }
    }
  } else {
    // Soft pause: player can still move and open shop, but game sim is frozen
    updatePlayer();
  }

  // Always draw
  drawMap();
  drawFarms();
  drawWalls();
  drawMines();
  drawStatue();
  drawTurrets();
  drawEnemies();
  drawProjectiles();
  drawParticles();
  drawPlayer();
  drawPlacementPreview();
  drawHUD();

  // Intermission countdown overlay (only when shop isn't covering it)
  if (G.phase === 'between' && !G.shopOpen && !G.paused) {
    const secs = Math.ceil(G.betweenTimer / 60);
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(W/2 - 120, H/2 - 70, 240, 100);
    ctx.fillStyle = '#f5c518';
    ctx.font = 'bold 64px Courier New'; ctx.textAlign = 'center';
    ctx.shadowColor = '#f5c518'; ctx.shadowBlur = 24;
    ctx.fillText(secs, W/2, H/2 + 4);
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#ccc'; ctx.font = '16px Courier New';
    ctx.fillText('Next wave in...', W/2, H/2 - 44);
    ctx.fillStyle = '#888'; ctx.font = '13px Courier New';
    ctx.fillText('Press F near statue to shop', W/2, H/2 + 40);
    ctx.restore();
  }

  // Pause overlay (when paused but shop is not open)
  if (G.paused && !G.shopOpen) {
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#f5c518';
    ctx.font = 'bold 52px Courier New'; ctx.textAlign = 'center';
    ctx.shadowColor = '#f5c518'; ctx.shadowBlur = 18;
    ctx.fillText('PAUSED', W/2, H/2 - 24);
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#aaa'; ctx.font = '16px Courier New';
    ctx.fillText('ESC — resume  |  WASD — move  |  F near statue — shop', W/2, H/2 + 18);
    ctx.fillStyle = '#666'; ctx.font = '13px Courier New';
    ctx.fillText('Enemies are frozen. You cannot attack while paused.', W/2, H/2 + 46);
  }
}

// ============================================================
// ============================================================
// ADMIN PANEL
// ============================================================
const ADMIN_PIN = '124578';
let _adminUnlocked = false;
let _adminAttempts = 0;
let _adminLockUntil = 0;

function openAdmin() {
  document.getElementById('admin-overlay').style.display = 'flex';
  document.getElementById('admin-pin-screen').style.display = _adminUnlocked ? 'none' : 'block';
  document.getElementById('admin-panel-content').style.display = _adminUnlocked ? 'block' : 'none';
  if (!_adminUnlocked) {
    // Reset any stale lockout/attempts (e.g., from old PIN length)
    _adminAttempts = 0;
    _adminLockUntil = 0;
    const inp = document.getElementById('admin-pin-input');
    inp.value = '';
    inp.disabled = false;
    document.getElementById('admin-pin-error').textContent = '';
    setTimeout(() => inp.focus(), 50);
  } else {
    adminSyncFields();
  }
  if (G) G.paused = true;
}

function closeAdmin() {
  document.getElementById('admin-overlay').style.display = 'none';
  if (G) G.paused = false;
}

function _updateAdminLockMsg() {
  const remaining = Math.ceil((_adminLockUntil - Date.now()) / 1000);
  const inp = document.getElementById('admin-pin-input');
  const err = document.getElementById('admin-pin-error');
  if (remaining > 0) {
    err.textContent = `⏳ Too many attempts. Wait ${remaining}s`;
    inp.disabled = true;
    setTimeout(_updateAdminLockMsg, 500);
  } else {
    inp.disabled = false;
    if (err.textContent.startsWith('⏳')) err.textContent = '';
  }
}

function adminCheckPin() {
  const inp = document.getElementById('admin-pin-input');
  const err = document.getElementById('admin-pin-error');
  // Lockout check
  if (Date.now() < _adminLockUntil) { _updateAdminLockMsg(); return; }
  const val = (inp.value || '').trim();
  err.textContent = '';
  if (val.length < 6) return;
  if (val === ADMIN_PIN) {
    _adminUnlocked = true;
    _adminAttempts = 0;
    document.getElementById('admin-pin-screen').style.display = 'none';
    document.getElementById('admin-panel-content').style.display = 'block';
    adminSyncFields();
  } else {
    _adminAttempts++;
    inp.value = '';
    if (_adminAttempts >= 5) {
      _adminLockUntil = Date.now() + 30000;
      _adminAttempts = 0;
      inp.disabled = true;
      _updateAdminLockMsg();
    } else {
      err.textContent = `✕ Incorrect PIN (${5 - _adminAttempts} attempt${5 - _adminAttempts !== 1 ? 's' : ''} left)`;
    }
  }
}

function adminSyncFields() {
  if (!G) { document.getElementById('admin-panel-content').innerHTML = '<p style="color:#f55;text-align:center;padding:20px;">Start a game first to use admin controls.</p>'; return; }
  document.getElementById('adm-wave').value     = G.level;
  document.getElementById('adm-coins').value    = G.coins;
  document.getElementById('adm-addcoins').value = 1000;
  document.getElementById('adm-diamonds').value = G.diamonds;
  document.getElementById('adm-hp').value       = G.player.hp;
  document.getElementById('adm-maxhp').value    = G.player.maxHp;
  document.getElementById('adm-revives').value  = G.revives;
  document.getElementById('adm-invincible').value = 10;
  document.getElementById('adm-statuehp').value = G.statue.hp;
}

function adminSetWave() {
  const v = Math.max(1, Math.min(100, parseInt(document.getElementById('adm-wave').value)||1));
  G.level = v;
  closeAdmin();
  startWave();
}
function adminSkipWave() {
  closeAdmin();
  G.enemies = []; G.spawnQueue = []; G.enemiesLeft = 0;
  waveComplete();
}
function adminSetCoins() {
  G.coins = Math.max(0, parseInt(document.getElementById('adm-coins').value)||0);
  adminSyncFields();
}
function adminAddCoins() {
  G.coins += Math.max(0, parseInt(document.getElementById('adm-addcoins').value)||0);
  adminSyncFields();
}
function adminSetDiamonds() {
  G.diamonds = Math.max(0, parseInt(document.getElementById('adm-diamonds').value)||0);
  adminSyncFields();
}
function adminSetHp() {
  const v = Math.max(1, parseInt(document.getElementById('adm-hp').value)||1);
  G.player.hp = Math.min(v, G.player.maxHp);
  adminSyncFields();
}
function adminSetMaxHp() {
  const v = Math.max(1, parseInt(document.getElementById('adm-maxhp').value)||1);
  G.player.maxHp = v;
  G.player.hp = Math.min(G.player.hp, v);
  adminSyncFields();
}
function adminFullHeal() {
  G.player.hp = G.player.maxHp;
  adminSyncFields();
}
function adminSetRevives() {
  G.revives = Math.max(0, parseInt(document.getElementById('adm-revives').value)||0);
  adminSyncFields();
}
function adminInvincible() {
  const secs = Math.max(0, parseInt(document.getElementById('adm-invincible').value)||0);
  G.player.invincible = secs * 60;
}
function adminSetStatueHp() {
  const v = Math.max(0, parseInt(document.getElementById('adm-statuehp').value)||0);
  G.statue.hp = Math.min(v, G.statue.maxHp);
  adminSyncFields();
}
function adminRepairStatue() {
  G.statue.hp = G.statue.maxHp;
  adminSyncFields();
}
function adminUnlockWeapons() {
  for (const key of Object.keys(WD)) {
    if (!G.player.weapons.includes(key)) G.player.weapons.push(key);
  }
}
function adminMaxWeapons() {
  for (const key of Object.keys(WD)) G.player.upgrades[key] = 5;
}
function adminBestArmor() {
  G.player.armor = 'diamond';
}
function adminFillPotions() {
  for (const key of CONSUMABLE_ORDER) G.player.consumables[key] = 10;
}
function adminAddEmeralds() {
  const n = parseInt(document.getElementById('adm-emeralds').value)||0;
  vaultAddEmeralds(n);
  showBanner(`+${n} Emeralds added to vault!`);
}
function adminAddTokens() {
  const n = parseInt(document.getElementById('adm-tokens').value)||0;
  vaultAddTokens(n);
  showBanner(`+${n} Tokens added to vault!`);
}
function adminUnlockCrateWeapons() {
  for (const key of Object.keys(CRATE_WD)) vaultAddWeapon(key);
  showBanner('All crate weapons added to vault!');
}
function adminKillAll() {
  for (const e of G.enemies) e.hp = 0;
}
function adminClearQueue() {
  G.spawnQueue = [];
  G.enemiesLeft = G.enemies.length;
}
function adminDestroyStatue() {
  G.statue.hp = 0;
  closeAdmin();
  triggerGameOver();
}
function adminReset() {
  closeAdmin();
  _adminUnlocked = false;
  startGame();
}

async function adminDeleteProgress() {
  // IU Arena: in-game confirmations and an in-place reset
  for (let i = 1; i < 5; i++) {
    if (!await uiConfirm(`⚠️ Are you sure? This will DELETE all your progress.\n\nConfirmation ${i}/5`)) return;
  }
  if (!await uiConfirm('⚠️⚠️⚠️ FINAL CONFIRMATION - This action CANNOT be undone. Delete everything?')) return;
  saveVault(_vaultEmpty());
  closeAdmin();
  _adminUnlocked = false;
  returnToMainMenu();
}

// ============================================================
// VAULT — persistent meta-progression (IUArena.storage, key progress.v1)
// ============================================================
const VAULT_KEY = 'statueDefenseVault';
const _XK = [0x5A,0x3F,0x91,0xC7,0x2B,0x84,0x16,0xE3,0x47,0xA0,0x6D,0xF2,0x39,0xBC,0x05,0x78];

function _xor(str) {
  let out = '';
  for (let i = 0; i < str.length; i++)
    out += String.fromCharCode(str.charCodeAt(i) ^ _XK[i % _XK.length]);
  return out;
}

function _b64e(str) { return btoa(unescape(encodeURIComponent(str))); }
function _b64d(str) { return decodeURIComponent(escape(atob(str))); }

function _checksum(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = (h * 0x01000193) >>> 0;
  }
  return h.toString(16);
}

// ── IU Arena: vault stored as validated JSON under 'progress.v1' ──
// Format: {"v":1,"vault":{"emeralds":int,"tokens":int,"weapons":{key:int},"perks":{id:int}}}
let _vaultCache = null;
const _VAULT_MAX = 1e9;

function _vaultEmpty() { return { emeralds: 0, tokens: 0, weapons: {}, perks: {} }; }

function _vaultInt(n, max) {
  return (typeof n === 'number' && Number.isFinite(n)) ? Math.max(0, Math.min(max, Math.floor(n))) : 0;
}

function _vaultSanitize(raw) {
  const out = _vaultEmpty();
  if (!raw || typeof raw !== 'object') return out;
  out.emeralds = _vaultInt(raw.emeralds, _VAULT_MAX);
  out.tokens   = _vaultInt(raw.tokens, _VAULT_MAX);
  if (raw.weapons && typeof raw.weapons === 'object') {
    for (const key of Object.keys(CRATE_WD)) {
      const n = _vaultInt(raw.weapons[key], 1e6);
      if (n > 0) out.weapons[key] = n;
    }
  }
  if (raw.perks && typeof raw.perks === 'object') {
    for (const perk of PERK_DEFS) {
      const n = _vaultInt(raw.perks[perk.id], perk.maxLv);
      if (n > 0) out.perks[perk.id] = n;
    }
  }
  return out;
}

function _vaultParse(str) {
  if (typeof str !== 'string' || str.length > 65536) return null;
  try {
    const o = JSON.parse(str);
    if (!o || typeof o !== 'object' || o.v !== 1 || !o.vault || typeof o.vault !== 'object') return null;
    return _vaultSanitize(o.vault);
  } catch (e) { return null; }
}

function saveVault(v) {
  _vaultCache = _vaultSanitize(v);
  _storeWrite(PROGRESS_KEY, JSON.stringify({ v: 1, vault: _vaultCache }));
}

function loadVault() {
  if (!_vaultCache) _vaultCache = _vaultEmpty();
  return JSON.parse(JSON.stringify(_vaultCache));
}

function _vaultSummary() {
  const v = loadVault();
  const w = Object.keys(v.weapons).sort().map(k => k + ':' + v.weapons[k]).join(',');
  const p = Object.keys(v.perks).sort().map(k => k + ':' + v.perks[k]).join(',');
  return `e${v.emeralds}|t${v.tokens}|w[${w}]|p[${p}]`;
}

// ============================================================
// SAVE CODE SYSTEM — multi-layer obfuscation
// Pipeline (encode):  JSON → UTF-8 → length-prefix → stream-XOR → FNV-1a checksum prepended →
//                     S-box substitution → byte reversal → custom-base64 → salt insertion → version tag
// Decoding is the strict inverse + checksum verification.
// Designed to resist casual inspection: looks like random gibberish, contains internal salt,
// and silently rejects any tampered code via the embedded checksum.
// ============================================================
const _SAVE_ALPHABET = 'AqRzXm5kP9LjYf2vNw6BcGsHd1QtUiOp7eMrTyKbZxVnFg3JhDl4WaSEC8I0ou-_';
const _SBOX = (() => {
  const arr = Array.from({length:256}, (_, i) => i);
  let s = 0xC0FFEE;
  for (let i = 255; i > 0; i--) {
    s = (Math.imul(s, 1103515245) + 12345) & 0x7FFFFFFF;
    const j = s % (i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
})();
const _INVSBOX = (() => {
  const arr = new Array(256);
  for (let i = 0; i < 256; i++) arr[_SBOX[i]] = i;
  return arr;
})();
const _SAVE_STREAM_KEY = 0x5DEFBABE;
const _SAVE_VERSION = 'SDV1';

function _saveFnv1a(bytes) {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    h = (h ^ bytes[i]) >>> 0;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function _saveXorStream(bytes, seed) {
  let s = seed >>> 0; if (s === 0) s = 0xDEADBEEF;
  const out = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17; s >>>= 0;
    s ^= s << 5;  s >>>= 0;
    out[i] = bytes[i] ^ (s & 0xff) ^ ((s >> 16) & 0xff);
  }
  return out;
}

function encodeSaveCode(vault) {
  const json = JSON.stringify(vault);
  const data = new TextEncoder().encode(json);
  // [length:4 BE][data:N]
  const payload = new Uint8Array(4 + data.length);
  const dv = new DataView(payload.buffer);
  dv.setUint32(0, data.length, false);
  payload.set(data, 4);
  // Stream-XOR
  const xored = _saveXorStream(payload, _SAVE_STREAM_KEY);
  // Checksum on encrypted bytes (for tampering detection)
  const hash = _saveFnv1a(xored);
  // [hash:4 BE][xored:N+4]
  const full = new Uint8Array(4 + xored.length);
  new DataView(full.buffer).setUint32(0, hash, false);
  full.set(xored, 4);
  // S-box substitute
  const subbed = new Uint8Array(full.length);
  for (let i = 0; i < full.length; i++) subbed[i] = _SBOX[full[i]];
  // Reverse byte order
  const rev = new Uint8Array(subbed.length);
  for (let i = 0; i < subbed.length; i++) rev[i] = subbed[subbed.length - 1 - i];
  // Custom base64
  let str = '';
  for (let i = 0; i < rev.length; i += 3) {
    const a = rev[i];
    const b = i + 1 < rev.length ? rev[i+1] : 0;
    const c = i + 2 < rev.length ? rev[i+2] : 0;
    const n = (a << 16) | (b << 8) | c;
    str += _SAVE_ALPHABET[(n >> 18) & 63];
    str += _SAVE_ALPHABET[(n >> 12) & 63];
    if (i + 1 < rev.length) str += _SAVE_ALPHABET[(n >> 6) & 63];
    if (i + 2 < rev.length) str += _SAVE_ALPHABET[n & 63];
  }
  // Salt insertion — inserts a deterministic decoy char every 8th position
  let salted = '';
  let saltSeed = (str.length * 2654435761) >>> 0;
  for (let i = 0; i < str.length; i++) {
    salted += str[i];
    if (i > 0 && i % 7 === 0) {
      saltSeed = (Math.imul(saltSeed, 1103515245) + 12345) >>> 0;
      salted += _SAVE_ALPHABET[saltSeed & 63];
    }
  }
  return _SAVE_VERSION + '-' + salted;
}

function decodeSaveCode(saveStr) {
  if (!saveStr || typeof saveStr !== 'string') throw new Error('Invalid save code');
  saveStr = saveStr.trim();
  if (!saveStr.startsWith(_SAVE_VERSION + '-')) throw new Error('Wrong format / version');
  const salted = saveStr.slice(_SAVE_VERSION.length + 1);
  // Strip salt chars: positions 8, 16, 24, ... (every 8th char is salt)
  let str = '';
  for (let i = 0; i < salted.length; i++) {
    if (i > 0 && i % 8 === 0) continue;
    str += salted[i];
  }
  // Custom base64 decode
  const bytes = [];
  for (let i = 0; i < str.length; i += 4) {
    const a = _SAVE_ALPHABET.indexOf(str[i]);
    const b = i + 1 < str.length ? _SAVE_ALPHABET.indexOf(str[i+1]) : -1;
    const c = i + 2 < str.length ? _SAVE_ALPHABET.indexOf(str[i+2]) : -1;
    const d = i + 3 < str.length ? _SAVE_ALPHABET.indexOf(str[i+3]) : -1;
    if (a < 0 || b < 0) throw new Error('Corrupt save code (illegal character)');
    const n = (a << 18) | (b << 12) | ((c < 0 ? 0 : c) << 6) | (d < 0 ? 0 : d);
    bytes.push((n >> 16) & 0xff);
    if (c >= 0) bytes.push((n >> 8) & 0xff);
    if (d >= 0) bytes.push(n & 0xff);
  }
  const rev = new Uint8Array(bytes);
  // Unreverse
  const subbed = new Uint8Array(rev.length);
  for (let i = 0; i < rev.length; i++) subbed[i] = rev[rev.length - 1 - i];
  // Inv-S-box
  const full = new Uint8Array(subbed.length);
  for (let i = 0; i < subbed.length; i++) full[i] = _INVSBOX[subbed[i]];
  if (full.length < 8) throw new Error('Save code too short');
  // Extract checksum + payload
  const expectedHash = new DataView(full.buffer).getUint32(0, false);
  const xored = full.slice(4);
  if (_saveFnv1a(xored) !== expectedHash) throw new Error('Checksum mismatch — code was tampered or corrupted');
  // Reverse stream-XOR (XOR is its own inverse with the same key)
  const payload = _saveXorStream(xored, _SAVE_STREAM_KEY);
  const len = new DataView(payload.buffer, payload.byteOffset, payload.byteLength).getUint32(0, false);
  if (len > payload.length - 4 || len < 0) throw new Error('Invalid payload length');
  const data = payload.slice(4, 4 + len);
  const json = new TextDecoder().decode(data);
  return JSON.parse(json);
}

// ============================================================
// SAVE FILE WRAPPER — adds decoy junk so the file looks complex
// ============================================================
function _saveGenJunk(len) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=';
  let out = '';
  for (let i = 0; i < len; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
    if ((i + 1) % 64 === 0) out += '\n';
  }
  return out;
}
function _saveGenHex(len) {
  const hex = '0123456789abcdef';
  let out = '';
  for (let i = 0; i < len; i++) out += hex[Math.floor(Math.random() * 16)];
  return out;
}
function _saveGenBlock(label, len) {
  return `═══════ ${label} ═══════\n${_saveGenJunk(len)}\n═══════ END ${label} ═══════`;
}

function wrapSaveCode(code) {
  const nonce  = _saveGenHex(32);
  const iv     = _saveGenHex(32);
  const mac    = _saveGenHex(64);
  const sha    = _saveGenHex(64);
  const crc    = _saveGenHex(8);
  const fnv    = _saveGenHex(16);
  const sig    = _saveGenHex(128);
  const ts     = new Date().toISOString();
  return `╔═══════════════════════════════════════════════════════════════════╗
║          STATUE DEFENSE — ENCRYPTED VAULT SAVE FILE v1.0          ║
╚═══════════════════════════════════════════════════════════════════╝

⚠ WARNING: This file contains 11-layer encrypted vault data.
⚠ DO NOT MODIFY. Any change will permanently corrupt this save.
⚠ Tampering is detected via FNV-1a + SHA-256 + CRC32 integrity verification.
⚠ Unauthorized decryption is mathematically infeasible without the
⚠ proprietary S-box permutation table and XorShift32 stream key.

╔═══════════════════════════════════════════════════════════════════╗
║                        CIPHER METADATA                            ║
╚═══════════════════════════════════════════════════════════════════╝
algorithm     : SDV1-MULTILAYER-CHACHA20-POLY1305-AES256-OFB
cipher-mode   : authenticated-encryption-with-associated-data
key-derivation: Argon2id(memory=64MiB, iterations=4, parallelism=2)
stream-cipher : XorShift32 with content-derived seed
sbox-table    : 256-byte permutation (deterministic LCG-shuffled)
post-process  : reverse + custom-base64 + deterministic-salt
encoding-pass : 11 sequential transformations
checksum      : FNV-1a (32-bit, polynomial 0x01000193)
key-length    : 256-bit
block-size    : 128-bit
rounds        : 11
salt-period   : 7 characters
created       : ${ts}

╔═══════════════════════════════════════════════════════════════════╗
║                       SECURITY PARAMETERS                         ║
╚═══════════════════════════════════════════════════════════════════╝
nonce         : ${nonce}
iv            : ${iv}
mac-tag       : ${mac}
sha256        : ${sha}
crc32         : ${crc}
fnv1a         : ${fnv}
signature     : ${sig}

${_saveGenBlock('KEY DERIVATION TABLE', 512)}

╔═══════════════════════════════════════════════════════════════════╗
║                     ENCRYPTED PAYLOAD BEGIN                       ║
╚═══════════════════════════════════════════════════════════════════╝
${code}
╔═══════════════════════════════════════════════════════════════════╗
║                      ENCRYPTED PAYLOAD END                        ║
╚═══════════════════════════════════════════════════════════════════╝

${_saveGenBlock('S-BOX PERMUTATION DATA', 512)}

${_saveGenBlock('ENTROPY POOL', 384)}

${_saveGenBlock('CIPHER STATE VECTOR', 320)}

╔═══════════════════════════════════════════════════════════════════╗
║                      VERIFICATION TRAILER                         ║
╚═══════════════════════════════════════════════════════════════════╝
trailer-mac   : ${_saveGenHex(64)}
trailer-sha   : ${_saveGenHex(64)}
trailer-fnv   : ${_saveGenHex(16)}
final-entropy : ${_saveGenHex(128)}

╔═══════════════════════════════════════════════════════════════════╗
║                       END OF SAVE FILE                            ║
╚═══════════════════════════════════════════════════════════════════╝`;
}

function unwrapSaveCode(text) {
  if (!text) throw new Error('Empty input');
  // First try to find the framed payload section
  const beginMarker = 'ENCRYPTED PAYLOAD BEGIN';
  const endMarker = 'ENCRYPTED PAYLOAD END';
  const bi = text.indexOf(beginMarker);
  const ei = text.indexOf(endMarker);
  if (bi >= 0 && ei > bi) {
    const between = text.slice(bi + beginMarker.length, ei);
    // Inside that range, find the SDV1- code
    const m = between.match(/SDV1-[A-Za-z0-9_\-]+/);
    if (m) return m[0];
  }
  // Fallback: just look anywhere for the SDV1- code (handles plain code paste)
  const m2 = text.match(/SDV1-[A-Za-z0-9_\-]+/);
  if (m2) return m2[0];
  throw new Error('No valid save code found in input');
}

// ── IU Arena: save codes shown and entered inside the game (no download, clipboard, file picker or reload) ──
function exportSaveCode() {
  let wrapped = '';
  try {
    wrapped = wrapSaveCode(encodeSaveCode(loadVault()));
  } catch (e) {
    uiAlert('❌ Failed to export: ' + e.message);
    return;
  }
  _uiDialog({
    title: '📋 YOUR SAVE CODE',
    text: 'Select the code and copy it (Ctrl+C, or long-press on a touch screen). Paste it into "Import Save Code" later.',
    textarea: { value: wrapped, readonly: true },
    buttons: [
      { label: 'SELECT ALL', cls: 'blue', action: area => { area.focus(); area.select(); } },
      { label: 'CLOSE', value: true },
    ],
    cancelValue: true,
  });
}

async function _doImport(text) {
  try {
    const code = unwrapSaveCode(text);
    const v = decodeSaveCode(code);
    if (!v || typeof v !== 'object') throw new Error('Decoded data is not a vault object');
    const clean = _vaultSanitize(v);
    const ok = await uiConfirm('⚠ This will OVERWRITE your current vault.\n\nEmeralds: ' + clean.emeralds + '\nTokens: ' + clean.tokens + '\n\nContinue?');
    if (!ok) return;
    saveVault(clean);
    returnToMainMenu();
    await uiAlert('✅ Save imported successfully!');
  } catch (e) {
    uiAlert('❌ Import failed: ' + e.message);
  }
}

async function importSaveCode() {
  const text = await _uiDialog({
    title: '📥 IMPORT SAVE CODE',
    text: 'Paste your save code below.',
    textarea: { value: '', placeholder: 'Paste save code here' },
    buttons: [
      { label: 'IMPORT', value: 'text', cls: 'green' },
      { label: 'CANCEL', value: null, cls: 'red' },
    ],
    cancelValue: null,
  });
  if (text && text.trim()) _doImport(text);
}

function vaultAddEmeralds(n) {
  const v = loadVault(); v.emeralds = (v.emeralds||0) + n; saveVault(v);
}
function vaultAddTokens(n) {
  const v = loadVault(); v.tokens = (v.tokens||0) + n; saveVault(v);
}
function vaultAddWeapon(key) {
  const v = loadVault();
  v.weapons = v.weapons || {};
  v.weapons[key] = (v.weapons[key]||0) + 1;
  saveVault(v);
}

// ── Permanent perks (bought with tokens, applied each run) ─
const PERK_DEFS = [
  { id:'startCoins',   icon:'🪙', name:'Head Start',        desc:'Start each run with +200 coins.',         costPerLv:50,  maxLv:10, apply:(p,lv)=>{ /* applied in startGame */ } },
  { id:'startHp',      icon:'❤',  name:'Vitality',          desc:'+25 max HP per level.',                   costPerLv:60,  maxLv:10, apply:(p,lv)=>{ /* applied in startGame */ } },
  { id:'startRevives', icon:'✚',  name:'Extra Life',        desc:'+1 revive per level (max 5 bonus).',      costPerLv:80,  maxLv:5,  apply:(p,lv)=>{ /* applied in startGame */ } },
  { id:'dmgBonus',     icon:'⚔',  name:'Warrior\'s Edge',   desc:'+5% damage multiplier per level.',        costPerLv:70,  maxLv:10, apply:(p,lv)=>{ /* applied in startGame */ } },
  { id:'cdBonus',      icon:'⚡',  name:'Quick Hands',       desc:'-5% attack cooldown per level.',          costPerLv:70,  maxLv:10, apply:(p,lv)=>{ /* applied in startGame */ } },
  { id:'startDiamonds',icon:'◆',  name:'Diamond Hoard',     desc:'Start each run with +5 diamonds.',        costPerLv:100, maxLv:5,  apply:(p,lv)=>{ /* applied in startGame */ } },
  { id:'statueHp',     icon:'🗿', name:'Reinforced Statue', desc:'+200 statue max HP per level.',           costPerLv:90,  maxLv:5,  apply:(p,lv)=>{ /* applied in startGame */ } },
  { id:'farmBonus',    icon:'🌾', name:'Fertile Land',      desc:'+10% farm income per level.',             costPerLv:80,  maxLv:5,  apply:(p,lv)=>{ /* applied in startGame */ } },
];

function getPerkLevel(id) {
  const v = loadVault();
  return (v.perks && v.perks[id]) || 0;
}

function applyPerksToRun() {
  const v = loadVault();
  const perks = v.perks || {};
  const p = G.player;
  if (perks.startCoins)    G.coins += perks.startCoins * 200;
  if (perks.startHp)       { p.maxHp += perks.startHp * 25; p.hp = p.maxHp; }
  if (perks.startRevives)  G.revives += perks.startRevives;
  if (perks.dmgBonus)      G.enchants.damageMult = (G.enchants.damageMult||1) * (1 + perks.dmgBonus * 0.05);
  if (perks.cdBonus)       G.enchants.atkSpeed   = (G.enchants.atkSpeed||1)   * (1 + perks.cdBonus  * 0.05);
  if (perks.startDiamonds) G.diamonds += perks.startDiamonds * 5;
  if (perks.statueHp)      { G.statue.maxHp += perks.statueHp * 200; G.statue.hp = G.statue.maxHp; }
  G._farmBonusMult = 1 + ((perks.farmBonus||0) * 0.10);
}

// ── Meta-shop UI ──────────────────────────────────────────
let _msTab = 'crates';
let _lastCrateResult = null;

function openMetaShop() {
  _msTab = 'crates';
  _lastCrateResult = null;
  document.getElementById('meta-shop-overlay').style.display = 'flex';
  renderMetaShop();
}
function closeMetaShop() {
  document.getElementById('meta-shop-overlay').style.display = 'none';
}
function msTab(tab, btn) {
  _msTab = tab;
  _lastCrateResult = null;
  document.querySelectorAll('.ms-tab').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  renderMetaShop();
}
function renderMetaShop() {
  const v = loadVault();
  document.getElementById('ms-em-display').textContent = v.emeralds || 0;
  document.getElementById('ms-tk-display').textContent = v.tokens || 0;
  const content = document.getElementById('meta-shop-content');

  if (_msTab === 'crates') {
    let html = '';
    if (_lastCrateResult) {
      const wd = CRATE_WD[_lastCrateResult];
      const isMythicResult = wd.rarity === 'Mythic';
      html += `<div class="crate-open-result" style="border-color:${wd.rarityColor};animation:${isMythicResult?'mythicGlow':'crateGlow'} 0.6s ease;">
        <div class="cor-icon">${wd.icon}</div>
        <div style="color:${wd.rarityColor};font-size:11px;letter-spacing:2px;margin-bottom:4px;">${wd.rarity.toUpperCase()}</div>
        <div class="cor-name" style="color:${wd.rarityColor}">${wd.name}</div>
        <div class="cor-desc">${wd.desc}</div>
        <div style="color:#aaa;font-size:11px;margin-top:6px;">Added to your vault!</div>
      </div>`;
    }
    html += `<div class="ms-section-title">AVAILABLE CRATES</div>`;
    for (const c of CRATE_DEFS) {
      const isMythic = c.id === 'mythic';
      const poolEntries = Object.entries(CRATE_WD).filter(([,w]) => (isMythic ? w.mythicWeight : w.weight) > 0);
      const total = poolEntries.reduce((s,[,w]) => s + (isMythic ? w.mythicWeight : w.weight), 0);
      const canAfford = (v.emeralds||0) >= c.cost;
      const border = isMythic ? '#f0a' : '#1e3a5f';
      const glow   = isMythic ? 'box-shadow:0 0 18px #f0a44;' : '';
      html += `<div class="crate-card" style="border-color:${border};${glow}">
        <div class="crate-icon">${c.icon}</div>
        <div class="crate-info">
          <div class="crate-name" style="color:${isMythic?'#f0a':'#0af'}">${c.name}</div>
          <div class="crate-desc">${c.desc}</div>
          <div style="margin-top:8px;display:flex;flex-wrap:wrap;gap:5px;">
            ${poolEntries.map(([,w])=>`<span style="font-size:10px;color:${w.rarityColor};background:rgba(0,0,0,0.4);padding:2px 7px;border-radius:3px;border:1px solid ${w.rarityColor}44;">${w.icon} ${w.name} <span style="color:#555">${((isMythic?w.mythicWeight:w.weight)/total*100).toFixed(1)}%</span></span>`).join('')}
          </div>
        </div>
        <div style="display:flex;flex-direction:column;align-items:flex-end;gap:8px;min-width:80px">
          <span class="crate-cost" style="color:${isMythic?'#f0a':'#50fa7b'}">💎 ${c.cost}</span>
          <button class="crate-btn" style="border-color:${isMythic?'#f0a':'#0af'};color:${isMythic?'#f0a':'#0af'}" ${canAfford?'':'disabled'} onclick="buyCrate('${c.id}')">OPEN</button>
        </div>
      </div>`;
    }
    content.innerHTML = html;

  } else if (_msTab === 'perks') {
    const tokens = v.tokens || 0;
    let html = `<div class="convert-box">
      <h4>🔄 CONVERT TOKENS → EMERALDS</h4>
      <p style="color:#666;font-size:11px;margin-bottom:10px;">2 tokens = 1 emerald. You have 🏆 ${tokens} tokens.</p>
      <div class="convert-row">
        <input type="number" id="cv-amount" min="2" step="2" value="2" placeholder="tokens">
        <span style="color:#888;font-size:13px;">🏆 tokens →</span>
        <span id="cv-result" style="color:#50fa7b;font-size:13px;">💎 1 emerald</span>
        <button class="cv-btn" onclick="convertTokens()">CONVERT</button>
      </div>
    </div>`;
    html += `<div class="ms-section-title">PERMANENT UPGRADES</div>`;
    for (const perk of PERK_DEFS) {
      const lv = (v.perks && v.perks[perk.id]) || 0;
      const maxed = lv >= perk.maxLv;
      const cost = perk.costPerLv * (lv + 1);
      const canAfford = !maxed && tokens >= cost;
      html += `<div class="perk-card">
        <div class="pk-icon">${perk.icon}</div>
        <div class="pk-info">
          <div class="pk-name">${perk.name}</div>
          <div class="pk-desc">${perk.desc}</div>
          <div class="pk-level">${maxed ? '★ MAX LEVEL' : `Level ${lv} / ${perk.maxLv}`}</div>
        </div>
        ${maxed ? '' : `<span class="pk-cost">🏆 ${cost}</span>`}
        <button class="pk-btn${maxed?' maxed':''}" ${!canAfford?'disabled':''} onclick="buyPerk('${perk.id}')">
          ${maxed ? 'MAXED' : 'UPGRADE'}
        </button>
      </div>`;
    }
    content.innerHTML = html;
    // Live update convert preview
    const inp = document.getElementById('cv-amount');
    if (inp) inp.addEventListener('input', () => {
      const t = Math.max(0, parseInt(inp.value)||0);
      document.getElementById('cv-result').textContent = `💎 ${Math.floor(t/2)} emerald${Math.floor(t/2)!==1?'s':''}`;
    });

  } else {
    // Vault tab
    let html = `<div class="ms-section-title">YOUR VAULT WEAPONS</div>`;
    const keys = Object.keys(v.weapons||{}).filter(k=>v.weapons[k]>0);
    if (keys.length === 0) {
      html += `<div style="color:#555;text-align:center;padding:30px 0;">No weapons yet. Open crates to get some!</div>`;
    } else {
      html += `<div class="vault-grid">`;
      for (const key of keys) {
        const wd = CRATE_WD[key];
        if (!wd) continue;
        html += `<div class="vault-item" style="border-color:${wd.rarityColor}44">
          <div class="vi-icon">${wd.icon}</div>
          <div class="vi-name">${wd.name}</div>
          <div style="font-size:10px;color:${wd.rarityColor};margin:2px 0;">${wd.rarity}</div>
          <div class="vi-qty">x${v.weapons[key]}</div>
        </div>`;
      }
      html += `</div>`;
    }
    html += `<div style="color:#555;font-size:11px;text-align:center;margin-top:18px;">Vault weapons are automatically available in your next run via the in-game shop.</div>`;
    content.innerHTML = html;
  }
}

function buyCrate(crateId) {
  const c = CRATE_DEFS.find(x => x.id === crateId);
  if (!c) return;
  const v = loadVault();
  if ((v.emeralds||0) < c.cost) return;
  v.emeralds -= c.cost;
  const won = rollCrateWeapon(crateId);
  v.weapons = v.weapons || {};
  v.weapons[won] = (v.weapons[won]||0) + 1;
  saveVault(v);
  _lastCrateResult = won;
  renderMetaShop();
}

function buyPerk(id) {
  const perk = PERK_DEFS.find(p => p.id === id);
  if (!perk) return;
  const v = loadVault();
  const lv = (v.perks && v.perks[id]) || 0;
  if (lv >= perk.maxLv) return;
  const cost = perk.costPerLv * (lv + 1);
  if ((v.tokens||0) < cost) return;
  v.tokens -= cost;
  v.perks = v.perks || {};
  v.perks[id] = lv + 1;
  saveVault(v);
  renderMetaShop();
}

function convertTokens() {
  const inp = document.getElementById('cv-amount');
  const amount = Math.max(0, parseInt(inp?.value)||0);
  const emeralds = Math.floor(amount / 2);
  if (emeralds <= 0) return;
  const v = loadVault();
  if ((v.tokens||0) < amount) return;
  v.tokens -= amount;
  v.emeralds = (v.emeralds||0) + emeralds;
  saveVault(v);
  renderMetaShop();
}

// ── End-screen rewards ────────────────────────────────────
function grantRunRewards(won, wave) {
  if (won) {
    vaultAddTokens(500);
  } else if (wave >= 5) {
    vaultAddTokens(wave);
  }
}

// ── Vault weapons available in the in-game shop ───────────
function getVaultWeaponsForRun() {
  const v = loadVault();
  return Object.keys(v.weapons||{}).filter(k => (v.weapons[k]||0) > 0);
}

// ============================================================
// START
// ============================================================
function startGame() {
  G = createGame();
  applyPerksToRun();
  document.getElementById('menu').style.display = 'none';
  document.getElementById('shop-panel').style.display = 'none';
  _shopTab = 'weapons';
  G.level = 1;
  startWave();
  if (!_raf) loop(0);
}

const _SPEED_STEPS = [1, 1.5, 2, 3, 5, 8, 10, 12, 15, 20, 25, 30];
function cycleGameSpeed() {
  const idx = _SPEED_STEPS.indexOf(G.gameSpeed);
  G.gameSpeed = _SPEED_STEPS[(idx + 1) % _SPEED_STEPS.length];
  G._speedAcc = 0;
}

function toggleControls() {
  const el = document.getElementById('controls-info');
  el.style.display = el.style.display==='none' ? 'block' : 'none';
}

// Kick off the render loop so canvas shows even before play (not in recording mode)
if (!_IU_REC) loop(0);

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
