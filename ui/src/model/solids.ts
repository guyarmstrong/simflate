// Solids (Simflate 2.0): closed 3D shapes of flat panels, welded along every
// edge. Made from typed numbers (box, prism, pyramid, polyhedron) or pushed
// out of a 2D outline. Units mm, Z up, standing on z = 0.
//
// Types (docs/private/3d-inflator/SOLIDS-AND-VACUUM-2026-12-06.md): panel
// Inflates / Rigid, edge Welded / Framed, rigid lines on a face.

import { clampCrossing, stopsOf, type Body } from './bodies';

export type V3 = [number, number, number];
export type SolidKind = 'box' | 'prism' | 'pyramid' | 'polyhedron' | 'extrude' | 'poly' | 'ball';
/** How a ball is cut from flat sheet (Guy, s66). Missing = drum (older files). */
export type BallMethod = 'circles' | 'drum' | 'rings' | 'map' | 'quarters' | 'tennis' | 'football' | 'geodesic';

/** A rigid bar across a face. Ends in the solid's own frame, as shares of
 *  its size (so a resized solid keeps its bars in the same place). */
export interface SolidLine {
  face: number;
  a: V3;
  b: V3;
  /** A construction line: a dashed reference, ignored when inflating (as in 2D). */
  construction?: boolean;
  /** Its name in the tree (s71). Missing = Line 1, Line 2 ... */
  name?: string;
  /** A rigid line's stiffness (s71), 1 to under 10: moves about 1/x as far as plain sheet. Missing = Rigid (held). */
  stiff?: number;
}

export interface Solid {
  id: string;
  name: string;
  kind: SolidKind;
  /** Centre of the base, mm. */
  x: number;
  y: number;
  /** Length (x), width (y), height (z), mm. Polyhedron: l = size across. */
  l: number;
  w: number;
  h: number;
  /** Prism / pyramid: number of sides, 3 to 64 (a smooth cylinder or cone 12 to 64). Ball: sides round (drum, rings, circles) or gores (map). */
  sides: number;
  /** Pyramid: top size as a share of the base, 0 (a point) to 0.95. */
  top: number;
  /** Ball blank: each chamfer's height as a share of the whole height (0.05 to 0.5). */
  chamfer?: number;
  /** Ball: how it is cut (s66). Missing = drum. */
  method?: BallMethod;
  /** Ball: rings (rings), rows down each gore (map, quarters), or geodesic splits (0: 20, 1: 60 triangles). */
  rows?: number;
  /** Polyhedron: faces 4, 6, 8, 12 or 20. */
  faces: number;
  /** Extrude: the outline (mm, around 0, 0), anticlockwise. */
  outline?: [number, number][];
  /** Imported (poly): corners as shares of l, w, h (x, y from -0.5 to 0.5, z from 0 to 1) and faces. */
  poly?: { verts: V3[]; faces: number[][]; names?: string[] };
  /** Rigid panels (face indices). Every other panel inflates. */
  rigid: number[];
  /** Open panels (face indices): no steel there; the mat seals it and holds its rim. */
  open?: number[];
  /** Rigid ("framed") edges, as "a-b" corner pairs (a < b): held. Every other edge is welded. */
  framed: string[];
  /** Smooth edges, "a-b" (s65): the panels either side bend as one curved
   *  sheet, no weld seam (a cylinder's sides; SketchUp's soft edges). */
  soft?: string[];
  lines: SolidLine[];
  /** Stiffness of rigid panels and edges (s71), by "p:face" / "e:a-b":
   *  1 to under 10, moves about 1/x as far as plain sheet. Missing = Rigid (held). */
  stiff?: Record<string, number>;
  /** Names given to panels, edges and lines in the tree (s71), by "p:face" / "e:a-b" / "l:index". */
  partNames?: Record<string, string>;
  /** Hidden: off the board and left out when inflating (Guy, s65). */
  hidden?: boolean;
  /** Turned about the vertical through (x, y), degrees anticlockwise from above. */
  rot?: number;
  /** Tilted (s66): its full turn as a unit quaternion [x, y, z, w], about its
   *  base centre (x, y, z). When set, rot is not used. */
  q?: Quat;
  /** Base height, mm (imports keep where they sat beside their clamps). Missing = on the floor. */
  z?: number;
  /** Items grouped together (Ctrl+G, or a SketchUp group): picked and moved together. */
  group?: string;
  /** The SketchUp tag it came on. */
  tag?: string;
  /** Flat patterns for laser cutting (model/unfold.ts), shown under the solid in the tree. */
  patterns?: import('./unfold').FlatPattern[];
}

