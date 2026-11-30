// make_model (session 52): simple CAD parts from a few numbers, written as OBJ
// with UVs (1 UV square = 1 m, as other CAD models) and normals, so brushed,
// wood or stone show on them. The s52 newcomer wrote its backing plate as OBJ
// text by hand: 12 triangles, no UVs, and "brushed" came out flat grey.
// Units mm, Z up (the scene's axes); the part's middle is at 0, 0 and its base at z 0.
import * as THREE from 'three';

export type PartKind = 'box' | 'cylinder' | 'sphere' | 'extrude' | 'revolve';
export const PART_KINDS: PartKind[] = ['box', 'cylinder', 'sphere', 'extrude', 'revolve'];

type V3 = [number, number, number];
type V2 = [number, number];

class Obj {
  v: string[] = [];
  vt: string[] = [];
  vn: string[] = [];
  f: string[] = [];
  /** One corner: position, uv, normal; returns its 1-based index (each corner its own). */
  private corner(p: V3, uv: V2, n: V3): number {
    this.v.push(`v ${r(p[0])} ${r(p[1])} ${r(p[2])}`);
    this.vt.push(`vt ${r(uv[0], 5)} ${r(uv[1], 5)}`);
    this.vn.push(`vn ${r(n[0], 4)} ${r(n[1], 4)} ${r(n[2], 4)}`);
    return this.v.length;
  }
  tri(a: [V3, V2, V3], b: [V3, V2, V3], c: [V3, V2, V3]) {
    const i = this.corner(...a), j = this.corner(...b), k = this.corner(...c);
    this.f.push(`f ${i}/${i}/${i} ${j}/${j}/${j} ${k}/${k}/${k}`);
  }
  quad(a: [V3, V2, V3], b: [V3, V2, V3], c: [V3, V2, V3], d: [V3, V2, V3]) {
    this.tri(a, b, c);
    this.tri(a, c, d);
  }
  text(name: string) {
    return [`# Simflate make_model: ${name}`, `o ${name.replace(/\s+/g, '_')}`, ...this.v, ...this.vt, ...this.vn, ...this.f, ''].join('\n');
  }
  get triangles() {
    return this.f.length;
  }
}
const r = (x: number, d = 3) => String(Math.round(x * 10 ** d) / 10 ** d);
const M = 1000; // mm per UV square

/** A flat cap at height z from a polygon (any shape; holes not needed), facing up or down. */
function cap(o: Obj, pts: V2[], z: number, up: boolean) {
  const v = pts.map(([x, y]) => new THREE.Vector2(x, y));
  const tris = THREE.ShapeUtils.triangulateShape(v, []);
  const n: V3 = [0, 0, up ? 1 : -1];
  const ccw = !THREE.ShapeUtils.isClockWise(v);
  for (const [a, b, c] of tris) {
    const ordered = ccw === up ? [a, b, c] : [a, c, b];
    o.tri(...(ordered.map((i) => [[pts[i][0], pts[i][1], z], [pts[i][0] / M, pts[i][1] / M], n]) as [[V3, V2, V3], [V3, V2, V3], [V3, V2, V3]]));
  }
}

/** Walls of an outline from z0 to z1: flat faces (sharp) or smooth (shared normals round a curve). */
function walls(o: Obj, pts: V2[], z0: number, z1: number, smooth: boolean) {
  const ccw = !THREE.ShapeUtils.isClockWise(pts.map(([x, y]) => new THREE.Vector2(x, y)));
  const P = ccw ? pts : [...pts].reverse();
  const n = P.length;
  const outN = (i: number): V3 => {
    const a = P[(i + n - 1) % n], b = P[(i + 1) % n];
    const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
    return [dy / l, -dx / l, 0];
  };
  let u = 0;
  for (let i = 0; i < n; i++) {
    const a = P[i], b = P[(i + 1) % n];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const fn: V3 = len ? [(b[1] - a[1]) / len, -(b[0] - a[0]) / len, 0] : [1, 0, 0];
    const na = smooth ? outN(i) : fn, nb = smooth ? outN((i + 1) % n) : fn;
    const u0 = u / M, u1 = (u + len) / M;
    o.quad([[a[0], a[1], z0], [u0, z0 / M], na], [[b[0], b[1], z0], [u1, z0 / M], nb], [[b[0], b[1], z1], [u1, z1 / M], nb], [[a[0], a[1], z1], [u0, z1 / M], na]);
    u += len;
  }
}

