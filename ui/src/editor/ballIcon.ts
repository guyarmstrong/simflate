// The Ball wizard's card pictures (Guy, s66: accurate, clean): each drawn
// from the real ball the method makes, seen from a little above and to the
// side. Panels facing us are shaded by how they face the light; the welds
// (every hard edge that is not a smooth join or a bend) are red; the round
// outline is grey. Made once per method.

import { ballSmooth, edgeKey, sideEdges, solidGeom, type BallMethod, type Solid, type V3 } from '../model/solids';
import { BALL_METHODS } from './ballMethods';

export interface BallIcon {
  /** Front faces, back to front: path and grey level 0..1. */
  /** piece 1: the tennis ball's second U strip, tinted so the two show. */
  faces: { d: string; shade: number; piece: number }[];
  welds: string;
  outline: string;
}

const SIZE = 64;
const R = 27;
const cache = new Map<string, BallIcon>();

export function ballIcon(method: BallMethod): BallIcon {
  const got = cache.get(method);
  if (got) return got;
  const m = BALL_METHODS.find((q) => q.id === method)!;
  const s = {
    id: 'icon', name: 'Ball', kind: 'ball', x: 0, y: 0, l: 2, w: 2, h: 2 * (m.tall ?? 1),
    sides: 24, rows: 8, top: 0.3, chamfer: 0.25, faces: 12, rigid: [], framed: [], lines: [],
    method, ...m.start,
    // Geodesic: its 20 triangle form reads cleaner this small.
    ...(method === 'geodesic' ? { rows: 0 } : {}),
  } as unknown as Solid;
  const g = solidGeom(s);
  const soft = new Set(ballSmooth(s) ? sideEdges(s) : []);
  // Tennis: the two U strips' bends are folds, not welds (as ballExtras' pattern).
  if (method === 'tennis') for (const k of ['4-7', '5-6', '0-1', '2-3']) soft.add(k);

  // Centre on the middle, fit the largest corner distance to R.
  const lo: V3 = [Infinity, Infinity, Infinity];
  const hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (const v of g.verts) v.forEach((x, i) => { lo[i] = Math.min(lo[i], x); hi[i] = Math.max(hi[i], x); });
  const c: V3 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
  const rad = Math.max(...g.verts.map((v) => Math.hypot(v[0] - c[0], v[1] - c[1], v[2] - c[2])));

  const az = (25 * Math.PI) / 180;
  const el = (20 * Math.PI) / 180;
  const d: V3 = [Math.cos(el) * Math.sin(az), -Math.cos(el) * Math.cos(az), Math.sin(el)];
  const r: V3 = [Math.cos(az), Math.sin(az), 0];
  const u: V3 = [d[1] * r[2] - d[2] * r[1], d[2] * r[0] - d[0] * r[2], d[0] * r[1] - d[1] * r[0]];
  const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const P = g.verts.map((v) => {
    const q: V3 = [(v[0] - c[0]) / rad, (v[1] - c[1]) / rad, (v[2] - c[2]) / rad];
    return { x: SIZE / 2 + dot(q, r) * R, y: SIZE / 2 - dot(q, u) * R, z: dot(q, d) };
  });
  const pt = (i: number) => `${P[i].x.toFixed(2)},${P[i].y.toFixed(2)}`;

  const light: V3 = (() => {
    const l: V3 = [-0.35, -0.75, 0.9];
    const k = Math.hypot(...l);
    return [l[0] / k, l[1] / k, l[2] / k];
  })();
  const normal = (f: number[]): V3 => {
    const n: V3 = [0, 0, 0];
    f.forEach((a, i) => {
      const p = g.verts[a];
      const q = g.verts[f[(i + 1) % f.length]];
      n[0] += (p[1] - q[1]) * (p[2] + q[2]);
      n[1] += (p[2] - q[2]) * (p[0] + q[0]);
      n[2] += (p[0] - q[0]) * (p[1] + q[1]);
    });
    const k = Math.hypot(...n) || 1;
    return [n[0] / k, n[1] / k, n[2] / k];
  };
  const seen = g.faces.map((f) => dot(normal(f), d) > 1e-6);
  const faces = g.faces
    .map((f, i) => ({ f, i, z: f.reduce((a, v) => a + P[v].z, 0) / f.length }))
    .filter((q) => seen[q.i])
    .sort((a, b) => a.z - b.z)
    .map((q) => ({ d: `M${q.f.map(pt).join('L')}Z`, shade: 0.35 + 0.65 * Math.max(0, dot(normal(q.f), light)), piece: method === 'tennis' && ['Front', 'Bottom', 'Back'].includes(g.names[q.i]) ? 1 : 0 }));

  // Each edge once, with whether its two faces are seen.
  const edges = new Map<string, { a: number; b: number; seen: boolean[] }>();
  g.faces.forEach((f, fi) =>
    f.forEach((a, i) => {
      const b = f[(i + 1) % f.length];
      const k = edgeKey(a, b);
      const e = edges.get(k) ?? { a, b, seen: [] };
      e.seen.push(seen[fi]);
      edges.set(k, e);
    }),
  );
  let welds = '';
  let outline = '';
  for (const [k, e] of edges) {
    const front = e.seen.some(Boolean);
    if (!front) continue;
    const rim = e.seen.length === 2 && e.seen[0] !== e.seen[1];
    const seg = `M${pt(e.a)}L${pt(e.b)}`;
    if (!soft.has(k)) welds += seg;
    else if (rim) outline += seg;
  }
  const out = { faces, welds, outline };
  cache.set(method, out);
  return out;
}
