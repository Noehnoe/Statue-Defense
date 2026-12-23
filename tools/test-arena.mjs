// Tests for the IU Arena build (arena/). Not part of the release build.
//   node tools/build-arena.mjs && node tools/test-arena.mjs
// Writes an offline single-file copy and screenshots to tools/out/ (ignored by git).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const TOOLS = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(TOOLS, '..');
const ARENA = path.join(ROOT, 'arena');
const OUT = path.join(TOOLS, 'out');
fs.mkdirSync(path.join(OUT, 'demo'), { recursive: true });

const results = [];
async function test(name, fn, ms = 60000) {
  if (process.env.ONLY && !name.startsWith('inline') && !name.includes(process.env.ONLY)) return;   // e.g. ONLY=parity node test-arena.mjs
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
  // IU finding: player build without admin panel/PIN/reward commands; inputs limited, no inline input handlers
  assert(!/admin|ADMIN_PIN|124578|openAdmin/i.test(text), 'admin panel left in player build');
  assert(!/<input/i.test(html), '<input> in index.html');
  const inputs = [...js.matchAll(/<input[^>]*>/g)].map(m => m[0]);
  assert(inputs.length === 1 && /id="cv-amount"/.test(inputs[0]), 'unexpected inputs: ' + inputs.join(' '));
  for (const i of inputs) assert(/maxlength="\d+"/.test(i) && /autocomplete="off"/.test(i) && !/\son\w+=/.test(i), 'input limits/handlers: ' + i);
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

// ── 3. IU launch check (verbatim from the IU instructions) ──
async function checkLaunch(browser, html, touch) {
  const viewport = touch ? {width:390,height:844} : {width:1280,height:720}
  const ctx = await browser.newContext({viewport, hasTouch:touch, isMobile:touch, offline:true, serviceWorkers:'block'})
  try {
    const page = await ctx.newPage(), issues = []
    page.setDefaultTimeout(5000)
    page.on('pageerror', e => issues.push(e.name))
    page.on('dialog', d => { issues.push('dialog'); d.dismiss().catch(()=>{}) })
    await ctx.route('**/*', route => { issues.push('external'); return route.abort() })
    await page.setContent('<meta name="viewport" content="width=device-width, initial-scale=1"><body style="margin:0"><iframe sandbox="allow-scripts allow-pointer-lock" style="border:0;width:100vw;height:100vh"></iframe>')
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

// ── Mock of the platform API for tests: storage scoped per player, like IU ──
// store: { [playerId]: { key: value } } — passed in, dumped out (so a "fresh window" or "another device" can resume)
const mockIU = (store, playerId, async) => `
  (function(){
    const all = ${JSON.stringify(store || {})};
    const mine = new Map(Object.entries(all[${JSON.stringify(playerId)}] || {}));
    let rev = 0; const handlers = {};
    globalThis.__iuWrites = [];
    globalThis.IUArena = {
      gameId: 'test-game', playerId: ${JSON.stringify(playerId)},
      storage: {
        getItem(k) { const v = mine.has(k) ? mine.get(k) : null; return ${async ? 'new Promise(r => setTimeout(() => r(v), 5))' : 'v'}; },
        setItem(k, v) { mine.set(k, String(v)); globalThis.__iuWrites.push([k, String(v)]); rev++;
          setTimeout(() => (handlers.saved || []).forEach(h => h({ rev })), 0); ${async ? 'return Promise.resolve();' : ''} },
      },
      on(ev, h) { (handlers[ev] = handlers[ev] || []).push(h); },
      join() { throw new Error('solo game must not join rooms'); }, send() { throw new Error('no send'); },
    };
    globalThis.__iuDump = () => ({ ...all, [${JSON.stringify(playerId)}]: Object.fromEntries(mine) });
  })();`;

// Shared harness: the exact build in a sandboxed srcdoc iframe, offline, errors collected.
async function openGame(html, { touch = false, prelude = '' } = {}) {
  const viewport = touch ? { width: 390, height: 844 } : { width: 1280, height: 720 };
  const ctx = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch, offline: true, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const issues = [];
  page.on('pageerror', e => issues.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') issues.push('console: ' + m.text()); });
  page.on('dialog', d => { issues.push('dialog'); d.dismiss().catch(() => {}); });
  await ctx.route('**/*', route => { issues.push('external: ' + route.request().url()); return route.abort(); });
  await page.setContent('<meta name="viewport" content="width=device-width, initial-scale=1"><body style="margin:0"><iframe sandbox="allow-scripts allow-pointer-lock" style="border:0;width:100vw;height:100vh"></iframe>');
  const code = prelude ? html.replace('<head>', '<head>\n<script>' + prelude + '</script>') : html;
  const [f] = await Promise.all([
    page.waitForEvent('framenavigated', { predicate: fr => fr.url() === 'about:srcdoc' }),
    page.locator('iframe').evaluate((el, c) => { el.srcdoc = c; }, code),
  ]);
  await f.waitForLoadState();
  return { ctx, page, f, issues, viewport, touch };
}
const st = f => f.evaluate(() => globalThis.IUArenaTest.state());
const prog = f => f.evaluate(() => globalThis.IUArenaTest.progress());
async function press(g, selector) {          // g = { page, f, touch }
  const loc = g.f.locator(selector).first();
  if (g.unreachable) {                       // original only: report controls the player cannot reach
    const vw = g.page.viewportSize().width, b0 = await loc.boundingBox();
    if (b0 && (b0.x < 0 || b0.x + b0.width > vw)) {
      g.unreachable.add(selector);
      await loc.evaluate(e => e.click());
      return;
    }
  }
  await loc.scrollIntoViewIfNeeded();
  const b = await loc.boundingBox();
  assert(b, 'not visible: ' + selector);
  if (g.touch) await g.page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
  else await g.page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
}
const noWidthOverflow = f => f.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 5);
const waitFor = async (fn, ms, what) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await sleep(250); }
  throw new Error('timed out waiting for ' + what);
};

// A real run with normal player controls only (no admin, no test-only shortcuts):
// open the shop at the statue, buy a Bow, select it, lock into Turret Mode, raise the game speed to 30×,
// and let the waves play out until the statue falls. Works on the original and on the Arena build.
async function realRun(g, { arena = true } = {}) {
  const ui = arena && g.touch;               // the original has no touch buttons; it is driven by keys there
  if (ui) await press(g, '#tc-shop'); else await g.page.keyboard.press('KeyF');
  await sleep(150);
  assert(await g.f.evaluate(() => G.shopOpen), 'shop did not open at the statue');
  const coins0 = await g.f.evaluate(() => G.coins);
  await press(g, '#shop-content .shop-item:has-text("Fires arrows at range")');
  const bought = await g.f.evaluate(() => [G.player.weapons.includes('bow'), G.coins]);
  assert(bought[0] && bought[1] === coins0 - 80, `bow not bought (coins ${coins0} → ${bought[1]})`);
  await press(g, '#close-shop');
  await sleep(250);
  if (ui) { await press(g, '#tc-wpn'); await press(g, '#tc-turret'); }
  else { await g.page.keyboard.press('Digit2'); await g.page.keyboard.press('Period'); }
  const mode = await g.f.evaluate(() => [G.player.turretMode, G.player.turretWeapon]);
  assert(mode[0] && mode[1] === 'bow', 'turret mode with bow not active: ' + mode);
  const speeds = [];
  for (let i = 0; i < 11; i++) {
    if (ui) await press(g, '#tc-speed'); else await g.page.keyboard.press('Tab');
    speeds.push(await g.f.evaluate(() => G.gameSpeed + (G.paused ? 'p' : '') + ':' + G.phase));
  }
  assert(await g.f.evaluate(() => G.gameSpeed) === 30, `${arena ? 'arena' : 'original'}: speed not 30× (${speeds.join(' ')})`);
  // the screen must never become wider than the viewport during the run (banners, between waves)
  let tooWide = 0;
  await waitFor(async () => {
    if (arena && !(await noWidthOverflow(g.f))) tooWide++;
    return g.f.evaluate(() => G.phase === 'gameover' || G.phase === 'victory');
  }, 150000, 'the run to end');
  assert(tooWide === 0, 'page became wider than the screen during the run');
  return g.f.evaluate(() => ({ wave: G.level, phase: G.phase, score: G.score }));
}

// Exchange tokens → emeralds in the Vault Shop with the real input field and button
async function exchange(g, amount) {
  await press(g, 'button.ms-tab:has-text("Token Shop")');
  const inp = g.f.locator('#cv-amount');
  await inp.fill('');
  await inp.pressSequentially(String(amount));
  assert(await g.f.locator('#cv-result').innerText() === `💎 ${Math.floor(amount / 2)} emerald${Math.floor(amount / 2) !== 1 ? 's' : ''}`, 'preview wrong');
  await press(g, 'button.cv-btn');
  await sleep(100);
}

// ── 4/5. Real play with normal rewards, shop, exchange and saved progress — desktop and touch ──
for (const touch of [false, true]) {
  await test(`real run ${touch ? 'touch 390×844' : 'desktop 1280×720'}: shop, turret mode, normal reward once, exchange, progress in a fresh window`, async () => {
    const g = await openGame(INLINE, { touch, prelude: mockIU({}, 'player-a', false) });
    let dump, p1;
    try {
      assert((await st(g.f)) === 'menu', 'not on menu');
      const snd = await g.f.evaluate(() => ['swordSwing', 'swordHit', 'itemUpgrade'].map(k => {
        const a = document.getElementById('sfx-' + k); return a && !a.error && a.readyState >= 1 && a.duration > 0; }));
      assert(snd.every(Boolean), 'sound not decodable: ' + snd);
      assert(await g.f.evaluate(() => !document.querySelector('#admin-overlay,[id^="adm-"]') && typeof openAdmin === 'undefined'), 'admin panel present in player build');
      await press(g, '[data-iu-start]');
      await sleep(300);
      // '*' must do nothing in the player build
      await g.page.keyboard.press('Shift+Digit8');
      assert(await g.f.evaluate(() => document.querySelectorAll('input').length) === 0, 'an input appeared after *');
      if (touch) assert(await g.f.locator('#tc-stick').isVisible(), 'touch controls hidden');
      const run = await realRun(g, { arena: true });
      assert(run.phase === 'gameover', 'run did not end in game over: ' + JSON.stringify(run));
      assert(run.wave >= 5, `run ended at wave ${run.wave}; tokens need wave 5`);
      await g.page.screenshot({ path: path.join(OUT, `run-${touch ? 'touch' : 'desktop'}-gameover.png`) });
      const afterRun = await prog(g.f);
      assert(afterRun === `e0|t${run.wave}|w[]|p[]`, `normal reward wrong: ${afterRun} after wave ${run.wave}`);
      assert(await g.f.evaluate(() => document.getElementById('menu').innerText.includes(`+${G.level} Tokens earned!`)), 'end screen reward text missing');
      // the reward is not granted again: end screen shown again, main menu, play again, vault shop
      await g.f.evaluate(() => showEndScreen(false));
      assert(await prog(g.f) === afterRun, 'reward granted twice for one run');
      await press(g, 'button[onclick="returnToMainMenu()"]');
      assert((await st(g.f)) === 'menu' && await prog(g.f) === afterRun, 'main menu changed progress');
      await press(g, 'button[onclick="openMetaShop()"]');
      assert(await noWidthOverflow(g.f), 'vault shop wider than the screen');
      const amount = run.wave % 2 ? run.wave - 1 : run.wave;
      await exchange(g, amount);
      p1 = await prog(g.f);
      assert(p1 === `e${amount / 2}|t${run.wave - amount}|w[]|p[]`, 'exchange result wrong: ' + p1);
      // input limits: letters are dropped, maxlength 9
      const inp = g.f.locator('#cv-amount');
      await inp.fill(''); await inp.pressSequentially('12ab3456789012');
      assert(await inp.inputValue() === '123456789', 'convert field accepts letters or too many digits: ' + await inp.inputValue());
      assert(await inp.getAttribute('autocomplete') === 'off' && await inp.getAttribute('maxlength') === '9', 'convert field attributes');
      await g.page.screenshot({ path: path.join(OUT, `run-${touch ? 'touch' : 'desktop'}-exchange.png`) });
      assert(await g.f.evaluate(() => IUArenaTest.save()) === p1, 'save() differs');
      await sleep(50);
      assert(await g.f.evaluate(() => _iuSavedRev) > 0, 'saved event not received');
      dump = await g.f.evaluate(() => __iuDump());
      assert(Object.keys(dump['player-a']).join() === 'progress.v1', 'unexpected storage keys');
      assert(g.issues.length === 0, g.issues.join('; '));
    } finally { await g.ctx.close(); }
    // Fresh window ("another device") for the same player, before any input
    const g2 = await openGame(INLINE, { touch: !touch, prelude: mockIU(dump, 'player-a', false) });
    try {
      assert(await prog(g2.f) === p1, `fresh window: ${await prog(g2.f)} != ${p1}`);
      assert(await g2.f.evaluate(() => __iuWrites.length) === 0, 'fresh window wrote before input');
      assert(g2.issues.length === 0, g2.issues.join('; '));
    } finally { await g2.ctx.close(); }
    // Second account sees only its own progress
    const g3 = await openGame(INLINE, { prelude: mockIU(dump, 'player-b', false) });
    try {
      assert(await prog(g3.f) === 'e0|t0|w[]|p[]', 'second player sees other progress: ' + await prog(g3.f));
    } finally { await g3.ctx.close(); }
  }, 240000);
}

// ── 6. Saves: stale tabs, updates, validation, no IUArena, save codes ──
// Two tabs of the same player share one storage (same-origin frames with a shared store in the parent page).
async function twoTabs(asyncStore, initial) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, offline: true, serviceWorkers: 'block' });
  const page = await ctx.newPage(); const issues = [];
  page.on('pageerror', e => issues.push('pageerror: ' + e.message));
  page.on('dialog', d => { issues.push('dialog'); d.dismiss().catch(() => {}); });
  await ctx.route('**/*', r => { issues.push('external'); return r.abort(); });
  await page.setContent(`<body style="margin:0;display:flex"><script>window.__shared = new Map(${JSON.stringify(Object.entries(initial))});</script>
    <iframe name="a" style="border:0;width:50vw;height:100vh"></iframe><iframe name="b" style="border:0;width:50vw;height:100vh"></iframe>`);
  const mock = `globalThis.IUArena = { playerId: 'p1', gameId: 'g', on() {}, storage: {
      getItem(k) { const v = parent.__shared.has(k) ? parent.__shared.get(k) : null; return ${asyncStore ? 'new Promise(r => setTimeout(() => r(v), 30))' : 'v'}; },
      setItem(k, v) { ${asyncStore ? 'return new Promise(r => setTimeout(() => { parent.__shared.set(k, String(v)); r(); }, 30));' : 'parent.__shared.set(k, String(v));'} } } };`;
  const html = INLINE.replace('<head>', '<head>\n<script>' + mock + '</script>');
  for (const name of ['a', 'b']) await page.locator(`iframe[name="${name}"]`).evaluate((el, c) => { el.srcdoc = c; }, html);
  await sleep(500);
  const tab = name => page.frame({ name });
  const stored = () => page.evaluate(() => JSON.parse(window.__shared.get('progress.v1')));
  return { ctx, page, issues, A: { page, f: tab('a'), touch: false }, B: { page, f: tab('b'), touch: false }, stored };
}
for (const asyncStore of [false, true]) {
  await test(`saves: a stale tab cannot overwrite a newer save (${asyncStore ? 'async' : 'sync'} storage)`, async () => {
    const t = await twoTabs(asyncStore, { 'progress.v1': JSON.stringify({ v: 1, seq: 3, vault: { emeralds: 0, tokens: 10, weapons: {}, perks: {} } }) });
    try {
      for (const g of [t.A, t.B]) { await g.f.evaluate(() => IUArenaTest.progress()); await press(g, 'button[onclick="openMetaShop()"]'); }
      await press(t.A, 'button.ms-tab:has-text("Token Shop")');     // tab A shows 10 tokens, then goes stale
      await exchange(t.B, 4); await sleep(150);                       // tab B: 10 → e2 t6
      let s = await t.stored();
      assert(s.vault.tokens === 6 && s.vault.emeralds === 2 && s.seq === 4, 'B save wrong: ' + JSON.stringify(s));
      // stale tab A tries to spend 8 tokens (it still believed it had 10): must not overwrite or go negative
      await t.A.f.locator('#cv-amount').fill('8');
      await press(t.A, 'button.cv-btn'); await sleep(200);
      s = await t.stored();
      assert(s.vault.tokens === 6 && s.vault.emeralds === 2, 'stale tab overwrote newer save: ' + JSON.stringify(s));
      // stale tab A spends 2 tokens: applied on top of the newest save
      await t.A.f.locator('#cv-amount').fill('2');
      await press(t.A, 'button.cv-btn'); await sleep(200);
      s = await t.stored();
      assert(s.vault.tokens === 4 && s.vault.emeralds === 3 && s.seq === 5, 'merge wrong: ' + JSON.stringify(s));
      assert(await t.A.f.evaluate(() => IUArenaTest.progress()) === 'e3|t4|w[]|p[]', 'tab A display wrong');
      assert(t.issues.length === 0, t.issues.join('; '));
    } finally { await t.ctx.close(); }
  });
}

