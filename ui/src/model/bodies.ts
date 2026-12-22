// Items in 3D Draw that are not steel (Guy, s65): Rigid or Construction.
// docs/private/3d-inflator/IMPORT-ROLES-AND-CURVES-2026-12-10.md
//
//  - Rigid: held still in space, not part of any steel: the steel stops on
//    it (touches it, slides along it, lifts off it). Yellow, tag Clamp.
//  - Construction: for drawing on; ignored when inflating; may pass through
//    anything. Grey dotted.
// A body is any shape (no face limit: it is never meshed as steel): flat
// faces (holes allowed) and lines, in place (mm, Z up). Lines drawn on a
// body are bars: Rigid ones stop the steel too.

import * as THREE from 'three';
import { polyhedronFromLoops } from './solidImport';
import { applyTurn, faceNormal, lineWorld, quatRotate, solidFromPolyhedron, solidGeom, toShares, type Solid, type SolidLine, type Turn, type V3 } from './solids';

export type BodyRole = 'rigid' | 'construction';

export interface BodyFace {
  /** Outer outline, mm, in place. */
  o: V3[];
  /** Holes, mm. */
  h?: V3[][];
}

export interface BodyLine {
  a: V3;
  b: V3;
  construction?: boolean;
}

export interface Body {
  id: string;
  name: string;
  role: BodyRole;
  faces: BodyFace[];
  lines: BodyLine[];
  hidden?: boolean;
  /** Items grouped together (Ctrl+G, or a SketchUp group): picked and moved together. */
  group?: string;
  /** The SketchUp tag it came on. */
  tag?: string;
  /** A Plane (s66): its own frame, so it keeps its length and width when tilted. */
  plane?: PlaneFrame;
}

/** A flat rectangle in space: middle o, unit directions u (length) and v (width). */
export interface PlaneFrame {
  o: V3;
  u: V3;
  v: V3;
  l: number;
  w: number;
}

/** Offset face (s65): a parallel copy of a flat face, `mm` along its normal
 *  (out positive, in negative). It starts as Construction: draw bars on it,
 *  or make it Rigid to stop the steel there. */
export function offsetFace(id: string, name: string, face: BodyFace, normal: V3, mm: number): Body {
  const k = Math.hypot(...normal) || 1;
  const d: V3 = [(normal[0] / k) * mm, (normal[1] / k) * mm, (normal[2] / k) * mm];
  const mv = (p: V3): V3 => [p[0] + d[0], p[1] + d[1], p[2] + d[2]];
  return { id, name: `${name} offset ${Math.round(mm * 10) / 10}`, role: 'construction', faces: [{ o: face.o.map(mv), ...(face.h ? { h: face.h.map((h) => h.map(mv)) } : {}) }], lines: [] };
}

/** The kind of item: steel (a Solid) or a body. */
export type ItemRole = 'inflate' | BodyRole;

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);

/** A flat face's unit normal (Newell). */
export function polyNormal(p: V3[]): V3 {
  const n: V3 = [0, 0, 0];
  for (let i = 0; i < p.length; i++) {
    const a = p[i];
    const b = p[(i + 1) % p.length];
    n[0] += (a[1] - b[1]) * (a[2] + b[2]);
    n[1] += (a[2] - b[2]) * (a[0] + b[0]);
    n[2] += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const l = len(n) || 1;
  return [n[0] / l, n[1] / l, n[2] / l];
}

/** A face as triangles (each three corners), holes cut out. */
export function faceTriangles(f: BodyFace): [V3, V3, V3][] {
  if (f.o.length === 3 && !f.h?.length) return [[f.o[0], f.o[1], f.o[2]]];
  const n = polyNormal(f.o);
  const u0 = Math.abs(n[0]) < 0.9 ? ([1, 0, 0] as V3) : ([0, 1, 0] as V3);
  const u = cross(n, u0);
  const ul = len(u) || 1;
  const uu: V3 = [u[0] / ul, u[1] / ul, u[2] / ul];
  const vv = cross(n, uu);
  const to2 = (p: V3) => new THREE.Vector2(dot(p, uu), dot(p, vv));
  const all = [...f.o, ...(f.h ?? []).flat()];
  const tris = THREE.ShapeUtils.triangulateShape(f.o.map(to2), (f.h ?? []).map((h) => h.map(to2)));
  return tris.map(([a, b, c]) => [all[a], all[b], all[c]]);
}

/** Every triangle of a body (its faces). */
export function bodyTriangles(b: Body): [V3, V3, V3][] {
  return b.faces.flatMap(faceTriangles);
}

/** The box round a body, mm. */
export function bodyBox(b: Body): { lo: V3; hi: V3 } {
  const lo: V3 = [Infinity, Infinity, Infinity];
  const hi: V3 = [-Infinity, -Infinity, -Infinity];
  const pts = [...b.faces.flatMap((f) => f.o), ...b.lines.flatMap((l) => [l.a, l.b])];
  for (const p of pts)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], p[k]);
      hi[k] = Math.max(hi[k], p[k]);
    }
  return { lo, hi };
}

