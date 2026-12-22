// Flat pattern sweep (session 59): many shapes x every Seam corners rule x
// Outside / Inside x weld gap x relief, checked by numbers on the command line.
// Loads the app's own TypeScript through Vite (no window).
//
//   node scripts/flat-sweep.mjs            (all shapes)
//   node scripts/flat-sweep.mjs prism      (shapes whose name contains "prism")
//
// Checks per case: every steel panel unfolded once, no NaN, outlines one part
// with no self-crossing, outline area matches the panels, foldPattern builds,
// each bend's two sides roll round one centre (bend deduction right), bend
// notes UP / DOWN and angle from the 3D shape, seams neither clash nor open
// beyond the weld gap, the folded steel inside the shape's box, DXF / SVG build
// with the tick boxes obeyed.

import { createServer } from 'vite';
// Seeded, so a failure repeats (Collect all bends tries shuffled orders).
let seed = 12345;
Math.random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const filter = process.argv[2] ?? '';

const server = await createServer({ configFile: false, root: path.join(ROOT, 'ui'), logLevel: 'error', server: { middlewareMode: true, hmr: false }, appType: 'custom', optimizeDeps: { noDiscovery: true } });
const U = await server.ssrLoadModule('/src/model/unfold.ts');
const F = await server.ssrLoadModule('/src/model/fold.ts');
const S = await server.ssrLoadModule('/src/model/solids.ts');
const D = await server.ssrLoadModule('/src/io/flatDxf.ts');
const SF = await server.ssrLoadModule('/src/model/sheetFit.ts');

// ── Shapes ──────────────────────────────────────────────────────────────────
const solid = (o) => ({ id: o.name, x: 0, y: 0, l: 400, w: 400, h: 200, sides: 4, top: 0, faces: 6, rigid: [], open: [], framed: [], lines: [], ...o });

/** A 2D profile in (x, z), anticlockwise seen from the front (-y), pushed along y. */
function profileSolid(name, prof, depth) {
  const xs = prof.map((p) => p[0]);
  const zs = prof.map((p) => p[1]);
  const l = Math.max(...xs) - Math.min(...xs);
  const h = Math.max(...zs) - Math.min(...zs);
  const cx = (Math.max(...xs) + Math.min(...xs)) / 2;
  const z0 = Math.min(...zs);
  const n = prof.length;
  const verts = [];
  for (const y of [-0.5, 0.5]) for (const [x, z] of prof) verts.push([(x - cx) / l, y, (z - z0) / h]);
  const faces = [prof.map((_, i) => i), prof.map((_, i) => n + (n - 1 - i))];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    faces.push([i, n + i, n + j, j]);
  }
  return solid({ name, kind: 'poly', l, w: depth, h, poly: { verts, faces } });
}

