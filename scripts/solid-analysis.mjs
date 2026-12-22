// Solids' analysis checked by numbers (session 62): Volume gain and Split
// risk on real solid runs, no window.
// Runs the CLI (Fast, Draft, stops when steady) on a few small solids, then
// loads the app's own TypeScript through Vite and reads the runs.
//
//   node scripts/solid-analysis.mjs            (Node 22; builds nothing: needs target/release/blown-cli)
//   node scripts/solid-analysis.mjs --reuse    (read the runs already in runs/, no solving)

import { createServer } from 'vite';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const reuse = process.argv.includes('--reuse');
const server = await createServer({ configFile: false, root: path.join(ROOT, 'ui'), logLevel: 'error', server: { middlewareMode: true, hmr: false }, appType: 'custom', optimizeDeps: { noDiscovery: true } });
const S = await server.ssrLoadModule('/src/model/solids.ts');
const SR = await server.ssrLoadModule('/src/sim/splitRisk.ts');

const solid = (o) => ({ id: o.name, x: 0, y: 0, l: 300, w: 300, h: 300, sides: 4, top: 0, faces: 6, rigid: [], open: [], framed: [], lines: [], ...o });
// Box faces: 0 top, 1 bottom, 2 front, 3 back, 4 left, 5 right.
const CASES = [
  { name: 'sa-box-top-front', solids: [solid({ name: 'box', kind: 'box', rigid: [1, 3, 4, 5] })], vacuum: false },
  { name: 'sa-box-open-bottom', solids: [solid({ name: 'box', kind: 'box', open: [1] })], vacuum: false },
  { name: 'sa-prism-vacuum', solids: [solid({ name: 'prism', kind: 'prism', sides: 6, l: 300, w: 300, h: 60, rigid: [] })], vacuum: true },
];

const cli = path.join(ROOT, 'target', 'release', process.platform === 'win32' ? 'blown-cli.exe' : 'blown-cli');
const bad = [];
const check = (ok, what) => {
  if (!ok) bad.push(what);
  return ok ? 'ok' : 'FAIL';
};

for (const c of CASES) {
  const drawn = S.solidsVolume(c.solids);
  if (!reuse) {
    const spec = path.join(ROOT, 'runs', `${c.name}.json`);
    fs.mkdirSync(path.dirname(spec), { recursive: true });
    fs.writeFileSync(spec, JSON.stringify(S.solidSpec(c.solids, c.vacuum)));
    execFileSync(cli, ['run', '--solid', spec, '--name', c.name, '--pressure', '70', '--rev', '2', '--steady', '0.5', '--max-frames', '400'], { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] });
  }
  const dir = path.join(ROOT, 'runs', c.name);
  const m = JSON.parse(fs.readFileSync(path.join(dir, 'mesh.json'), 'utf8'));
  const man = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  const mesh = { vertexCount: m.vertexCount, indices: Uint32Array.from(m.indices), uv: Float32Array.from(m.uv), weld: Uint8Array.from(m.weld), topTriangles: m.topTriangles };
  const read = (i) => new Float32Array(fs.readFileSync(path.join(dir, 'frames', `${String(i).padStart(5, '0')}.bin`)).buffer.slice(0));
  const first = read(0);
  const last = read(man.frames - 1);
  const info = man.info[man.info.length - 1];

  // Volume gain: drawn solid against the solver's frame 0 (drawn plus a tiny start bump) and its last frame.
  const v0 = man.info[0].volumeMl * 1000;
  const gain = S.volumeGainPct(drawn, info.volumeMl);
  console.log(`\n${c.name}: ${man.frames} frames, depth ${info.heightMm.toFixed(1)} mm, stretch ${info.maxStretchPct.toFixed(2)} %`);
  console.log(`  Volume: drawn ${(drawn / 1e6).toFixed(3)} L, solver frame 0 ${(v0 / 1e6).toFixed(3)} L (${check(Math.abs(v0 - drawn) / drawn < 0.01, `${c.name} frame-0 volume`)}), last ${(info.volumeMl / 1000).toFixed(3)} L -> gain ${gain.toFixed(2)} % (${check(c.vacuum ? gain < 0 : gain > 0, `${c.name} gain sign`)})`);

  // Split risk: 3D (solids) against the old flat-projection reading.
  const span = SR.spanOf(first);
  const sx3 = SR.splitIndex(mesh, span, first);
  const s3 = SR.splitField(sx3, last);
  const s3f0 = SR.splitField(sx3, first);
  check(SR.isSolidMesh(mesh), `${c.name} isSolidMesh`);
  const flat = SR.splitIndex({ ...mesh, indices: mesh.indices.slice() }, span, null);
  const s2 = SR.splitField(flat, last);
  const degenerate = flat.area0.filter((a) => a < 1e-6).length;
  console.log(`  Split risk: 3D max strain ${(s3.worst?.strain * 100 || 0).toFixed(2)} % (risk ${s3.max.toFixed(3)}), frame 0 ${(s3f0.max).toFixed(4)} (${check(s3f0.max < 0.01, `${c.name} split frame 0`)}); old flat reading ${(s2.worst?.strain * 100 || 0).toFixed(2)} % with ${degenerate} of ${flat.area0.length} triangles flat to nothing`);
  check(Number.isFinite(s3.max), `${c.name} split NaN`);
}

// 2D is unchanged: a flat square's split index reads the same with or without the new (solid-only) path.
{
  const n = 4;
  const mesh2 = { vertexCount: 4, indices: Uint32Array.from([0, 1, 2, 0, 2, 3, 0, 2, 1, 0, 3, 2]), uv: Float32Array.from([0, 0, 1, 0, 1, 1, 0, 1]), weld: Uint8Array.from([1, 1, 1, 1]), topTriangles: 2 };
  const fr = Float32Array.from([0, 0, 0, 110, 0, 0, 110, 100, 5, 0, 100, 0]);
  const a = SR.splitField(SR.splitIndex(mesh2, 100, null), fr);
  const b = SR.splitField(SR.splitIndex({ ...mesh2, indices: mesh2.indices.slice() }, 100, fr), fr);
  console.log(`\n2D piece: solid ${SR.isSolidMesh(mesh2)} (${check(!SR.isSolidMesh(mesh2), '2D read as solid')}), split ${a.max.toFixed(4)} = ${b.max.toFixed(4)} with a rest frame (${check(a.max === b.max && a.max > 0, '2D split changed')})`);
  void n;
}

await server.close();
console.log(bad.length ? `\nFAILED: ${bad.join('; ')}` : '\nAll checks pass.');
process.exit(bad.length ? 1 : 0);