export type Quat = [number, number, number, number];
/** A solid's turn as a quaternion: its tilt, or its turn about the vertical. */
export function solidQuat(s: Pick<Solid, 'rot' | 'q'>): Quat {
  if (s.q) return s.q;
  const a = ((s.rot ?? 0) * Math.PI) / 360;
  return [0, 0, Math.sin(a), Math.cos(a)];
}
export function quatMul(a: Quat, b: Quat): Quat {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}
export const quatConj = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];
export function quatRotate(q: Quat, v: V3): V3 {
  const [x, y, z, w] = q;
  // v + 2w(q×v) + 2q×(q×v)
  const tx = 2 * (y * v[2] - z * v[1]);
  const ty = 2 * (z * v[0] - x * v[2]);
  const tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
}

/** A rigid move: turned by q about the origin, then moved by t (mm). */
export interface Turn {
  q: Quat;
  t: V3;
}
export const applyTurn = (d: Turn, p: V3): V3 => {
  const r = quatRotate(d.q, p);
  return [r[0] + d.t[0], r[1] + d.t[1], r[2] + d.t[2]];
};
/** A solid moved and turned by d (s66: every item turns all ways). A turn
 *  only about the vertical stays a plain rot, so old files and 2D keep working. */
export function turnedSolid(s: Solid, d: Turn): Solid {
  const pos = applyTurn(d, [s.x, s.y, s.z ?? 0]);
  let q = quatMul(d.q, solidQuat(s));
  const k = Math.hypot(...q) || 1;
  q = q.map((x) => x / k) as Quat;
  const r1 = (x: number) => Math.round(x * 10) / 10;
  const out: Solid = { ...s, x: r1(pos[0]), y: r1(pos[1]), z: r1(pos[2]) || undefined };
  if (Math.abs(q[0]) < 1e-7 && Math.abs(q[1]) < 1e-7) {
    let rot = Math.round(((2 * Math.atan2(q[2], q[3]) * 180) / Math.PI) * 10) / 10;
    rot = ((rot % 360) + 360) % 360;
    return { ...out, rot: rot || undefined, q: undefined };
  }
  return { ...out, rot: undefined, q };
}

/** The solid scaled along its own length, width and height about its base
 *  centre (rigid lines and types keep their places). */
export function scaled(s: Solid, kx: number, ky: number, kz: number): Partial<Solid> {
  const r = (v: number) => Math.round(v * 100) / 100;
  const patch: Partial<Solid> = { l: r(s.l * kx), w: r(s.w * ky), h: r(s.h * kz) };
  if (s.outline) patch.outline = s.outline.map(([x, y]) => [x * kx, y * ky] as [number, number]);
  return patch;
}

/** A point of the solid's own frame (centred on 0, 0) put in place: turned, then moved. */
export function placeLocal(s: Pick<Solid, 'x' | 'y' | 'rot' | 'z' | 'q'>, [x, y, z]: V3): V3 {
  if (s.q) {
    const r = quatRotate(s.q, [x, y, z]);
    return [r[0] + s.x, r[1] + s.y, r[2] + (s.z ?? 0)];
  }
  const a = ((s.rot ?? 0) * Math.PI) / 180;
  const zz = z + (s.z ?? 0);
  if (!a) return [x + s.x, y + s.y, zz];
  const c = Math.cos(a);
  const n = Math.sin(a);
  return [c * x - n * y + s.x, n * x + c * y + s.y, zz];
}
/** A point in place back to the solid's own frame. */
export function toLocal(s: Pick<Solid, 'x' | 'y' | 'rot' | 'z' | 'q'>, [x, y, z]: V3): V3 {
  if (s.q) return quatRotate(quatConj(s.q), [x - s.x, y - s.y, z - (s.z ?? 0)]);
  const a = ((s.rot ?? 0) * Math.PI) / 180;
  const dx = x - s.x;
  const dy = y - s.y;
  const zz = z - (s.z ?? 0);
  if (!a) return [dx, dy, zz];
  const c = Math.cos(a);
  const n = Math.sin(a);
  return [c * dx + n * dy, -n * dx + c * dy, zz];
}

export interface SolidGeom {
  verts: V3[];
  faces: number[][];
  names: string[];
}

/** Inflating panels on one solid (a smooth group counts once): 24 until s66,
 *  raised for footballs and geodesic balls (Guy, s66). */
export const MAX_INFLATING = 64;
export const MAX_FACES = 64;
/** Flat facets in all (s66): a smooth group (a cylinder's 24 sides) counts
 *  once against MAX_FACES, but every facet costs mesh, so there is a cap. */
export const MAX_FACETS = 512;
export const POLY_FACES = [4, 6, 8, 12, 20] as const;
export const CURVE_SEGMENTS = 16;

const ring = (n: number, rx: number, ry: number, z: number, k = 1): V3[] => {
  // A flat side faces the front (-y), like a box.
  const a0 = -Math.PI / 2 + Math.PI / n;
  return Array.from({ length: n }, (_, i) => {
    const a = a0 + (2 * Math.PI * i) / n;
    return [rx * k * Math.cos(a), ry * k * Math.sin(a), z] as V3;
  });
};

