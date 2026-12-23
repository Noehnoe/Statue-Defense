# Statue Defense

A 2D wave-defense tower-defense game built with HTML5 Canvas. Protect the ancient statue through 100 waves of increasingly difficult enemies while upgrading weapons, defenses, and your character.

## Features

- **100 Waves of Enemies** — Escalating difficulty with multiple enemy types
- **9 Base Weapons** — Sword, Bow, Crossbow, Flail, Fireball, Molotov, Ice Staff, Lightning Staff, Chakram
- **10 Crate Weapons** — Rare, Epic, and Mythic unlockables with unique mechanics
- **Defensive Turrets** — Place and upgrade defensive structures
- **Farms** — Passive income generation with upgradeable tiers
- **Vault System** — Meta-progression across runs with Emeralds and Tokens
- **Potions & Consumables** — Temporary buffs, healing, and utility items
- **Armor System** — Equip armor for damage reduction
- **Enchantments** — Permanent upgrades to passive stats
- **Game Speed Control** — Play at 1x to 30x speed multiplier
- **Turret Mode** — Transform into a stationary gun and auto-fire
- **Soft Pause** — Pause gameplay while staying able to move and shop

## How to Play

### Controls

- **WASD / Arrow Keys** — Move
- **Mouse Click / Space** — Attack
- **1–9** — Switch weapon
- **Scroll Wheel** — Cycle weapon
- **Numpad 1–9** — Use consumable by slot
- **F** — Open crafting table (near statue, or anywhere when paused)
- **ESC** — Soft pause (freeze enemies, reset speed to 1x, can't move but can shop)
- **Tab** — Cycle game speed (1x–30x)
- **.** (Period) — Toggle turret mode
- **\*** (Asterisk) — Open admin panel (PIN: 6767)

### Objectives

1. **Survive Waves** — Defeat all enemies in each wave to progress
2. **Protect the Statue** — If statue HP reaches 0, game over
3. **Earn Resources** — Collect coins from slain enemies
4. **Upgrade & Buy** — Use coins to enhance weapons, defenses, and character
5. **Run Rewards** — Win = 500 tokens, survive wave 5+ = emeralds (equal to wave number)
6. **Meta Progression** — Spend emeralds in Vault Shop to unlock powerful weapons and perks

## Game Mechanics

### Weapons

Each weapon has different attack types:
- **Melee** — Sword, Reaper Blade (close range cone)
- **Spin** — Flail (360° attack)
- **Ranged** — Bow, Crossbow, Inferno Bow (projectiles)
- **Bounce** — Chakram (bounces between enemies, gains 2 bounces per level, 5% damage decay per bounce)
- **Chain** — Shadow Chain, Storm Staff, Void Blade (chains to nearby enemies)
- **AOE** — Fireball, Molotov (area damage)
- **Dot** — Poison Flask, Lava (damage over time)
- **Freeze** — Ice Staff (slows enemies)

Weapon damage starts at base and scales with upgrades. Each upgrade increases damage, attack speed, and range.

### Vault System

**Emeralds** earned from runs can be spent on:
- **📦 Crates** — Standard (💎10) or Mythic (💎50) drops containing random weapons
- **⭐ Token Shop** — Spend tokens on permanent perks (critical chance, poison resistance, etc.)
- **🎒 My Vault** — View and equip unlocked crate weapons (free equip, permanent ownership)

**Tokens** earned from wins can also convert to emeralds (2 tokens = 1 emerald).

### Game Speed

Press **TAB** to cycle through: 1x, 1.5x, 2x, 3x, 5x, 8x, 10x, 12x, 15x, 20x, 25x, 30x

All mechanics scale proportionally:
- Enemies move and attack faster
- Player and turrets fire faster
- Animations sync to speed

Speed resets to 1x when you press **ESC** (soft pause).

### Defenses & Farms

**Turrets** — Place defensive towers that shoot automatically
- Scales with weapon choice and level
- Higher levels = more damage, faster fire rate

**Farms** — Generate passive coins each wave
- 50% more income per upgrade level (e.g., +12 coins per level for Crop Field)
- 5 tiers: Crop Field, Orchard, Ranch, Gold Mine, Treasury

### Turret Mode

Press **.** (Period) to toggle turret mode:
- Lock position in place
- Auto-fire at nearest enemy
- Can't move, can't manually aim
- Uses the weapon you were holding
- Magenta dashed circle indicator shows turret status

Press **.** again to exit.

## Wave Progression

- **Waves 1–10** — Basic enemies (Goblin, Skeleton, Orc)
- **Waves 11–25** — Intermediate (Troll, Demon, Flying enemies)
- **Waves 26–50** — Advanced (Wraith, Boss variants)
- **Waves 51–100** — Extreme difficulty

Boss enemies spawn at select waves (10, 25, 50, 75, 100) with 2× stats.

## Admin Panel

Access with **\*** key, PIN: **6767**

Locks after 5 failed attempts (30-second cooldown).

### Functions

- **Wave Control** — Set or skip waves
- **Resources** — Add coins, diamonds, emeralds, tokens
- **Player Stats** — Modify HP, revives, invincibility
- **Statue** — Repair or destroy
- **Unlocks** — Unlock all weapons, max upgrades, best armor, fill potions
- **Enemies** — Kill all, clear spawn queue
- **Delete Progress** — 5-step confirmation to permanently delete all vault data

## File Structure

- `index.html` — Complete game (inline CSS + JavaScript, single-file)
- `player.svg` — Player character sprite
- `.pic/` — All weapon and enemy sprites (SVG format)
  - Weapons: sword, bow, crossbow, chakram, flail, fireball, molotov, ice_staff, lightning_staff
  - Crate weapons: sun_lance, inferno_bow, shadow_chain, storm_staff, reaper_blade, etc.
  - Projectiles: arrow, lightning_bolt, ice_shard, cannonball, disc, solar_bolt, fire_arrow, etc.

## Data Persistence

All progress saved to localStorage (key: `statueDefenseVault`):
- Emeralds & Tokens balance
- Unlocked crate weapons
- Purchased perks
- XOR encrypted + FNV-1a checksum (tampering = auto-wipe)

## Performance Notes

- 60 FPS cap with requestAnimationFrame
- Fractional tick accumulator for smooth speed scaling
- Optimized particle system (capped at 4 per hit)
- Enemy homing via `targetId` (guaranteed hit detection)
- Canvas 2D rendering with hardware acceleration

## Features in Detail

- **Weapon Following Mouse** — Weapon stays 10–20px from player, follows cursor direction
- **Random Enemy Eyes** — Pupils look in random directions, change every second
- **Tiny Animated Hands** — Enemies have 3-finger hands that swing up/down
- **Chakram Mechanics** — Guaranteed to hit via homing, bounces with damage decay
- **Soft Pause** — Enemies frozen, player can move (ESC), shop accessible anywhere (F)
- **Space Attack** — Alternative to mouse click for all weapons including ranged

## Credits

Built with vanilla HTML5 Canvas + JavaScript. No external libraries.

## IU Arena version

`index.html` in the repository root is the GitHub Pages game and needs no build. The IU Arena version is generated from it into `arena/`:

- `arena/index.html`, `arena/style.css`, `arena/game.js` and `arena/assets/` (PNG sprites converted from the SVGs, plus the sound effects the game uses)
- Progress (the Vault) is saved through `IUArena.storage` under `progress.v1`. Outside Arena it is kept in temporary memory.
- There are no browser dialogs, downloads, clipboard or page reloads. Save codes are shown and entered in in-game boxes.
- Touch controls on phones and tablets: a joystick to move, and buttons for attack, shop, weapon, item, turret mode, pause and speed.
- `IUArenaTest` hooks and the `IUArenaDemo` recording mode. See `IU-VIDEO.md`.
- The admin panel (PIN, `*` shortcut, commands that give rewards or invincibility) is not in the player build. `node tools/build-arena.mjs --dev` makes a test build with it in `tools/out/arena-dev/`, which is not committed.

Release after every change to `index.html` (Node.js and a Playwright Chromium are needed):

```
cd tools
npm install        # once
npm run release    # rebuilds arena/ and runs all tests
```

Then commit `index.html` and `arena/` together. A plain push without `npm run release` leaves an old `arena/` build, and the Arena players keep the old version. The test `release: arena/ matches a fresh build` catches this.
