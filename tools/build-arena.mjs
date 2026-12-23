// Builds the IU Arena version of Statue Defense into ../arena/
//   node tools/build-arena.mjs
// Source of truth stays the GitHub Pages game: ../index.html, ../.pic/*.svg, ../player.svg, ../.sfx/*.mp3
// The build never changes those files. It:
//   - splits the single-file game into arena/index.html + style.css + game.js
//   - converts the SVG sprites to PNG (arena/assets/img) and declares them as hidden <img> elements
//   - copies only the sound effects the game uses (arena/assets/sfx, ASCII names) as <audio> elements
//   - replaces localStorage with IUArena.storage ('progress.v1'), browser dialogs with in-game dialogs,
//     location.reload() with an in-place reset, and the save-file download/upload with in-game text boxes
//   - adds touch controls, IUArenaTest hooks and the IUArenaDemo recording mode
//   - removes the developer admin panel (PIN, '*' shortcut, reward/invincibility commands) from the player build
//
//   node tools/build-arena.mjs                 → arena/ (player build, committed, sent to IU Arena)
//   node tools/build-arena.mjs --dev           → tools/out/arena-dev/ (keeps the admin panel, for testing only, not committed)
//   node tools/build-arena.mjs --out <dir>     → player build into another folder (used by the freshness test)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const TOOLS = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(TOOLS, '..');
const DEV = process.argv.includes('--dev');
const outArg = process.argv.indexOf('--out');
const OUT = outArg > 0 ? path.resolve(process.argv[outArg + 1]) : DEV ? path.join(TOOLS, 'out', 'arena-dev') : path.join(ROOT, 'arena');
const SRC = path.join(TOOLS, 'arena-src');

const read = p => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const fail = msg => { console.error('BUILD ERROR: ' + msg); process.exit(1); };

function count(hay, needle) {
  let n = 0, i = 0;
  while ((i = hay.indexOf(needle, i)) !== -1) { n++; i += needle.length; }
  return n;
}
function replaceOnce(src, oldText, newText, label) {
  const n = count(src, oldText);
  if (n !== 1) fail(`patch "${label}": expected 1 match, found ${n}`);
  return src.replace(oldText, () => newText);
}
// Replace from startMarker (inclusive) up to endMarker (exclusive).
function replaceRegion(src, startMarker, endMarker, newText, label) {
  if (count(src, startMarker) !== 1) fail(`region "${label}": start marker not unique`);
  const a = src.indexOf(startMarker);
  const b = src.indexOf(endMarker, a);
  if (b < 0) fail(`region "${label}": end marker not found`);
  return src.slice(0, a) + newText + src.slice(b);
}
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// ── 1. Read the original game ───────────────────────────────
const html = read(path.join(ROOT, 'index.html'));
const headM = html.match(/<head>([\s\S]*?)<\/head>/);
const styleM = html.match(/<style>([\s\S]*?)<\/style>/);
const bodyM = html.match(/<body>([\s\S]*?)<script>([\s\S]*?)<\/script>\s*<\/body>/);
if (!headM || !styleM || !bodyM) fail('could not split index.html into head/style/body/script');
if (count(html, '<script') !== 1) fail('expected exactly one <script> in index.html');
let head = headM[1].replace(styleM[0], '');
let body = bodyM[1];
let js = bodyM[2];

// ── 2. Sprites and sounds used by the game ──────────────────
const imgBlockStart = '(function loadImages() {';
const imgBlockEnd = 'IMG.player = playerImg;\n}());';
const imgBlock = js.slice(js.indexOf(imgBlockStart), js.indexOf(imgBlockEnd) + imgBlockEnd.length);
if (!imgBlock.includes('.pic/${file}.svg') || !imgBlock.includes("'./player.svg'")) fail('image loader changed — update build');
const sprites = [...imgBlock.matchAll(/^\s*(\w+):\s*'([\w-]+)',/gm)].map(m => ({ key: m[1], file: m[2] }));
sprites.push({ key: 'player', file: 'player', src: path.join(ROOT, 'player.svg') });
for (const s of sprites) if (!s.src) s.src = path.join(ROOT, '.pic', s.file + '.svg');

const sndBlock = js.slice(js.indexOf('(function loadSounds() {'), js.indexOf('function playSfx('));
const sounds = [...sndBlock.matchAll(/^\s*(\w+):\s*'([^']+)',/gm)].map(m => ({
  key: m[1], name: m[2], src: path.join(ROOT, '.sfx', m[2] + '.mp3'), out: slug(m[2]) + '.mp3',
}));
for (const s of [...sprites, ...sounds]) if (!fs.existsSync(s.src)) fail('missing asset ' + s.src);