await test('saves: an Arena save from the previous release (no seq) resumes after the update', async () => {
  const old = JSON.stringify({ v: 1, vault: { emeralds: 12, tokens: 30, weapons: { sunlance: 1 }, perks: { startHp: 2 } } });
  const g = await openGame(INLINE, { prelude: mockIU({ me: { 'progress.v1': old } }, 'me', false) });
  try {
    assert(await prog(g.f) === 'e12|t30|w[sunlance:1]|p[startHp:2]', 'old save not loaded: ' + await prog(g.f));
    await g.f.evaluate(() => IUArenaTest.save());
    const rec = JSON.parse((await g.f.evaluate(() => __iuDump())).me['progress.v1']);
    assert(rec.v === 1 && rec.seq === 1 && rec.vault.tokens === 30, 'migrated save wrong: ' + JSON.stringify(rec));
    assert(g.issues.length === 0, g.issues.join('; '));
  } finally { await g.ctx.close(); }
});

await test('saves: corrupt or out-of-range checkpoint is validated', async () => {
  const cases = [
    ['not json', 'e0|t0|w[]|p[]'],
    [JSON.stringify({ v: 2, vault: { emeralds: 5 } }), 'e0|t0|w[]|p[]'],
    [JSON.stringify({ v: 1, seq: -4, vault: { emeralds: -5, tokens: 1e20, weapons: { nope: 3, sunlance: 2.7 }, perks: { startHp: 99, bad: 1 } } }),
      'e0|t1000000000|w[sunlance:2]|p[startHp:10]'],
  ];
  for (const [raw, expect] of cases) {
    const g = await openGame(INLINE, { prelude: mockIU({ me: { 'progress.v1': raw } }, 'me', false) });
    try {
      assert(await prog(g.f) === expect, `for ${raw.slice(0, 40)}: ${await prog(g.f)} != ${expect}`);
      assert(g.issues.length === 0, g.issues.join('; '));
    } finally { await g.ctx.close(); }
  }
});

