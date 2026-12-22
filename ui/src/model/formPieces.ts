// A form's pieces, the same way for 2D and 3D forms (s72, Guy: "2D forms and
// 3D forms should be able to do almost everything together"). A 2D form's
// pieces are its drawing's pieces; a 3D form's are its separate bodies (each
// solid is one closed mesh; solids welded together are one piece). Bodies are
// numbered by where they sit (x, then y, then z of their middle), so the
// coarse mesh and the smooth render mesh number them alike.

import type { Snapshot } from '../library/db';
import type { Vec2 } from './geometry';
import type { Solid } from './solids';
import { solidGeom } from './solids';

/** Each point's body (0, 1, …; -1 = in no triangle) and how many there are.
 *  `same`: points that are one point (the render mesh's copies: its origin). */
export function bodiesOf(idx: ArrayLike<number>, pos: ArrayLike<number>, same?: ArrayLike<number>): { count: number; of: Int32Array } {
  const n = pos.length / 3;
  const up = new Int32Array(n).map((_, i) => i);
  const root = (a: number): number => {
    while (up[a] !== a) a = up[a] = up[up[a]];
    return a;
  };
  const join = (a: number, b: number) => {
    const ra = root(a), rb = root(b);
    if (ra !== rb) up[rb] = ra;
  };
  for (let t = 0; t < idx.length; t += 3) {
    join(idx[t], idx[t + 1]);
    join(idx[t], idx[t + 2]);
  }
  if (same) {
    const first = new Map<number, number>();
    for (let i = 0; i < n; i++) {
      const o = same[i];
      const f = first.get(o);
      if (f === undefined) first.set(o, i);
      else join(f, i);
    }
  }
  const used = new Uint8Array(n);
  for (let t = 0; t < idx.length; t++) used[idx[t]] = 1;
  // Each body's box, for its middle.
  const box = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    if (!used[i]) continue;
    const r = root(i);
    let b = box.get(r);
    if (!b) box.set(r, (b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]));
    for (let k = 0; k < 3; k++) {
      const v = pos[i * 3 + k];
      if (v < b[k]) b[k] = v;
      if (v > b[k + 3]) b[k + 3] = v;
    }
  }
  const mid = (b: number[], k: number) => Math.round((b[k] + b[k + 3]) / 2);
  const order = [...box.entries()].sort(([, a], [, b]) => mid(a, 0) - mid(b, 0) || mid(a, 1) - mid(b, 1) || mid(a, 2) - mid(b, 2));
  const num = new Map(order.map(([r], k) => [r, k]));
  const of = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) if (used[i]) of[i] = num.get(root(i))!;
  return { count: order.length, of };
}

const counts = new WeakMap<Uint32Array, number>();

/** How many pieces a form has (2D: its drawing's; 3D: its bodies). */
export function formPieceCount(form: Snapshot): number {
  if (!form.solids) return form.pieces.length;
  const had = counts.get(form.mesh.indices);
  if (had !== undefined) return had;
  const n = bodiesOf(form.mesh.indices, form.positions).count;
  counts.set(form.mesh.indices, n);
  return n;
}

/** A 3D form's pieces' boxes in its own space (mm), by piece number. */
export function solidPieceBoxes(form: Snapshot): { min: number[]; max: number[] }[] {
  const { count, of } = bodiesOf(form.mesh.indices, form.positions);
  const out = Array.from({ length: count }, () => ({ min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }));
  const p = form.positions;
  for (let i = 0; i < of.length; i++) {
    const b = out[of[i]];
    if (!b) continue;
    for (let k = 0; k < 3; k++) {
      b.min[k] = Math.min(b.min[k], p[i * 3 + k]);
      b.max[k] = Math.max(b.max[k], p[i * 3 + k]);
    }
  }
  return out;
}

/** Each triangle's piece (-1: none) for a mesh of the form: its saved mesh
 *  or its smooth render mesh (`same`: the render mesh's origin, joining the
 *  copies of one point). 2D: through the UVs, inside which piece's outline.
 *  3D: its body, matched by place to the saved mesh's pieces. */
