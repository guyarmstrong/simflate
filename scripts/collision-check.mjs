// Quick check of the collision solvers (session 44): small cases that run in
// seconds, Balanced V2 against V3 (or Fast with --fast), one run at a time.
//
//   node scripts/collision-check.mjs            # Draft / Medium cases, ~2-3 min
//   node scripts/collision-check.mjs --final    # also the knot's first 60 Final frames
//   node scripts/collision-check.mjs --only knot
//
// Uses target/check-native/release/blown-cli.exe (build it first:
// CARGO_TARGET_DIR=target/check-native cargo build --release -p blown-cli).
// Prints, per case and version: frames, height, volume, max stretch, crossing
// pairs (blown-cli check, last frame) and ms a frame. What to look for: V3 has
// no crossings; where nothing touches (L shape) V3 = V2.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(root, 'target/check-native/release/blown-cli.exe');
const checker = fs.existsSync(path.join(root, 'target/release/blown-cli.exe')) ? path.join(root, 'target/release/blown-cli.exe') : cli;
const args = process.argv.slice(2);
const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : null;
const steel = !args.includes('--fast');
// --tune k=v (repeatable) goes to the V3 runs only; --v3 runs V3 alone (session 50).
const tune = args.flatMap((a, i) => (a === '--tune' ? ['--tune', args[i + 1]] : []));
const v3only = args.includes('--v3');
const tag = args.includes('--tag') ? args[args.indexOf('--tag') + 1] : '';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'collision-check-'));

function inputs(file, change) {
  const j = JSON.parse(fs.readFileSync(path.join(root, 'scripts/collision-cases', file), 'utf8'));
  change(j.settings);
  const out = path.join(tmp, `${file}-${Math.random().toString(36).slice(2)}.json`);
  fs.writeFileSync(out, JSON.stringify({ pieces: j.pieces, settings: j.settings }));
  return out;
}

// [name, how to run for rev (1 = V2, 2 = V3)]
const cases = [
  ['knot', (rev) => ['--inputs', inputs('knot.json', (s) => Object.assign(s, { steelSolver: steel, rev, quality: 'draft' }))]],
  ['o-in-u', (rev) => ['--inputs', inputs('o-in-u.json', (s) => Object.assign(s, { steelSolver: steel, rev, collisionLimitMm: s.collisionLimitMm || 30 }))]],
  ['l-shape', (rev) => ['--shape', 'lshape', '--size', '300', '--pressure', '89', '--thickness', '1', '--rev', String(rev), ...(steel ? ['--steel'] : [])]],
];
if (args.includes('--final')) {
  cases.push(['knot-final60', (rev) => ['--inputs', inputs('knot.json', (s) => Object.assign(s, { steelSolver: steel, rev, quality: 'final' })), '--max-frames', '60']]);
}

// Every run stops once steady (height and volume change under 0.5 % over 30
// frames, as the app's AI inflate) or at 400 frames; V2 and V3 of a case run
// side by side (two at a time keeps the laptop stable).
const STOP = ['--steady', '0.5', '--max-frames', '400'];
function runOne(name, how, rev) {
  const run = `cc-${name}-v${rev + 1}${tag ? '-' + tag : ''}`;
  const t0 = Date.now();
  let log = '';
  return new Promise((done) => {
    // A case's own --max-frames (if any) comes later and wins.
    const p = spawn(cli, ['run', ...STOP, ...how(rev), ...(rev === 2 ? tune : []), '--name', run], { cwd: root });
    p.stdout.on('data', (b) => (log += b));
    p.stderr.on('data', (b) => (log += b));
    p.on('close', () => {
      const m = JSON.parse(fs.readFileSync(path.join(root, 'runs', run, 'manifest.json'), 'utf8'));
      const info = m.info;
      const last = info[info.length - 1];
      const check = execFileSync(checker, ['check', path.join('runs', run)], { cwd: root, encoding: 'utf8' }).split(/\r?\n/)[0];
      const crossings = Number((check.match(/(\d+) crossing pairs/) || [0, NaN])[1]);
      const ms = (log.match(/solver ([\d.]+) ms\/frame/) || [0, ''])[1];
      done({ case: name, version: `V${rev + 1}`, frames: info.length - 1, 'height mm': last.heightMm.toFixed(1), 'volume L': (last.volumeMl / 1000).toFixed(3), 'stretch %': last.maxStretchPct.toFixed(0), crossings, 'ms/frame': ms, s: ((Date.now() - t0) / 1000).toFixed(0) });
    });
  });
}
const rows = [];
for (const [name, how] of cases) {
  if (only && name !== only) continue;
  rows.push(...(await Promise.all(v3only ? [runOne(name, how, 2)] : [runOne(name, how, 1), runOne(name, how, 2)])));
  console.error(`${name} done`);
}
console.table(rows);
fs.rmSync(tmp, { recursive: true, force: true });
