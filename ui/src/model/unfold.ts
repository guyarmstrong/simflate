// Flat pattern (sheet metal unwrapper) for 3D Draw solids, agreed with Guy in
// session 57 (docs/private/3d-inflator/FLAT-PATTERN-2026-12-07.md).
//
// A pattern is pieces: each a base face plus the edges bent from it (a tree, so
// it always lies flat). Every other edge between two steel panels is a weld
// seam; each seam says which panel runs over (or mitre). Panels nobody placed
// become their own one-panel pieces. Open panels have no steel.
//
// Units mm. The flat is seen from the outside of the steel. Bends use the
// K-factor: bend allowance BA = θ (R + K T), and the drawn size is either the
// outside or the inside of the steel.

import pc from 'polygon-clipping';
import type { MultiPolygon, Polygon } from 'polygon-clipping';
import { edgeKey, faceNormal, lineWorld, solidGeom, type Solid, type SolidGeom, type V3 } from './solids';
import { develop, edgeCurve, groupName, rollAlong, rollPoint, solidRolls, unwrapper } from './rolls';

export type P2 = [number, number];

export interface FlatSettings {
  /** Sheet thickness, mm. */
  thickness: number;
  /** Inside bend radius, mm. */
  radius: number;
  kFactor: number;
  /** Which surface of the steel the drawing gives. */
  drawn: 'outside' | 'inside';
  relief: boolean;
  /** Relief circle diameter, mm. */
  reliefD: number;
  weldGap: number;
  kerf: number;
  /** How every seam meets unless changed by hand (Guy, s57: one global
   *  switch). Over: a panel folded up runs over one folded down, a flat panel
   *  (a piece's first face, or a piece of one panel) runs over folded ones
   *  like a lid, then the bigger piece, then the bigger panel. Under: the
   *  other way round. Mitre: square cuts, back edges touching, a V outside. */
  seamDefault: 'over' | 'under' | 'mitre';
  /** Rigid lines floating in a panel, on the MARK layer. */
  rigidLines: boolean;
  sheetW: number;
  sheetH: number;
  partGap: number;
  copies: number;
  /** What the DXF/SVG carries (Guy, s58); missing in older files = on. */
  exportBends?: boolean;
  exportBendNotes?: boolean;
  exportSheets?: boolean;
}

export const FLAT_DEFAULTS: FlatSettings = {
  thickness: 1,
  radius: 1,
  kFactor: 0.44,
  drawn: 'outside',
  relief: true,
  reliefD: 2,
  weldGap: 0,
  kerf: 0,
  seamDefault: 'over',
  rigidLines: false,
  sheetW: 2500,
  sheetH: 1250,
  partGap: 10,
  copies: 1,
  exportBends: true,
  exportBendNotes: true,
  exportSheets: true,
};

export const SHEET_SIZES: [number, number][] = [
  [2500, 1250],
  [3000, 1500],
  [2000, 1000],
];

export interface FlatPiece {
  base: number;
  /** Edges bent, as edge keys "a-b". */
  bends: string[];
  /** A smooth group rolled from flat (s66): its bends are the smooth edges
   *  it rolls across, not press-brake bends. Made by resolvePieces. */
  roll?: boolean;
}

/** A seam's corner: the face that runs over, or a mitre. */
export type SeamCorner = number | 'mitre';

export interface FlatPattern {
  id: string;
  name: string;
  pieces: FlatPiece[];
  seams: Record<string, SeamCorner>;
  /** The solid's face count when made: a different count means "needs redoing". */
  faceCount: number;
  settings: FlatSettings;
}

// ── Small vector helpers ────────────────────────────────────────────────────
const sub3 = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot3 = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len3 = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const centroid3 = (pts: V3[]): V3 => {
  const c: V3 = [0, 0, 0];
  for (const p of pts) for (let k = 0; k < 3; k++) c[k] += p[k] / pts.length;
  return c;
};
const area2 = (p: P2[]) => {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const q = p[(i + 1) % p.length];
    a += p[i][0] * q[1] - q[0] * p[i][1];
  }
  return a / 2;
};

/** Faces either side of every edge. */
export function edgeFaces(g: SolidGeom): Map<string, number[]> {
  const m = new Map<string, number[]>();
  g.faces.forEach((f, fi) => {
    for (let i = 0; i < f.length; i++) {
      const k = edgeKey(f[i], f[(i + 1) % f.length]);
      m.set(k, [...(m.get(k) ?? []), fi]);
    }
  });
  return m;
}

/** The other face across an edge. */
const across = (ef: Map<string, number[]>, k: string, f: number) => (ef.get(k) ?? []).find((x) => x !== f);

/** Steel panels (not open). */
export const isSteel = (s: Solid, face: number) => !s.open?.includes(face);

/** A face laid flat in its own frame, seen from outside (anticlockwise). */
export function faceLocal(g: SolidGeom, fi: number): { pts: P2[]; flat: (p: V3) => P2 } {
  const f = g.faces[fi];
  const n = faceNormal(g, f);
  const o = g.verts[f[0]];
  const e = sub3(g.verts[f[1]], o);
  const l = len3(e) || 1;
  const u: V3 = [e[0] / l, e[1] / l, e[2] / l];
  const v = cross3(n, u);
  const flat = (p: V3): P2 => {
    const d = sub3(p, o);
    return [dot3(d, u), dot3(d, v)];
  };
  return { pts: f.map((i) => flat(g.verts[i])), flat };
}

/** Turning between two faces across their edge, radians (0 = flat), and
 *  whether it is convex (the far face folds behind, away from the outside). */
export function bendAngle(g: SolidGeom, fa: number, fb: number): { theta: number; convex: boolean } {
  const na = faceNormal(g, g.faces[fa]);
  const nb = faceNormal(g, g.faces[fb]);
  const theta = Math.acos(Math.max(-1, Math.min(1, dot3(na, nb))));
  // Which way fb leaves the shared edge, taken right at the edge (s59 sweep):
  // a non-convex panel's middle can lie on the other side of fa's plane.
  const f = g.faces[fb];
  const inA = new Set(g.faces[fa]);
  for (let i = 0; i < f.length; i++) {
    const a = f[i];
    const b = f[(i + 1) % f.length];
    if (!inA.has(a) || !inA.has(b)) continue;
    const into = cross3(nb, sub3(g.verts[b], g.verts[a])); // into fb, in its plane
    return { theta, convex: dot3(into, na) < 0 };
  }
  const cb = centroid3(f.map((i) => g.verts[i]));
  const ca = centroid3(g.faces[fa].map((i) => g.verts[i]));
  return { theta, convex: dot3(sub3(cb, ca), na) < 0 };
}

/** How much each face is trimmed at a bend (half the bend deduction; negative = longer). */
export function bendTrim(st: FlatSettings, theta: number, convex: boolean): number {
  const { thickness: T, radius: R, kFactor: K } = st;
  const ba = theta * (R + K * T);
  // The drawn surface is the bend's outside on a convex bend of an outside drawing.
  const drawnOutsideOfBend = (st.drawn === 'outside') === convex;
  const setback = Math.tan(theta / 2) * (drawnOutsideOfBend ? R + T : R);
  return (2 * setback - ba) / 2;
}