function circle(d: number, seg: number): V2[] {
  return Array.from({ length: seg }, (_, i) => {
    const t = (i / seg) * Math.PI * 2;
    return [(d / 2) * Math.cos(t), (d / 2) * Math.sin(t)] as V2;
  });
}

/** A profile [[radius, z], …] turned about the Z axis through angle degrees. */
function revolve(o: Obj, prof: V2[], angleDeg: number, seg: number) {
  const full = angleDeg >= 359.999;
  const steps = Math.max(3, Math.round((seg * angleDeg) / 360));
  const A = (angleDeg * Math.PI) / 180;
  // Profile normals (in r, z), smooth along the profile except at sharp turns.
  const m = prof.length;
  const segN = (i: number): V2 => {
    const a = prof[i], b = prof[i + 1];
    const dr = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dr, dz) || 1;
    return [dz / l, -dr / l];
  };
  let along = 0;
  const vs: number[] = [0];
  for (let i = 0; i + 1 < m; i++) vs.push((along += Math.hypot(prof[i + 1][0] - prof[i][0], prof[i + 1][1] - prof[i][1])));
  const rMax = Math.max(...prof.map((p) => p[0]), 1);
  for (let i = 0; i + 1 < m; i++) {
    const n2 = segN(i);
    // Sharp corners keep each segment's own normal (a plinth's edge stays crisp).
    const smoothAt = (k: number) => {
      if (k <= 0 || k >= m - 1) return n2;
      const p = segN(k - 1), q = segN(k);
      if (p[0] * q[0] + p[1] * q[1] < 0.8) return n2;
      const s: V2 = [p[0] + q[0], p[1] + q[1]];
      const l = Math.hypot(s[0], s[1]) || 1;
      return [s[0] / l, s[1] / l] as V2;
    };
    const na = smoothAt(i), nb = smoothAt(i + 1);
    for (let s = 0; s < steps; s++) {
      const t0 = (s / steps) * A, t1 = ((s + 1) / steps) * A;
      const pt = (p: V2, t: number): V3 => [p[0] * Math.cos(t), p[0] * Math.sin(t), p[1]];
      const nn = (q: V2, t: number): V3 => [q[0] * Math.cos(t), q[0] * Math.sin(t), q[1]];
      const u0 = (t0 * rMax) / M, u1 = (t1 * rMax) / M;
      const a = prof[i], b = prof[i + 1];
      o.quad([pt(a, t0), [u0, vs[i] / M], nn(na, t0)], [pt(b, t0), [u0, vs[i + 1] / M], nn(nb, t0)], [pt(b, t1), [u1, vs[i + 1] / M], nn(nb, t1)], [pt(a, t1), [u1, vs[i] / M], nn(na, t1)]);
    }
  }
  if (!full) {
    // Close the two cut faces.
    for (const [t, sign] of [[0, -1], [A, 1]] as const) {
      const pts2: V2[] = prof.map((p) => [p[0], p[1]]);
      if (pts2.length < 3) continue;
      const v = pts2.map(([x, y]) => new THREE.Vector2(x, y));
      const tris = THREE.ShapeUtils.triangulateShape(v, []);
      const nrm: V3 = [-Math.sin(t) * sign, Math.cos(t) * sign, 0];
      const ccw = !THREE.ShapeUtils.isClockWise(v);
      for (const [a, b, c] of tris) {
        const ord = ccw === sign > 0 ? [a, c, b] : [a, b, c];
        o.tri(...(ord.map((k) => [[pts2[k][0] * Math.cos(t), pts2[k][0] * Math.sin(t), pts2[k][1]], [pts2[k][0] / M, pts2[k][1] / M], nrm]) as [[V3, V2, V3], [V3, V2, V3], [V3, V2, V3]]));
      }
    }
  }
}