/** Moved by (dx, dy, dz) mm. */
export function movedBody(b: Body, d: V3): Body {
  const m = (p: V3): V3 => [p[0] + d[0], p[1] + d[1], p[2] + d[2]];
  return { ...b, ...(b.plane ? { plane: { ...b.plane, o: m(b.plane.o) } } : {}), faces: b.faces.map((f) => ({ o: f.o.map(m), ...(f.h ? { h: f.h.map((h) => h.map(m)) } : {}) })), lines: b.lines.map((l) => ({ ...l, a: m(l.a), b: m(l.b) })) };
}

/** Moved and turned by d (s66). A plane keeps its own frame, turned with it. */
export function turnedBody(b: Body, d: Turn): Body {
  const m = (p: V3): V3 => applyTurn(d, p);
  const dir = (v: V3): V3 => quatRotate(d.q, v);
  return {
    ...b,
    ...(b.plane ? { plane: { ...b.plane, o: m(b.plane.o), u: dir(b.plane.u), v: dir(b.plane.v) } } : {}),
    faces: b.faces.map((f) => ({ o: f.o.map(m), ...(f.h ? { h: f.h.map((h) => h.map(m)) } : {}) })),
    lines: b.lines.map((l) => ({ ...l, a: m(l.a), b: m(l.b) })),
  };
}

/** A body stretched by k (x, y, z) about the point o, mm. */
export function scaledBody(b: Body, k: V3, o: V3): Body {
  const m = (p: V3): V3 => [o[0] + (p[0] - o[0]) * k[0], o[1] + (p[1] - o[1]) * k[1], o[2] + (p[2] - o[2]) * k[2]];
  return { ...b, faces: b.faces.map((f) => ({ o: f.o.map(m), ...(f.h ? { h: f.h.map((h) => h.map(m)) } : {}) })), lines: b.lines.map((l) => ({ ...l, a: m(l.a), b: m(l.b) })) };
}

const add3 = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const unit = (a: V3): V3 => {
  const k = Math.hypot(...a) || 1;
  return [a[0] / k, a[1] / k, a[2] / k];
};

/** A plane's four corners, in order. */
export function planeCorners(p: PlaneFrame): V3[] {
  const c = (su: number, sv: number) => add3(add3(p.o, p.u, (su * p.l) / 2), p.v, (sv * p.w) / 2);
  return [c(-1, -1), c(1, -1), c(1, 1), c(-1, 1)];
}

/** A grid on a plane (Guy s70): its length in `cols` parts and its width in
 *  `rows`, the lines between them edge to edge (Clamp bars, or Construction). */
export function planeGrid(p: PlaneFrame, cols: number, rows: number, construction: boolean): BodyLine[] {
  const out: BodyLine[] = [];
  const at = (su: number, sv: number) => add3(add3(p.o, p.u, (su * p.l) / 2), p.v, (sv * p.w) / 2);
  const tag = construction ? { construction: true } : {};
  for (let i = 1; i < cols; i++) {
    const s = -1 + (2 * i) / cols;
    out.push({ a: at(s, -1), b: at(s, 1), ...tag });
  }
  for (let j = 1; j < rows; j++) {
    const s = -1 + (2 * j) / rows;
    out.push({ a: at(-1, s), b: at(1, s), ...tag });
  }
  return out;
}