/** How far a flange stops short of the drawn edge at a bend (where the bend strip starts). */
export function bendSetback(st: FlatSettings, theta: number, convex: boolean): number {
  const { thickness: T, radius: R } = st;
  const drawnOutsideOfBend = (st.drawn === 'outside') === convex;
  return Math.tan(theta / 2) * (drawnOutsideOfBend ? R + T : R);
}

/** How much a face is trimmed at a weld seam (positive shortens). */
export function seamTrim(st: FlatSettings, theta: number, convex: boolean, role: 'over' | 'under' | 'mitre'): number {
  const T = st.thickness;
  // Work on the outside surface: an inside drawing reaches T tan(θ/2) less far
  // there at a convex corner (more at a concave one).
  const toOutside = st.drawn === 'inside' ? (convex ? -1 : 1) * T * Math.tan(theta / 2) : 0;
  // Under a convex seam (s59 sweep): the least cut-back that keeps the
  // square-cut end clear of the over panel's steel. Up to 90 degrees its back
  // corner is the one that would dig in (T sin θ); past 90 its outer corner
  // (T tan θ/2). Was T / sin θ: steel clashed past 90, the corner opened below.
  const underConvex = theta <= Math.PI / 2 ? T * Math.sin(theta) : T * Math.tan(theta / 2);
  // Mitre (Guy, s57): a laser cuts square, so both panels are cut back until
  // their back edges (the corner's inner faces) touch, leaving a V channel
  // outside for the weld. Drawn on the corner's outer face: back by T tan(θ/2);
  // drawn on its inner face: the drawn edges themselves touch.
  if (role === 'mitre') return ((st.drawn === 'outside') === convex ? T * Math.tan(theta / 2) : 0) + st.weldGap / 2;
  // Past 90 degrees a square-cut over panel's back edge would stand out past
  // the other panel's outside face (T |cos θ|): cut back until it doesn't
  // (Guy, s59: no steel past the drawing; the weld fills the small notch).
  if (role === 'over') return toOutside + (convex && theta > Math.PI / 2 ? -T / Math.tan(theta) : 0);
  return toOutside + (convex ? underConvex : 0) + st.weldGap;
}

/** Each face's straight edges moved inward by its own distance (anticlockwise polygon). */
export function insetEdges(pts: P2[], d: number[]): P2[] {
  const n = pts.length;
  const lines = pts.map((p, i) => {
    const q = pts[(i + 1) % n];
    const dx = q[0] - p[0];
    const dy = q[1] - p[1];
    const l = Math.hypot(dx, dy) || 1;
    const nx = -dy / l;
    const ny = dx / l; // inward (left of the edge)
    return { p: [p[0] + nx * d[i], p[1] + ny * d[i]] as P2, dir: [dx / l, dy / l] as P2 };
  });
  const meet = (a: (typeof lines)[number], b: (typeof lines)[number]): P2 => {
    const den = a.dir[0] * b.dir[1] - a.dir[1] * b.dir[0];
    if (Math.abs(den) < 1e-9) return b.p; // straight through
    const t = ((b.p[0] - a.p[0]) * b.dir[1] - (b.p[1] - a.p[1]) * b.dir[0]) / den;
    return [a.p[0] + a.dir[0] * t, a.p[1] + a.dir[1] * t];
  };
  // An edge trimmed away entirely (its ends crossed over) shrinks to a point
  // where its neighbours meet, instead of turning the panel into a bow tie
  // (s59 sweep: narrow panels of a 32-sided pyramid with weld gaps). The
  // points keep one per corner, so callers can still index them by corner.
  const live = lines.map(() => true);
  let out: P2[] = [];
  for (let pass = 0; pass <= n; pass++) {
    const before = (i: number) => {
      for (let k = 1; k <= n; k++) if (live[(i - k + n) % n]) return (i - k + n) % n;
      return i;
    };
    const after = (i: number) => {
      for (let k = 0; k < n; k++) if (live[(i + k) % n]) return (i + k) % n;
      return i;
    };
    out = pts.map((_, i) => meet(lines[before(i)], lines[after(i)]));
    let worst = -1;
    let worstLen = -1e-9;
    for (let i = 0; i < n; i++) {
      if (!live[i]) continue;
      const a = out[i];
      const b = out[(i + 1) % n];
      const along = (b[0] - a[0]) * lines[i].dir[0] + (b[1] - a[1]) * lines[i].dir[1];
      if (along < worstLen) {
        worstLen = along;
        worst = i;
      }
    }
    if (worst < 0 || live.filter(Boolean).length <= 3) break;
    live[worst] = false;
  }
  return out;
}

/** A ring without repeated points or hair-thin spikes (where the outline
 *  doubles straight back on itself), which a laser would cut as notches. */
function cleanRing(pts: P2[]): P2[] {
  let r = pts.slice();
  for (let pass = 0; pass < 4; pass++) {
    const out: P2[] = [];
    for (const p of r) {
      const q = out[out.length - 1];
      if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 2e-3) out.push(p); // 2 µm: far below any laser
    }
    while (out.length > 3 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= 2e-3) out.pop();
    const n = out.length;
    if (n <= 3) return out;
    const keep = out.filter((p, i) => {
      const a = out[(i - 1 + n) % n];
      const b = out[(i + 1) % n];
      const ux = p[0] - a[0], uy = p[1] - a[1];
      const vx = b[0] - p[0], vy = b[1] - p[1];
      const lu = Math.hypot(ux, uy) || 1;
      const lv = Math.hypot(vx, vy) || 1;
      return (ux * vx + uy * vy) / (lu * lv) > -0.995; // turning back more than ~174 degrees: a spike
    });
    if (keep.length === n) return cutSmallLoops(keep);
    r = keep;
  }
  return cutSmallLoops(r);
}

/** Loops in the outline smaller than anyone could cut or weld (under 1 mm
 *  round, Guy s59) cut out: the outline goes straight across where it crosses. */
function cutSmallLoops(pts: P2[]): P2[] {
  const r = pts.slice();
  const MAX = 1;
  const cross = (a: P2, b: P2, c: P2, d: P2): P2 | null => {
    const rx = b[0] - a[0], ry = b[1] - a[1], sx = d[0] - c[0], sy = d[1] - c[1];
    const den = rx * sy - ry * sx;
    if (Math.abs(den) < 1e-12) return null;
    const t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / den;
    const u = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / den;
    return t > 1e-9 && t < 1 - 1e-9 && u > 1e-9 && u < 1 - 1e-9 ? [a[0] + rx * t, a[1] + ry * t] : null;
  };
  for (let guard = 0; guard < 50; guard++) {
    const n = r.length;
    if (n < 5) return r;
    let cut = false;
    for (let i = 0; i < n && !cut; i++) {
      let run = 0;
      for (let k = 2; k < n - 1; k++) {
        const j = (i + k) % n;
        const pj = r[(i + k - 1) % n];
        run += Math.hypot(r[j][0] - pj[0], r[j][1] - pj[1]);
        if (run > MAX) break;
        const x = cross(r[i], r[(i + 1) % n], r[j], r[(j + 1) % n]);
        if (!x) continue;
        // Drop the points of the loop (i+1 .. j), put the crossing in their place.
        const drop = new Set(Array.from({ length: k }, (_, m) => (i + 1 + m) % n));
        const next = r.filter((_, m) => !drop.has(m));
        next.splice(next.indexOf(r[i]) + 1, 0, x);
        r.length = 0;
        r.push(...next);
        cut = true;
        break;
      }
    }
    if (!cut) return r;
  }
  return r;
}

