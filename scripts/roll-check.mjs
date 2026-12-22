// Rolled flat patterns (s66): cylinder, cones, ball blanks, a dome, an oval.
// node scripts/roll-check.mjs [folder for the DXFs]
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = process.argv[2] ?? (await import('node:os')).tmpdir();
const { createServer } = await import(pathToFileURL(ROOT + '/node_modules/vite/dist/node/index.js').href);
const server = await createServer({ configFile: false, root: ROOT + '/ui', logLevel: 'error', server: { middlewareMode: true, hmr: false }, appType: 'custom', optimizeDeps: { noDiscovery: true } });
const S = await server.ssrLoadModule('/src/model/solids.ts');
const U = await server.ssrLoadModule('/src/model/unfold.ts');
const R = await server.ssrLoadModule('/src/model/rolls.ts');
const D = await server.ssrLoadModule('/src/io/flatDxf.ts');
const F = await server.ssrLoadModule('/src/model/fold.ts');
const fs = await import('node:fs');
const base = { id: 'b', x: 0, y: 0, l: 500, w: 500, h: 500, sides: 24, top: 0, faces: 12, rigid: [], framed: [], lines: [] };
const per = (r) => r.reduce((a, p, i) => { const q = r[(i + 1) % r.length]; return a + Math.hypot(q[0] - p[0], q[1] - p[1]); }, 0);
const area = (r) => Math.abs(r.reduce((a, p, i) => { const q = r[(i + 1) % r.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0) / 2);
function run(name, s, settings = {}) {
  if (!s.soft) s.soft = S.sideEdges(s);
  const t0 = performance.now();
  const ri = R.solidRolls(s);
  const pat = U.newPattern(s, 'p', settings);
  const res = U.unfold(s, pat);
  const ms = performance.now() - t0;
  console.log(`\n== ${name}: rolls ${ri.rolls.map((r) => `${r.kind}(${r.faces.length}${r.kind === 'cylinder' ? ` R${r.R.toFixed(2)}` : ` a${(Math.asin(r.sinA) * 180 / Math.PI).toFixed(2)}`} cuts ${r.cuts.length})`).join(', ') || 'none'}, two-way ${ri.curved2.length}, ${ms.toFixed(0)} ms`);
  for (const p of res.pieces) {
    const o = p.outline[0] ?? [];
    console.log(`  ${p.name}: faces ${p.faces.length}, ${p.w.toFixed(2)} x ${p.h.toFixed(2)}, outline rings ${p.outline.length} pts ${o.length} perim ${per(o).toFixed(2)} area ${area(o).toFixed(0)}${p.overlaps ? ' OVERLAPS' : ''} marks ${p.marks.map((m) => m.text).join(' ')}`);
  }
  if (res.warnings.length) console.log('  warnings:', res.warnings);
  const dxf = D.buildFlatDxf([{ name, solid: s, pattern: pat, result: res }].map((j) => ({ ...j })));
  fs.writeFileSync(`${OUT}/${name.replace(/\W+/g, '_')}.dxf`, dxf);
  const folded = F.foldPattern(s, pat, 1);
  console.log(`  folded pieces ${folded.length}, tris ${folded.reduce((a, f) => a + f.tris.length / 9, 0)}`);
  return res;
}
const R0 = 250 / Math.cos(Math.PI / 24); // in case ring puts sides tangent
const cyl = run('Cylinder', { ...base, name: 'Cyl', kind: 'prism' });
console.log('  2πR (R=250):', (2 * Math.PI * 250).toFixed(2), ' πR²:', (Math.PI * 250 * 250).toFixed(0));
run('Cone cut', { ...base, name: 'Cone', kind: 'pyramid', top: 0.4 });
run('Cone point', { ...base, name: 'Cone', kind: 'pyramid', top: 0 });
run('Ball', { ...base, name: 'Ball', kind: 'ball', l: 400, w: 400, h: 480, top: 0.3, chamfer: 0.25 });
run('Ball pointed', { ...base, name: 'Ball', kind: 'ball', l: 400, w: 400, h: 480, top: 0, chamfer: 0.25 });
run('Ball weld gap', { ...base, name: 'Ball', kind: 'ball', l: 400, w: 400, h: 480, top: 0.3, chamfer: 0.25 }, { weldGap: 1, kerf: 0.2, drawn: 'inside', thickness: 1.5 });
// Dome: icosahedron, everything smooth.
const ico = { ...base, name: 'Dome', kind: 'polyhedron', faces: 20 };
const g = S.solidGeom(ico);
const all = new Set(); g.faces.forEach((f) => f.forEach((a, i) => all.add(S.edgeKey(a, f[(i + 1) % f.length]))));
ico.soft = [...all];
run('Dome', ico);
// Half a cylinder as an open curved panel: prism with half its sides open? use a cylinder with top/bottom open
run('Open tube', { ...base, name: 'Tube', kind: 'prism', open: [0, 1] });
// Elliptic cylinder (l != w): not a circular cylinder -> two-way? (it is developable but not circular)
run('Oval', { ...base, name: 'Oval', kind: 'prism', l: 600, w: 300 });
await server.close();