/** Corner points and faces (anticlockwise seen from outside), in place. */
export function solidGeom(s: Solid): SolidGeom {
  const g = localGeom(s);
  return { ...g, verts: g.verts.map((v) => placeLocal(s, v)) };
}

function localGeom(s: Solid): SolidGeom {
  const { l, w, h } = s;
  if (s.kind === 'poly' && s.poly) {
    return {
      verts: s.poly.verts.map(([x, y, z]) => [x * l, y * w, z * h] as V3),
      faces: s.poly.faces,
      names: s.poly.names ?? s.poly.faces.map((_, i) => `Face ${i + 1}`),
    };
  }
  if (s.kind === 'box') {
    const v: V3[] = [
      [-l / 2, -w / 2, 0], [l / 2, -w / 2, 0], [l / 2, w / 2, 0], [-l / 2, w / 2, 0],
      [-l / 2, -w / 2, h], [l / 2, -w / 2, h], [l / 2, w / 2, h], [-l / 2, w / 2, h],
    ];
    return {
      verts: v,
      faces: [[4, 5, 6, 7], [0, 3, 2, 1], [0, 1, 5, 4], [2, 3, 7, 6], [0, 4, 7, 3], [1, 2, 6, 5]],
      names: ['Top', 'Bottom', 'Front', 'Back', 'Left', 'Right'],
    };
  }
  if (s.kind === 'prism' || s.kind === 'extrude' || (s.kind === 'pyramid' && s.top > 0.001)) {
    let base: [number, number][];
    if (s.kind === 'extrude' && s.outline && s.outline.length >= 3) base = s.outline;
    else base = ring(Math.max(3, s.sides), l / 2, w / 2, 0).map(([x, y]) => [x, y]);
    const k = s.kind === 'pyramid' ? s.top : 1;
    const n = base.length;
    const verts: V3[] = [...base.map(([x, y]) => [x, y, 0] as V3), ...base.map(([x, y]) => [x * k, y * k, h] as V3)];
    const faces = [Array.from({ length: n }, (_, i) => n + i), Array.from({ length: n }, (_, i) => n - 1 - i)];
    const names = ['Top', 'Bottom'];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      faces.push([i, j, n + j, n + i]);
      names.push(`Side ${i + 1}`);
    }
    return { verts, faces, names };
  }
  if (s.kind === 'ball') return ballOf(s);
  if (s.kind === 'pyramid') {
    const n = Math.max(3, s.sides);
    const verts: V3[] = [...ring(n, l / 2, w / 2, 0), [0, 0, h]];
    const faces = [Array.from({ length: n }, (_, i) => n - 1 - i)];
    const names = ['Base'];
    for (let i = 0; i < n; i++) {
      faces.push([i, (i + 1) % n, n]);
      names.push(`Side ${i + 1}`);
    }
    return { verts, faces, names };
  }
  return polyhedron(s.faces, l);
}

/** Ball blank (Guy, s66): what a stainless ball is before it inflates: a
 *  band (cylinder) with a big chamfer (cone) top and bottom, small flat ends
 *  (top = their size as a share of the band; 0: the cones meet in points).
 *  Each ring's sides are smooth, the rings welded. */
function ballGeom(s: Solid): SolidGeom {
  const { l, w, h } = s;
  const n = Math.max(3, s.sides);
  const c = Math.min(0.5, Math.max(0.05, s.chamfer ?? 0.3)) * h;
  const k = Math.min(0.95, Math.max(0, s.top));
  const pointed = k < 0.001;
  const verts: V3[] = [];
  const faces: number[][] = [];
  const names: string[] = [];
  const rings: [number, number][] = pointed ? [[1, c], [1, h - c]] : [[k, 0], [1, c], [1, h - c], [k, h]];
  for (const [kk, z] of rings) verts.push(...ring(n, l / 2, w / 2, z, kk));
  const at = (r: number, i: number) => r * n + (i % n);
  const bands = pointed ? ['Band'] : ['Lower chamfer', 'Band', 'Upper chamfer'];
  if (pointed) {
    const lo = verts.push([0, 0, 0]) - 1;
    const hi = verts.push([0, 0, h]) - 1;
    for (let i = 0; i < n; i++) {
      faces.push([at(0, i + 1), at(0, i), lo]);
      names.push(`Lower chamfer ${i + 1}`);
    }
    for (let i = 0; i < n; i++) {
      faces.push([at(1, i), at(1, i + 1), hi]);
      names.push(`Upper chamfer ${i + 1}`);
    }
  } else {
    faces.push(Array.from({ length: n }, (_, i) => at(3, i)), Array.from({ length: n }, (_, i) => at(0, n - 1 - i)));
    names.push('Top', 'Bottom');
  }
  bands.forEach((b, r) => {
    for (let i = 0; i < n; i++) {
      faces.push([at(r, i), at(r, i + 1), at(r + 1, i + 1), at(r + 1, i)]);
      names.push(`${b} ${i + 1}`);
    }
  });
  return { verts, faces, names };
}