/** The polygon moved outward by d everywhere (kerf), corners mitred but
 *  never further than 1.5 d from where they were (a nearly reversed corner
 *  shot out a spike before: s59 sweep). */
function grow(pts: P2[], d: number): P2[] {
  if (!d) return pts;
  const ccw = cleanRing(area2(pts) > 0 ? pts : pts.slice().reverse());
  const n = ccw.length;
  const nrm = (i: number): P2 => {
    const p = ccw[i];
    const q = ccw[(i + 1) % n];
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    return [(q[1] - p[1]) / l, -(q[0] - p[0]) / l]; // outward (right of an anticlockwise edge)
  };
  const out: P2[] = [];
  for (let i = 0; i < n; i++) {
    const p = ccw[i];
    const n0 = nrm((i - 1 + n) % n);
    const n1 = nrm(i);
    const mx = n0[0] + n1[0];
    const my = n0[1] + n1[1];
    const c = (mx * n1[0] + my * n1[1]) / 2; // cos of half the turn
    // Mitre point p + m d / (2 c), c = cos² of half the turn; past a 90 degree
    // turn, moved d along the bisector instead (never a spike or a bow tie).
    if (c > 0.5) out.push([p[0] + (mx * d) / (2 * c), p[1] + (my * d) / (2 * c)]);
    else {
      const ml = Math.hypot(mx, my) || 1;
      out.push([p[0] + (mx / ml) * d, p[1] + (my / ml) * d]);
    }
  }
  return cleanRing(out);
}

const circle = (c: P2, r: number, n = 32): P2[] => Array.from({ length: n }, (_, i) => [c[0] + r * Math.cos((2 * Math.PI * i) / n), c[1] + r * Math.sin((2 * Math.PI * i) / n)] as P2);

// polygon-clipping trips over near-coincident points where many panels meet
// (pyramid tips, polyhedra): snap to a 0.1 µm grid and, if it still fails,
// grow each panel a little more before joining.
const snap = (x: number) => Math.round(x * 1e4) / 1e4;
const snapRing = (r: P2[]): [number, number][] => r.map((p) => [snap(p[0]), snap(p[1])]);
function safeOp<T>(op: () => T, fallback: T): T {
  try {
    return op();
  } catch {
    return fallback;
  }
}
/** Area of a polygon-clipping result (outer rings less holes). */
function multiArea(m: MultiPolygon): number {
  let a = 0;
  for (const poly of m) poly.forEach((ring, i) => (a += (i ? -1 : 1) * Math.abs(area2(ring.slice(0, -1) as P2[]))));
  return a;
}

/** Panels joined into one outline; `grown`: how much bigger it came out (taken off later). */
export function safeUnion(rings: P2[][], connected = false): { shape: MultiPolygon; grown: number } {
  if (!rings.length) return { shape: [], grown: 0 };
  for (const g0 of [1e-3, 1e-2, 0.05, 0.2]) {
    const polys = rings.map((r) => [snapRing(grow(r, g0))] as Polygon);
    const all = safeOp<MultiPolygon | null>(() => pc.union(polys[0], ...polys.slice(1)), null);
    // A piece is one part: more means polygon-clipping went wrong without
    // saying so (s59 sweep). Then join one at a time, in fold order, each
    // step still one part.
    if (all && (!connected || all.length === 1)) return { shape: all, grown: g0 };
    if (!connected) continue;
    let acc: MultiPolygon | null = [polys[0]];
    for (const q of polys.slice(1)) {
      const prev: MultiPolygon = acc!;
      acc = safeOp<MultiPolygon | null>(() => pc.union(prev, q), null);
      if (!acc || acc.length !== 1) break;
    }
    if (acc && acc.length === 1) return { shape: acc, grown: g0 };
  }
  // Last resort: join one at a time, skipping any that still fail.
  let acc: MultiPolygon = [[snapRing(grow(rings[0], 0.2))]];
  for (const r of rings.slice(1)) acc = safeOp(() => pc.union(acc, [snapRing(grow(r, 0.2))]), acc);
  return { shape: acc, grown: 0.2 };
}

// ── The pieces of a pattern, checked ────────────────────────────────────────

/** The pieces as they will be cut: every steel face in exactly one. Bends that
 *  don't fit (an edge to a face already placed, or not a real edge any more)
 *  are dropped. Leftover steel faces become one-face pieces. */
export function resolvePieces(s: Solid, pat: Pick<FlatPattern, 'pieces'>): FlatPiece[] {
  const g = solidGeom(s);
  const ef = edgeFaces(g);
  const owner = new Map<number, number>();
  const out: FlatPiece[] = [];
  // Smooth groups that roll are one piece each (s66), wherever they come:
  // a piece started on one of their panels becomes the roll, and nothing
  // else can bend onto them.
  const { rolls, rollOf } = solidRolls(s);
  const rolled = rolls.map(() => false);
  for (const r of rolls) for (const f of r.faces) owner.set(f, -2);
  const addRoll = (ri: number) => {
    rolled[ri] = true;
    for (const f of rolls[ri].faces) owner.set(f, out.length);
    out.push({ base: rolls[ri].faces[0], bends: rolls[ri].tree, roll: true });
  };
  for (const pc0 of pat.pieces) {
    const ri = pc0.base < g.faces.length ? rollOf[pc0.base] : -1;
    if (ri >= 0) {
      if (!rolled[ri]) addRoll(ri);
      continue;
    }
    if (pc0.base >= g.faces.length || !isSteel(s, pc0.base) || owner.has(pc0.base)) continue;
    const pi = out.length;
    owner.set(pc0.base, pi);
    const bends: string[] = [];
    // Grow in the order the bends were collected; repeat while any still attach.
    let left = [...pc0.bends];
    for (let changed = true; changed && left.length; ) {
      changed = false;
      left = left.filter((k) => {
        const fs = ef.get(k);
        if (!fs || fs.length !== 2) return false;
        const [a, b] = fs;
        const inA = owner.get(a) === pi;
        const inB = owner.get(b) === pi;
        if (inA === inB) return !inA; // both placed: drop; neither: wait
        const far = inA ? b : a;
        if (owner.has(far) || !isSteel(s, far)) return false;
        owner.set(far, pi);
        bends.push(k);
        changed = true;
        return false;
      });
    }
    out.push({ base: pc0.base, bends });
  }
  rolls.forEach((_, ri) => !rolled[ri] && addRoll(ri));
  g.faces.forEach((_, fi) => {
    if (isSteel(s, fi) && !owner.has(fi)) {
      owner.set(fi, out.length);
      out.push({ base: fi, bends: [] });
    }
  });
  return out;
}

/** Which piece each face belongs to (-1: open). */
export function faceOwners(s: Solid, pieces: FlatPiece[]): number[] {
  const g = solidGeom(s);
  const ef = edgeFaces(g);
  const own = g.faces.map(() => -1);
  pieces.forEach((p, pi) => {
    own[p.base] = pi;
    for (const k of p.bends) for (const f of ef.get(k) ?? []) own[f] = pi;
  });
  return own;
}

/** How each panel got where it is: flat (a piece's first face, so never
 *  folded), or folded, and then whether its last fold went up (concave) or
 *  down. Plus its piece's area and its own, for ties. */