/** A body that is this plane (its face rebuilt; its lines kept). */
export function bodyOfPlane(b: Body, p: PlaneFrame): Body {
  return { ...b, plane: p, faces: [{ o: planeCorners(p) }] };
}

/** The rectangle round a flat face, in the face's own directions: length
 *  along its longest edge, normal n (out of a solid). */
export function planeOfFace(pts: V3[], n: V3): PlaneFrame {
  let u: V3 = [1, 0, 0];
  let best = -1;
  pts.forEach((a, i) => {
    const b = pts[(i + 1) % pts.length];
    const e: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const len = Math.hypot(...e);
    if (len > best) {
      best = len;
      u = unit(e);
    }
  });
  const v = unit(cross(n, u));
  u = unit(cross(v, n));
  const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const us = pts.map((q) => dot(q, u));
  const vs = pts.map((q) => dot(q, v));
  const [u0, u1, v0, v1] = [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)];
  const depth = dot(pts[0], n);
  const o = add3(add3([n[0] * depth, n[1] * depth, n[2] * depth], u, (u0 + u1) / 2), v, (v0 + v1) / 2);
  return { o, u, v, l: u1 - u0, w: v1 - v0 };
}

/** Why a body can't be steel, or null if it can (cached per body). */
const whyCache = new WeakMap<Body, string | null>();
export function whyNotSteel(b: Body): string | null {
  const got = whyCache.get(b);
  if (got !== undefined) return got;
  let why: string | null = null;
  if (!b.faces.length) why = b.lines.length ? 'Lines can not inflate' : 'Nothing to inflate';
  else if (b.faces.some((f) => f.h?.length)) why = 'A face has a hole in it: not supported for steel yet';
  else {
    const p = polyhedronFromLoops(b.faces.map((f) => f.o));
    if (typeof p === 'string') why = p;
  }
  whyCache.set(b, why);
  return why;
}

/** A steel solid as a body (keeps its id, name, group): its faces in place,
 *  its lines as bars. */
export function bodyFromSolid(s: Solid, role: BodyRole): Body {
  const g = solidGeom(s);
  const open = new Set(s.open ?? []);
  return {
    id: s.id,
    name: s.name,
    role,
    faces: g.faces.filter((_, i) => !open.has(i)).map((f) => ({ o: f.map((v) => g.verts[v]) })),
    lines: s.lines.map((ln) => {
      const [a, b] = lineWorld(s, ln);
      return { a, b, ...(ln.construction ? { construction: true } : {}) };
    }),
    ...(s.hidden ? { hidden: true } : {}),
    ...(s.group ? { group: s.group } : {}),
    ...(s.tag ? { tag: s.tag } : {}),
  };
}

/** A body as a steel solid (keeps its id, name, group), or why it can't be. */
export function solidFromBody(b: Body): Partial<Solid> | string {
  const why = whyNotSteel(b);
  if (why) return why;
  const p = polyhedronFromLoops(b.faces.map((f) => f.o));
  if (typeof p === 'string') return p;
  const base = solidFromPolyhedron(p);
  const s = { ...base, kind: 'poly', rot: undefined, q: undefined, rigid: [], framed: [] } as Solid;
  // Lines lying on a face stay on it (as the solid's lines); others are dropped with a note by the caller.
  const g = solidGeom(s);
  const lines: SolidLine[] = [];
  for (const ln of b.lines) {
    const fi = g.faces.findIndex((f) => {
      const n = faceNormal(g, f);
      const p0 = g.verts[f[0]];
      return Math.abs(dot(sub(ln.a, p0), n)) < 0.5 && Math.abs(dot(sub(ln.b, p0), n)) < 0.5;
    });
    if (fi >= 0) lines.push({ face: fi, a: toShares(s, ln.a), b: toShares(s, ln.b), ...(ln.construction ? { construction: true } : {}) });
  }
  return { ...base, lines, ...(b.hidden ? { hidden: true } : {}), ...(b.group ? { group: b.group } : {}), ...(b.tag ? { tag: b.tag } : {}) };
}