/** Prism / pyramid sides: 3 to 64; a smooth cylinder or cone at least 12 (Guy, s66). */
export const MAX_SIDES = 64;
export const MIN_ROUND_SIDES = 12;

/** A ring of n points round a latitude (sin of it = z), a flat side to the front. */
const latRing = (n: number, z: number): V3[] => {
  const r = Math.sqrt(Math.max(0, 1 - z * z));
  return ring(n, r, r, z);
};

const ballCache = new Map<string, { verts: V3[]; faces: number[][]; names: string[] }>();

/** A ball, by how it is cut from flat sheet (s66). */
function ballOf(s: Solid): SolidGeom {
  const m = s.method ?? 'drum';
  if (m === 'drum') return ballGeom(s);
  const n = Math.max(3, Math.min(MAX_SIDES, Math.round(s.sides)));
  const key = `${m}|${n}|${s.rows ?? ''}`;
  let unit = ballCache.get(key);
  if (!unit) {
    unit = ballUnit(m, n, s.rows);
    ballCache.set(key, unit);
  }
  // On the floor and as tall as typed (a capped ball's ends are inside the sphere).
  const zs = unit.verts.map((q) => q[2]);
  const z0 = Math.min(...zs);
  const dz = Math.max(...zs) - z0;
  return {
    verts: unit.verts.map(([x, y, z]) => [(x * s.l) / 2, (y * s.w) / 2, dz > 1e-9 ? ((z - z0) / dz) * s.h : 0] as V3),
    faces: unit.faces,
    names: unit.names,
  };
}

/** The ball on a unit sphere (z -1 to 1). Panels of one rolled sheet share a
 *  name and number ("Ring 2 5"), so sideEdges finds their smooth edges. */
function ballUnit(m: BallMethod, n: number, rows0?: number): { verts: V3[]; faces: number[][]; names: string[] } {
  const verts: V3[] = [];
  const faces: number[][] = [];
  const names: string[] = [];
  if (m === 'circles') {
    // Two discs welded round the rim: the pillow. Flat: it lies at mid height.
    verts.push(...ring(n, 1, 1, 0));
    faces.push(Array.from({ length: n }, (_, i) => i), Array.from({ length: n }, (_, i) => n - 1 - i));
    names.push('Top', 'Bottom');
    return { verts, faces, names };
  }
  if (m === 'rings') {
    // Rolled rings (cones) stacked like latitudes, a flat cap at each end.
    const bands = Math.max(1, Math.min(12, Math.round(rows0 ?? 4)));
    const lat = (k: number) => Math.sin(-Math.PI / 2 + (Math.PI * (k + 0.5)) / (bands + 1));
    for (let k = 0; k <= bands; k++) verts.push(...latRing(n, lat(k)));
    const at = (k: number, i: number) => k * n + (i % n);
    faces.push(Array.from({ length: n }, (_, i) => at(bands, i)), Array.from({ length: n }, (_, i) => at(0, n - 1 - i)));
    names.push('Top', 'Bottom');
    for (let k = 0; k < bands; k++)
      for (let i = 0; i < n; i++) {
        faces.push([at(k, i), at(k, i + 1), at(k + 1, i + 1), at(k + 1, i)]);
        names.push(`Ring ${k + 1} ${i + 1}`);
      }
    return { verts, faces, names };
  }
  if (m === 'map' || m === 'quarters') {
    // Gores pole to pole (a world map's, an orange's peel). Each gore's rows
    // are smooth: one curved sheet that unrolls to the classic gore shape.
    const g = m === 'quarters' ? 4 : n;
    const rows = Math.max(2, Math.min(Math.floor(500 / g), Math.round(rows0 ?? 8)));
    for (let k = 1; k < rows; k++) verts.push(...latRing(g, Math.sin(-Math.PI / 2 + (Math.PI * k) / rows)));
    const lo = verts.push([0, 0, -1]) - 1;
    const hi = verts.push([0, 0, 1]) - 1;
    const at = (k: number, i: number) => (k - 1) * g + (i % g);
    for (let i = 0; i < g; i++) {
      faces.push([at(1, i + 1), at(1, i), lo]);
      names.push(`Gore ${i + 1} 1`);
      for (let k = 1; k < rows - 1; k++) {
        faces.push([at(k, i), at(k, i + 1), at(k + 1, i + 1), at(k + 1, i)]);
        names.push(`Gore ${i + 1} ${k + 1}`);
      }
      faces.push([at(rows - 1, i), at(rows - 1, i + 1), hi]);
      names.push(`Gore ${i + 1} ${rows}`);
    }
    return { verts, faces, names };
  }
  if (m === 'tennis') {
    // A cube: its six squares in two U pieces of three that interlock (the
    // tennis ball's two halves; the flat pattern comes made).
    const c = 1;
    for (const z of [-c, c]) verts.push([-c, -c, z], [c, -c, z], [c, c, z], [-c, c, z]);
    faces.push([4, 5, 6, 7], [0, 3, 2, 1], [0, 1, 5, 4], [2, 3, 7, 6], [0, 4, 7, 3], [1, 2, 6, 5]);
    names.push('Top', 'Bottom', 'Front', 'Back', 'Left', 'Right');
    return { verts, faces, names };
  }
  // Football (truncated icosahedron) and geodesic: corners on the sphere, faces its hull.
  let pts: V3[];
  if (m === 'football') {
    const P = PHI;
    const base: V3[] = [[0, 1, 3 * P], [1, 2 + P, 2 * P], [P, 2, 2 * P + 1]];
    const set = new Map<string, V3>();
    for (const [a, b, c] of base)
      for (const sa of a ? [-1, 1] : [1])
        for (const sb of [-1, 1])
          for (const sc of [-1, 1]) {
            const q: V3 = [a * sa, b * sb, c * sc];
            for (const r of [q, [q[1], q[2], q[0]] as V3, [q[2], q[0], q[1]] as V3]) set.set(r.map((x) => x.toFixed(6)).join(','), r);
          }
    pts = [...set.values()];
  } else {
    pts = platonicPoints(20);
    if ((rows0 ?? 1) >= 1) pts = [...pts, ...platonicPoints(12)];
  }
  pts = pts.map(norm);
  // A face flat on the floor, as the polyhedron tool stands them.
  const f = hullFaces(pts);
  const f0 = f.reduce((best, q) => (q.length > best.length ? q : best), f[0]);
  const c0 = norm(f0.reduce<V3>((a, i) => [a[0] + pts[i][0], a[1] + pts[i][1], a[2] + pts[i][2]], [0, 0, 0]));
  const axis = cross(c0, [0, 0, -1]);
  const sn = Math.hypot(...axis);
  const cs = dot(c0, [0, 0, -1]);
  const k = sn < 1e-9 ? ([1, 0, 0] as V3) : norm(axis);
  const rot = (q: V3): V3 => {
    const kq = cross(k, q);
    const kd = dot(k, q);
    return [0, 1, 2].map((i) => q[i] * cs + kq[i] * sn + k[i] * kd * (1 - cs)) as V3;
  };
  const rp = pts.map(rot);
  const zmin = Math.min(...rp.map((q) => q[2]));
  // Stretched so the face on the floor touches z = -1 and the top z = 1.
  const zmax = Math.max(...rp.map((q) => q[2]));
  verts.push(...rp.map(([x, y, z]) => [x, y, -1 + (2 * (z - zmin)) / (zmax - zmin)] as V3));
  // Names without a trailing number: none of these panels are smooth.
  f.forEach((q) => {
    faces.push(q);
    names.push(m === 'football' ? (q.length === 5 ? `Pentagon #${faces.length}` : `Hexagon #${faces.length}`) : `Triangle #${faces.length}`);
  });
  return { verts, faces, names };
}