type FoldInfo = { flat: boolean; up: boolean; piece: number; pieceArea: number; area: number };
const foldCache = new WeakMap<FlatPiece[], FoldInfo[]>();
function foldInfo(g: SolidGeom, pieces: FlatPiece[]): FoldInfo[] {
  const hit = foldCache.get(pieces);
  if (hit && hit.length === g.faces.length) return hit;
  const ef = edgeFaces(g);
  const area = (f: number) => Math.abs(area2(faceLocal(g, f).pts));
  const info: FoldInfo[] = g.faces.map((_, f) => ({ flat: true, up: false, piece: -1, pieceArea: 0, area: area(f) }));
  pieces.forEach((p, pi) => {
    const seen = new Set([p.base]);
    let frontier = [p.base];
    let total = info[p.base].area;
    info[p.base].piece = pi;
    while (frontier.length) {
      const next: number[] = [];
      for (const pf of frontier)
        for (const k of p.bends) {
          const fs = ef.get(k) ?? [];
          if (!fs.includes(pf)) continue;
          const cf = fs.find((x) => x !== pf);
          if (cf === undefined || seen.has(cf)) continue;
          seen.add(cf);
          info[cf] = { ...info[cf], flat: false, up: !bendAngle(g, pf, cf).convex, piece: pi };
          total += info[cf].area;
          next.push(cf);
        }
      frontier = next;
    }
    for (const f of seen) info[f].pieceArea = total;
  });
  foldCache.set(pieces, info);
  return info;
}

/** The panel that runs over at a seam by the "over" rule (Guy, s57): fold to
 *  fold, the panel folded up beats one folded down; fold to flat, the flat
 *  panel (lid style); then the bigger piece, then the bigger panel. */
export function defaultCorner(s: Solid, g: SolidGeom, pieces: FlatPiece[], k: string, fa: number, fb: number): number {
  void s;
  void k;
  const inf = foldInfo(g, pieces);
  const a = inf[fa];
  const b = inf[fb];
  if (a.flat !== b.flat) return a.flat ? fa : fb;
  if (!a.flat && a.up !== b.up) return a.up ? fa : fb;
  if (Math.abs(a.pieceArea - b.pieceArea) > 1e-6 && a.piece !== b.piece) return a.pieceArea > b.pieceArea ? fa : fb;
  if (Math.abs(a.area - b.area) > 1e-6) return a.area > b.area ? fa : fb;
  return Math.min(fa, fb);
}

/** The corner a seam gets when nobody changed it by hand: the Seam corners rule. */
export function autoCorner(s: Solid, g: SolidGeom, pieces: FlatPiece[], st: FlatSettings, lo: number, hi: number): SeamCorner {
  if (st.seamDefault === 'mitre') return 'mitre';
  const over = defaultCorner(s, g, pieces, '', lo, hi);
  return st.seamDefault === 'under' ? (over === lo ? hi : lo) : over;
}

/** Collect all bends for one piece (Guy, s57): grow from its first face over
 *  every panel no other piece holds, keeping the weld length least, with no
 *  part overlapping itself and, where it can, a flat that fits the sheet.
 *  Tries the longest edges first, then shuffled orders for a while, and keeps
 *  the best: least weld, then fits the sheet, then smallest blank. */
export function collectAllBends(s: Solid, pat: FlatPattern, pi: number, budgetMs = 400): string[] {
  const g = solidGeom(s);
  const ef = edgeFaces(g);
  const base = pat.pieces[pi]?.base;
  if (base === undefined) return [];
  // Faces other pieces you started hold stay theirs.
  const others = new Set<number>();
  const without = { ...pat, pieces: pat.pieces.map((q, i) => (i === pi ? { base: q.base, bends: [] } : q)) };
  faceOwners(s, resolvePieces(s, without)).forEach((o, f) => {
    if (o >= 0 && o < pat.pieces.length && o !== pi) others.add(f);
  });
  const { rollOf } = solidRolls(s);
  const free = (f: number) => isSteel(s, f) && !others.has(f) && rollOf[f] < 0;
  const len = (k: string) => {
    const [a, b] = k.split('-').map(Number);
    const p = g.verts[a];
    const q = g.verts[b];
    return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  };
  const cands = [...ef].filter(([, fs]) => fs.length === 2 && fs.every(free)).map(([k]) => k);
  const total = cands.reduce((a, k) => a + len(k), 0);
  const [sw, sh] = [Math.max(pat.settings.sheetW, pat.settings.sheetH), Math.min(pat.settings.sheetW, pat.settings.sheetH)];
  const fits = (w: number, h: number) => Math.max(w, h) <= sw && Math.min(w, h) <= sh;
  const test = (bends: string[]) => {
    const r = unfold(s, { ...pat, pieces: pat.pieces.map((q, i) => (i === pi ? { base, bends } : q)) });
    return r.pieces[pi];
  };
  // Fitting the sheet is kept to while it still lets something bend; a part
  // too big for any sheet still gets its bends (Guy, s57: the button did nothing).
  let baseFits = (() => {
    const p = test([]);
    return !!p && fits(p.w, p.h);
  })();
  const trial = (noise: number) => {
    const w = new Map(cands.map((k) => [k, len(k) * (1 + noise * (Math.random() - 0.5))]));
    const placed = new Set([base]);
    const bends: string[] = [];
    const tried = new Set<string>();
    for (;;) {
      const front = cands
        .filter((k) => !tried.has(k))
        .filter((k) => {
          const [a, b] = ef.get(k)!;
          return placed.has(a) !== placed.has(b);
        })
        .sort((x, y) => w.get(y)! - w.get(x)!);
      let took = false;
      for (const k of front) {
        tried.add(k);
        const p = test([...bends, k]);
        if (!p || p.overlaps || (baseFits && !fits(p.w, p.h))) continue;
        bends.push(k);
        for (const f of ef.get(k)!) placed.add(f);
        took = true;
        break;
      }
      if (!took) break;
    }
    const p = test(bends);
    const weld = total - bends.reduce((a, k) => a + len(k), 0);
    return { bends, weld, fit: p ? fits(p.w, p.h) : false, area: p ? p.w * p.h : Infinity };
  };
  const better = (a: ReturnType<typeof trial>, b: ReturnType<typeof trial>) =>
    a.weld < b.weld - 1e-6 || (Math.abs(a.weld - b.weld) <= 1e-6 && (a.fit !== b.fit ? a.fit : a.area < b.area));
  let best = trial(0);
  if (baseFits && !best.bends.length && cands.length) {
    baseFits = false;
    best = trial(0);
  }
  const t0 = performance.now();
  for (let i = 0; i < 200 && performance.now() - t0 < budgetMs; i++) {
    const t = trial(0.8);
    if (better(t, best)) best = t;
  }
  return best.bends;
}

export interface FlatBend {
  a: P2;
  b: P2;
  /** Degrees. */
  angle: number;
  up: boolean;
  /** The shape's edge this bend is on. */
  key: string;
}

export interface FlatPieceOut {
  index: number;
  name: string;
  base: number;
  faces: number[];
  /** The outline to cut (relief circles taken out, kerf added), outer ring first then holes. */
  outline: P2[][];
  /** Each face as placed (after trims), for previews and overlap. */
  facePolys: { face: number; pts: P2[] }[];
  /** The bend strips between flanges (their width is the bend allowance). */
  strips: P2[][];
  /** Each strip's faces: [parent, child] (same order as strips and bends). */
  stripFaces: [number, number][];
  /** Each face's placing on the flat: flat = rotate(local) + t (its own frame, see faceLocal). */
  frames: Map<number, { cos: number; sin: number; t: P2 }>;
  bends: FlatBend[];
  /** Seam letters: position and text. */
  marks: { at: P2; text: string }[];
  rigid: [P2, P2][];
  overlaps: boolean;
  /** Grain direction (the base face's first edge). */
  grain: P2;
  /** A smooth group rolled from flat (s66): what the roller is told. */
  rolled?: string;
  w: number;
  h: number;
}