// ── 3. Patch the game script ────────────────────────────────
js = js.replace(/^\s*'use strict';\n/, '');
js = replaceOnce(js, imgBlock, `(function loadImages() {
  // IU Arena: sprites are declared in index.html as hidden <img data-sprite> elements
  for (const el of document.querySelectorAll('img[data-sprite]')) IMG[el.dataset.sprite] = el;
}());`, 'image loader');
js = replaceOnce(js, 'const a = new Audio(`.sfx/${file}.mp3`);',
  "const a = document.getElementById('sfx-' + key); // IU Arena: declared <audio> element\n    if (!a) continue;", 'audio loader');
js = replaceOnce(js, 'function playSfx(key) {\n', 'function playSfx(key) {\n  if (_IU_REC) return;\n', 'playSfx');
js = replaceRegion(js, 'function saveVault(v) {',
  '// ============================================================\n// SAVE CODE SYSTEM', read(path.join(SRC, 'vault.js')), 'vault storage');
if (DEV) {
  js = replaceRegion(js, 'function adminDeleteProgress() {', '// ============================================================\n// VAULT', `async function adminDeleteProgress() {
  // IU Arena: in-game confirmations and an in-place reset
  for (let i = 1; i < 5; i++) {
    if (!await uiConfirm(\`⚠️ Are you sure? This will DELETE all your progress.\\n\\nConfirmation \${i}/5\`)) return;
  }
  if (!await uiConfirm('⚠️⚠️⚠️ FINAL CONFIRMATION - This action CANNOT be undone. Delete everything?')) return;
  _vaultReplace(_vaultEmpty());
  closeAdmin();
  _adminUnlocked = false;
  returnToMainMenu();
}

`, 'delete progress');
} else {
  // Player build: no admin panel, PIN, shortcut or commands that grant rewards or invincibility.
  js = replaceRegion(js, '// ADMIN PANEL\n', '// ============================================================\n// VAULT', '', 'admin panel code');
  js = replaceOnce(js, "  // Admin panel\n  if (e.key === '*') { openAdmin(); e.preventDefault(); }\n", '', 'admin shortcut');
  js = replaceOnce(js, "  if (document.getElementById('admin-overlay').style.display !== 'none') { closeAdmin(); return; }\n", '', 'admin escape');
}
js = replaceOnce(js, '// VAULT — persistent meta-progression (localStorage)', '// VAULT — persistent meta-progression (IUArena.storage, key progress.v1)', 'vault comment');
js = replaceRegion(js, 'function exportSaveCode() {', 'function vaultAddEmeralds(n) {', read(path.join(SRC, 'savecode.js')), 'save codes');
// Run rewards are granted once per run, even if the end screen is shown again
js = replaceOnce(js, '  grantRunRewards(won, G.level);\n', '  if (!G._rewardsGranted) { G._rewardsGranted = true; grantRunRewards(won, G.level); }\n', 'reward once');
// Token → emerald exchange: a short local field with maxlength, autocomplete off, digits only (handler via addEventListener)
js = replaceOnce(js, '<input type="number" id="cv-amount" min="2" step="2" value="2" placeholder="tokens">',
  '<input type="text" id="cv-amount" inputmode="numeric" maxlength="9" autocomplete="off" spellcheck="false" value="2" placeholder="tokens" aria-label="Tokens to convert">', 'convert input');
js = replaceOnce(js, "    if (inp) inp.addEventListener('input', () => {\n",
  "    if (inp) inp.addEventListener('input', () => {\n      const digits = inp.value.replace(/\\D/g, '').slice(0, 9);\n      if (digits !== inp.value) inp.value = digits;\n", 'convert input filter');
js = replaceOnce(js, 'onclick="location.reload()">MAIN MENU', 'onclick="returnToMainMenu()">MAIN MENU', 'main menu button');
js = replaceOnce(js, '// Kick off the render loop so canvas shows even before play\nloop(0);',
  '// Kick off the render loop so canvas shows even before play (not in recording mode)\nif (!_IU_REC) loop(0);', 'loop start');
// Child-friendly names for two items (Arena build only)
js = replaceOnce(js, "name:'Molotov',", "name:'Fire Flask',", 'molotov name');
js = replaceOnce(js, "name:'Ender Pearl',", "name:'Warp Pearl',", 'pearl name');

const postlude = replaceOnce(read(path.join(SRC, 'postlude.js')), '/*@ADMIN_RESET@*/',
  DEV ? "const adm = document.getElementById('admin-overlay');\n  if (adm) adm.style.display = 'none';\n  _adminUnlocked = false;" : '', 'admin reset');
const gameJs = read(path.join(SRC, 'prelude.js')) + '\n' + js.trim() + '\n' + postlude;