/** Which ball methods are rolled sheets (smooth edges inside each sheet). */
export const ballSmooth = (s: Solid) => ['drum', 'rings', 'map', 'quarters'].includes(s.method ?? 'drum');

// --- Platonic solids: corner points, faces found as the convex hull.
const PHI = (1 + Math.sqrt(5)) / 2;
function platonicPoints(faces: number): V3[] {
  if (faces === 4) return [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]];
  if (faces === 8) return [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  if (faces === 12) {
    const p: V3[] = [];
    for (const a of [-1, 1]) for (const b of [-1, 1]) for (const c of [-1, 1]) p.push([a, b, c]);
    for (const a of [-1, 1]) for (const b of [-1, 1]) p.push([0, a / PHI, b * PHI], [a / PHI, b * PHI, 0], [b * PHI, 0, a / PHI]);
    return p;
  }
  if (faces === 20) {
    const p: V3[] = [];
    for (const a of [-1, 1]) for (const b of [-1, 1]) p.push([0, a, b * PHI], [a, b * PHI, 0], [b * PHI, 0, a]);
    return p;
  }
  const p: V3[] = [];
  for (const a of [-1, 1]) for (const b of [-1, 1]) for (const c of [-1, 1]) p.push([a, b, c]);
  return p;
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** Faces of a convex point set (each anticlockwise from outside). */
export function hullFaces(p: V3[]): number[][] {
  const faces: number[][] = [];
  const seen = new Set<string>();
  const n = p.length;
  const scale = Math.max(...p.map((q) => Math.hypot(...q))) || 1;
  const eps = 1e-6 * scale;
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++)
      for (let k = j + 1; k < n; k++) {
        let nn = cross(sub(p[j], p[i]), sub(p[k], p[i]));
        if (Math.hypot(...nn) < eps * scale) continue;
        nn = norm(nn);
        const d = dot(nn, p[i]);
        let pos = 0;
        let neg = 0;
        const on: number[] = [];
        for (let m = 0; m < n; m++) {
          const s = dot(nn, p[m]) - d;
          if (s > eps) pos++;
          else if (s < -eps) neg++;
          else on.push(m);
        }
        if (pos && neg) continue;
        if (pos) nn = [-nn[0], -nn[1], -nn[2]];
        const key = [...on].sort((a, b) => a - b).join(',');
        if (seen.has(key)) continue;
        seen.add(key);
        // Order round the face's centre, anticlockwise about the outward normal.
        const c = on.reduce<V3>((acc, m) => [acc[0] + p[m][0] / on.length, acc[1] + p[m][1] / on.length, acc[2] + p[m][2] / on.length], [0, 0, 0]);
        const u = norm(sub(p[on[0]], c));
        const v = cross(nn, u);
        on.sort((a, b) => Math.atan2(dot(sub(p[a], c), v), dot(sub(p[a], c), u)) - Math.atan2(dot(sub(p[b], c), v), dot(sub(p[b], c), u)));
        faces.push(on);
      }
  return faces;
}