export interface FlatResult {
  pieces: FlatPieceOut[];
  /** Seam letter per edge key. */
  letters: Map<string, string>;
  warnings: string[];
}

const letter = (i: number) => {
  let s = '';
  i += 1;
  while (i > 0) {
    const r = (i - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    i = Math.floor((i - 1) / 26);
  }
  return s;
};

const pieceName = (i: number) => `Piece ${letter(i)}`;
export { pieceName };

/** The outline of a rolled piece: round its free and weld edges (not the
 *  ones it rolls across), each face's cut points in turn. Corners are
 *  matched by place on the flat as well as by number: a roll's seam has the
 *  same corners on both sides. Largest ring first. */
function traceOutline(g: SolidGeom, pc0: FlatPiece, order: number[], dense: Map<number, { pts: P2[]; at: number[]; raw: P2[] }>): P2[][] | null {
  const inner = new Set(pc0.bends);
  const at = (v: number, p: P2) => `${v}|${Math.round(p[0] * 100)}|${Math.round(p[1] * 100)}`;
  type Run = { from: string; to: string; pts: P2[] };
  const runs = new Map<string, Run[]>();
  let total = 0;
  for (const f of order) {
    const d = dense.get(f);
    if (!d) return null;
    const fv = g.faces[f];
    fv.forEach((va, i) => {
      const vb = fv[(i + 1) % fv.length];
      if (inner.has(edgeKey(va, vb))) return;
      const end = i + 1 < fv.length ? d.at[i + 1] : d.pts.length;
      const run: Run = { from: at(va, d.raw[i]), to: at(vb, d.raw[(i + 1) % fv.length]), pts: d.pts.slice(d.at[i], end) };
      runs.set(run.from, [...(runs.get(run.from) ?? []), run]);
      total++;
    });
  }
  const rings: P2[][] = [];
  let used = 0;
  for (const list of runs.values())
    while (list.length) {
      const ring: P2[] = [];
      let r: Run | undefined = list.shift()!;
      const start = r.from;
      for (let guard = 0; r && guard <= total; guard++) {
        used++;
        ring.push(...r.pts);
        if (r.to === start) break;
        r = runs.get(r.to)?.shift();
      }
      if (!r) return null; // didn't close: let the panels be joined instead
      rings.push(cleanRing(ring));
    }
  if (used !== total || !rings.length) return null;
  rings.sort((a, b) => Math.abs(area2(b)) - Math.abs(area2(a)));
  return rings.map((r) => (area2(r) > 0 ? r : r.slice().reverse()));
}

/** Unfold a solid by a pattern. */
export function unfold(s: Solid, pat: FlatPattern): FlatResult {
  const g = solidGeom(s);
  const ef = edgeFaces(g);
  const st = pat.settings;
  const pieces = resolvePieces(s, pat);
  const owner = faceOwners(s, pieces);
  const warnings: string[] = [];
  if (pat.faceCount !== g.faces.length) warnings.push('The shape has changed its panels since this pattern was made: it needs redoing.');

  // Seam letters on every edge between two steel panels that isn't a bend.
  const bendSet = new Set(pieces.flatMap((p) => p.bends));
  // A seam along a rolled piece (the band round a disc) is one weld, so one
  // letter for all its panel edges (s66), not one each.
  const RI = solidRolls(s);
  const groupOf = (f: number) => (RI.rollOf[f] >= 0 ? `r${RI.rollOf[f]}` : `f${f}`);
  const letters = new Map<string, string>();
  const byPair = new Map<string, string>();
  let nLetters = 0;
  for (const [k, fs] of ef) {
    if (fs.length !== 2 || bendSet.has(k) || !fs.every((f) => isSteel(s, f))) continue;
    const ga = groupOf(fs[0]);
    const gb = groupOf(fs[1]);
    const pair = ga === gb ? `e${k}` : ga < gb ? `${ga}|${gb}` : `${gb}|${ga}`;
    if (!ga.startsWith('r') && !gb.startsWith('r')) {
      letters.set(k, letter(nLetters++));
      continue;
    }
    if (!byPair.has(pair)) byPair.set(pair, letter(nLetters++));
    letters.set(k, byPair.get(pair)!);
  }
  const cornerOf = (k: string, fa: number, fb: number): SeamCorner => {
    const c = pat.seams[k];
    if (c === 'mitre') return c;
    if (c === fa || c === fb) return c;
    return autoCorner(s, g, pieces, st, Math.min(fa, fb), Math.max(fa, fb));
  };

  // Smooth groups rolled from flat (s66): their edges inside are no corner
  // (a weld across one is a butt weld on a smooth surface), and the flat
  // panels beside them are cut on the true curve (a disc is a circle).
  const unw = RI.rolls.map((r) => unwrapper(r, g));
  const sameRoll = (a: number, b: number) => RI.rollOf[a] >= 0 && RI.rollOf[a] === RI.rollOf[b];
  const edgeAngle = (f: number, other: number) => (sameRoll(f, other) ? { theta: 0, convex: true } : bendAngle(g, f, other));
  for (const faces of RI.curved2)
    if (faces.every((f) => isSteel(s, f)))
      warnings.push(`${groupName(g, faces)} is curved two ways (like a dome): sheet can't be rolled to it, so its panels are cut flat and welded.`);
  const planeOf = (f: number) => ({ n: faceNormal(g, g.faces[f]), p: g.verts[g.faces[f][0]] });
  /** How far a face is cut back along one edge (0: a free edge). */
  const trimOf = (f: number, k: string, other: number | undefined) => {
    if (other === undefined || !isSteel(s, other)) return 0;
    const { theta, convex } = edgeAngle(f, other);
    if (bendSet.has(k)) return sameRoll(f, other) ? 0 : bendSetback(st, theta, convex);
    const c = cornerOf(k, f, other);
    return seamTrim(st, theta, convex, c === 'mitre' ? 'mitre' : c === f ? 'over' : 'under');
  };
  /** A flat face's edge against a rolled one: the true curve's points between the corners. */
  const flatCurve = (f: number, va: number, vb: number): V3[] => {
    const h = across(ef, edgeKey(va, vb), f);
    if (h === undefined || RI.rollOf[f] >= 0 || RI.rollOf[h] < 0) return [];
    const ri = RI.rollOf[h];
    const r = RI.rolls[ri];
    const A = g.verts[va];
    const B = g.verts[vb];
    if (r.kind === 'facets') return [];
    if (r.kind === 'cone' && Math.min(rollAlong(r, A), rollAlong(r, B)) < 1e-6) return [];
    return edgeCurve(r, unw[ri](h, A), unw[ri](h, B), A, B, planeOf(f)).map((q) => rollPoint(r, q.th, q.along));
  };
  /** A face as points round its edges (curves sampled), each stretch with its
   *  cut-back, trimmed; `corner` gives where each corner landed. */
  const trimmed = (f: number, corner2: (i: number) => P2, between: (i: number, va: number, vb: number) => P2[]) => {
    const fv = g.faces[f];
    const pts: P2[] = [];
    const d: number[] = [];
    const at: number[] = [];
    fv.forEach((va, i) => {
      const vb = fv[(i + 1) % fv.length];
      const k = edgeKey(va, vb);
      const di = trimOf(f, k, across(ef, k, f));
      at.push(pts.length);
      pts.push(corner2(i));
      d.push(di);
      for (const q of between(i, va, vb)) {
        pts.push(q);
        d.push(di);
      }
    });
    const cut = insetEdges(pts, d);
    return { pts: cut, corners: at.map((i) => cut[i]), at };
  };

  const out: FlatPieceOut[] = pieces.map((pc0, pi) => {
    const local = new Map<number, ReturnType<typeof faceLocal>>();
    const loc = (f: number) => {
      if (!local.has(f)) local.set(f, faceLocal(g, f));
      return local.get(f)!;
    };
    const facePolys: { face: number; pts: P2[] }[] = [];
    /** Each face's corners as cut, in its own corner order. */
    const cornersOf = new Map<number, P2[]>();
    const parentOf = new Map<number, { parent: number; edge: string }>();
    let order: number[];
    let frames: Map<number, { cos: number; sin: number; t: P2 }>;
    /** Any point on a face of this piece, where it lands on the flat. */
    let toFlat: (f: number, p: V3) => P2;
    const rollMarks: { at: P2; text: string }[] = [];
    /** Each face cut (points round it, where each corner is) and its corners uncut, on the flat. */
    const dense = new Map<number, { pts: P2[]; at: number[]; raw: P2[] }>();
    const ri = pc0.roll && RI.rolls[RI.rollOf[pc0.base]]?.kind !== 'facets' ? RI.rollOf[pc0.base] : -1;
    if (ri >= 0) {
      // Rolled: every corner unrolled onto the cylinder's or cone's development.
      const r = RI.rolls[ri];
      const un = unw[ri];
      order = [pc0.base];
      const seenF = new Set(order);
      for (let i = 0; i < order.length; i++)
        for (const k of pc0.bends) {
          const fs = ef.get(k) ?? [];
          if (!fs.includes(order[i])) continue;
          const o = fs.find((x) => x !== order[i]);
          if (o === undefined || seenF.has(o)) continue;
          seenF.add(o);
          order.push(o);
        }
      const dev = (sg: number) => (f: number, p: V3): P2 => develop(r, un(f, p), rollAlong(r, p), sg);
      const sg = area2(g.faces[pc0.base].map((i) => dev(1)(pc0.base, g.verts[i]))) < 0 ? -1 : 1;
      const D = dev(sg);
      toFlat = D;
      frames = new Map();
      for (const f of order) {
        const fv = g.faces[f];
        const { pts, corners, at: cAt } = trimmed(
          f,
          (i) => D(f, g.verts[fv[i]]),
          (_i, va, vb) => {
            const k = edgeKey(va, vb);
            const A = g.verts[va];
            const B = g.verts[vb];
            if (bendSet.has(k) || (r.kind === 'cone' && Math.min(rollAlong(r, A), rollAlong(r, B)) < 1e-6)) return [];
            const other = across(ef, k, f);
            const plane = other !== undefined && RI.rollOf[other] < 0 ? planeOf(other) : null;
            return edgeCurve(r, un(f, A), un(f, B), A, B, plane).map((q) => develop(r, q.th, q.along, sg));
          },
        );
        facePolys.push({ face: f, pts });
        cornersOf.set(f, corners);
        dense.set(f, { pts, at: cAt, raw: fv.map((i) => D(f, g.verts[i])) });
        // The face's frame: its flat shape turned and moved onto its place (best fit).
        const src = loc(f).pts;
        const dst = fv.map((i) => D(f, g.verts[i]));
        const cs: P2 = [src.reduce((a0, p) => a0 + p[0], 0) / src.length, src.reduce((a0, p) => a0 + p[1], 0) / src.length];
        const cd: P2 = [dst.reduce((a0, p) => a0 + p[0], 0) / dst.length, dst.reduce((a0, p) => a0 + p[1], 0) / dst.length];
        let sc = 0;
        let ss = 0;
        src.forEach((p, i) => {
          const a0: P2 = [p[0] - cs[0], p[1] - cs[1]];
          const b0: P2 = [dst[i][0] - cd[0], dst[i][1] - cd[1]];
          sc += a0[0] * b0[0] + a0[1] * b0[1];
          ss += a0[0] * b0[1] - a0[1] * b0[0];
        });
        const ang = Math.atan2(ss, sc);
        const cos = Math.cos(ang);
        const sin = Math.sin(ang);
        frames.set(f, { cos, sin, t: [cd[0] - (cos * cs[0] - sin * cs[1]), cd[1] - (sin * cs[0] + cos * cs[1])] });
      }
      // Clear of the piece's name, which sits on its first panel.
      const fp = facePolys[Math.min(facePolys.length - 1, 6)].pts;
      const at: P2 = [fp.reduce((a0, p) => a0 + p[0], 0) / fp.length, fp.reduce((a0, p) => a0 + p[1], 0) / fp.length];
      // What the roller needs: the radius (of the drawn surface), or for a
      // cone the radii round the apex.
      if (r.kind === 'cylinder') rollMarks.push({ at, text: `ROLL R${Math.round(r.R)}` });
      else {
        const al = r.faces.flatMap((f) => g.faces[f].map((i) => rollAlong(r, g.verts[i])));
        rollMarks.push({ at, text: `ROLL CONE R${Math.round(Math.min(...al))}-${Math.round(Math.max(...al))}` });
      }
    } else {
      // Lay out: each face's rotation + translation in the piece's plane.
      type Place = { cos: number; sin: number; t: P2; shift: P2 };
      const place = new Map<number, Place>();
      const apply = (pl: Place, p: P2): P2 => [pl.cos * p[0] - pl.sin * p[1] + pl.t[0], pl.sin * p[0] + pl.cos * p[1] + pl.t[1]];
      place.set(pc0.base, { cos: 1, sin: 0, t: [0, 0], shift: [0, 0] });
      order = [pc0.base];
      let frontier = [pc0.base];
      while (frontier.length) {
        const next: number[] = [];
        for (const pf of frontier) {
          const fp = g.faces[pf];
          for (let i = 0; i < fp.length; i++) {
            const va = fp[i];
            const vb = fp[(i + 1) % fp.length];
            const k = edgeKey(va, vb);
            if (!pc0.bends.includes(k)) continue;
            const cf = across(ef, k, pf);
            if (cf === undefined || place.has(cf)) continue;
            const P = place.get(pf)!;
            const Pa = apply(P, loc(pf).flat(g.verts[va]));
            const Pb = apply(P, loc(pf).flat(g.verts[vb]));
            const la = loc(cf).flat(g.verts[va]);
            const lb = loc(cf).flat(g.verts[vb]);
            const ang = Math.atan2(Pb[1] - Pa[1], Pb[0] - Pa[0]) - Math.atan2(lb[1] - la[1], lb[0] - la[0]);
            const cos = Math.cos(ang);
            const sin = Math.sin(ang);
            const t: P2 = [Pa[0] - (cos * la[0] - sin * la[1]), Pa[1] - (sin * la[0] + cos * la[1])];
            // Bend deduction: the child moves toward the parent by both trims.
            const { theta, convex } = bendAngle(g, pf, cf);
            const bd = sameRoll(pf, cf) ? 0 : 2 * bendTrim(st, theta, convex);
            const ex = Pb[0] - Pa[0];
            const ey = Pb[1] - Pa[1];
            const el = Math.hypot(ex, ey) || 1;
            // Parent lies to the left of a→b (its anticlockwise edge): toward it = left normal.
            const toParent: P2 = [-ey / el, ex / el];
            place.set(cf, { cos, sin, t, shift: [P.shift[0] + toParent[0] * bd, P.shift[1] + toParent[1] * bd] });
            parentOf.set(cf, { parent: pf, edge: k });
            order.push(cf);
            next.push(cf);
          }
        }
        frontier = next;
      }

      // Each face trimmed edge by edge, then placed.
      const placed = (f: number, p: P2): P2 => {
        const pl = place.get(f)!;
        const q = apply(pl, p);
        return [q[0] + pl.shift[0], q[1] + pl.shift[1]];
      };
      for (const f of order) {
        const lp = loc(f);
        const { pts, corners, at: cAt } = trimmed(f, (i) => lp.pts[i], (_i, va, vb) => flatCurve(f, va, vb).map((q) => lp.flat(q)));
        const onFlat = pts.map((p) => placed(f, p));
        facePolys.push({ face: f, pts: onFlat });
        cornersOf.set(f, corners.map((p) => placed(f, p)));
        dense.set(f, { pts: onFlat, at: cAt, raw: lp.pts.map((p) => placed(f, p)) });
      }
      toFlat = (f, p) => placed(f, loc(f).flat(p));
      frames = new Map([...place].map(([f, pl]) => [f, { cos: pl.cos, sin: pl.sin, t: [pl.t[0] + pl.shift[0], pl.t[1] + pl.shift[1]] as P2 }]));
    }

    // Bend lines (on the parent's trimmed edge) and relief circles at their ends.
    const bends: FlatBend[] = [];
    const reliefs: P2[] = [];
    const strips: P2[][] = [];
    const stripFaces: [number, number][] = [];
    for (const f of order) {
      const pr = parentOf.get(f);
      if (!pr || sameRoll(pr.parent, f)) continue; // rolled across, not bent
      const [va, vb] = pr.edge.split('-').map(Number);
      // The edge on each side: average the two placed copies (they meet after the shift).
      const pf = pr.parent;
      const fpP = cornersOf.get(pf)!;
      const fpC = cornersOf.get(f)!;
      const iP = g.faces[pf].indexOf(va);
      const iPb = g.faces[pf].indexOf(vb);
      const iC = g.faces[f].indexOf(va);
      const iCb = g.faces[f].indexOf(vb);
      const mid = (p: P2, q: P2): P2 => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
      // The bend strip: from the parent flange's end to the child's.
      strips.push([fpP[iP], fpP[iPb], fpC[iCb], fpC[iC]]);
      stripFaces.push([pf, f]);
      const a = mid(fpP[iP], fpC[iC]);
      const b = mid(fpP[iPb], fpC[iCb]);
      const { theta, convex } = bendAngle(g, pf, f);
      bends.push({ a, b, angle: Math.round((theta * 180) / Math.PI * 10) / 10, up: !convex, key: pr.edge });
      // A relief circle where the bend ends at a weld seam (the steel parts there).
      const otherEdge = (face: number, v: number) => {
        const fv = g.faces[face];
        const i = fv.indexOf(v);
        const ks = [edgeKey(fv[(i - 1 + fv.length) % fv.length], v), edgeKey(v, fv[(i + 1) % fv.length])];
        return ks.find((k) => k !== pr.edge)!;
      };
      if (st.relief && st.reliefD > 0)
        for (const [v, at] of [[va, a], [vb, b]] as [number, P2][]) {
          if (letters.has(otherEdge(pf, v)) || letters.has(otherEdge(f, v))) reliefs.push(at);
        }
    }

    // The outline: faces joined, relief circles out, kerf added.
    // Each strip reaches 0.01 mm into both flanges, so they overlap rather than
    // only touch: polygon-clipping lost some touching joins of the hair-thin
    // strips of near-flat bends and split the piece (s59 sweep).
    const reach = (q: P2[]): P2[] => {
      const ex = q[1][0] - q[0][0];
      const ey = q[1][1] - q[0][1];
      const el = Math.hypot(ex, ey) || 1;
      let w: P2 = [-ey / el, ex / el];
      const mid = (a: P2, b: P2): P2 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const m0 = mid(q[0], q[1]);
      const m1 = mid(q[2], q[3]);
      if ((m1[0] - m0[0]) * w[0] + (m1[1] - m0[1]) * w[1] < 0) w = [-w[0], -w[1]];
      const e = 0.01;
      return [
        [q[0][0] - w[0] * e, q[0][1] - w[1] * e],
        [q[1][0] - w[0] * e, q[1][1] - w[1] * e],
        [q[2][0] + w[0] * e, q[2][1] + w[1] * e],
        [q[3][0] + w[0] * e, q[3][1] + w[1] * e],
      ];
    };
    // In fold order (each strip, then the panel it brings), so a step-by-step
    // join stays one part all the way.
    const orderedWith = (strip: (q: P2[]) => P2[]) => {
      const ordered: P2[][] = [facePolys[0].pts];
      for (let i = 1; i < facePolys.length; i++) {
        const si = stripFaces.findIndex(([, c]) => c === facePolys[i].face);
        if (si >= 0) ordered.push(strip(strips[si]));
        ordered.push(facePolys[i].pts);
      }
      return safeUnion(ordered.map((pts) => (area2(pts) > 0 ? pts : pts.slice().reverse())), true);
    };
    // A rolled piece: its outline traced round its edges (s66). Joining its
    // panels fails on the hair-thin triangles a STEP cylinder comes as (their
    // tips were taken for spikes), and the edge is known exactly anyway.
    const traced = pc0.roll ? traceOutline(g, pc0, order, dense) : null;
    // Either way of joining can trip polygon-clipping; keep one that is one part.
    let joined = traced ? { shape: [traced.map((r) => [...r, r[0]])] as MultiPolygon, grown: 0 } : orderedWith(reach);
    if (!traced && joined.shape.length > 1) {
      const plain = orderedWith((q) => q);
      if (plain.shape.length === 1) joined = plain;
    }
    let shape = joined.shape;
    // One circle at a time, each result checked (s59 sweep): polygon-clipping
    // can answer wrongly beside a hair-thin bend strip (it split a piece in
    // two), and a circle wholly inside the steel would be a floating hole.
    const circleArea = Math.abs(area2(circle([0, 0], st.reliefD / 2)));
    for (const c of reliefs) {
      const next = safeOp(() => pc.difference(shape, [snapRing(circle(c, st.reliefD / 2))]), shape);
      const took = multiArea(shape) - multiArea(next);
      if (next.length <= shape.length && took > 1e-6 && took < circleArea * 0.995) shape = next;
    }
    const outline: P2[][] = [];
    for (const poly of shape)
      for (const ring of poly) {
        const r = grow(ring.slice(0, -1) as P2[], st.kerf / 2 - joined.grown);
        if (r.length >= 3 && Math.abs(area2(r)) > 1) outline.push(r); // no scraps under 1 mm² (Guy, s59: nothing smaller is real)
      }

    // Overlap: any two faces sharing area. A rolled cylinder or cone can't
    // (its development is less than a turn).
    let overlaps = false;
    for (let i = ri >= 0 ? facePolys.length : 0; i < facePolys.length && !overlaps; i++)
      for (let j = i + 1; j < facePolys.length && !overlaps; j++) {
        const a = grow(facePolys[i].pts.slice(), -0.5);
        const b = grow(facePolys[j].pts.slice(), -0.5);
        try {
          const x = pc.intersection([snapRing(a)], [snapRing(b)]);
          const ar = x.reduce((s0, pl) => s0 + Math.abs(area2(pl[0].slice(0, -1) as P2[])), 0);
          if (ar > 1) overlaps = true;
        } catch {
          /* degenerate */
        }
      }

    // Seam letters inside each seam edge; rigid lines if wanted.
    const marks: { at: P2; text: string }[] = [...rollMarks];
    const markedBy = new Map<string, string>();
    for (const { face, pts: dense } of facePolys) {
      const fv = g.faces[face];
      const pts = cornersOf.get(face)!;
      const c: P2 = [dense.reduce((a0, p) => a0 + p[0], 0) / dense.length, dense.reduce((a0, p) => a0 + p[1], 0) / dense.length];
      fv.forEach((va, i) => {
        const k = edgeKey(va, fv[(i + 1) % fv.length]);
        const t = letters.get(k);
        if (!t) return;
        if (markedBy.has(t) && markedBy.get(t) !== k) return;
        markedBy.set(t, k);
        const p = pts[i];
        const q = pts[(i + 1) % pts.length];
        const m: P2 = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
        const dd = Math.hypot(c[0] - m[0], c[1] - m[1]) || 1;
        const k2 = Math.min(0.5, 15 / dd);
        marks.push({ at: [m[0] + (c[0] - m[0]) * k2, m[1] + (c[1] - m[1]) * k2], text: t });
      });
    }
    const rigid: [P2, P2][] = [];
    if (st.rigidLines)
      for (const ln of s.lines) {
        if (ln.construction || !frames.has(ln.face)) continue;
        const [a, b] = lineWorld(s, ln);
        rigid.push([toFlat(ln.face, a), toFlat(ln.face, b)]);
      }

    // Grain: along the base face's first edge.
    const bp = cornersOf.get(pc0.base)!;
    const gx = bp[1][0] - bp[0][0];
    const gy = bp[1][1] - bp[0][1];
    const gl = Math.hypot(gx, gy) || 1;

    const all = outline.flat();
    const xs = all.map((p) => p[0]);
    const ys = all.map((p) => p[1]);
    return {
      index: pi,
      name: pieceName(pi),
      base: pc0.base,
      faces: order,
      outline,
      facePolys,
      strips,
      stripFaces,
      frames,
      ...(pc0.roll ? { rolled: rollMarks[0]?.text.replace(/^ROLL/, 'rolled').replace('CONE', 'cone') ?? 'rolled' } : {}),
      bends,
      marks,
      rigid,
      overlaps,
      grain: [gx / gl, gy / gl],
      w: all.length ? Math.max(...xs) - Math.min(...xs) : 0,
      h: all.length ? Math.max(...ys) - Math.min(...ys) : 0,
    };
  });
  void owner;
  for (const p of out) if (p.overlaps) warnings.push(`${p.name} overlaps itself when flat: make one of its bends a weld.`);
  return { pieces: out, letters, warnings };
}

/** A fresh pattern for a solid. */
export function newPattern(s: Solid, id: string, settings?: Partial<FlatSettings>): FlatPattern {
  const n = (s.patterns?.length ?? 0) + 1;
  return { id, name: `Flat pattern ${n}`, pieces: [], seams: {}, faceCount: solidGeom(s).faces.length, settings: { ...FLAT_DEFAULTS, ...settings } };
}

/** Each steel panel as the sheet really is, folded: its drawn face cut back at
 *  weld seams (by which panel runs over), and the same outline moved through
 *  the thickness (inward for an outside drawing). For the wizard's 3D view. */
export function steelSlabs(s: Solid, pat: FlatPattern): { face: number; outer: V3[]; inner: V3[] }[] {
  const g = solidGeom(s);
  const ef = edgeFaces(g);
  const st = pat.settings;
  const pieces = resolvePieces(s, pat);
  const bendSet = new Set(pieces.flatMap((p) => p.bends));
  const { rollOf } = solidRolls(s);
  const out: { face: number; outer: V3[]; inner: V3[] }[] = [];
  g.faces.forEach((fv, f) => {
    if (!isSteel(s, f)) return;
    const n = faceNormal(g, fv);
    const o = g.verts[fv[0]];
    const e = sub3(g.verts[fv[1]], o);
    const l = len3(e) || 1;
    const u: V3 = [e[0] / l, e[1] / l, e[2] / l];
    const v = cross3(n, u);
    const pts = fv.map((i) => {
      const d = sub3(g.verts[i], o);
      return [dot3(d, u), dot3(d, v)] as P2;
    });
    const d = fv.map((va, i) => {
      const k = edgeKey(va, fv[(i + 1) % fv.length]);
      const other = across(ef, k, f);
      if (other === undefined || !isSteel(s, other) || bendSet.has(k)) return 0;
      const { theta, convex } = rollOf[f] >= 0 && rollOf[f] === rollOf[other] ? { theta: 0, convex: true } : bendAngle(g, f, other);
      const c0 = pat.seams[k];
      const lo = Math.min(f, other);
      const hi = Math.max(f, other);
      const c = c0 === 'mitre' || c0 === f || c0 === other ? c0 : autoCorner(s, g, pieces, st, lo, hi);
      return seamTrim({ ...st, drawn: 'outside', weldGap: st.weldGap }, theta, convex, c === 'mitre' ? 'mitre' : c === f ? 'over' : 'under');
    });
    const flat = insetEdges(pts, d);
    const T = st.thickness * (st.drawn === 'outside' ? -1 : 1);
    const to3 = (p: P2, off: number): V3 => [o[0] + u[0] * p[0] + v[0] * p[1] + n[0] * off, o[1] + u[1] * p[0] + v[1] * p[1] + n[1] * off, o[2] + u[2] * p[0] + v[2] * p[1] + n[2] * off];
    out.push({ face: f, outer: flat.map((p) => to3(p, 0)), inner: flat.map((p) => to3(p, T)) });
  });
  return out;
}

/** How every weld seam meets, as it will be cut: the panel that runs over
 *  (a face index) or 'mitre', clicked or by the Seam corners setting. */
export function seamCorners(s: Solid, pat: FlatPattern): Map<string, { faces: [number, number]; corner: SeamCorner }> {
  const g = solidGeom(s);
  const pieces = resolvePieces(s, pat);
  const bendSet = new Set(pieces.flatMap((p) => p.bends));
  const out = new Map<string, { faces: [number, number]; corner: SeamCorner }>();
  for (const [k, fs] of edgeFaces(g)) {
    if (fs.length !== 2 || bendSet.has(k) || !fs.every((f) => isSteel(s, f))) continue;
    const lo = Math.min(fs[0], fs[1]);
    const hi = Math.max(fs[0], fs[1]);
    const c0 = pat.seams[k];
    const corner = c0 === 'mitre' || c0 === lo || c0 === hi ? c0 : autoCorner(s, g, pieces, pat.settings, lo, hi);
    out.set(k, { faces: [lo, hi], corner });
  }
  return out;
}