await test('saves: without IUArena (GitHub Pages / preview) the game runs on temporary memory', async () => {
  const g = await openGame(INLINE);
  try {
    assert(await g.f.evaluate(() => typeof globalThis.IUArena) === 'undefined', 'IUArena unexpectedly present');
    assert(await prog(g.f) === 'e0|t0|w[]|p[]', 'progress not empty');
    assert(await g.f.evaluate(() => IUArenaTest.save()) === 'e0|t0|w[]|p[]', 'save failed');
    assert(await g.f.evaluate(() => typeof globalThis.IUArenaDemo) === 'undefined', 'demo registered without flag');
    assert(g.issues.length === 0, g.issues.join('; '));
  } finally { await g.ctx.close(); }
});

for (const touch of [false, true]) {
  await test(`save codes ${touch ? 'touch' : 'desktop'}: long code shown, copied and pasted in-game (no form, no download)`, async () => {
    const g = await openGame(INLINE, { touch, prelude: mockIU({ me: { 'progress.v1': JSON.stringify({ v: 1, vault: { emeralds: 33, tokens: 7, weapons: { voidblade: 1 }, perks: {} } }) } }, 'me', false) });
    try {
      await press(g, 'button[onclick="exportSaveCode()"]');
      const area = g.f.locator('.iu-dialog-text');
      const code = await area.inputValue();
      assert(code.length > 200, 'no long save code shown');
      assert(await area.getAttribute('autocomplete') === 'off' && Number(await area.getAttribute('maxlength')) >= code.length, 'textarea limits');
      assert(await g.f.evaluate(() => document.querySelectorAll('form').length) === 0, 'form present');
      await press(g, '.iu-dialog button:has-text("SELECT ALL")');
      assert(await g.f.evaluate(() => { const a = document.querySelector('.iu-dialog-text'); return a.selectionEnd - a.selectionStart; }) === code.length, 'select all did not select the code');
      await press(g, '.iu-dialog button:has-text("CLOSE")');
      await g.f.evaluate(() => _vaultReplace(_vaultEmpty()));
      await press(g, 'button[onclick="importSaveCode()"]');
      await g.f.locator('.iu-dialog-text').fill(code);        // paste
      await press(g, '.iu-dialog button:has-text("IMPORT")');
      await press(g, '.iu-dialog button:has-text("YES")');
      await press(g, '.iu-dialog button:has-text("OK")');
      assert(await prog(g.f) === 'e33|t7|w[voidblade:1]|p[]', 'import did not restore: ' + await prog(g.f));
      assert(g.issues.length === 0, g.issues.join('; '));
    } finally { await g.ctx.close(); }
  });
}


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

