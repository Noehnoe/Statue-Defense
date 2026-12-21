// Renders the IU Arena recording mode to PNG frames (30 fps, 1280×720) on your own computer.
//   node tools/build-arena.mjs && node tools/test-arena.mjs   (creates tools/out/arena-inline.html)
//   node tools/render-demo.mjs                                (writes tools/out/frames/00000.png …)
// Then make the MP4 (needs ffmpeg installed):
//   ffmpeg -framerate 30 -i tools/out/frames/%05d.png -c:v libx264 -pix_fmt yuv420p -crf 18 tools/out/demo-silent.mp4
// Videos and frames stay in tools/out/, which git ignores.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const TOOLS = path.dirname(fileURLToPath(import.meta.url));
const inline = path.join(TOOLS, 'out', 'arena-inline.html');
if (!fs.existsSync(inline)) { console.error('Run node tools/test-arena.mjs first (it writes tools/out/arena-inline.html).'); process.exit(1); }
const dir = path.join(TOOLS, 'out', 'frames');
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, offline: true });
const page = await ctx.newPage();
await ctx.route('**/*', r => r.abort());
await page.setContent(fs.readFileSync(inline, 'utf8').replace('<head>', '<head>\n<script>globalThis.IUArenaRecording = true;</script>'));
await page.waitForFunction(() => globalThis.IUArenaDemo, null, { timeout: 5000 });
const { bpm, scenes } = await page.evaluate(() => ({ bpm: IUArenaDemo.bpm, scenes: IUArenaDemo.scenes }));
let cum = 0, prev = 0, n = 0;
const cueSheet = [];
for (let si = 0; si < scenes.length; si++) {
  cum += scenes[si].beats;
  const boundary = Math.round(cum * 1800 / bpm), frameCount = boundary - prev;
  for (const [beat, fx] of scenes[si].cues) cueSheet.push(`${((prev + beat * 1800 / bpm) / 30).toFixed(2)} s  ${fx.padEnd(7)} ${scenes[si].tag}`);
  for (let fi = 0; fi < frameCount; fi++) {
    const url = await page.evaluate(async ([si, fi, fc]) => (await IUArenaDemo.draw(si, fi, fc)).toDataURL('image/png'), [si, fi, frameCount]);
    fs.writeFileSync(path.join(dir, String(n++).padStart(5, '0') + '.png'), Buffer.from(url.split(',')[1], 'base64'));
  }
  console.log(`${scenes[si].tag}: frames ${prev}–${boundary - 1}`);
  prev = boundary;
}
fs.writeFileSync(path.join(TOOLS, 'out', 'cue-sheet.txt'), cueSheet.join('\n') + '\n');
await browser.close();
console.log(`${n} frames (${(n / 30).toFixed(1)} s) in tools/out/frames, cue sheet in tools/out/cue-sheet.txt`);
