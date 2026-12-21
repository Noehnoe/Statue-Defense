// Tests for the IU Arena build (arena/). Not part of the release build.
//   node tools/build-arena.mjs && node tools/test-arena.mjs
// Writes an offline single-file copy and screenshots to tools/out/ (ignored by git).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const TOOLS = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(TOOLS, '..');
const ARENA = path.join(ROOT, 'arena');
const OUT = path.join(TOOLS, 'out');
fs.mkdirSync(path.join(OUT, 'demo'), { recursive: true });

const results = [];
async function test(name, fn, ms = 60000) {
  const t0 = Date.now();
  try {
    await Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout ' + ms + ' ms')), ms))]);
    results.push([true, name]); console.log(`PASS  ${name}  (${Date.now() - t0} ms)`);
  } catch (e) {
    results.push([false, name, e.message]); console.log(`FAIL  ${name}\n      ${e.message}`);
  }
}
const assert = (c, msg) => { if (!c) throw new Error(msg); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ── 1. Static checks: paths, case, formats, sizes, dependencies ──
function listFiles(dir) {
  const out = [];
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) out.push(...listFiles(p)); else out.push(p);
  }
  return out;
}
// Exact-case existence check (Windows file systems ignore case)
function existsExact(rel) {
  let dir = ARENA;
  for (const part of rel.split('/')) {
    if (!fs.existsSync(dir) || !fs.readdirSync(dir).includes(part)) return false;
    dir = path.join(dir, part);
  }
  return true;
}
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', woff: 'font/woff', woff2: 'font/woff2' };