// ── 9. Parity: the original (GitHub Pages) and the exact Arena build, scene by scene ──
// checkParity is the IU function, with one renderer check added for this engine: the game draws
// with Canvas 2D, so CanvasRenderingContext2D contexts are observed the same way as WebGL ones.
async function checkParity(original, arena) {
  async function inspect(page) {
    const controls = await page.evaluate(() => Array.from(
      document.querySelectorAll('button,select,[role="button"]')
    ).filter(e => e.checkVisibility({visibilityProperty:true,opacityProperty:true}))
      .map(e => (e.id || e.getAttribute('aria-label') || e.innerText.trim()) +
        (e.options ? '/' + e.options.length : '') + (e.disabled ? '/disabled' : '')));
    // Observe live contexts without calling getContext() or changing the game.
    const cdp = await page.context().newCDPSession(page);
    const gl = [];
    try {
      for (const type of ['WebGLRenderingContext','WebGL2RenderingContext','CanvasRenderingContext2D']) {
        const {result} = await cdp.send('Runtime.evaluate',{expression:'window.'+type+'?.prototype'});
        if (!result.objectId) continue;
        const {objects} = await cdp.send('Runtime.queryObjects',{prototypeObjectId:result.objectId});
        const list = await cdp.send('Runtime.callFunctionOn',{
          objectId:objects.objectId,returnByValue:true,
          functionDeclaration:'function(){return this.filter(g => !g.isContextLost() && g.canvas?.isConnected && g.canvas.checkVisibility({visibilityProperty:true,opacityProperty:true})).map(g => g.canvas.id || "canvas")}'
        });
        if (list.exceptionDetails) throw Error('Cannot inspect WebGL');
        gl.push(...list.result.value.map(id => type + '/' + id));
      }
    } finally { await cdp.detach(); }
    return [...gl,...controls];
  }
  const expected = await inspect(original), actual = await inspect(arena);
  if (!expected.length) throw Error('Add checks for this scene');
  const missing = expected.filter(key => {
    const i = actual.indexOf(key);
    if (i < 0) return true;
    actual.splice(i,1);
    return false;
  });
  if (missing.length) throw Error('Compare with original: ' + missing.join(', '));
}

