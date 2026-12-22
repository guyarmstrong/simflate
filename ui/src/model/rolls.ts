// Smooth panels rolled from flat sheet (s66). A smooth group of side panels
// (a Cylinder, a Cone, a Ball blank's band and chamfers, a curved panel from
// SketchUp) is one curved piece of steel: the flat pattern cuts it as one
// part, rolled, not as facets welded together. Its corners lie on the true
// surface (SketchUp and the drawing tools put them there), so the cylinder or
// cone through them is found and developed exactly: a cylinder opens to
// x = R θ, a cone to a sector (angle θ sin α, radius the distance from the
// apex). Curved two ways (a dome) can't come from flat sheet: those groups
// are reported and cut as flat panels, nothing breaks.

import { edgeKey, faceNormal, softGroups, solidGeom, type Solid, type SolidGeom, type V3 } from './solids';

type P2 = [number, number];

export interface Roll {
  /** facets: rulings parallel or meeting at a point but not round (an oval
   *  tube, a slanted cone): still from flat sheet, unrolled panel by panel. */
  kind: 'cylinder' | 'cone' | 'facets';
  /** Its panels, the first (lowest) one the piece's base. */
  faces: number[];
  /** Edges inside the group the piece is rolled across (a tree from faces[0]). */
  tree: string[];
  /** Smooth edges inside the group that are cut: the roll's weld seam. */
  cuts: string[];
  /** Cylinder: a point on the axis; cone: the apex. */
  c: V3;
  /** The axis (unit); u, v square to it. */
  d: V3;
  u: V3;
  v: V3;
  /** Cylinder radius, mm. */
  R: number;
  /** Cone: sin of the half angle (the developed sector is 2π sinA round). */
  sinA: number;
  cosA: number;
}

export interface RollInfo {
  rolls: Roll[];
  /** Each face's roll (-1: none). */
  rollOf: number[];
  /** Smooth groups that can't be rolled from flat (domes): their faces. */
  curved2: number[][];
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: V3): V3 => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const wrap = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));

