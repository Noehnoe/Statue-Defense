# Script.js Documentation

**Note:** The game is currently a single-file application (`index.html`). This file describes the JavaScript architecture if refactored into separate modules.

## Game Architecture

### Core Systems

#### 1. **Initialization**
```
createGame() → G (global game state)
```
Sets up:
- Canvas and rendering context
- Game state object with waves, enemies, projectiles, players, defenses
- UI overlays (menu, shop, vault, admin panel)
- Event listeners (keyboard, mouse, wheel)
- Animation loop

#### 2. **Game Loop** (`loop()`)
Main update/render cycle runs at 60 FPS:

```
loop()
  ├─ Tick accumulator (handles game speed scaling)
  │   ├─ updatePlayer()
  │   ├─ updateEnemies()
  │   ├─ updateProjectiles()
  │   ├─ updateTurrets()
  │   ├─ updateWalls()
  │   ├─ updateFarms()
  │   ├─ updateParticles()
  │   └─ updateSpawning()
  │
  └─ Render phase
      ├─ Clear canvas
      ├─ Draw UI elements
      ├─ drawEnemies()
      ├─ drawProjectiles()
      ├─ drawParticles()
      ├─ drawPlayer()
      ├─ drawHUD()
      └─ drawShop() / drawVault() / etc.
```

### State Management

#### **G (Global Game State)**
```javascript
{
  phase: 'menu' | 'wave' | 'between' | 'victory' | 'gameover',
  level: number,           // current wave
  wave: [],                // current wave enemy list
  spawnQueue: [],          // enemies to spawn this wave
  spawnTimer: number,      // spawn interval counter
  enemiesLeft: number,     // enemies remaining to spawn

  player: {
    x, y,                  // position
    w, h,                  // dimensions (28×28 hitbox)
    hp, maxHp,
    weapons: ['sword', ...],
    selWeapon: 0,          // currently selected weapon
    upgrades: { sword: 0, bow: 0, ... },
    atkCd: 0,              // attack cooldown counter
    aimAngle: number,      // direction facing
    turretMode: boolean,   // if true, locked position, auto-fire
    turretWeapon: string,  // weapon to use in turret mode
    // ... buff states (boosted, stealthed, invincible, etc.)
  },

  statue: { x, y, hp, maxHp, size },

  turrets: [ { type, level, x, y, atkCd, ... } ],
  walls: [ { type, level, x, y, hp, maxHp, ... } ],
  farms: [ { type, level, x, y, timer, ... } ],

  enemies: [ { type, hp, maxHp, x, y, speed, atkCd, ... } ],
  projectiles: [ { type, x, y, vx, vy, dmg, timer, ... } ],
  particles: [ { x, y, vx, vy, life, color, ... } ],

  coins: 0,
  diamonds: 0,
  paused: false,
  gameSpeed: 1,          // 1x to 30x
  _speedAcc: 0,          // fractional tick accumulator

  enchants: { ... },     // permanent passive bonuses

  // UI state
  shopOpen: boolean,
  placing: null | { mode: 'turret'|'wall'|'farm', key: string },
}
```

### Key Functions

#### **Player**
- `updatePlayer()` — Movement, potion buffs, HP regen, attack trigger
- `doAttack()` — Determine weapon type, call appropriate handler
- `doMelee()` — Melee/spin attacks, hit detection
- `fireProjectileAt()` — Ranged weapon projectiles
- `drawPlayer()` — Render player sprite, hands, weapon

#### **Enemies**
- `spawnEnemy(type)` — Create enemy at random portal
- `updateEnemies()` — Movement toward statue, attacking, status effects
- `scaleEnemy(type, level)` — Scale enemy stats by wave level
- `drawEnemies()` — Render all enemies with eyes, hands, HP bars
- `applyHit(enemy, dmg, ...)` — Damage enemy, trigger effects