// Serve a folder of the repository as a local site (no network)
async function servedPage(viewport, touch, host, base) {
  const ctx = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch, serviceWorkers: 'block' });
  const page = await ctx.newPage(); const issues = [];
  page.on('pageerror', e => issues.push('pageerror: ' + e.message));
  page.on('dialog', d => { issues.push('dialog'); d.dismiss().catch(() => {}); });
  await ctx.route('**/*', async route => {
    const u = new URL(route.request().url());
    if (u.host !== host) { issues.push('external ' + u.href); return route.abort(); }
    const file = path.join(base, decodeURIComponent(u.pathname.slice(1)) || 'index.html');
    if (!fs.existsSync(file)) { issues.push('404 ' + u.pathname); return route.fulfill({ status: 404, body: '' }); }
    const ext = file.split('.').pop();
    return route.fulfill({ status: 200, body: fs.readFileSync(file),
      contentType: { html: 'text/html; charset=utf-8', css: 'text/css', js: 'text/javascript', svg: 'image/svg+xml', ...MIME }[ext] || 'application/octet-stream' });
  });
  await page.goto(`http://${host}/index.html`);
  await page.waitForFunction(() => Object.values(IMG).every(i => i.complete && i.naturalWidth > 0), null, { timeout: 5000 });
  return { ctx, page, f: page, issues, touch };
}