function polyhedron(nFaces: number, size: number): SolidGeom {
  const pts = platonicPoints(nFaces);
  const faces = hullFaces(pts);
  // Turn it so its first face lies on the floor (normal straight down).
  const f0 = faces[0];
  const c = f0.reduce<V3>((a, i) => [a[0] + pts[i][0], a[1] + pts[i][1], a[2] + pts[i][2]], [0, 0, 0]);
  const nrm = norm(c); // a regular solid's face centre points along its normal
  const target: V3 = [0, 0, -1];
  const axis = cross(nrm, target);
  const sin = Math.hypot(...axis);
  const cos = dot(nrm, target);
  const rot = (q: V3): V3 => {
    if (sin < 1e-9) return cos > 0 ? q : [q[0], -q[1], -q[2]];
    const k = norm(axis);
    const kq = cross(k, q);
    const kd = dot(k, q);
    return [0, 1, 2].map((i) => q[i] * cos + kq[i] * sin + k[i] * kd * (1 - cos)) as V3;
  };
  let verts = pts.map(rot);
  const r = Math.max(...verts.map((q) => Math.hypot(q[0], q[1], q[2])));
  const k = size / 2 / r;
  verts = verts.map((q) => [q[0] * k, q[1] * k, q[2] * k] as V3);
  const zmin = Math.min(...verts.map((q) => q[2]));
  verts = verts.map((q) => [q[0], q[1], q[2] - zmin] as V3);
  return { verts, faces, names: faces.map((_, i) => `Face ${i + 1}`) };
}

/** Every edge once, as [a, b] with a < b. */
export function edgesOf(g: SolidGeom): [number, number][] {
  const out = new Map<string, [number, number]>();
  for (const f of g.faces)
    for (let i = 0; i < f.length; i++) {
      const a = f[i];
      const b = f[(i + 1) % f.length];
      const k = edgeKey(a, b);
      if (!out.has(k)) out.set(k, a < b ? [a, b] : [b, a]);
    }
  return [...out.values()];
}

export const edgeKey = (a: number, b: number) => (a < b ? `${a}-${b}` : `${b}-${a}`);

/** Size of the solid's frame for its rigid lines (shares ↔ mm). */
function frameSize(s: Solid): V3 {
  return s.kind === 'polyhedron' ? [s.l, s.l, s.l] : [s.l || 1, s.w || 1, s.h || 1];
}
/** A rigid line's ends in mm, in place. */
export function lineWorld(s: Solid, ln: SolidLine): [V3, V3] {
  const f = frameSize(s);
  const at = (q: V3): V3 => placeLocal(s, [q[0] * f[0], q[1] * f[1], q[2] * f[2]]);
  return [at(ln.a), at(ln.b)];
}
/** A point in mm, in place, to the solid's own frame (shares). */
export function toShares(s: Solid, p: V3): V3 {
  const f = frameSize(s);
  const q = toLocal(s, p);
  return [q[0] / f[0], q[1] / f[1], q[2] / f[2]];
}