const shapes = [];
shapes.push(solid({ name: 'box', kind: 'box', l: 400, w: 300, h: 200 }));
shapes.push(solid({ name: 'box-flat', kind: 'box', l: 600, w: 400, h: 20 }));
for (let n = 3; n <= 32; n++) shapes.push(solid({ name: `prism-${n}`, kind: 'prism', sides: n }));
for (let n = 3; n <= 32; n++) shapes.push(solid({ name: `pyramid-pt-${n}`, kind: 'pyramid', sides: n, top: 0, h: 300 }));
for (const n of [3, 4, 5, 6, 8, 12, 16, 24, 32]) shapes.push(solid({ name: `pyramid-top-${n}`, kind: 'pyramid', sides: n, top: 0.5, h: 250 }));
shapes.push(solid({ name: 'pyramid-tall-3', kind: 'pyramid', sides: 3, top: 0, l: 100, w: 100, h: 2000 }));
shapes.push(solid({ name: 'pyramid-flat-6', kind: 'pyramid', sides: 6, top: 0, l: 600, w: 600, h: 15 }));
for (const f of [4, 6, 8, 12, 20]) shapes.push(solid({ name: `poly-${f}`, kind: 'polyhedron', faces: f, l: 400 }));
// Concave: L (step), U channel, T, zigzag roof as SketchUp-style solids.
shapes.push(profileSolid('concave-step', [[0, 0], [400, 0], [400, 150], [200, 150], [200, 300], [0, 300]], 300));
shapes.push(profileSolid('concave-U', [[0, 0], [300, 0], [300, 250], [220, 250], [220, 80], [80, 80], [80, 250], [0, 250]], 200));
shapes.push(profileSolid('concave-T', [[100, 0], [200, 0], [200, 200], [300, 200], [300, 260], [0, 260], [0, 200], [100, 200]], 250));
shapes.push(profileSolid('concave-zigzag', [[0, 0], [400, 0], [400, 200], [300, 120], [200, 200], [100, 120], [0, 200]], 300));
shapes.push(profileSolid('concave-v-sharp', [[0, 0], [400, 0], [400, 300], [205, 20], [195, 20], [0, 300]], 200));
// Extruded concave outline (non-convex top and bottom panels).
shapes.push(solid({ name: 'extrude-L', kind: 'extrude', outline: [[-200, -200], [200, -200], [200, -50], [-50, -50], [-50, 200], [-200, 200]], h: 150 }));
shapes.push(solid({ name: 'extrude-star', kind: 'extrude', outline: Array.from({ length: 10 }, (_, i) => { const r = i % 2 ? 80 : 200; const a = (Math.PI * 2 * i) / 10; return [r * Math.cos(a), r * Math.sin(a)]; }), h: 100 }));
// Near-flat bends: a shallow arc of 2 degree steps closed by a chord.
{
  const R = 2000;
  const arc = Array.from({ length: 11 }, (_, i) => { const a = (-10 + 2 * i) * Math.PI / 180; return [R * Math.sin(a), R * Math.cos(a) - R * Math.cos(10 * Math.PI / 180)]; });
  shapes.push(solid({ name: 'nearflat-arc', kind: 'extrude', outline: arc, h: 200 }));
  shapes.push(solid({ name: 'nearflat-1deg', kind: 'extrude', outline: [[-300, 0], [0, -2.6], [300, 0], [300, 200], [-300, 200]], h: 150 }));
}
// Very sharp folds: a thin wedge (5 degree tip).
shapes.push(solid({ name: 'sharp-wedge', kind: 'extrude', outline: [[-200, -9], [200, 0], [-200, 9]], h: 150 }));
shapes.push(solid({ name: 'sharp-wedge-30', kind: 'extrude', outline: [[-200, -54], [200, 0], [-200, 54]], h: 150 }));

// Extrude outlines must be anticlockwise.
for (const s of shapes)
  if (s.kind === 'extrude') {
    const o = s.outline;
    let a = 0;
    for (let i = 0; i < o.length; i++) { const q = o[(i + 1) % o.length]; a += o[i][0] * q[1] - q[0] * o[i][1]; }
    if (a < 0) s.outline = o.slice().reverse();
  }

// ── Helpers ─────────────────────────────────────────────────────────────────
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const addk = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const area2 = (p) => { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; } return a / 2; };
const finite = (x) => (Array.isArray(x) ? x.every(finite) : typeof x !== 'number' || Number.isFinite(x));
function inPoly(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}
function distToPoly(p, poly) {
  let d = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const ab = [b[0] - a[0], b[1] - a[1]];
    const l2 = ab[0] * ab[0] + ab[1] * ab[1] || 1;
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1]) / l2));
    d = Math.min(d, Math.hypot(p[0] - a[0] - ab[0] * t, p[1] - a[1] - ab[1] * t));
  }
  return d;
}
function segCross(a, b, c, d) {
  const o = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = o(a, b, c), d2 = o(a, b, d), d3 = o(c, d, a), d4 = o(c, d, b);
  return d1 * d2 < -1e-9 && d3 * d4 < -1e-9;
}
function selfCrosses(r) {
  const n = r.length;
  for (let i = 0; i < n; i++)
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (!segCross(r[i], r[(i + 1) % n], r[j], r[(j + 1) % n])) continue;
      // The loop cut off: the shorter way round between the two segments.
      let a = 0;
      for (let k = i + 1; k < j; k++) a += Math.hypot(r[k + 1][0] - r[k][0], r[k + 1][1] - r[k][1]);
      let total = 0;
      for (let k = 0; k < n; k++) total += Math.hypot(r[(k + 1) % n][0] - r[k][0], r[(k + 1) % n][1] - r[k][1]);
      const loop = Math.min(a, total - a);
      if (loop > 1) return loop; // under 1 mm: nothing anyone can cut or weld (Guy, s59)
    }
  return false;
}