// How much of the game canvas is drawn (read only, no game change)
const canvasInk = p => p.evaluate(() => {
  const c = document.getElementById('gameCanvas');
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let ink = 0; for (let i = 0; i < d.length; i += 4 * 53) if (d[i + 3] > 0 && (d[i] + d[i + 1] + d[i + 2]) > 60) ink++;
  return { w: c.width, h: c.height, ink: ink / (d.length / (4 * 53)) };
});

for (const touch of [false, true]) {
  const viewport = touch ? { width: 390, height: 844 } : { width: 1280, height: 720 };
  const tag = touch ? '390' : '1280';
  await test(`parity ${tag}: original vs Arena in every scene and mode (paired screenshots)`, async () => {
    fs.mkdirSync(path.join(OUT, 'parity'), { recursive: true });
    const O = await servedPage(viewport, touch, 'original.local', ROOT);
    O.unreachable = new Set();
    const A = await servedPage(viewport, touch, 'arena.local', ARENA);
    const both = async fn => { await fn(O, false); await fn(A, true); await sleep(120); };
    const scenes = [];
    const scene = async name => {
      for (const [g, who] of [[O, 'original'], [A, 'arena']]) await g.page.screenshot({ path: path.join(OUT, 'parity', `${tag}-${String(scenes.length).padStart(2, '0')}-${name}-${who}.png`) });
      await checkParity(O.page, A.page);
      scenes.push(name);
    };
    const keyOrTap = (sel, key) => async (g, arena) => {
      if (arena && g.touch && sel) await press(g, sel); else await g.page.keyboard.press(key);
    };
    try {
      await scene('menu');
      await both(g => press(g, '#menu button:has-text("CONTROLS")')); await scene('controls');
      await both(g => press(g, '#menu button:has-text("CONTROLS")'));
      await both(g => press(g, 'button[onclick="openMetaShop()"]')); await scene('vault-crates');
      for (const t of ['Token Shop', 'My Vault', 'Crates']) { await both(g => press(g, `button.ms-tab:has-text("${t}")`)); await scene('vault-' + t.toLowerCase().replace(' ', '-')); }
      await both(g => press(g, 'button.ms-back-btn'));
      await both(g => press(g, '#menu button.green')); await scene('play-wave1');
      const ink = [await canvasInk(O.page), await canvasInk(A.page)];
      assert(ink[0].w === ink[1].w && ink[0].h === ink[1].h, 'canvas size differs ' + JSON.stringify(ink));
      assert(ink[0].ink > 0.02 && Math.abs(ink[0].ink - ink[1].ink) < 0.25 * ink[0].ink + 0.01, 'canvas drawing differs ' + JSON.stringify(ink));
      // movement with the same keys
      await both(async g => { await g.page.keyboard.down('KeyD'); await sleep(300); await g.page.keyboard.up('KeyD'); });
      const xs = [await O.page.evaluate(() => G.player.x), await A.page.evaluate(() => G.player.x)];
      assert(xs.every(x => x > 680), 'movement differs ' + xs);
      await both(async g => { await g.page.keyboard.down('KeyA'); await sleep(300); await g.page.keyboard.up('KeyA'); });
      await both(keyOrTap('#tc-pause', 'Escape'));
      // Known original bug: its first Esc closes the hidden admin overlay (style.display starts empty), so it
      // needs a second Esc. The Arena player build has no admin panel and pauses on the first Esc.
      if (!await O.page.evaluate(() => G.paused)) { await O.page.keyboard.press('Escape'); await sleep(100); }
      await scene('soft-pause');
      assert(await O.page.evaluate(() => G.paused) && await A.page.evaluate(() => G.paused), 'pause differs');
      await both(keyOrTap('#tc-pause', 'Escape'));
      await both(keyOrTap('#tc-shop', 'KeyF')); await scene('shop-weapons');
      for (const t of ['upgrades', 'consumables', 'potions', 'food', 'armor', 'defenses', 'farms', 'enchants', 'weapons']) {
        await both(g => press(g, `.shop-tab[data-tab="${t}"]`)); await scene('shop-' + t);
      }
      await both(g => press(g, '#close-shop'));
      await both(async g => { await g.page.keyboard.press('Tab'); });
      assert(await O.page.evaluate(() => G.gameSpeed) === 1.5 && await A.page.evaluate(() => G.gameSpeed) === 1.5, 'speed differs');
      await both(async g => { await g.page.keyboard.press('Escape'); await g.page.keyboard.press('Escape'); });   // back to 1×, unpaused
      // A full real run in both, then the end screen and the reward
      await both(async (g, arena) => { await sleep(200); await realRun(g, { arena }); });
      await scene('game-over');
      const waves = [await O.page.evaluate(() => G.level), await A.page.evaluate(() => G.level)];
      for (const [g, w] of [[O, waves[0]], [A, waves[1]]]) {
        const text = await g.page.locator('#menu').innerText();
        assert(text.includes('GAME OVER') && text.includes(`Wave ${w}`), 'end screen differs');
        if (w >= 5) assert(text.includes(`+${w} Tokens earned!`), 'reward text missing');
      }
      await both(g => press(g, '#menu button[onclick="openMetaShop()"]'));
      await both(g => press(g, 'button.ms-tab:has-text("Token Shop")')); await scene('vault-after-run');
      const tokens = [await O.page.locator('#ms-tk-display').innerText(), await A.page.locator('#ms-tk-display').innerText()];
      assert(tokens[0] === String(waves[0] >= 5 ? waves[0] : 0) && tokens[1] === String(waves[1] >= 5 ? waves[1] : 0), 'rewards differ: ' + tokens + ' waves ' + waves);
      await both(g => press(g, 'button.ms-back-btn'));
      await both(g => press(g, '#menu button.green')); await scene('play-again');
      assert(O.issues.length === 0, 'original: ' + O.issues.join('; '));
      assert(A.issues.length === 0, 'arena: ' + A.issues.join('; '));
      console.log(`      ${scenes.length} scenes matched: ${scenes.join(', ')}`);
      if (O.unreachable.size) console.log(`      original only: off-screen at ${tag} px (reachable in Arena): ${[...O.unreachable].join(' | ')}`);
    } finally { await O.ctx.close(); await A.ctx.close(); }
  }, 400000);
}

