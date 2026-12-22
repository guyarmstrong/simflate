// TIG weld seams of a 3D run (s67, Guy): which mesh points lie on welded
// edges, as chains along each edge, so the weld bead shows on solids as it
// does on 2D pieces. Not welded: smooth edges (a rolled sheet), edges beside
// an open panel (no steel there), and edges the solid's flat pattern bends
// (folded sheet). Rigid edges are still welded.

import type { Solid, V3 } from './solids';

/** Between chains in a seams array. */
export const SEAM_BREAK = 0xffffffff;

interface SpecSolid {
  verts: V3[];
  faces: number[][];
  open?: boolean[];
  soft?: number[][];
}

/** `drawn`: the solids the spec was made from, shown ones in spec order
 *  (their flat patterns' bends). `rest`: the run's first frame, mm. */
export function weldSeams(spec: { solids: SpecSolid[] }, drawn: Solid[], rest: ArrayLike<number>): Uint32Array {
  const n = rest.length / 3;
  const out: number[] = [];
  spec.solids.forEach((s, k) => {
    const key = (a: number, b: number) => (a < b ? `${a}-${b}` : `${b}-${a}`);
    const soft = new Set((s.soft ?? []).map(([a, b]) => key(a, b)));
    const pat = drawn[k]?.patterns?.[0];
    const bends = new Set(pat ? pat.pieces.flatMap((p) => p.bends) : []);
    // Each edge with its faces.
    const faces = new Map<string, number[]>();
    s.faces.forEach((f, fi) => f.forEach((a, i) => {
      const kk = key(a, f[(i + 1) % f.length]);
      faces.set(kk, [...(faces.get(kk) ?? []), fi]);
    }));
    for (const [kk, fs] of faces) {
      if (soft.has(kk) || bends.has(kk) || fs.some((fi) => s.open?.[fi])) continue;
      const [ia, ib] = kk.split('-').map(Number);
      const A = s.verts[ia], B = s.verts[ib];
      const e: V3 = [B[0] - A[0], B[1] - A[1], B[2] - A[2]];
      const l2 = e[0] * e[0] + e[1] * e[1] + e[2] * e[2];
      if (!(l2 > 1e-6)) continue;
      const tol2 = 0.3 * 0.3;
      const on: [number, number][] = [];
      for (let i = 0; i < n; i++) {
        const p = [rest[3 * i] - A[0], rest[3 * i + 1] - A[1], rest[3 * i + 2] - A[2]];
        const t = (p[0] * e[0] + p[1] * e[1] + p[2] * e[2]) / l2;
        if (t < -1e-3 || t > 1 + 1e-3) continue;
        const q = [p[0] - e[0] * t, p[1] - e[1] * t, p[2] - e[2] * t];
        if (q[0] * q[0] + q[1] * q[1] + q[2] * q[2] <= tol2) on.push([t, i]);
      }
      if (on.length < 2) continue;
      on.sort((x, y) => x[0] - y[0]);
      for (const [, i] of on) out.push(i);
      out.push(SEAM_BREAK);
    }
  });
  return new Uint32Array(out);
}