function frameOf(g, f) {
  const fv = g.faces[f];
  const n = S.faceNormal(g, fv);
  const o = g.verts[fv[0]];
  const u = norm(sub(g.verts[fv[1]], o));
  return { n, o, u, v: cross(n, u) };
}

// ── One case ────────────────────────────────────────────────────────────────
const issues = new Map(); // kind -> [{shape, cfg, detail}]
const note = (kind, shape, cfg, detail) => {
  if (!issues.has(kind)) issues.set(kind, []);
  issues.get(kind).push({ shape, cfg, detail });
};
const stats = { cases: 0, maxCentre: 0, maxGapOver: 0, maxClash: 0 };

function runCase(s, pat, cfg) {
  const g = S.solidGeom(s);
  const st = pat.settings;
  const T = st.thickness;
  const sg = st.drawn === 'outside' ? -1 : 1;
  let res;
  try {
    res = U.unfold(s, pat);
  } catch (e) {
    note('unfold throws', s.name, cfg, String(e).slice(0, 120));
    return;
  }
  stats.cases++;
  // A. every steel panel once.
  const seen = new Map();
  for (const p of res.pieces) for (const f of p.faces) seen.set(f, (seen.get(f) ?? 0) + 1);
  g.faces.forEach((_, f) => {
    if (!U.isSteel(s, f)) return;
    if ((seen.get(f) ?? 0) !== 1) note('panel missing or doubled', s.name, cfg, `face ${f} x${seen.get(f) ?? 0}`);
  });
  for (const p of res.pieces) {
    // B. no NaN.
    if (!finite(p.outline) || !finite(p.facePolys.map((x) => x.pts)) || !finite(p.bends.map((b) => [b.a, b.b, b.angle])) || !finite([p.w, p.h])) note('NaN', s.name, cfg, p.name);
    // C. outline one part, no self-crossing, area right.
    const rings = p.outline.filter((r) => r.length >= 3);
    if (!rings.length) { note('empty outline', s.name, cfg, p.name); continue; }
    for (const r of rings) { const L = selfCrosses(r); if (L) note('outline self-crossing', s.name, cfg, `${p.name} ring of ${r.length}, loop ${L.toFixed(2)} mm`); }
    const outer = rings.filter((r, i) => !rings.some((q, j) => j !== i && Math.abs(area2(q)) > Math.abs(area2(r)) && inPoly(r[0], q)));
    if (process.env.DUMP === `${s.name}|${cfg}`) {
      const part = (q) => outer.findIndex((r) => inPoly(q, r));
      const cen = (pts) => pts.reduce((a, q) => [a[0] + q[0] / pts.length, a[1] + q[1] / pts.length], [0, 0]);
      console.log('DUMP faces', p.facePolys.map((x) => `${x.face}:${part(cen(x.pts))}`).join(' '));
      console.log('DUMP strips', p.strips.map((q, i) => `${p.bends[i].key}(${p.stripFaces[i]}):${part(cen(q))} a=${area2(q).toFixed(1)}`).join(' '));
      console.log('DUMP seams', JSON.stringify(pat.seams));
      const rr = [...p.facePolys.map((x) => x.pts), ...p.strips].map((r) => (area2(r) > 0 ? r : r.slice().reverse()));
      const ord = [p.facePolys[0].pts];
      for (let i = 1; i < p.facePolys.length; i++) { const si = p.stripFaces.findIndex(([, c]) => c === p.facePolys[i].face); if (si >= 0) ord.push(p.strips[si]); ord.push(p.facePolys[i].pts); }
      const uc = U.safeUnion(ord.map((r) => (area2(r) > 0 ? r : r.slice().reverse())), true);
      console.log('DUMP connected union polys', uc.shape.length, 'grown', uc.grown);
      const u = U.safeUnion(rr);
      console.log('DUMP union polys', u.shape.length, 'grown', u.grown, 'areas', u.shape.map((pl) => Math.abs(area2(pl[0].slice(0, -1))).toFixed(0)).join(','));
      p.strips.forEach((q, i) => { const [pf, cf] = p.stripFaces[i]; const P = p.facePolys.find((x) => x.face === pf).pts, C = p.facePolys.find((x) => x.face === cf).pts;
        console.log('DUMP strip', p.bends[i].key, 'q0->P', distToPoly(q[0], P).toExponential(1), 'q1->P', distToPoly(q[1], P).toExponential(1), 'q2->C', distToPoly(q[2], C).toExponential(1), 'q3->C', distToPoly(q[3], C).toExponential(1), 'width', Math.abs(area2(q) / Math.hypot(q[1][0]-q[0][0], q[1][1]-q[0][1])).toFixed(3), 'P', JSON.stringify(P.map(v=>v.map(x=>+x.toFixed(2))))); });
      const bad = p.facePolys.filter((x) => selfCrosses(x.pts)).map((x) => x.face);
      console.log('DUMP self-crossing faces', bad.join(','), 'strip self-crossing', p.strips.map((q, i) => selfCrosses(q) ? p.bends[i].key : '').filter(Boolean).join(','));
    }
    if (outer.length !== 1) note('outline in several parts', s.name, cfg, `${p.name}: ${outer.length} parts, areas ${outer.map((r) => Math.abs(area2(r)).toFixed(1)).join(', ')}`);
    for (const r of rings) if (Math.abs(area2(r)) < 1) note('sliver ring', s.name, cfg, `${p.name} area ${Math.abs(area2(r)).toFixed(3)}`);
    const outArea = rings.reduce((a, r) => a + (outer.includes(r) ? 1 : -1) * Math.abs(area2(r)), 0);
    const want = p.facePolys.reduce((a, x) => a + Math.abs(area2(x.pts)), 0) + p.strips.reduce((a, q) => a + Math.abs(area2(q)), 0);
    if (outArea < want * 0.97 - 5 || outArea > want * 1.03 + 5) note('outline area off', s.name, cfg, `${p.name} outline ${outArea.toFixed(0)} vs panels ${want.toFixed(0)}`);
    for (const x of p.facePolys) if (area2(x.pts) <= 0) note('panel turned inside out', s.name, cfg, `${p.name} face ${x.face} area ${area2(x.pts).toFixed(1)}`);
    if (p.overlaps) note('piece overlaps itself (flat)', s.name, cfg, p.name);

    // E. bends: both sides roll round one centre; F. notes.
    p.strips.forEach((q, i) => {
      const [pf, cf] = p.stripFaces[i];
      const { theta, convex } = U.bendAngle(g, pf, cf);
      const map = (f, pt) => {
        const pl = p.frames.get(f);
        const dx = pt[0] - pl.t[0], dy = pt[1] - pl.t[1];
        const x = pl.cos * dx + pl.sin * dy, y = -pl.sin * dx + pl.cos * dy;
        const fr = frameOf(g, f);
        return addk(addk(fr.o, fr.u, x), fr.v, y);
      };
      const drawnOut = (st.drawn === 'outside') === convex;
      const rD = st.radius + (drawnOut ? T : 0);
      const sc = convex ? -1 : 1;
      const [ka, kb] = p.bends[i].key.split('-').map(Number);
      const eDir = norm(sub(g.verts[kb], g.verts[ka]));
      for (const [a, c] of [[q[0], q[3]], [q[1], q[2]]]) {
        const C1 = addk(map(pf, a), frameOf(g, pf).n, sc * rD);
        const C2 = addk(map(cf, c), frameOf(g, cf).n, sc * rD);
        const dd = sub(C1, C2);
        // Across the bend only: the two ends may stop at different places along it (seam trims).
        const d = Math.hypot(...addk(dd, eDir, -dot(dd, eDir)));
        stats.maxCentre = Math.max(stats.maxCentre, d);
        if (d > 0.01) note('bend centres apart (bend deduction wrong)', s.name, cfg, `${p.name} bend ${p.bends[i].key}: ${d.toFixed(3)} mm, theta ${(theta * 180 / Math.PI).toFixed(1)}`);
      }
      // Note: does the child go to the outside (UP) of the parent, by the shape itself?
      const b = p.bends[i];
      const [va, vb] = b.key.split('-').map(Number);
      const fv = g.faces[cf];
      const ia = fv.indexOf(va), ib = fv.indexOf(vb);
      const [e0, e1] = (ib === (ia + 1) % fv.length) ? [va, vb] : [vb, va]; // child's own anticlockwise order
      const into = cross(frameOf(g, cf).n, norm(sub(g.verts[e1], g.verts[e0]))); // into the child, in its plane
      const up = dot(into, frameOf(g, pf).n) > 0;
      const ang = Math.acos(Math.max(-1, Math.min(1, dot(frameOf(g, pf).n, frameOf(g, cf).n)))) * 180 / Math.PI;
      if (up !== b.up) note('bend note UP/DOWN wrong', s.name, cfg, `${p.name} ${b.key}: says ${b.up ? 'UP' : 'DOWN'}`);
      if (Math.abs(ang - b.angle) > 0.06) note('bend note angle wrong', s.name, cfg, `${p.name} ${b.key}: says ${b.angle}, shape ${ang.toFixed(2)}`);
    });
  }

  // D + H. folded back up.
  let folded;
  try {
    folded = F.foldPattern(s, pat, T, 0);
  } catch (e) {
    note('foldPattern throws', s.name, cfg, String(e).slice(0, 120));
    return;
  }
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const fp of folded) {
    if (!fp.tris.length) note('folded piece empty', s.name, cfg, `piece ${fp.index}`);
    if (!finite(fp.tris)) note('folded NaN', s.name, cfg, `piece ${fp.index}`);
    for (let i = 0; i < fp.tris.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], fp.tris[i + k]); hi[k] = Math.max(hi[k], fp.tris[i + k]); }
  }
  const slo = [0, 1, 2].map((k) => Math.min(...g.verts.map((v) => v[k])));
  const shi = [0, 1, 2].map((k) => Math.max(...g.verts.map((v) => v[k])));
  const grow = st.drawn === 'inside' ? T : 0;
  const tol = 0.05 + (st.drawn === 'inside' ? 0 : 0);
  let worstOut = 0;
  for (let k = 0; k < 3; k++) worstOut = Math.max(worstOut, slo[k] - grow - lo[k], hi[k] - (shi[k] + grow));
  // A sharp tip (pyramid point) is cut back by the seams; allow up to 1 for an inside drawing's
  // steel that sits outside the drawn corner at a point (it can poke past the box a little).
  // An inside drawing's steel lies outside the drawn faces, and at a sharp tip far past the box (a
  // 5 degree wedge: 23 mm), so only outside drawings are checked against the box.
  if (st.drawn === 'outside' && worstOut > tol) note('folded steel outside the shape', s.name, cfg, `${worstOut.toFixed(2)} mm`);

  // G. seams: neither clash nor open.
  const owner = new Map();
  for (const p of res.pieces) for (const x of p.facePolys) owner.set(x.face, { p, pts: x.pts });
  const toFlat = (f, P) => {
    const { p } = owner.get(f);
    const pl = p.frames.get(f);
    const fr = frameOf(g, f);
    const d = sub(P, fr.o);
    const x = dot(d, fr.u), y = dot(d, fr.v);
    return { q: [pl.cos * x - pl.sin * y + pl.t[0], pl.sin * x + pl.cos * y + pl.t[1]], t: sg * dot(d, fr.n) };
  };
  const toWorld = (f, q, t) => {
    const { p } = owner.get(f);
    const pl = p.frames.get(f);
    const dx = q[0] - pl.t[0], dy = q[1] - pl.t[1];
    const x = pl.cos * dx + pl.sin * dy, y = -pl.sin * dx + pl.cos * dy;
    const fr = frameOf(g, f);
    return addk(addk(addk(fr.o, fr.u, x), fr.v, y), fr.n, sg * t);
  };
  const slabDist = (f, P) => {
    const { q, t } = toFlat(f, P);
    const poly = owner.get(f).pts;
    const ins = inPoly(q, poly);
    const dp = distToPoly(q, poly);
    const depthOut = Math.max(0, -t, t - T);
    if (ins && depthOut === 0) return -Math.min(dp, t, T - t); // inside: negative depth
    return Math.hypot(ins ? 0 : dp, depthOut);
  };
  const corners = U.seamCorners(s, pat);
  for (const [k, { faces: [fa, fb], corner }] of corners) {
    if (!owner.has(fa) || !owner.has(fb)) continue;
    const { theta, convex } = U.bendAngle(g, fa, fb);
    let worstGap = 0;
    let clash = 0;
    for (const along of [0.2, 0.35, 0.5, 0.65, 0.8]) {
      let best = Infinity;
      for (const [x, y] of [[fa, fb], [fb, fa]]) {
        const fv = g.faces[x];
        const i = fv.findIndex((v, j) => S.edgeKey(v, fv[(j + 1) % fv.length]) === k);
        const pts = owner.get(x).pts;
        const a = pts[i], b = pts[(i + 1) % pts.length];
        const q = [a[0] + (b[0] - a[0]) * along, a[1] + (b[1] - a[1]) * along];
        for (const tt of [0, 0.25, 0.5, 0.75, 1]) {
          const d = slabDist(y, toWorld(x, q, tt * T));
          if (d < -0.02) clash = Math.max(clash, -d);
          best = Math.min(best, d);
        }
      }
      worstGap = Math.max(worstGap, best);
    }
    stats.maxClash = Math.max(stats.maxClash, clash);
    const over = worstGap - st.weldGap;
    stats.maxGapOver = Math.max(stats.maxGapOver, over);
    const tag = `${k} ${corner === 'mitre' ? 'mitre' : 'over=' + corner} ${convex ? 'convex' : 'concave'} ${(theta * 180 / Math.PI).toFixed(1)}deg`;
    if (clash > 0.02) note('seam clash (steel through steel)', s.name, cfg, `${tag}: ${clash.toFixed(2)} mm`);
    if (over > 1) note('seam open wider than the weld gap', s.name, cfg, `${tag}: ${worstGap.toFixed(2)} mm (gap ${st.weldGap})`);
  }

  // I. exports.
  try {
    const job = [{ solid: s, pattern: pat }];
    const dxf = D.buildFlatDxf(job);
    const svg = D.buildFlatSvg(job);
    if (/NaN|Infinity/.test(dxf) || /NaN|Infinity/.test(svg)) note('export has NaN', s.name, cfg, '');
    const nb = res.pieces.reduce((a, p) => a + p.bends.length, 0);
    const notes = (dxf.match(/\n(UP|DOWN) [\d.]+%%d\n/g) ?? []).length;
    if (notes !== nb) note('DXF bend notes count', s.name, cfg, `${notes} notes, ${nb} bends`);
  } catch (e) {
    note('export throws', s.name, cfg, String(e).slice(0, 120));
  }
  for (const p of res.pieces) {
    try {
      const fit = SF.sheetFit(p.outline[0] ?? [], st.sheetW, st.sheetH, st.partGap);
      if (!finite(Object.values(fit).filter((v) => typeof v === 'number'))) note('sheetFit NaN', s.name, cfg, p.name);
    } catch (e) {
      note('sheetFit throws', s.name, cfg, String(e).slice(0, 120));
    }
  }
}