// ── 10. Release checks: arena/ is up to date with index.html; the dev build alone has the admin panel ──
await test('release: arena/ matches a fresh build of the current index.html', async () => {
  const fresh = path.join(OUT, 'fresh');
  execFileSync(process.execPath, [path.join(TOOLS, 'build-arena.mjs'), '--out', fresh], { stdio: 'pipe' });
  const rel = d => listFiles(d).map(f => path.relative(d, f).split(path.sep).join('/')).sort();
  const a = rel(ARENA), b = rel(fresh);
  assert(a.join() === b.join(), 'file lists differ — run node tools/build-arena.mjs');
  // Text files compared without line-ending differences (git may check them out with CRLF on Windows)
  const norm = (r, buf) => /\.(html|css|js)$/.test(r) ? Buffer.from(buf.toString('utf8').replace(/\r\n/g, '\n')) : buf;
  const stale = a.filter(r => !norm(r, fs.readFileSync(path.join(ARENA, r))).equals(norm(r, fs.readFileSync(path.join(fresh, r)))));
  assert(stale.length === 0, 'arena/ is stale, rebuild: ' + stale.join(', '));
});
await test('release: admin panel only in the dev build (tools/out/arena-dev)', async () => {
  const dev = path.join(OUT, 'arena-dev');
  execFileSync(process.execPath, [path.join(TOOLS, 'build-arena.mjs'), '--dev'], { stdio: 'pipe' });
  const devText = ['index.html', 'game.js'].map(f => fs.readFileSync(path.join(dev, f), 'utf8')).join('');
  assert(devText.includes('admin-pin-input') && devText.includes('function openAdmin'), 'dev build lost the admin panel');
  const playerText = ['index.html', 'game.js', 'style.css'].map(f => fs.readFileSync(path.join(ARENA, f), 'utf8')).join('');
  assert(!/admin|ADMIN_PIN|124578/i.test(playerText), 'admin left in player build');
});

await browser.close();
const failed = results.filter(r => !r[0]);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