/** Two directions square to d and to each other. */
function frame(d: V3): [V3, V3] {
  const t: V3 = Math.abs(d[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const u = unit(cross(d, t));
  return [u, cross(d, u)];
}

/** 3x3 solve (Cramer), null when singular. */
function solve3(m: number[][], b: number[]): V3 | null {
  const det = (a: number[][]) =>
    a[0][0] * (a[1][1] * a[2][2] - a[1][2] * a[2][1]) - a[0][1] * (a[1][0] * a[2][2] - a[1][2] * a[2][0]) + a[0][2] * (a[1][0] * a[2][1] - a[1][1] * a[2][0]);
  const D = det(m);
  if (Math.abs(D) < 1e-12) return null;
  const col = (k: number) => m.map((r, i) => r.map((x, j) => (j === k ? b[i] : x)));
  return [det(col(0)) / D, det(col(1)) / D, det(col(2)) / D];
}

/** Circle through 2D points, least squares (Kåsa). */
function fitCircle(pts: P2[]): { c: P2; r: number } | null {
  if (pts.length < 3) return null;
  let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sxz = 0, syz = 0, sz = 0;
  for (const [x, y] of pts) {
    const z = x * x + y * y;
    sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; sxz += x * z; syz += y * z; sz += z;
  }
  const n = pts.length;
  const s = solve3([[sxx, sxy, sx], [sxy, syy, sy], [sx, sy, n]], [sxz, syz, sz]);
  if (!s) return null;
  const c: P2 = [s[0] / 2, s[1] / 2];
  const r2 = s[2] + c[0] * c[0] + c[1] * c[1];
  return r2 > 0 ? { c, r: Math.sqrt(r2) } : null;
}

const cache = new WeakMap<Solid, RollInfo>();

/** The solid's rolled groups (cached per solid). */
export function solidRolls(s: Solid): RollInfo {
  const hit = cache.get(s);
  if (hit) return hit;
  const g = solidGeom(s);
  const out: RollInfo = { rolls: [], rollOf: g.faces.map(() => -1), curved2: [] };
  if (s.soft?.length) {
    const grp = softGroups(s, g);
    const steel = (f: number) => !s.open?.includes(f);
    const groups = new Map<number, number[]>();
    grp.forEach((r, f) => {
      if (steel(f)) groups.set(r, [...(groups.get(r) ?? []), f]);
    });
    const soft = new Set(s.soft);
    for (const faces of groups.values()) {
      if (faces.length < 2) continue;
      const r = fitRoll(g, faces, soft);
      if (r === 'flat') continue;
      if (!r) {
        out.curved2.push(faces);
        continue;
      }
      for (const f of r.faces) out.rollOf[f] = out.rolls.length;
      out.rolls.push(r);
    }
  }
  cache.set(s, out);
  return out;
}

/** The cylinder or cone through a group's corners, null if neither (a dome),
 *  'flat' if the panels all lie in one plane. */
function fitRoll(g: SolidGeom, faces: number[], soft: Set<string>): Roll | null | 'flat' {
  const inG = new Set(faces);
  // Smooth edges between two of the group's panels: the rulings.
  const owners = new Map<string, number[]>();
  for (const f of faces) {
    const fv = g.faces[f];
    fv.forEach((a, i) => {
      const k = edgeKey(a, fv[(i + 1) % fv.length]);
      owners.set(k, [...(owners.get(k) ?? []), f]);
    });
  }
  const inner = [...owners].filter(([k, fs]) => fs.length === 2 && fs.every((f) => inG.has(f)) && soft.has(k)).map(([k]) => k);
  if (!inner.length) return null;
  const n0 = faceNormal(g, g.faces[faces[0]]);
  if (faces.every((f) => dot(faceNormal(g, g.faces[f]), n0) > 1 - 1e-6)) return 'flat';
  const vs = [...new Set(faces.flatMap((f) => g.faces[f]))].map((i) => g.verts[i]);
  const size = Math.max(...vs.map((p) => len(sub(p, vs[0])))) || 1;
  const tol = Math.max(0.5, size * 2e-3);
  const lines = inner.map((k) => {
    const [a, b] = k.split('-').map(Number);
    return { a: g.verts[a], d: unit(sub(g.verts[b], g.verts[a])) };
  });

  // The pieces' order: a tree over the rulings from the lowest face; what the
  // tree leaves out is cut (a full ring is cut opposite the first panel).
  const base = Math.min(...faces);
  const seen = new Set([base]);
  const tree: string[] = [];
  let front = [base];
  while (front.length) {
    const next: number[] = [];
    for (const f of front)
      for (const k of inner) {
        const fs = owners.get(k)!;
        if (!fs.includes(f)) continue;
        const o = fs.find((x) => x !== f)!;
        if (seen.has(o)) continue;
        seen.add(o);
        tree.push(k);
        next.push(o);
      }
    front = next;
  }
  const cuts = inner.filter((k) => !tree.includes(k));
  const ordered = [base, ...faces.filter((f) => f !== base).sort((a, b) => a - b)];

  // Cylinder: the rulings parallel, the corners on one circle round them.
  const d0 = lines[0].d;
  const dir = unit(lines.reduce<V3>((acc, l) => add(acc, l.d, dot(l.d, d0) < 0 ? -1 : 1), [0, 0, 0]));
  if (lines.every((l) => Math.abs(dot(l.d, dir)) > Math.cos(0.01))) {
    const [u, v] = frame(dir);
    const flat = vs.map((p): P2 => [dot(p, u), dot(p, v)]);
    const fit = fitCircle(flat);
    if (fit && fit.r < size * 50 && flat.every((p) => Math.abs(Math.hypot(p[0] - fit.c[0], p[1] - fit.c[1]) - fit.r) < tol)) {
      const c = add(add([0, 0, 0], u, fit.c[0]), v, fit.c[1]);
      return { kind: 'cylinder', faces: ordered, tree, cuts, c, d: dir, u, v, R: fit.r, sinA: 0, cosA: 1 };
    }
    return { kind: 'facets', faces: ordered, tree, cuts, c: [0, 0, 0], d: dir, u, v, R: 0, sinA: 0, cosA: 1 };
  }

  // Cone: the rulings meet at one point (least squares), each the same angle
  // off the axis.
  if (lines.length < 2) return null;
  const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const b = [0, 0, 0];
  for (const l of lines) {
    const P = [0, 1, 2].map((i) => [0, 1, 2].map((j) => (i === j ? 1 : 0) - l.d[i] * l.d[j]));
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) M[i][j] += P[i][j];
      b[i] += P[i][0] * l.a[0] + P[i][1] * l.a[1] + P[i][2] * l.a[2];
    }
  }
  const apex = solve3(M, b);
  if (!apex || len(sub(apex, vs[0])) > size * 50) return null;
  for (const l of lines) {
    const w = sub(apex, l.a);
    if (len(sub(w, [l.d[0] * dot(w, l.d), l.d[1] * dot(w, l.d), l.d[2] * dot(w, l.d)])) > tol) return null;
  }
  const facets = (): Roll => {
    const [u, v] = frame(dir);
    return { kind: 'facets', faces: ordered, tree, cuts, c: apex, d: dir, u, v, R: 0, sinA: 0, cosA: 1 };
  };
  const away = vs.map((p) => sub(p, apex)).filter((w) => len(w) > tol);
  if (away.length < 3) return facets();
  // The corners' directions from the apex lie on a circle round the axis:
  // the axis is the normal of their best plane (smallest spread).
  const tips = away.map(unit);
  const ctr = tips.reduce<V3>((acc, t) => add(acc, t, 1 / tips.length), [0, 0, 0]);
  const C = [0, 1, 2].map((i) => [0, 1, 2].map((j) => tips.reduce((acc, t) => acc + (t[i] - ctr[i]) * (t[j] - ctr[j]), 0)));
  const tr = C[0][0] + C[1][1] + C[2][2];
  let axis: V3 = unit(ctr);
  for (let it = 0; it < 200; it++) {
    const nx: V3 = [0, 1, 2].map((i) => tr * axis[i] - (C[i][0] * axis[0] + C[i][1] * axis[1] + C[i][2] * axis[2])) as V3;
    axis = unit(nx);
  }
  if (dot(axis, ctr) < 0) axis = [-axis[0], -axis[1], -axis[2]];
  const angs = tips.map((t) => Math.acos(Math.max(-1, Math.min(1, dot(t, axis)))));
  const use = { d: axis, a: angs };
  const alpha = use.a.reduce((x, y) => x + y, 0) / use.a.length;
  const maxR = Math.max(...away.map(len));
  if (alpha < 1e-3 || alpha > Math.PI / 2 - 1e-3 || use.a.some((a) => Math.abs(a - alpha) * maxR > tol)) return facets();
  const [u, v] = frame(use.d);
  return { kind: 'cone', faces: ordered, tree, cuts, c: apex, d: use.d, u, v, R: 0, sinA: Math.sin(alpha), cosA: Math.cos(alpha) };
}