await test('static: files, paths, case, formats, sizes, forbidden APIs', async () => {
  const files = listFiles(ARENA);
  const rels = files.map(f => path.relative(ARENA, f).split(path.sep).join('/'));
  assert(files.length <= 96, `too many files: ${files.length}`);
  const total = files.reduce((s, f) => s + fs.statSync(f).size, 0);
  assert(total <= 16 * 1024 * 1024, `too large: ${total}`);
  for (const r of rels) {
    assert(/^[a-z0-9_\-./]+$/.test(r), `non-simple filename: ${r}`);
    const ext = r.split('.').pop();
    assert(['html', 'css', 'js'].includes(ext) || MIME[ext], `format not allowed: ${r}`);
  }
  const html = fs.readFileSync(path.join(ARENA, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(ARENA, 'style.css'), 'utf8');
  const js = fs.readFileSync(path.join(ARENA, 'game.js'), 'utf8');
  assert(/^<!DOCTYPE html>/i.test(html) && /<meta charset="UTF-8">/i.test(html), 'not a full UTF-8 HTML document');
  assert(html.includes('<link rel="stylesheet" href="style.css">'), 'stylesheet link missing');
  assert(/<script src="game.js"><\/script>\s*<\/body>/.test(html), 'game.js must be the last element of body');
  assert((html.match(/<script/g) || []).length === 1, 'only one script tag expected');
  assert(!/\b(async|defer|type="module")/.test(html.match(/<script[^>]*>/)[0]), 'async/defer/module script');
  assert(html.includes('data-iu-start'), 'no data-iu-start');
  const refs = [...html.matchAll(/\b(?:src|href)="([^"]+)"/g)].map(m => m[1])
    .concat([...css.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)].map(m => m[1]));
  for (const r of refs) {
    assert(!/^(https?:|\/\/|data:|\/)/.test(r), `non-relative reference: ${r}`);
    assert(existsExact(r), `missing or wrong case: ${r}`);
  }
  const used = new Set(['index.html', ...refs]);
  for (const r of rels) assert(used.has(r), `unreferenced file shipped: ${r}`);
  const text = html + css + js;
  const bad = [/localStorage/, /sessionStorage/, /indexedDB/, /\blocation\./, /\balert\(/, /\bconfirm\(/, /\bprompt\(/,
    /navigator\./, /\bfetch\(/, /XMLHttpRequest/, /WebSocket/, /EventSource/, /\beval\(/, /new Function/, /Worker\(/,
    /window\.open/, /\bimport\s*\(/, /^\s*import\s/m, /https?:\/\//, /<iframe/i, /<form/i, /<a\s/i, /document\.cookie/,
    /\btop\./, /\bparent\./, /window\.top/, /requestFullscreen/, /serviceWorker/, /manifest/, /rel="icon"/, /preconnect/];
  for (const re of bad) assert(!re.test(text), `forbidden pattern ${re}`);
  assert(!/\b(new Audio\(|\.src\s*=)/.test(js), 'assets loaded dynamically from JS');
});

// ── 2. Offline single-file copy with inlined assets ──
let INLINE = '';
await test('inline: build offline single-file copy', async () => {
  let html = fs.readFileSync(path.join(ARENA, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(ARENA, 'style.css'), 'utf8');
  const js = fs.readFileSync(path.join(ARENA, 'game.js'), 'utf8');
  html = html.replace('<link rel="stylesheet" href="style.css">', () => `<style>\n${css}\n</style>`);
  html = html.replace(/ src="(assets\/[^"]+)"/g, (m, rel) => {
    const ext = rel.split('.').pop();
    return ` src="data:${MIME[ext]};base64,${fs.readFileSync(path.join(ARENA, rel)).toString('base64')}"`;
  });
  html = html.replace('<script src="game.js"></script>', () => `<script>\n${js.replace(/<\/script/gi, '<\\/script')}\n</script>`);
  assert(!/ src="assets\//.test(html), 'asset left un-inlined');
  assert(Buffer.byteLength(html) <= 16 * 1024 * 1024, 'inlined copy over 16 MiB');
  fs.writeFileSync(path.join(OUT, 'arena-inline.html'), html);
  INLINE = html;
});

const browser = await chromium.launch();

// ── 3. IU launch check (verbatim logic from the IU instructions) ──
async function checkLaunch(browser, html, touch) {
  const viewport = touch ? {width:390,height:844} : {width:1280,height:720}
  const ctx = await browser.newContext({viewport, hasTouch:touch, isMobile:touch, offline:true, serviceWorkers:'block'})
  try {
    const page = await ctx.newPage(), issues = []
    page.setDefaultTimeout(5000)
    page.on('pageerror', e => issues.push(e.name))
    page.on('dialog', d => { issues.push('dialog'); d.dismiss().catch(()=>{}) })
    await ctx.route('**/*', route => { issues.push('external'); return route.abort() })
    await page.setContent('<meta name="viewport" content="width=device-width, initial-scale=1"><body style="margin:0"><iframe sandbox="allow-scripts" style="border:0;width:100vw;height:100vh"></iframe>')
    const [f] = await Promise.all([
      page.waitForEvent('framenavigated', {predicate: frame => frame.url()==='about:srcdoc'}),
      page.locator('iframe').evaluate((f, code) => { f.srcdoc = code }, html)
    ])
    await f.waitForLoadState()
    const state = () => f.evaluate(async () => {
      const value = await globalThis.IUArenaTest.state()
      if (!['string','number','boolean'].includes(typeof value)) throw Error('state')
      return String(value).slice(0,512)
    })
    const before = await state()
    const start = f.locator('[data-iu-start]').first()
    const r = await start.count() ? await start.boundingBox() : null
    const x = r ? r.x+r.width/2 : viewport.width/2
    const y = r ? r.y+r.height/2 : viewport.height/2
    if (touch) await page.touchscreen.tap(x,y)
    else { await page.mouse.click(x,y); await page.keyboard.press('ArrowRight') }
    await page.waitForTimeout(700)
    if (before === await state()) issues.push('input')
    if (await f.evaluate(() => document.documentElement.scrollWidth > innerWidth+5)) issues.push('width')
    if (issues.length) throw Error(viewport.width+' '+issues.join(', '))
  } finally { await ctx.close() }
}
await test('IU checkLaunch desktop 1280×720', () => checkLaunch(browser, INLINE, false), 30000);
await test('IU checkLaunch touch 390×844', () => checkLaunch(browser, INLINE, true), 30000);

// Shared harness: the game in a sandboxed srcdoc iframe, offline, errors collected.
async function openGame(html, { touch = false, prelude = '' } = {}) {
  const viewport = touch ? { width: 390, height: 844 } : { width: 1280, height: 720 };
  const ctx = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch, offline: true, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const issues = [];
  page.on('pageerror', e => issues.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') issues.push('console: ' + m.text()); });
  page.on('dialog', d => { issues.push('dialog'); d.dismiss().catch(() => {}); });
  await ctx.route('**/*', route => { issues.push('external: ' + route.request().url()); return route.abort(); });
  await page.setContent('<meta name="viewport" content="width=device-width, initial-scale=1"><body style="margin:0"><iframe sandbox="allow-scripts" style="border:0;width:100vw;height:100vh"></iframe>');
  const code = prelude ? html.replace('<head>', '<head>\n<script>' + prelude + '</script>') : html;
  const [f] = await Promise.all([
    page.waitForEvent('framenavigated', { predicate: fr => fr.url() === 'about:srcdoc' }),
    page.locator('iframe').evaluate((el, c) => { el.srcdoc = c; }, code),
  ]);
  await f.waitForLoadState();
  return { ctx, page, f, issues, viewport };
}
const st = f => f.evaluate(() => globalThis.IUArenaTest.state());
async function clickIn(page, f, selector) {
  await f.locator(selector).first().scrollIntoViewIfNeeded();
  const b = await f.locator(selector).first().boundingBox();
  assert(b, 'not visible: ' + selector);
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
}
async function tapIn(page, f, selector) {
  await f.locator(selector).first().scrollIntoViewIfNeeded();
  const b = await f.locator(selector).first().boundingBox();
  assert(b, 'not visible: ' + selector);
  await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
}
const noWidthOverflow = f => f.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 5);

// ── 4. Real play sequence, desktop ──
await test('play desktop: start, move, fight, shop, game over, main menu, replay', async () => {
  const { ctx, page, f, issues } = await openGame(INLINE);
  try {
    assert((await st(f)) === 'menu', 'not on menu at start');
    const snd = await f.evaluate(() => ['swordSwing', 'swordHit', 'itemUpgrade'].map(k => {
      const a = document.getElementById('sfx-' + k); return a && !a.error && a.readyState >= 1 && a.duration > 0;
    }));
    assert(snd.every(Boolean), 'sound not decodable: ' + snd);
    const imgs = await f.evaluate(() => Object.entries(IMG).filter(([, i]) => !(i.complete && i.naturalWidth)).map(([k]) => k));
    assert(imgs.length === 0, 'sprites not loaded: ' + imgs);
    await clickIn(page, f, '[data-iu-start]');
    await page.keyboard.down('KeyD'); await sleep(400); await page.keyboard.up('KeyD');
    let s = await st(f);
    assert(s.startsWith('play|wave1|wave|'), 'not playing: ' + s);
    const x1 = await f.evaluate(() => G.player.x);
    assert(x1 > 640 + 40, 'player did not move right: ' + x1);
    // Fight: hold the mouse on the nearest enemy for a few seconds (real mouse input)
    const canvasBox = await f.locator('#gameCanvas').boundingBox();
    const toScreen = (gx, gy) => [canvasBox.x + gx * canvasBox.width / 1280, canvasBox.y + gy * canvasBox.height / 960];
    let killedAny = false;
    for (let i = 0; i < 60 && !killedAny; i++) {
      const target = await f.evaluate(() => {
        const p = G.player; let best = null, bd = 1e9;
        for (const e of G.enemies) { const d = Math.hypot(e.x - p.x, e.y - p.y); if (d < bd) { bd = d; best = e; } }
        return best && { x: best.x, y: best.y, d: bd };
      });
      if (target) {
        // walk toward it with WASD, attack with the mouse
        const p = await f.evaluate(() => ({ x: G.player.x, y: G.player.y }));
        const k = [];
        if (target.d > 45) {
          if (target.x > p.x + 10) k.push('KeyD'); if (target.x < p.x - 10) k.push('KeyA');
          if (target.y > p.y + 10) k.push('KeyS'); if (target.y < p.y - 10) k.push('KeyW');
        }
        for (const key of k) await page.keyboard.down(key);
        const [mx, my] = toScreen(target.x, target.y);
        await page.mouse.move(mx, my); await page.mouse.down(); await sleep(150); await page.mouse.up();
        for (const key of k) await page.keyboard.up(key);
      } else await sleep(150);
      killedAny = await f.evaluate(() => G.score > 0);
    }
    assert(killedAny, 'no enemy defeated with real input');
    // Shop: walk back to the statue and press F
    await f.evaluate(() => 0);
    for (let i = 0; i < 40; i++) {
      const p = await f.evaluate(() => ({ x: G.player.x, y: G.player.y }));
      if (Math.hypot(p.x - 640, p.y - 480) < 120) break;
      const k = [];
      if (p.x < 630) k.push('KeyD'); if (p.x > 650) k.push('KeyA'); if (p.y < 470) k.push('KeyS'); if (p.y > 490) k.push('KeyW');
      for (const key of k) await page.keyboard.down(key); await sleep(60); for (const key of k) await page.keyboard.up(key);
    }
    await page.keyboard.press('KeyF');
    s = await st(f);
    assert(s.startsWith('shop|'), 'shop did not open: ' + s);
    await page.screenshot({ path: path.join(OUT, 'desktop-shop.png') });
    await clickIn(page, f, '#close-shop');
    assert((await st(f)).startsWith('play|'), 'shop did not close');
    // Game over through the game's own admin panel (PIN entry), then MAIN MENU resets in place
    await page.keyboard.press('Shift+Digit8');
    await f.locator('#admin-pin-input').fill('124578');
    await sleep(100);
    assert(await f.locator('#admin-panel-content').isVisible(), 'admin panel did not unlock');
    await clickIn(page, f, 'button[onclick="adminDestroyStatue()"]');
    await sleep(200);
    assert(await f.evaluate(() => G.phase) === 'gameover', 'not game over');
    assert((await st(f)).startsWith('menu|'), 'end screen not shown');
    await page.screenshot({ path: path.join(OUT, 'desktop-gameover.png') });
    await clickIn(page, f, 'button[onclick="returnToMainMenu()"]');
    await sleep(100);
    assert((await st(f)) === 'menu', 'main menu not restored: ' + await st(f));
    assert(await f.locator('[data-iu-start]').count() === 1, 'start control missing after reset');
    await clickIn(page, f, '[data-iu-start]');
    await page.keyboard.press('ArrowRight');
    await sleep(300);
    assert((await st(f)).startsWith('play|wave1|wave|'), 'replay failed');
    assert(issues.length === 0, issues.join('; '));
  } finally { await ctx.close(); }
}, 90000);

// ── 5. Real play sequence, touch ──
await test('play touch: start, joystick, attack button, shop button, menus fit 390 px', async () => {
  const { ctx, page, f, issues } = await openGame(INLINE, { touch: true });
  try {
    await page.screenshot({ path: path.join(OUT, 'touch-menu.png') });
    assert(await noWidthOverflow(f), 'menu wider than screen');
    await tapIn(page, f, '[data-iu-start]');
    await sleep(400);
    assert((await st(f)).startsWith('play|'), 'not playing');
    assert(await f.locator('#tc-stick').isVisible(), 'touch controls hidden');
    const sb = await f.locator('#tc-stick').boundingBox();
    const x0 = await f.evaluate(() => G.player.x);
    // drag joystick to the right
    const pd = (type, x, y) => f.locator('#tc-stick').dispatchEvent(type, { pointerId: 7, clientX: x, clientY: y, pointerType: 'touch', isPrimary: true, bubbles: true });
    await pd('pointerdown', sb.x + sb.width * 0.95, sb.y + sb.height / 2);
    await sleep(500);
    await pd('pointerup', sb.x + sb.width * 0.95, sb.y + sb.height / 2);
    const x1 = await f.evaluate(() => G.player.x);
    assert(x1 > x0 + 40, `joystick did not move player (${x0} → ${x1})`);
    // hold ATTACK until something is defeated
    const ab = f.locator('#tc-atk');
    await ab.dispatchEvent('pointerdown', { pointerId: 8, pointerType: 'touch', bubbles: true });
    let ok = false;
    for (let i = 0; i < 40 && !ok; i++) {
      // walk toward nearest enemy with the joystick
      const dir = await f.evaluate(() => {
        const p = G.player; let best = null, bd = 1e9;
        for (const e of G.enemies) { const d = Math.hypot(e.x - p.x, e.y - p.y); if (d < bd) { bd = d; best = e; } }
        if (!best || bd < 45) return null; const d = Math.hypot(best.x - p.x, best.y - p.y);
        return [(best.x - p.x) / d, (best.y - p.y) / d];
      });
      if (dir) {
        await pd('pointerdown', sb.x + sb.width * (0.5 + dir[0] * 0.45), sb.y + sb.height * (0.5 + dir[1] * 0.45));
        await sleep(200);
        await pd('pointerup', 0, 0);
      } else await sleep(200);
      ok = await f.evaluate(() => G.score > 0);
    }
    await ab.dispatchEvent('pointerup', { pointerId: 8, pointerType: 'touch', bubbles: true });
    assert(ok, 'attack button defeated no enemy');
    await page.screenshot({ path: path.join(OUT, 'touch-play.png') });
    // walk to statue and open the shop with the button
    for (let i = 0; i < 30; i++) {
      const p = await f.evaluate(() => ({ x: G.player.x, y: G.player.y }));
      const d = Math.hypot(640 - p.x, 480 - p.y); if (d < 110) break;
      await pd('pointerdown', sb.x + sb.width * (0.5 + (640 - p.x) / d * 0.45), sb.y + sb.height * (0.5 + (480 - p.y) / d * 0.45));
      await sleep(80); await pd('pointerup', 0, 0);
    }
    await f.locator('#tc-shop').dispatchEvent('pointerdown', { pointerId: 9, pointerType: 'touch', bubbles: true });
    await sleep(100);
    assert((await st(f)).startsWith('shop|'), 'shop button did not open shop: ' + await st(f));
    assert(await noWidthOverflow(f), 'shop wider than screen');
    await page.screenshot({ path: path.join(OUT, 'touch-shop.png') });
    await tapIn(page, f, '#close-shop');
    // Vault shop on the menu after a reset
    await f.evaluate(() => returnToMainMenu());
    await tapIn(page, f, 'button[onclick="openMetaShop()"]');
    await sleep(100);
    assert(await noWidthOverflow(f), 'vault shop wider than screen');
    await page.screenshot({ path: path.join(OUT, 'touch-vault.png') });
    assert(issues.length === 0, issues.join('; '));
  } finally { await ctx.close(); }
}, 90000);

// ── 6. Personal progress via IUArena.storage (mocked like the platform API) ──
const mockIU = (initial, async) => `
  (function(){
    const data = new Map(Object.entries(${JSON.stringify(initial || {})}));
    let rev = 0; const handlers = {};
    globalThis.__iuWrites = [];
    globalThis.IUArena = {
      storage: {
        getItem(k) { const v = data.has(k) ? data.get(k) : null; return ${async ? 'Promise.resolve(v)' : 'v'}; },
        setItem(k, v) { data.set(k, String(v)); globalThis.__iuWrites.push([k, String(v)]); rev++;
          setTimeout(() => (handlers.saved || []).forEach(h => h({ rev })), 0); ${async ? 'return Promise.resolve();' : ''} },
      },
      on(ev, h) { (handlers[ev] = handlers[ev] || []).push(h); },
      join() { throw new Error('solo game must not join rooms'); }, send() { throw new Error('no send'); },
    };
    globalThis.__iuDump = () => Object.fromEntries(data);
  })();`;

for (const asyncStore of [false, true]) {
  await test(`progress: change, save, fresh window restores it (${asyncStore ? 'async' : 'sync'} storage)`, async () => {
    // Window 1: earn emeralds through the admin panel, buy a crate in the Vault Shop
    const w1 = await openGame(INLINE, { prelude: mockIU({}, asyncStore) });
    let dump, prog1;
    try {
      const p0 = await w1.f.evaluate(() => IUArenaTest.progress());
      assert(p0 === 'e0|t0|w[]|p[]', 'fresh vault not empty: ' + p0);
      // The admin panel opens during a run ('*'); emeralds go to the vault, then the run ends
      await clickIn(w1.page, w1.f, '[data-iu-start]');
      await w1.page.keyboard.press('Shift+Digit8');
      await w1.f.locator('#admin-pin-input').fill('124578');
      await w1.f.locator('#adm-emeralds').fill('60');
      await clickIn(w1.page, w1.f, 'button[onclick="adminAddEmeralds()"]');
      await clickIn(w1.page, w1.f, 'button[onclick="adminDestroyStatue()"]');
      await sleep(100);
      // End screen → Vault Shop → open a Standard Crate
      await clickIn(w1.page, w1.f, '#menu button[onclick="openMetaShop()"]');
      await sleep(100);
      await clickIn(w1.page, w1.f, `button[onclick="buyCrate('standard')"]`);
      await sleep(100);
      prog1 = await w1.f.evaluate(() => IUArenaTest.progress());
      assert(/^e50\|t0\|w\[\w+:1\]\|p\[\]$/.test(prog1), 'crate purchase not in progress: ' + prog1);
      const saved = await w1.f.evaluate(() => IUArenaTest.save());
      assert(saved === prog1, 'save() result differs');
      await sleep(50);
      assert(await w1.f.evaluate(() => _iuSavedRev) > 0, 'saved event not received');
      dump = await w1.f.evaluate(() => __iuDump());
      const keys = Object.keys(dump);
      assert(keys.length === 1 && keys[0] === 'progress.v1', 'unexpected keys: ' + keys);
      assert(dump['progress.v1'].length < 512 * 1024, 'checkpoint too large');
      assert(w1.issues.length === 0, w1.issues.join('; '));
    } finally { await w1.ctx.close(); }
    // Window 2: fresh, before any input
    const w2 = await openGame(INLINE, { prelude: mockIU(dump, asyncStore) });
    try {
      const prog2 = await w2.f.evaluate(() => IUArenaTest.progress());
      assert(prog2 === prog1, `fresh window progress ${prog2} != ${prog1}`);
      assert(await w2.f.evaluate(() => __iuWrites.length) === 0, 'fresh window wrote before input');
      assert(w2.issues.length === 0, w2.issues.join('; '));
    } finally { await w2.ctx.close(); }
  });
}

await test('progress: corrupt or out-of-range checkpoint is validated', async () => {
  const cases = [
    ['not json', 'e0|t0|w[]|p[]'],
    [JSON.stringify({ v: 2, vault: { emeralds: 5 } }), 'e0|t0|w[]|p[]'],
    [JSON.stringify({ v: 1, vault: { emeralds: -5, tokens: 1e20, weapons: { nope: 3, sunlance: 2.7 }, perks: { startHp: 99, bad: 1 } } }),
      'e0|t1000000000|w[sunlance:2]|p[startHp:10]'],
  ];
  for (const [raw, expect] of cases) {
    const w = await openGame(INLINE, { prelude: mockIU({ 'progress.v1': raw }, false) });
    try {
      const p = await w.f.evaluate(() => IUArenaTest.progress());
      assert(p === expect, `for ${raw.slice(0, 40)}: ${p} != ${expect}`);
      assert(w.issues.length === 0, w.issues.join('; '));
    } finally { await w.ctx.close(); }
  }
});

await test('progress: without IUArena (GitHub Pages / preview) runs on temporary memory', async () => {
  const w = await openGame(INLINE);
  try {
    assert(await w.f.evaluate(() => typeof globalThis.IUArena) === 'undefined', 'IUArena unexpectedly present');
    assert(await w.f.evaluate(() => IUArenaTest.progress()) === 'e0|t0|w[]|p[]', 'progress not empty');
    assert(await w.f.evaluate(() => IUArenaTest.save()) === 'e0|t0|w[]|p[]', 'save failed');
    assert(await w.f.evaluate(() => typeof globalThis.IUArenaDemo) === 'undefined', 'demo registered without flag');
    assert(w.issues.length === 0, w.issues.join('; '));
  } finally { await w.ctx.close(); }
});

await test('save codes: export and import through in-game dialogs', async () => {
  const w = await openGame(INLINE, { prelude: mockIU({ 'progress.v1': JSON.stringify({ v: 1, vault: { emeralds: 33, tokens: 7, weapons: { voidblade: 1 }, perks: {} } }) }, false) });
  try {
    await clickIn(w.page, w.f, 'button[onclick="exportSaveCode()"]');
    const code = await w.f.locator('.iu-dialog-text').inputValue();
    assert(code.length > 50, 'no save code shown');
    await clickIn(w.page, w.f, '.iu-dialog button:has-text("CLOSE")');
    await w.f.evaluate(() => saveVault(_vaultEmpty()));
    await clickIn(w.page, w.f, 'button[onclick="importSaveCode()"]');
    await w.f.locator('.iu-dialog-text').fill(code);
    await clickIn(w.page, w.f, '.iu-dialog button:has-text("IMPORT")');
    await clickIn(w.page, w.f, '.iu-dialog button:has-text("YES")');
    await clickIn(w.page, w.f, '.iu-dialog button:has-text("OK")');
    const p = await w.f.evaluate(() => IUArenaTest.progress());
    assert(p === 'e33|t7|w[voidblade:1]|p[]', 'import did not restore: ' + p);
    assert(w.issues.length === 0, w.issues.join('; '));
  } finally { await w.ctx.close(); }
});

// ── 7. Recording mode ──
const EFFECTS = new Set(['engine', 'pass', 'boost', 'switch', 'ring', 'jump', 'hit', 'finish', 'skid', 'lift', 'block', 'bridge', 'blade']);
async function recordRun(saveFrames) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, offline: true, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const issues = [];
  page.on('pageerror', e => issues.push('pageerror: ' + e.message));
  page.on('dialog', d => { issues.push('dialog'); d.dismiss().catch(() => {}); });
  await ctx.route('**/*', r => { issues.push('external'); return r.abort(); });
  try {
    const t0 = Date.now();
    await page.setContent(INLINE.replace('<head>', '<head>\n<script>globalThis.IUArenaRecording = true;' + mockIU({}, false) + '</script>'));
    await page.waitForFunction(() => globalThis.IUArenaDemo, null, { timeout: 5000 });
    assert(Date.now() - t0 < 5000, 'demo registered too late');
    const demo = await page.evaluate(() => ({ bpm: IUArenaDemo.bpm, music: IUArenaDemo.music, scenes: IUArenaDemo.scenes }));
    assert(Number.isInteger(demo.bpm) && demo.bpm >= 96 && demo.bpm <= 182, 'bpm');
    assert(typeof demo.music === 'string' && demo.music.length > 10, 'music');
    assert(demo.scenes.length >= 5 && demo.scenes.length <= 32, 'scene count');
    let lastAct = 0; const acts = new Set();
    for (const s of demo.scenes) {
      assert(/^[a-z0-9-]{1,28}$/.test(s.tag), 'tag ' + s.tag);
      assert(Number.isInteger(s.act) && s.act >= lastAct && s.act <= 3, 'act order ' + s.tag);
      lastAct = s.act; acts.add(s.act);
      assert(Number.isInteger(s.beats) && s.beats >= 1 && s.beats <= 24, 'beats ' + s.tag);
      assert(typeof s.action === 'string' && s.action.length > 5, 'action ' + s.tag);
      assert(Array.isArray(s.cues) && s.cues.length <= 15, 'cues ' + s.tag);
      let lastBeat = -1;
      for (const [b, fx] of s.cues) {
        assert(Number.isInteger(b) && b >= 0 && b < s.beats && b >= lastBeat, 'cue beat ' + s.tag);
        assert(EFFECTS.has(fx), 'cue effect ' + fx); lastBeat = b;
      }
    }
    assert(acts.size === 4, 'not all four acts');
    let cum = 0, prev = 0; const hashes = [];
    for (let si = 0; si < demo.scenes.length; si++) {
      cum += demo.scenes[si].beats;
      const boundary = Math.round(cum * 1800 / demo.bpm);
      const frameCount = boundary - prev; prev = boundary;
      const h = await page.evaluate(async ({ si, frameCount, save }) => {
        const out = []; const shots = {};
        for (let fi = 0; fi < frameCount; fi++) {
          const c = await IUArenaDemo.draw(si, fi, frameCount);
          if (!(c instanceof HTMLCanvasElement) || c.width !== 1280 || c.height !== 720) throw new Error('bad canvas');
          const d = c.getContext('2d').getImageData(0, 0, 1280, 720).data;
          let hsh = 2166136261 >>> 0, opaque = true;
          for (let i = 0; i < d.length; i += 4 * 97) { hsh = Math.imul(hsh ^ d[i] ^ (d[i + 1] << 8) ^ (d[i + 2] << 16), 16777619) >>> 0; if (d[i + 3] !== 255) opaque = false; }
          if (!opaque) throw new Error('transparent pixels in frame ' + fi);
          out.push(hsh);
          if (save && (fi === 0 || fi === frameCount - 1 || fi === (frameCount >> 1))) shots[fi] = c.toDataURL('image/png');
        }
        return { out, shots };
      }, { si, frameCount, save: saveFrames });
      hashes.push(...h.out);
      for (const [fi, url] of Object.entries(h.shots))
        fs.writeFileSync(path.join(OUT, 'demo', `${String(si).padStart(2, '0')}-${demo.scenes[si].tag}-${String(fi).padStart(3, '0')}.png`), Buffer.from(url.split(',')[1], 'base64'));
    }
    const writes = await page.evaluate(() => globalThis.__iuWrites.length);
    assert(writes === 0, 'recording mode wrote to storage');
    assert(issues.length === 0, issues.join('; '));
    // static frames would mean nothing moves
    const distinct = new Set(hashes).size;
    assert(distinct > hashes.length * 0.9, `too many identical frames (${distinct}/${hashes.length})`);
    return { hashes, seconds: prev / 30 };
  } finally { await ctx.close(); }
}
await test('recording: schema, 1280×720 opaque frames, deterministic across two runs, no saves', async () => {
  const a = await recordRun(true);
  const b = await recordRun(false);
  assert(a.hashes.length === b.hashes.length, 'frame count differs');
  const diff = a.hashes.findIndex((h, i) => h !== b.hashes[i]);
  assert(diff === -1, 'runs differ at frame ' + diff);
  console.log(`      ${a.hashes.length} frames, ${a.seconds.toFixed(1)} s, identical in both runs`);
}, 240000);

// ── 8. Original GitHub Pages version still launches (served from the repo root) ──
await test('original root index.html (GitHub Pages) launches and plays', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, serviceWorkers: 'block' });
  const page = await ctx.newPage(); const issues = [];
  page.on('pageerror', e => issues.push('pageerror: ' + e.message));
  await ctx.route('**/*', async route => {
    const u = new URL(route.request().url());
    if (u.host !== 'pages.local') { issues.push('external ' + u.href); return route.abort(); }
    const rel = decodeURIComponent(u.pathname.slice(1)) || 'index.html';
    const file = path.join(ROOT, rel);
    if (!fs.existsSync(file)) return route.fulfill({ status: 404, body: '' });
    const ext = rel.split('.').pop();
    return route.fulfill({ status: 200, body: fs.readFileSync(file), contentType: { html: 'text/html', svg: 'image/svg+xml', mp3: 'audio/mpeg' }[ext] || 'application/octet-stream' });
  });
  try {
    await page.goto('http://pages.local/index.html');
    await page.click('#menu button.green');
    await page.keyboard.down('KeyD'); await sleep(300); await page.keyboard.up('KeyD');
    const s = await page.evaluate(() => [G.phase, G.player.x, IMG.player.naturalWidth]);
    assert(s[0] === 'wave' && s[1] > 660 && s[2] > 0, 'root game did not run: ' + s);
    assert(issues.length === 0, issues.join('; '));
  } finally { await ctx.close(); }
});

await test('arena/ served as separate files: every asset loads by relative path', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, serviceWorkers: 'block' });
  const page = await ctx.newPage(); const issues = []; const served = new Set();
  page.on('pageerror', e => issues.push('pageerror: ' + e.message));
  await ctx.route('**/*', async route => {
    const u = new URL(route.request().url());
    if (u.host !== 'pages.local') { issues.push('external ' + u.href); return route.abort(); }
    const rel = decodeURIComponent(u.pathname.replace(/^\/arena\//, ''));
    if (!existsExact(rel)) { issues.push('404 ' + rel); return route.fulfill({ status: 404, body: '' }); }
    served.add(rel);
    const ext = rel.split('.').pop();
    return route.fulfill({ status: 200, body: fs.readFileSync(path.join(ARENA, rel)), contentType: { html: 'text/html; charset=utf-8', css: 'text/css', js: 'text/javascript', ...MIME }[ext] });
  });
  try {
    await page.goto('http://pages.local/arena/index.html');
    await page.waitForFunction(() => Object.values(IMG).every(i => i.complete && i.naturalWidth > 0), null, { timeout: 5000 });
    await page.waitForFunction(() => [...document.querySelectorAll('audio')].every(a => a.readyState >= 1), null, { timeout: 5000 });
    await page.click('[data-iu-start]');
    assert((await page.evaluate(() => IUArenaTest.state())).startsWith('play|'), 'did not start');
    const all = listFiles(ARENA).map(f => path.relative(ARENA, f).split(path.sep).join('/'));
    const missing = all.filter(r => r !== 'index.html' && !served.has(r));
    assert(missing.length === 0, 'never requested: ' + missing.join(', '));
    assert(issues.length === 0, issues.join('; '));
  } finally { await ctx.close(); }
});

await browser.close();
const failed = results.filter(r => !r[0]);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