export function trianglePiecesOf(form: Snapshot, idx: ArrayLike<number>, pos: ArrayLike<number>, uv: ArrayLike<number> | null, same?: ArrayLike<number>): Int16Array {
  const nTri = Math.floor(idx.length / 3);
  const out = new Int16Array(nTri).fill(-1);
  if (form.solids) {
    const { count, of } = bodiesOf(idx, pos, same);
    const boxes = solidPieceBoxes(form);
    const lo = Array.from({ length: count }, () => [Infinity, Infinity, Infinity]);
    const hi = Array.from({ length: count }, () => [-Infinity, -Infinity, -Infinity]);
    for (let i = 0; i < of.length; i++) {
      const b = of[i];
      if (b < 0) continue;
      for (let k = 0; k < 3; k++) {
        lo[b][k] = Math.min(lo[b][k], pos[i * 3 + k]);
        hi[b][k] = Math.max(hi[b][k], pos[i * 3 + k]);
      }
    }
    const pieceOf = lo.map((l, b) => {
      const c = [0, 1, 2].map((k) => (l[k] + hi[b][k]) / 2);
      let best = -1, bestD = Infinity;
      boxes.forEach((bx, p) => {
        let d = 0;
        for (let k = 0; k < 3; k++) d += Math.max(bx.min[k] - c[k], 0, c[k] - bx.max[k]) ** 2 + 1e-6 * (c[k] - (bx.min[k] + bx.max[k]) / 2) ** 2;
        if (d < bestD) (bestD = d), (best = p);
      });
      return best;
    });
    for (let t = 0; t < nTri; t++) {
      const b = of[idx[t * 3]];
      out[t] = b < 0 ? -1 : pieceOf[b];
    }
    return out;
  }
  if (!uv) return out;
  const pts = form.outline.flat();
  let lx = Infinity, ly = Infinity, hx = -Infinity, hy = -Infinity;
  for (const [x, y] of pts) {
    lx = Math.min(lx, x);
    ly = Math.min(ly, y);
    hx = Math.max(hx, x);
    hy = Math.max(hy, y);
  }
  const span = Math.max(hx - lx, hy - ly, 1e-9);
  const outers = form.pieces.map((p) => p.outer);
  const boxes = outers.map((o) => {
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
    for (const [x, y] of o) {
      a = Math.min(a, x);
      b = Math.min(b, y);
      c = Math.max(c, x);
      d = Math.max(d, y);
    }
    return [a, b, c, d];
  });
  const inside = (poly: Vec2[], x: number, y: number) => {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i];
      const [xj, yj] = poly[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  };
  for (let t = 0; t < nTri; t++) {
    let u = 0, v = 0;
    for (let k = 0; k < 3; k++) {
      const vi = idx[t * 3 + k];
      u += uv[vi * 2] / 3;
      v += uv[vi * 2 + 1] / 3;
    }
    const x = lx + u * span;
    const y = ly + v * span;
    let best = -1;
    let bestD = Infinity;
    for (let p = 0; p < outers.length; p++) {
      const [a, b, c, d] = boxes[p];
      const dx = Math.max(a - x, 0, x - c);
      const dy = Math.max(b - y, 0, y - d);
      const dd = dx * dx + dy * dy;
      if (dd === 0 && inside(outers[p], x, y)) {
        best = p;
        break;
      }
      if (dd < bestD) {
        bestD = dd;
        best = p;
      }
    }
    out[t] = best;
  }
  return out;
}

/** The mesh a placed form shows (the smooth one when there is one). */
function shownMesh(form: Snapshot) {
  const r = form.render;
  return r ? { idx: r.indices, pos: r.positions, uv: r.uv, same: r.origin as ArrayLike<number> | undefined } : { idx: form.mesh.indices, pos: form.positions, uv: form.mesh.uv, same: undefined };
}

const shownPieces = new WeakMap<object, Int16Array>();

/** Each piece's points (x, y, z, in the form's own space), as the form shows them. */
export function piecePoints(form: Snapshot, piece: number): Float32Array {
  const m = shownMesh(form);
  let tri = shownPieces.get(m.idx);
  if (!tri) shownPieces.set(m.idx, (tri = trianglePiecesOf(form, m.idx, m.pos, m.uv, m.same)));
  const seen = new Uint8Array(m.pos.length / 3);
  const out: number[] = [];
  for (let t = 0; t < tri.length; t++) {
    if (tri[t] !== piece) continue;
    for (let k = 0; k < 3; k++) {
      const v = m.idx[t * 3 + k];
      if (seen[v]) continue;
      seen[v] = 1;
      out.push(m.pos[v * 3], m.pos[v * 3 + 1], m.pos[v * 3 + 2]);
    }
  }
  return new Float32Array(out);
}

/** Names for a form's pieces: a 3D form's from its solids (matched by place,
 *  each about the drawing's middle), else "Piece 1", "Piece 2", … */
export function pieceNames(form: Snapshot): string[] {
  const n = formPieceCount(form);
  const plain = Array.from({ length: n }, (_, i) => `Piece ${i + 1}`);
  const solids: Solid[] = (form.solids?.solids ?? []).filter((s) => !s.hidden);
  if (!solids.length) return plain;
  const mid = (lo: number[], hi: number[]) => lo.map((l, k) => (l + hi[k]) / 2);
  const boxes = solidPieceBoxes(form).map((b) => mid(b.min, b.max));
  const sMid = solids.map((s) => {
    const vs = solidGeom(s).verts;
    const lo = [0, 1, 2].map((k) => Math.min(...vs.map((v) => v[k])));
    const hi = [0, 1, 2].map((k) => Math.max(...vs.map((v) => v[k])));
    return mid(lo, hi);
  });
  const centre = (list: number[][]) => [0, 1, 2].map((k) => (Math.min(...list.map((c) => c[k])) + Math.max(...list.map((c) => c[k]))) / 2);
  const cb = centre(boxes), cs = centre(sMid);
  const used = new Set<number>();
  return boxes.map((b, i) => {
    let best = -1, bestD = Infinity;
    sMid.forEach((c, j) => {
      if (used.has(j)) return;
      const d = [0, 1, 2].reduce((a, k) => a + (b[k] - cb[k] - (c[k] - cs[k])) ** 2, 0);
      if (d < bestD) (bestD = d), (best = j);
    });
    if (best < 0 || !solids[best].name) return plain[i];
    used.add(best);
    return solids[best].name;
  });
}