// ── What the solver gets: the stops ────────────────────────────────────────

/** Rigid bodies (not hidden) as triangles and bars: the steel stops on them.
 *  Rigid lines drawn on Construction bodies are bars too. */
export function stopsOf(bodies: Body[]): { tris: [V3, V3, V3][]; segs: [V3, V3][] } {
  const tris: [V3, V3, V3][] = [];
  const segs: [V3, V3][] = [];
  for (const b of bodies) {
    if (b.hidden) continue;
    if (b.role === 'rigid') tris.push(...bodyTriangles(b));
    for (const l of b.lines) if (!l.construction && (b.role === 'rigid' || b.role === 'construction')) segs.push([l.a, l.b]);
  }
  return { tris, segs };
}

// ── Crossing check: a clamp may not cross steel at the start (Guy, s65) ─────

function triTriCross(a: [V3, V3, V3], b: [V3, V3, V3]): V3 | null {
  // Any edge of one through the other (enough for meshes that really cross).
  return edgeThrough(a, b) ?? edgeThrough(b, a);
}
function edgeThrough(a: [V3, V3, V3], t: [V3, V3, V3]): V3 | null {
  for (let i = 0; i < 3; i++) {
    const hit = segTri(a[i], a[(i + 1) % 3], t);
    if (hit) return hit;
  }
  return null;
}
/** Where segment p-q passes through triangle t (strictly inside), or null. */
export function segTri(p: V3, q: V3, t: [V3, V3, V3]): V3 | null {
  const e1 = sub(t[1], t[0]);
  const e2 = sub(t[2], t[0]);
  const d = sub(q, p);
  const h = cross(d, e2);
  const det = dot(e1, h);
  if (Math.abs(det) < 1e-12) return null;
  const f = 1 / det;
  const s = sub(p, t[0]);
  const u = f * dot(s, h);
  if (u <= 1e-6 || u >= 1 - 1e-6) return null;
  const qv = cross(s, e1);
  const v = f * dot(d, qv);
  if (v <= 1e-6 || u + v >= 1 - 1e-6) return null;
  const k = f * dot(e2, qv);
  if (k <= 1e-6 || k >= 1 - 1e-6) return null;
  return [p[0] + d[0] * k, p[1] + d[1] * k, p[2] + d[2] * k];
}

const boxOf = (pts: V3[]) => {
  const lo: V3 = [Infinity, Infinity, Infinity];
  const hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (const p of pts)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], p[k]);
      hi[k] = Math.max(hi[k], p[k]);
    }
  return { lo, hi };
};
const meet = (a: { lo: V3; hi: V3 }, b: { lo: V3; hi: V3 }) => [0, 1, 2].every((k) => a.lo[k] <= b.hi[k] && b.lo[k] <= a.hi[k]);

/** The first place a Rigid body (or bar) crosses a steel solid's panels, or null. */
export function clampCrossing(steel: Solid[], bodies: Body[]): { body: Body; solid: Solid; at: V3 } | null {
  const steelTris = steel
    .filter((s) => !s.hidden)
    .map((s) => {
      const g = solidGeom(s);
      const open = new Set(s.open ?? []);
      const tris = g.faces.filter((_, i) => !open.has(i)).flatMap((f) => faceTriangles({ o: f.map((v) => g.verts[v]) }));
      return { s, tris, box: boxOf(tris.flat()) };
    });
  for (const b of bodies) {
    if (b.hidden || (b.role !== 'rigid' && !b.lines.some((l) => !l.construction))) continue;
    const bt = b.role === 'rigid' ? bodyTriangles(b) : [];
    const bars = b.lines.filter((l) => !l.construction);
    const bbox = boxOf([...bt.flat(), ...bars.flatMap((l) => [l.a, l.b])]);
    for (const st of steelTris) {
      if (!meet(bbox, st.box)) continue;
      for (const t of st.tris) {
        for (const u of bt) {
          const at = triTriCross(t, u);
          if (at) return { body: b, solid: st.s, at };
        }
        for (const l of bars) {
          const at = segTri(l.a, l.b, t);
          if (at) return { body: b, solid: st.s, at };
        }
      }
    }
  }
  return null;
}