/** Angle round the axis. */
export const rollAngle = (r: Roll, p: V3) => {
  const w = sub(p, r.c);
  return Math.atan2(dot(w, r.v), dot(w, r.u));
};

/** Distance along the axis (cylinder) or from the apex (cone). */
export const rollAlong = (r: Roll, p: V3) => (r.kind === 'cylinder' ? dot(sub(p, r.c), r.d) : len(sub(p, r.c)));

/** The surface point at angle θ and `along`. */
export function rollPoint(r: Roll, th: number, along: number): V3 {
  const rad = add([r.u[0] * Math.cos(th), r.u[1] * Math.cos(th), r.u[2] * Math.cos(th)], r.v, Math.sin(th));
  if (r.kind === 'cylinder') return add(add(r.c, rad, r.R), r.d, along);
  return add(r.c, add([r.d[0] * r.cosA, r.d[1] * r.cosA, r.d[2] * r.cosA], rad, r.sinA), along);
}

/** Every panel's angles unwrapped into one run round the roll from its first
 *  panel: the angle of a corner within a panel. */
export function unwrapper(r: Roll, g: SolidGeom): (f: number, p: V3) => number {
  const ctr = (f: number): V3 => {
    const fv = g.faces[f];
    return fv.reduce<V3>((acc, i) => add(acc, g.verts[i], 1 / fv.length), [0, 0, 0]);
  };
  const ref = new Map<number, number>([[r.faces[0], rollAngle(r, ctr(r.faces[0]))]]);
  const owners = new Map<string, number[]>();
  for (const f of r.faces) {
    const fv = g.faces[f];
    fv.forEach((a, i) => {
      const k = edgeKey(a, fv[(i + 1) % fv.length]);
      owners.set(k, [...(owners.get(k) ?? []), f]);
    });
  }
  let front = [r.faces[0]];
  while (front.length) {
    const next: number[] = [];
    for (const f of front)
      for (const k of r.tree) {
        const fs = owners.get(k)!;
        if (!fs.includes(f)) continue;
        const o = fs.find((x) => x !== f)!;
        if (ref.has(o)) continue;
        ref.set(o, ref.get(f)! + wrap(rollAngle(r, ctr(o)) - rollAngle(r, ctr(f))));
        next.push(o);
      }
    front = next;
  }
  const mid = new Map([...ref.keys()].map((f) => [f, rollAngle(r, ctr(f))]));
  return (f, p) => (ref.get(f) ?? 0) + wrap(rollAngle(r, p) - (mid.get(f) ?? 0));
}