#### **Projectiles**
- `fireProjectileAt()` — Spawn projectile
- `updateProjectiles()` — Movement, homing (for chakram), bouncing
- `bounceChakram()` — Find nearest enemy, set `targetId` for homing
- `drawProjectiles()` — Render projectile trails and sprites

#### **Defenses**
- `placeDefense()` — Add turret/wall/farm to grid
- `updateTurrets()` — Fire projectiles, cooldown
- `updateWalls()` — HP tracking, break detection
- `updateFarms()` — Coin generation each wave
- `farmIncome(farm)` — Calculate passive coins

#### **Shop & Upgrades**
- `openShop()` — Display crafting menu
- `switchShopTab(tab)` — Render weapons/upgrades/potions/armor/defenses/farms/enchants
- `buyItem(key, type)` — Purchase weapon/upgrade/consumable/armor/defense/farm
- `weaponStats(key)` — Get scaled stats for weapon (dmg, range, speed, bounces, etc.)

#### **Vault System**
- `saveVault(v)` — XOR encrypt + checksum, write to localStorage
- `loadVault()` — Read, verify checksum, decrypt vault data
- `vaultAddTokens(amt)`, `vaultAddEmeralds(amt)` — Update currency
- `buyVaultWeapon(key)` — Equip crate weapon (free, permanent)
- `openMetaShop()` — Display vault shop overlay
- `grantRunRewards(won, wave)` — Win = 500 tokens, survive = emeralds

#### **Rendering**
- `drawHUD()` — Coins, diamonds, wave info, speed button, vault shop button
- `drawStatue()` — Main objective, HP bar
- `drawTurrets()` — Defense tower sprites, range indicators
- `drawWalls()` — Wall segments, HP bars
- `drawFarms()` — Farm sprites, coin generation indicators

#### **Admin Panel**
- `openAdmin()` — Show admin overlay, PIN entry
- `adminCheckPin()` — Validate PIN, 5-attempt lockout
- `adminSetWave()`, `adminSetCoins()`, etc. — Cheats
- `adminDeleteProgress()` — 5-step delete confirmation

#### **Input**
- `keydown` listener — Weapon switch (1–9), consumable (Numpad 1–9), TAB (speed), ESC (pause), F (shop), . (turret mode), \* (admin)
- `keyup` listener — Clear key state
- `mouse.down`, `mouse.x`, `mouse.y` — Click + position
- `space`, `mouse.spacePressed` — Attack key

### Constants

#### **Weapon Definitions (WD)**
```javascript
{
  sword: { type:'melee', dmg:12, cd:30, range:45, ... },
  bow: { type:'ranged', dmg:18, cd:35, speed:7, ... },
  ...
}
```

#### **Crate Weapon Definitions (CRATE_WD)**
```javascript
{
  sunlance: { weight:60, mythicWeight:12, rarity:'epic', ... },
  ...
}
```

#### **Crate Loot Table**
- Standard crate: 10 weapons, weighted probabilities
- Mythic crate: 3 exclusive weapons, higher drop rates

#### **Enemy Definitions (ED)**
```javascript
{
  goblin: { baseHp:20, baseDmg:3, baseSpeed:2.5, ... },
  troll: { baseHp:80, baseDmg:12, baseSpeed:1.8, isBoss:true, ... },
  ...
}
```

#### **Armor Definitions (ARMOR_DEFS)**
```javascript
{
  leather: { dmg:0.1, cost:100, ... },
  diamond: { dmg:0.4, cost:2000, ... },
  ...
}
```

#### **Turret/Wall/Farm Definitions (TURRET_DEFS, WALL_DEFS, FARM_DEFS)**
- Base stats, costs, upgrade costs, descriptions

#### **Enchantment Pool (ENCHANTS)**
- Permanent passive bonuses (crit chance, poison damage, move speed, HP regen, etc.)

### Speed Scaling