/** Outward unit normal of a face. */
export function faceNormal(g: SolidGeom, f: number[]): V3 {
  const n: V3 = [0, 0, 0];
  for (let i = 0; i < f.length; i++) {
    const a = g.verts[f[i]];
    const b = g.verts[f[(i + 1) % f.length]];
    n[0] += (a[1] - b[1]) * (a[2] + b[2]);
    n[1] += (a[2] - b[2]) * (a[0] + b[0]);
    n[2] += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return norm(n);
}

export type PanelType = 'inflates' | 'rigid' | 'open';
/** A panel's type: open wins over rigid. */
export function panelType(s: Solid, face: number): PanelType {
  return s.open?.includes(face) ? 'open' : s.rigid.includes(face) ? 'rigid' : 'inflates';
}

/** Stiffness (s71): from 10 up it is Rigid (held); below 1 is not allowed. */
export const STIFF_HELD = 10;
/** A typed stiffness: 1 to 10, one decimal; 10 (or more) = Rigid, shown as undefined. */
export function cleanStiff(x: number): number | undefined {
  if (!Number.isFinite(x) || x >= STIFF_HELD) return undefined;
  return Math.round(Math.max(1, x) * 10) / 10;
}
/** A rigid panel's, edge's or line's stiffness (undefined = Rigid, held). */
export function stiffOf(s: Solid, kind: 'p' | 'e' | 'l', ref: string | number): number | undefined {
  return kind === 'l' ? s.lines[Number(ref)]?.stiff : s.stiff?.[`${kind}:${ref}`];
}

/** What a run of these solids is sent to the solver as (blown-core solid::SolidSpec).
 *  `bodies`: Rigid ones (and rigid bars) become stops the steel can't pass (s65). */
export function solidSpec(solids: Solid[], vacuum: boolean, bodies: Body[] = []) {
  const stops = stopsOf(bodies);
  return {
    vacuum,
    ...(stops.tris.length || stops.segs.length ? { stops } : {}),
    // Hidden solids are left out (Guy, s65).
    solids: solids.filter((s) => !s.hidden).map((s) => {
      const g = solidGeom(s);
      return {
        verts: g.verts,
        faces: g.faces,
        rigid: g.faces.map((_, i) => s.rigid.includes(i)),
        rigidStiff: g.faces.map((_, i) => s.stiff?.[`p:${i}`] ?? 0),
        open: g.faces.map((_, i) => !!s.open?.includes(i)),
        framed: s.framed.map((k) => k.split('-').map(Number)),
        framedStiff: s.framed.map((k) => s.stiff?.[`e:${k}`] ?? 0),
        soft: (s.soft ?? []).filter((k) => !s.framed.includes(k)).map((k) => k.split('-').map(Number)),
        lines: s.lines.filter((ln) => ln.face < g.faces.length && !ln.construction).map((ln) => {
          const [a, b] = lineWorld(s, ln);
          return { face: ln.face, a, b, stiff: ln.stiff ?? 0 };
        }),
        names: g.names,
      };
    }),
  };
}

/** Each face's smooth group: the lowest face joined to it by smooth edges. */
export function softGroups(s: Solid, g: SolidGeom = solidGeom(s)): number[] {
  const parent = g.faces.map((_, i) => i);
  if (!s.soft?.length) return parent;
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const soft = new Set(s.soft);
  const seen = new Map<string, number>();
  g.faces.forEach((f, fi) =>
    f.forEach((a, k) => {
      const e = edgeKey(a, f[(k + 1) % f.length]);
      if (!soft.has(e)) return;
      const o = seen.get(e);
      if (o === undefined) seen.set(e, fi);
      else {
        const [ra, rb] = [find(fi), find(o)];
        if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
      }
    }),
  );
  return parent.map((_, i) => find(i));
}

/** The edges between two side panels of a prism or pyramid: smooth, they make a cylinder or cone. */
export function sideEdges(s: Solid): string[] {
  const g = solidGeom(s);
  const owners = new Map<string, number[]>();
  g.faces.forEach((f, fi) => f.forEach((a, k) => {
    const e = edgeKey(a, f[(k + 1) % f.length]);
    owners.set(e, [...(owners.get(e) ?? []), fi]);
  }));
  // Two panels of one ring ("Side 3", "Side 4"; "Band 1", "Band 2"): not caps.
  const ring = (fi: number) => (s.kind === 'poly' ? undefined : /^(.*) \d+$/.exec(g.names[fi] ?? '')?.[1]);
  return [...owners].filter(([, fs]) => fs.length === 2 && !!ring(fs[0]) && ring(fs[0]) === ring(fs[1])).map(([e]) => e);
}

export interface SolidCheck {
  ok: boolean;
  /** Where a clamp crosses the steel (marked on the board). */
  at?: V3;
  /** The items the problem is about (a clamp and the solid it crosses). */
  ids?: string[];
  message: string;
  inflating: number;
  faces: number;
  areaMm2: number;
}

/** The Closed check: caps and at least one inflating panel. */
export function checkSolids(all: Solid[], bodies: Body[] = []): SolidCheck {
  const solids = all.filter((s) => !s.hidden);
  let faces = 0;
  let facets = 0;
  let inflating = 0;
  let worst = 0;
  let area = 0;
  for (const s of solids) {
    const g = solidGeom(s);
    // A smooth group (a cylinder's sides) counts once.
    const grp = softGroups(s, g);
    faces += grp.filter((r, i) => r === i).length;
    facets += g.faces.length;
    const inf = g.faces.filter((_, i) => panelType(s, i) === 'inflates' && grp[i] === i).length;
    inflating += inf;
    worst = Math.max(worst, inf);
    for (const [fi, f] of g.faces.entries()) {
      if (panelType(s, fi) === 'open') continue; // no steel there
      const p0 = g.verts[f[0]];
      for (let k = 1; k < f.length - 1; k++) area += Math.hypot(...cross(sub(g.verts[f[k]], p0), sub(g.verts[f[k + 1]], p0))) / 2;
    }
  }
  const base = { inflating, faces, areaMm2: area };
  if (!solids.length) return { ...base, ok: false, message: all.length ? 'Every solid is hidden: show one to inflate it' : 'Pick a solid tool on the left' };
  if (faces > MAX_FACES) return { ...base, ok: false, message: `${faces} faces: at most ${MAX_FACES} (a smooth curved panel counts once)` };
  if (facets > MAX_FACETS) return { ...base, ok: false, message: `${facets} flat facets: at most ${MAX_FACETS}` };
  if (worst > MAX_INFLATING) return { ...base, ok: false, message: `${worst} inflating panels on one solid: at most ${MAX_INFLATING}` };
  if (!inflating) return { ...base, ok: false, message: 'No panel inflates: make one inflate' };
  const crossing = clampCrossing(solids, bodies);
  if (crossing) return { ...base, ok: false, message: `${crossing.body.name} crosses ${crossing.solid.name}: a clamp can't pass through steel. Move it clear, or make it Construction`, at: crossing.at, ids: [crossing.body.id, crossing.solid.id] };
  return { ...base, ok: true, message: 'Closed: ready to inflate' };
}

/** Volume the drawn solids enclose, mm³ (Volume gain, spec D23). Every face
 *  counts, open sides too: closed flat where they are drawn (the mat seals
 *  them), as the solver measures its volume. Faces wind anticlockwise seen
 *  from outside, so a fan from each face's first corner gives it exactly. */
export function solidsVolume(solids: Solid[]): number {
  let v = 0;
  for (const s of solids) {
    if (s.hidden) continue;
    const g = solidGeom(s);
    for (const f of g.faces) {
      const p0 = g.verts[f[0]];
      for (let k = 1; k < f.length - 1; k++) {
        const c = cross(g.verts[f[k]], g.verts[f[k + 1]]);
        v += p0[0] * c[0] + p0[1] * c[1] + p0[2] * c[2];
      }
    }
  }
  return v / 6;
}

/** Volume gain, %: the run's volume (ml) over the drawn solids' (mm³, `solidsVolume`). Null without a drawn volume. */
export function volumeGainPct(drawnMm3: number | null | undefined, volumeMl: number): number | null {
  if (!drawnMm3 || drawnMm3 <= 0) return null;
  return ((volumeMl * 1000 - drawnMm3) / drawnMm3) * 100;
}

/** Thin out a closed outline to at most `max` points (keeps the corners that matter most). */
export function simplifyLoop(pts: [number, number][], max: number): [number, number][] {
  let p = pts.slice();
  if (p.length > 1 && Math.hypot(p[0][0] - p[p.length - 1][0], p[0][1] - p[p.length - 1][1]) < 1e-6) p.pop();
  while (p.length > max) {
    // Drop the point whose removal changes the outline least.
    let best = 0;
    let bestA = Infinity;
    for (let i = 0; i < p.length; i++) {
      const a = p[(i - 1 + p.length) % p.length];
      const b = p[i];
      const c = p[(i + 1) % p.length];
      const ar = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
      if (ar < bestA) {
        bestA = ar;
        best = i;
      }
    }
    p = p.filter((_, i) => i !== best);
  }
  // Anticlockwise.
  let a2 = 0;
  for (let i = 0; i < p.length; i++) {
    const [x0, y0] = p[i];
    const [x1, y1] = p[(i + 1) % p.length];
    a2 += x0 * y1 - x1 * y0;
  }
  return a2 < 0 ? p.reverse() : p;
}

/** An imported polyhedron (mm) as a solid: sized by its box, standing on z = 0. */
export function solidFromPolyhedron(p: { verts: V3[]; faces: number[][]; open?: number[] }): Partial<Solid> {
  const lo = [0, 1, 2].map((k) => Math.min(...p.verts.map((v) => v[k])));
  const hi = [0, 1, 2].map((k) => Math.max(...p.verts.map((v) => v[k])));
  const size = hi.map((v, k) => Math.max(v - lo[k], 1e-6));
  const mid = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2];
  return {
    x: mid[0],
    y: mid[1],
    ...(Math.abs(lo[2]) > 1e-6 ? { z: lo[2] } : {}),
    l: size[0],
    w: size[1],
    h: size[2],
    poly: { verts: p.verts.map(([x, y, z]) => [(x - mid[0]) / size[0], (y - mid[1]) / size[1], (z - lo[2]) / size[2]] as V3), faces: p.faces },
    // Gaps Simflate closed (no geometry there in the model): Open panels.
    ...(p.open?.length ? { open: p.open } : {}),
  };
}