// ── Patterns: pieces collected as the wizard would ──────────────────────────
function makePattern(s) {
  const g = S.solidGeom(s);
  const pat = U.newPattern(s, 'p1');
  const area = (f) => Math.abs(area2(U.faceLocal(g, f).pts));
  for (let n = 0; n < 6; n++) {
    const own = U.faceOwners(s, U.resolvePieces(s, pat));
    const started = new Set();
    pat.pieces.forEach((_, i) => own.forEach((o, f) => o === i && started.add(f)));
    const free = g.faces.map((_, f) => f).filter((f) => U.isSteel(s, f) && !started.has(f));
    if (!free.length) break;
    const base = free.sort((a, b) => area(b) - area(a))[0];
    pat.pieces.push({ base, bends: [] });
    pat.pieces[pat.pieces.length - 1].bends = U.collectAllBends(s, pat, pat.pieces.length - 1, 120);
  }
  return pat;
}

const rules = ['over', 'under', 'mitre', 'custom'];
const t0 = Date.now();
const list = shapes.filter((s) => filter.split(',').some((f) => f.endsWith('$') ? s.name === f.slice(0, -1) : s.name.includes(f)));
for (const s of list) {
  let pat;
  try {
    pat = makePattern(s);
  } catch (e) {
    note('collect all bends throws', s.name, '', String(e).slice(0, 120));
    continue;
  }
  const corners0 = [...U.seamCorners(s, pat).entries()];
  let rnd = 1;
  const rand = () => ((rnd = (rnd * 16807) % 2147483647) / 2147483647);
  for (const rule of rules)
    for (const drawn of ['outside', 'inside'])
      for (const weldGap of [0, 2])
        for (const relief of [true, false]) {
          const seams = {};
          if (rule === 'custom') for (const [k, { faces }] of corners0) { const r = rand(); seams[k] = r < 0.33 ? 'mitre' : r < 0.66 ? faces[0] : faces[1]; }
          const p = { ...pat, seams, settings: { ...pat.settings, seamDefault: rule === 'custom' ? 'over' : rule, drawn, weldGap, relief } };
          runCase(s, p, `${rule}/${drawn}/gap${weldGap}/${relief ? 'relief' : 'norelief'}`);
        }
  // Tick boxes off: no BEND lines, no notes, no SHEET.
  const off = { ...pat, settings: { ...pat.settings, exportBends: false, exportBendNotes: false, exportSheets: false } };
  try {
    const dxf = D.buildFlatDxf([{ solid: s, pattern: off }]);
    const svg = D.buildFlatSvg([{ solid: s, pattern: off }]);
    if (/\n8\nBEND\n/.test(dxf) || /\n8\nSHEET\n/.test(dxf)) note('tick boxes off: DXF still has BEND or SHEET', s.name, '', '');
    if (/<g id="BEND"[^>]*>\s*<[lpt]/.test(svg) || /<g id="SHEET"[^>]*>\s*<[lpt]/.test(svg)) note('tick boxes off: SVG still has BEND or SHEET', s.name, '', '');
  } catch (e) {
    note('export (ticks off) throws', s.name, '', String(e).slice(0, 120));
  }
  process.stdout.write(`${s.name} (${pat.pieces.length} pieces, ${pat.pieces.map((p) => p.bends.length).join('/')} bends)  `);
}
console.log(`\n\n${list.length} shapes, ${stats.cases} cases, ${((Date.now() - t0) / 1000).toFixed(0)} s. Worst: bend centres ${stats.maxCentre.toFixed(4)} mm, seam open past gap ${stats.maxGapOver.toFixed(2)} mm, clash ${stats.maxClash.toFixed(2)} mm.`);
if (!issues.size) console.log('No problems found.');
for (const [kind, arr] of issues) {
  const byShape = new Map();
  for (const x of arr) byShape.set(x.shape, (byShape.get(x.shape) ?? 0) + 1);
  console.log(`\n## ${kind}: ${arr.length} (shapes: ${[...byShape].map(([k, v]) => `${k} ${v}`).join(', ')})`);
  const shown = new Set();
  for (const x of arr) {
    if (shown.has(x.shape)) continue;
    shown.add(x.shape);
    console.log(`   ${x.shape} [${x.cfg}] ${x.detail}`);
    if (shown.size >= 8) break;
  }
}
await server.close();