**Fractional Tick Accumulator:**
```javascript
_SPEED_STEPS = [1, 1.5, 2, 3, 5, 8, 10, 12, 15, 20, 25, 30]
G._speedAcc += G.gameSpeed    // accumulate ticks
ticks = Math.floor(G._speedAcc)
G._speedAcc -= ticks          // keep remainder for next frame
// run simulation `ticks` times (supports fractional speeds like 1.5x)
```

### Projectile Homing (Chakram)

```javascript
bounceChakram(proj)
  ├─ Find nearest enemy not in hitIds
  ├─ Set proj.targetId = nearest.id
  └─ Next frame: steer proj toward target

updateProjectiles()
  ├─ If targetId exists:
  │   ├─ Find target by ID
  │   └─ Steer (dx, dy) toward target
  └─ Apply 5% damage decay on each hit: dmg *= 0.95
```

### Collision Detection

- **Melee:** Cone in direction, range check
- **Projectiles:** Circle-to-circle (proj.size vs enemy.size)
- **Turrets:** Auto-target nearest enemy in range

### Soft Pause Mechanics

When `G.paused = true`:
- Simulation frozen (no updateEnemies, updateProjectiles, etc.)
- `updatePlayer()` still runs (movement allowed)
- Attack blocked: `if (mouse.down && !G.paused) doAttack()`
- Shop accessible: F key opens shop anywhere
- Game speed resets to 1x

### Vault Persistence

```javascript
VAULT_KEY = 'statueDefenseVault'

saveVault(v)
  ├─ Serialize v to JSON
  ├─ XOR cipher with FNV-1a hash
  ├─ Base64 encode
  ├─ Calculate FNV-1a checksum of ciphertext
  └─ localStorage.setItem(VAULT_KEY, checksum + ciphertext)

loadVault()
  ├─ localStorage.getItem(VAULT_KEY)
  ├─ Verify checksum (if mismatch, wipe vault)
  ├─ Base64 decode
  ├─ XOR decipher
  └─ Return vault object or {}
```

### Particle System

```javascript
spawnBurst(x, y, color, count)
  └─ Create `count` particles
      ├─ Random velocity (0–360°)
      ├─ Random lifetime (30–60 frames)
      ├─ Color (often crit flash #ff8 or damage #f33)

updateParticles()
  ├─ Apply velocity + gravity
  ├─ Fade alpha over lifetime
  └─ Remove when life <= 0
```

## Optimization Notes

1. **Particle Cap** — Hardcoded to 4 per hit (no scaling with damage)
2. **Enemy Spawn Interval** — `Math.max(12, 70 - level*0.8)` frames
3. **Canvas Translate/Restore** — Minimal context saves for player/enemy/turret drawing
4. **Projectile Homing** — O(n) search per frame, but small n (usually <20 projectiles)
5. **Enemy Grid** — No spatial partitioning (acceptable for ~50 enemies on 1280×960 canvas)

## Future Refactoring

If extracted from single file:

```
src/
  ├─ main.js          (initialization, game loop, state)
  ├─ player.js        (player movement, attacks, drawing)
  ├─ enemies.js       (enemy logic, drawing)
  ├─ projectiles.js   (projectile movement, homing, bouncing)
  ├─ defenses.js      (turrets, walls, farms)
  ├─ ui/
  │   ├─ menu.js
  │   ├─ shop.js
  │   ├─ vault.js
  │   ├─ admin.js
  │   └─ hud.js
  ├─ data/
  │   ├─ weapons.js
  │   ├─ enemies.js
  │   ├─ armor.js
  │   └─ vault.js
  └─ utils/
      ├─ math.js
      ├─ storage.js
      └─ constants.js
```

## Debugging Tips

- Admin panel (PIN: 6767) allows instant cheats
- Console: `G` to inspect game state, `G.enemies` to list enemies
- Space/click while turret mode active = auto-fire nearest
- ESC soft pause = pause enemies while keeping player responsive

