// Drives saved Web 3D previews as a person would (real mouse) and prints, per step, how far
// from the middle and how low the camera got in any drawn frame. Pictures go beside each file:
// look at them too. puppeteer-core isn't part of the project: `npm i puppeteer-core` in a
// scratch folder and give that folder.
//   PUPPETEER_DIR=<scratch folder> node scripts/endless/preview-camera-check.mjs <preview.html> ...
import { createRequire } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const puppeteer = createRequire(join(resolve(process.env.PUPPETEER_DIR ?? '.'), 'x.js'))('puppeteer-core');
const b = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: 'new', userDataDir: mkdtempSync(join(tmpdir(), 'preview-check-')), args: ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--allow-file-access-from-files'] });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
for (const file of process.argv.slice(2)) {
  const f = resolve(file).replace(/\.html$/i, '');
  const p = await b.newPage();
  await p.setViewport({ width: 1100, height: 660 });
  await p.goto(pathToFileURL(resolve(file)).href, { waitUntil: 'load', timeout: 120000 });
  await p.waitForFunction(() => window.__simflate, { timeout: 90000 });
  await wait(2500);
  await p.screenshot({ path: `${f}-0start.png` });
  // Recorded at the moment of drawing: what is actually seen.
  await p.evaluate(() => {
    const s = window.__simflate, r = s.renderer, real = r.render.bind(r);
    window.__log = { far: 0, low: 1e9, n: 0 };
    r.render = (sc, c) => { if (c === s.camera) { const q = c.position; __log.far = Math.max(__log.far, q.length()); __log.low = Math.min(__log.low, q.z); __log.n++; } real(sc, c); };
  });
  const state = async (label, shot) => {
    const o = await p.evaluate(() => { const s = window.__simflate, l = window.__log, q = s.camera.position; const o = { now: q.toArray().map((v) => +(v / 1000).toFixed(2)), out: +(q.length() / 1000).toFixed(2), farthest: +(l.far / 1000).toFixed(3), lowest_mm: Math.round(l.low), frames: l.n }; window.__log = { far: 0, low: 1e9, n: 0 }; return o; });
    console.log(file.split(/[\\/]/).pop(), '|', label, JSON.stringify(o));
    if (shot) await p.screenshot({ path: `${f}-${shot}.png` });
  };
  const drag = async (dx, dy, button = 'left') => { await p.mouse.move(550, 330); await p.mouse.down({ button }); for (let i = 1; i <= 15; i++) { await p.mouse.move(550 + (dx * i) / 15, 330 + (dy * i) / 15); await wait(16); } await p.mouse.up({ button }); await wait(500); };
  await p.mouse.move(550, 330);
  for (let i = 0; i < 40; i++) { await p.mouse.wheel({ deltaY: 400 }); await wait(30); }
  await wait(600); await state('wheel out x40', '1wheel');
  for (let i = 0; i < 4; i++) await drag(300, 0);
  await state('turned right round', '2turn');
  await drag(0, 320); await state('dragged to the top', '3top');
  await drag(0, -320); await drag(0, -320); await state('dragged to the ground', '4low');
  for (const [x, y] of [[400, 0], [0, 300], [-400, 0], [-400, 0], [0, -300]]) await drag(x, y, 'right');
  await state('panned every way');
  for (let i = 0; i < 6; i++) { await p.click('.navs button:nth-child(2)'); await wait(800); }
  await state('zoom-out button x6');
  await p.click('.navs button:nth-child(3)'); await wait(1200); await state('fit button', '5fit');
  await p.setViewport({ width: 390, height: 780 }); await wait(800); await state('phone shape');
  await p.close();
}
await b.close();