const forbidden = [/localStorage/, /sessionStorage/, /indexedDB/, /\blocation\./, /\balert\(/, /\bconfirm\(/, /\bprompt\(/,
  /navigator\./, /new Audio\(/, /\.svg\b/, /createObjectURL/, /FileReader/, /\bfetch\(/, /XMLHttpRequest/, /WebSocket/,
  /\beval\(/, /new Function/, /Worker\(/, /window\.open/, /\bimport\s*\(/, /^\s*import\s/m, /https?:\/\//, /document\.cookie/];
if (!DEV) forbidden.push(/admin/i, /ADMIN_PIN/, /124578/, /openAdmin/, /invincib\w*\s*\(/i);
for (const re of forbidden) { const m = gameJs.match(re); if (m) fail("forbidden pattern left in game.js: " + re + " near: " + gameJs.slice(Math.max(0, m.index - 80), m.index + 40)); }

// ── 4. Patch the HTML body ──────────────────────────────────
body = replaceOnce(body, '<button class="menu-btn green" onclick="startGame()">▶ PLAY</button>',
  '<button class="menu-btn green" data-iu-start onclick="startGame()">▶ PLAY</button>', 'start button');
body = replaceOnce(body, '<div style="position:absolute; bottom:30px;', '<div id="save-code-bar" style="position:absolute; bottom:30px;', 'save bar');
if (DEV) body = replaceOnce(body, '<input id="admin-pin-input" type="password"', '<input id="admin-pin-input" type="text" inputmode="numeric"', 'pin input');
else body = replaceRegion(body, '<!-- Admin Panel -->', '<!-- Meta-Shop Overlay -->', '', 'admin panel html');
if (!DEV && /admin|<input/i.test(body)) fail('admin panel or <input> left in player HTML');
if (/<iframe|<form|<a\s|https?:\/\//i.test(body)) fail('iframe/form/link/URL in body');

head = head.replace(/<link[^>]*rel="(icon|shortcut icon|apple-touch-icon|manifest|preconnect|dns-prefetch)"[^>]*>\s*/gi, '');
head = head.trim() + '\n<link rel="stylesheet" href="style.css">';

const touchUI = `<div id="touch-ui">
  <div id="tc-stick"><div id="tc-knob"></div></div>
  <div class="tc-btns">
    <button type="button" class="tc-btn" id="tc-shop" aria-label="Shop">⚒</button>
    <button type="button" class="tc-btn" id="tc-wpn" aria-label="Next weapon">⇄</button>
    <button type="button" class="tc-btn" id="tc-atk" aria-label="Attack">⚔</button>
    <button type="button" class="tc-btn" id="tc-item" aria-label="Use item">🧪</button>
    <button type="button" class="tc-btn" id="tc-turret" aria-label="Turret mode">🗼</button>
    <button type="button" class="tc-btn" id="tc-pause" aria-label="Pause">⏸</button>
    <button type="button" class="tc-btn" id="tc-speed" aria-label="Game speed">⏩</button>
  </div>
</div>`;
const assetTags = [
  ...sprites.map(s => `<img id="img-${s.key}" data-sprite="${s.key}" hidden src="assets/img/${s.file}.png" alt="">`),
  ...sounds.map(s => `<audio id="sfx-${s.key}" preload="auto" src="assets/sfx/${s.out}"></audio>`),
].join('\n');

const outHtml = `<!DOCTYPE html>
<html lang="en">
<head>
${head}
</head>
<body>
${body.trim()}

${touchUI}

<!-- Assets for the canvas and sound effects (read by id) -->
${assetTags}

<script src="game.js"></script>
</body>
</html>
`;

// ── 5. Write files ──────────────────────────────────────────
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'assets', 'img'), { recursive: true });
fs.mkdirSync(path.join(OUT, 'assets', 'sfx'), { recursive: true });
fs.writeFileSync(path.join(OUT, 'index.html'), outHtml);
let css = styleM[1].trim() + '\n' + read(path.join(SRC, 'arena.css'));
if (!DEV) {
  css = css.replace(/(^|\n)[^{}\n]*(#admin|\.admin)[^{}]*\{[^}]*\}/g, '');
  if (/admin/i.test(css)) fail('admin CSS left in player build');
}
fs.writeFileSync(path.join(OUT, 'style.css'), css);
fs.writeFileSync(path.join(OUT, 'game.js'), gameJs);
for (const s of sounds) fs.copyFileSync(s.src, path.join(OUT, 'assets', 'sfx', s.out));

// SVG → PNG (128×128, transparent) in a local headless Chromium
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.setContent('<canvas id="c" width="128" height="128"></canvas>');
  for (const s of sprites) {
    const svg = fs.readFileSync(s.src, 'utf8');
    const dataUrl = await page.evaluate(async svgText => {
      const img = new Image();
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgText);
      await img.decode();
      const c = document.getElementById('c'), g = c.getContext('2d');
      g.clearRect(0, 0, 128, 128);
      g.drawImage(img, 0, 0, 128, 128);
      return c.toDataURL('image/png');
    }, svg);
    fs.writeFileSync(path.join(OUT, 'assets', 'img', s.file + '.png'), Buffer.from(dataUrl.split(',')[1], 'base64'));
  }
} finally { await browser.close(); }

console.log(`${path.relative(ROOT, OUT) || OUT} built (${DEV ? 'dev build with admin panel' : 'player build'}): ${sprites.length} sprites, ${sounds.length} sounds`);