export interface PartSpec {
  kind: PartKind;
  width?: number;
  depth?: number;
  height?: number;
  diameter?: number;
  points?: V2[];
  profile?: V2[];
  angle?: number;
  segments?: number;
}

/** The part as OBJ text (mm, Z up) and its triangle count. */
export function partObj(spec: PartSpec, name: string): { text: string; triangles: number } {
  const o = new Obj();
  const num = (v: unknown, what: string) => {
    if (typeof v !== 'number' || !(v > 0)) throw new Error(`${spec.kind} needs ${what} (mm, above 0).`);
    return v;
  };
  const seg = Math.max(8, Math.min(256, Math.round(spec.segments ?? 64)));
  switch (spec.kind) {
    case 'box': {
      const w = num(spec.width, 'width (x)'), d = num(spec.depth, 'depth (y)'), h = num(spec.height, 'height (z)');
      const pts: V2[] = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]];
      cap(o, pts, 0, false);
      cap(o, pts, h, true);
      walls(o, pts, 0, h, false);
      break;
    }
    case 'cylinder': {
      const dia = num(spec.diameter, 'diameter'), h = num(spec.height, 'height');
      const pts = circle(dia, seg);
      cap(o, pts, 0, false);
      cap(o, pts, h, true);
      walls(o, pts, 0, h, true);
      break;
    }
    case 'sphere': {
      const dia = num(spec.diameter, 'diameter');
      const rr = dia / 2;
      const rings = Math.max(6, Math.round(seg / 2));
      const prof: V2[] = Array.from({ length: rings + 1 }, (_, i) => {
        const a = -Math.PI / 2 + (i / rings) * Math.PI;
        return [Math.max(0, rr * Math.cos(a)), rr + rr * Math.sin(a)] as V2;
      });
      // Smooth everywhere: normals straight out from the middle.
      const steps = seg;
      for (let i = 0; i < rings; i++) {
        for (let s = 0; s < steps; s++) {
          const t0 = (s / steps) * Math.PI * 2, t1 = ((s + 1) / steps) * Math.PI * 2;
          const P = (k: number, t: number): [V3, V2, V3] => {
            const p = prof[k];
            const pos: V3 = [p[0] * Math.cos(t), p[0] * Math.sin(t), p[1]];
            const nl: V3 = [pos[0] / rr, pos[1] / rr, (pos[2] - rr) / rr];
            return [pos, [(t * rr) / M, (k / rings) * Math.PI * rr / M], nl];
          };
          if (i === 0) o.tri(P(0, t0), P(1, t1), P(1, t0));
          else if (i === rings - 1) o.tri(P(i, t0), P(i, t1), P(i + 1, t0));
          else o.quad(P(i, t0), P(i, t1), P(i + 1, t1), P(i + 1, t0));
        }
      }
      break;
    }
    case 'extrude': {
      const h = num(spec.height, 'height (how far up it is pushed)');
      const pts = spec.points;
      if (!Array.isArray(pts) || pts.length < 3) throw new Error('extrude needs points: the outline in plan [[x, y], …] (mm, 3 or more).');
      cap(o, pts, 0, false);
      cap(o, pts, h, true);
      walls(o, pts, 0, h, false);
      break;
    }
    case 'revolve': {
      const prof = spec.profile;
      if (!Array.isArray(prof) || prof.length < 2) throw new Error('revolve needs profile: [[radius, z], …] from bottom to top (mm; radius 0 closes on the axis).');
      if (prof.some((p) => p[0] < 0)) throw new Error('revolve: a radius below 0.');
      const ang = Math.max(1, Math.min(360, spec.angle ?? 360));
      revolve(o, prof, ang, seg);
      break;
    }
    default:
      throw new Error(`kind must be one of ${PART_KINDS.join(', ')}.`);
  }
  return { text: o.text(name), triangles: o.triangles };
}