/** A point on the roll laid flat (unrolled), `sg` = ±1 so it reads from outside. */
export function develop(r: Roll, th: number, along: number, sg: number): P2 {
  if (r.kind === 'cylinder') return [sg * r.R * th, along];
  const ph = sg * th * r.sinA;
  return [along * Math.cos(ph), along * Math.sin(ph)];
}

/** The true curve of a panel edge from corner a to b, as `n` points between
 *  (both ends left out): round the roll at a steady angle, on the plane of a
 *  flat neighbour where there is one (a disc's circle, a slanted cut's
 *  ellipse), else along steadily (coaxial rolls meet in circles). */
export function edgeCurve(r: Roll, thA: number, thB: number, a: V3, b: V3, plane: { n: V3; p: V3 } | null): { th: number; along: number }[] {
  const dTh = thB - thA;
  const n = Math.min(90, Math.ceil(Math.abs(dTh) / (Math.PI / 180)));
  if (n < 2) return [];
  const sA = rollAlong(r, a);
  const sB = rollAlong(r, b);
  const out: { th: number; along: number }[] = [];
  for (let i = 1; i < n; i++) {
    const t = i / n;
    const th = thA + dTh * t;
    let along = sA + (sB - sA) * t;
    if (plane) {
      const rad = add([r.u[0] * Math.cos(th), r.u[1] * Math.cos(th), r.u[2] * Math.cos(th)], r.v, Math.sin(th));
      if (r.kind === 'cylinder') {
        const nd = dot(plane.n, r.d);
        if (Math.abs(nd) > 1e-6) along = dot(plane.n, sub(plane.p, add(r.c, rad, r.R))) / nd;
      } else {
        const gdir = add([r.d[0] * r.cosA, r.d[1] * r.cosA, r.d[2] * r.cosA], rad, r.sinA);
        const ng = dot(plane.n, gdir);
        const s = Math.abs(ng) > 1e-6 ? dot(plane.n, sub(plane.p, r.c)) / ng : NaN;
        if (s > 0) along = s;
      }
    }
    out.push({ th, along });
  }
  return out;
}

/** What to call a group in messages: its first panel's name without the number. */
export const groupName = (g: SolidGeom, faces: number[]) => (g.names[faces[0]] ?? 'Curved panels').replace(/\s+\d+$/, '');
