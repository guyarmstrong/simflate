// Split risk (F12 + F23, Guy session 28): how hard the metal has been
// stretched, against what it's likely to take before it tears. A guide, not
// engineering.
//
// Each triangle of the inflated sheet is compared with the same triangle of
// the flat drawing: its two principal stretches give the equivalent (von
// Mises) strain, the usual measure of how hard metal has been worked, and how
// much thinner it is (steel keeps its volume). Only stretching counts: metal
// pushed together wrinkles, it doesn't tear. Averaged over ~2 mm.
// Checked against Reference's own plastic strain (session 28): the leaf's
// notch reads 98 % here and 98 % there. Area thinning alone read 6 % and
// missed it: seams tear from one-way pull and shear, which barely thin.
// Welds are the weak point (the seam is a notch the sheets peel apart from),
// so near a weld the limit is two-thirds of the open sheet's. The limits are
// rules of thumb for annealed 304; tests on real pieces would make them more
// accurate.
//
// Works from shape alone (flat drawing vs inflated frame), so every solver
// and every saved form gets the same treatment.

import { create } from 'zustand';
import type { SimMesh } from './simStore';

/** Equivalent (true) strain at which open 304 sheet is likely to split. */
export const SPLIT_LIMIT = 0.4;
/** Near a weld the limit is this share of the open sheet's. */
export const WELD_FACTOR = 2 / 3;
/** How far from a weld counts as "on the seam", and the averaging patch, mm. */
const WELD_ZONE_MM = 5;
const PATCH_MM = 2;

export interface SplitIndex {
  n: number;
  spanMm: number;
  indices: Uint32Array;
  /** Flat area of each triangle, mm². */
  area0: Float64Array;
  /** Inverse of each triangle's flat edge matrix [X1 X2] (a, b, c, d row-major). */
  inv: Float64Array;
  /** Per (vertex, sheet): triangles averaged over, CSR (start[v*2+s] .. start[v*2+s+1]). */
  start: Int32Array;
  tris: Int32Array;
  nearWeld: Uint8Array;
  /** Solids: the 3D shape measured from (the run's first frame), else null. */
  rest: Float32Array | null;
}

/** A solid's mesh (2.0): one closed surface, every triangle on the first
 *  sheet (a 2D piece always has two sheets). */
export const isSolidMesh = (mesh: Pick<SimMesh, 'indices' | 'topTriangles'>) => mesh.indices.length > 0 && mesh.topTriangles * 3 >= mesh.indices.length;

export interface SplitSpot {
  vertex: number;
  /** Stretch / its limit: 1 = likely to split. */
  risk: number;
  /** Equivalent strain (0.3 = 30 %). */
  strain: number;
  /** Share of the thickness lost (negative: thicker). */
  thin: number;
  weld: boolean;
}

export interface SplitField {
  /** Per vertex: stretch / limit (1 = likely to split). */
  risk: Float32Array;
  strain: Float32Array;
  thin: Float32Array;
  max: number;
  worst: SplitSpot | null;
}

const cache = new WeakMap<Uint32Array, SplitIndex>();

/** The averaging patches and weld zone for a mesh (kept per mesh). Solids
 *  (2.0) have no flat drawing: give `rest`, the run's first frame (the solid
 *  as drawn), and each triangle is measured against itself there; the
 *  patches and weld zone are then found in 3D. */
export function splitIndex(mesh: SimMesh, spanMm: number, rest: Float32Array | null = null): SplitIndex {
  const n = mesh.vertexCount;
  const solid = rest && rest.length === 3 * n && isSolidMesh(mesh) ? rest : null;
  const hit = cache.get(mesh.indices);
  if (hit && hit.rest === solid && (solid || Math.abs(hit.spanMm - spanMm) < 1e-6 * spanMm)) return hit;
  const idx = mesh.indices;
  const nt = idx.length / 3;
  const fx = new Float64Array(n);
  const fy = new Float64Array(n);
  const fz = new Float64Array(n);
  for (let v = 0; v < n; v++) {
    if (solid) {
      fx[v] = solid[3 * v];
      fy[v] = solid[3 * v + 1];
      fz[v] = solid[3 * v + 2];
    } else {
      fx[v] = mesh.uv[2 * v] * spanMm;
      fy[v] = mesh.uv[2 * v + 1] * spanMm;
    }
  }
  const area0 = new Float64Array(nt);
  const inv = new Float64Array(4 * nt);
  const cx = new Float64Array(nt);
  const cy = new Float64Array(nt);
  const cz = new Float64Array(nt);
  let edgeSum = 0;
  for (let t = 0; t < nt; t++) {
    const a = idx[3 * t], b = idx[3 * t + 1], c = idx[3 * t + 2];
    let x1 = fx[b] - fx[a], y1 = fy[b] - fy[a], x2 = fx[c] - fx[a], y2 = fy[c] - fy[a];
    if (solid) {
      // The triangle in its own plane: first edge along x.
      const ux = x1, uy = y1, uz = fz[b] - fz[a];
      const wx = x2, wy = y2, wz = fz[c] - fz[a];
      const lu = Math.hypot(ux, uy, uz) || 1e-12;
      x1 = lu;
      y1 = 0;
      x2 = (ux * wx + uy * wy + uz * wz) / lu;
      y2 = Math.sqrt(Math.max(wx * wx + wy * wy + wz * wz - x2 * x2, 0));
    }
    const det = x1 * y2 - x2 * y1;
    area0[t] = Math.abs(det) / 2;
    if (Math.abs(det) > 1e-12) inv.set([y2 / det, -x2 / det, -y1 / det, x1 / det], 4 * t);
    cx[t] = (fx[a] + fx[b] + fx[c]) / 3;
    cy[t] = (fy[a] + fy[b] + fy[c]) / 3;
    cz[t] = (fz[a] + fz[b] + fz[c]) / 3;
    edgeSum += Math.hypot(fx[b] - fx[a], fy[b] - fy[a], fz[b] - fz[a]);
  }
  const edge = nt ? edgeSum / nt : 1;
  const radius = Math.max(PATCH_MM, 0.75 * edge);
  const sheetOf = (t: number) => (t < mesh.topTriangles ? 0 : 1);

  // Which sheets each point is on (weld points: both).
  const mask = new Uint8Array(n);
  for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) mask[idx[3 * t + k]] |= 1 << sheetOf(t);

  // Triangle centroids in a grid, per sheet.
  const cell = radius;
  const grid = [new Map<number, number[]>(), new Map<number, number[]>()];
  // (2D: z is 0, so only the k = 0 layer is used, as before.)
  const key = (i: number, j: number, k = 0) => (i * 100003 + j) * 100003 + k;
  for (let t = 0; t < nt; t++) {
    const g = grid[sheetOf(t)];
    const k = key(Math.floor(cx[t] / cell), Math.floor(cy[t] / cell), Math.floor(cz[t] / cell));
    const l = g.get(k);
    if (l) l.push(t);
    else g.set(k, [t]);
  }
  const start = new Int32Array(2 * n + 1);
  const list: number[] = [];
  const r2 = radius * radius;
  for (let v = 0; v < n; v++) {
    for (let s = 0; s < 2; s++) {
      start[2 * v + s] = list.length;
      if (!(mask[v] & (1 << s))) continue;
      const i0 = Math.floor(fx[v] / cell), j0 = Math.floor(fy[v] / cell), k0 = Math.floor(fz[v] / cell);
      for (let i = i0 - 1; i <= i0 + 1; i++)
        for (let j = j0 - 1; j <= j0 + 1; j++)
          for (let k = k0 - 1; k <= k0 + 1; k++) {
            const l = grid[s].get(key(i, j, k));
            if (l) for (const t of l) if ((cx[t] - fx[v]) ** 2 + (cy[t] - fy[v]) ** 2 + (cz[t] - fz[v]) ** 2 <= r2) list.push(t);
          }
    }
  }
  start[2 * n] = list.length;

  // Points within the weld zone of any weld (outline, cut-outs, weld lines).
  const nearWeld = new Uint8Array(n);
  const wgrid = new Map<number, number[]>();
  const wc = WELD_ZONE_MM;
  for (let v = 0; v < n; v++) {
    if (!mesh.weld[v]) continue;
    nearWeld[v] = 1;
    const k = key(Math.floor(fx[v] / wc), Math.floor(fy[v] / wc), Math.floor(fz[v] / wc));
    const l = wgrid.get(k);
    if (l) l.push(v);
    else wgrid.set(k, [v]);
  }
  for (let v = 0; v < n; v++) {
    if (nearWeld[v]) continue;
    const i0 = Math.floor(fx[v] / wc), j0 = Math.floor(fy[v] / wc), k0 = Math.floor(fz[v] / wc);
    search: for (let i = i0 - 1; i <= i0 + 1; i++)
      for (let j = j0 - 1; j <= j0 + 1; j++)
        for (let k = k0 - 1; k <= k0 + 1; k++) {
          const l = wgrid.get(key(i, j, k));
          if (l) for (const w of l) if ((fx[w] - fx[v]) ** 2 + (fy[w] - fy[v]) ** 2 + (fz[w] - fz[v]) ** 2 <= wc * wc) {
            nearWeld[v] = 1;
            break search;
          }
        }
  }

  const out: SplitIndex = { n, spanMm, indices: idx, area0, inv, start, tris: Int32Array.from(list), nearWeld, rest: solid };
  cache.set(mesh.indices, out);
  return out;
}

/** Split risk for one frame (positions, mm). */
export function splitField(ix: SplitIndex, frame: Float32Array): SplitField {
  const { n, indices: idx, area0, inv, start, tris, nearWeld } = ix;
  const nt = area0.length;
  const eqT = new Float64Array(nt);
  const thinT = new Float64Array(nt);
  for (let t = 0; t < nt; t++) {
    if (area0[t] <= 1e-9) continue;
    const a = 3 * idx[3 * t], b = 3 * idx[3 * t + 1], c = 3 * idx[3 * t + 2];
    const ia = inv[4 * t], ib = inv[4 * t + 1], ic = inv[4 * t + 2], id = inv[4 * t + 3];
    // Deformation gradient F (3 x 2) = [x1 x2] · inv([X1 X2]); C = FᵀF.
    let c11 = 0, c12 = 0, c22 = 0;
    for (let k = 0; k < 3; k++) {
      const u = frame[b + k] - frame[a + k], w = frame[c + k] - frame[a + k];
      const f1 = u * ia + w * ic, f2 = u * ib + w * id;
      c11 += f1 * f1;
      c12 += f1 * f2;
      c22 += f2 * f2;
    }
    const tr = c11 + c22, det = c11 * c22 - c12 * c12;
    const disc = Math.sqrt(Math.max((tr * tr) / 4 - det, 0));
    const l1 = Math.sqrt(Math.max(tr / 2 + disc, 1e-12)), l2 = Math.sqrt(Math.max(tr / 2 - disc, 1e-12));
    const e1 = Math.log(l1), e2 = Math.log(l2);
    // Only metal being pulled can tear.
    eqT[t] = e1 > 0 ? (2 / Math.sqrt(3)) * Math.sqrt(e1 * e1 + e1 * e2 + e2 * e2) : 0;
    thinT[t] = 1 - 1 / (l1 * l2);
  }
  const risk = new Float32Array(n);
  const strain = new Float32Array(n);
  const thin = new Float32Array(n);
  let max = 0;
  let worst = -1;
  for (let v = 0; v < n; v++) {
    let eq = 0, th = 0;
    for (let s = 0; s < 2; s++) {
      let wa = 0, we = 0, wt = 0;
      for (let k = start[2 * v + s]; k < start[2 * v + s + 1]; k++) {
        const t = tris[k];
        wa += area0[t];
        we += area0[t] * eqT[t];
        wt += area0[t] * thinT[t];
      }
      if (wa > 0 && we / wa >= eq) {
        eq = we / wa;
        th = wt / wa;
      }
    }
    const r = eq / (nearWeld[v] ? SPLIT_LIMIT * WELD_FACTOR : SPLIT_LIMIT);
    strain[v] = eq;
    thin[v] = th;
    risk[v] = r;
    if (r > max) {
      max = r;
      worst = v;
    }
  }
  return { risk, strain, thin, max, worst: worst < 0 ? null : { vertex: worst, risk: max, strain: strain[worst], thin: thin[worst], weld: !!nearWeld[worst] } };
}

/** Up to three worst places, at least `sepMm` apart (3D), that are at least amber. */
export function worstSpots(field: SplitField, ix: SplitIndex, frame: Float32Array, sepMm: number, min = 0.66): SplitSpot[] {
  const order: number[] = [];
  for (let v = 0; v < field.risk.length; v++) if (field.risk[v] >= min) order.push(v);
  order.sort((a, b) => field.risk[b] - field.risk[a]);
  const spots: SplitSpot[] = [];
  for (const v of order) {
    if (spots.length >= 3) break;
    if (spots.some((s) => Math.hypot(frame[3 * s.vertex] - frame[3 * v], frame[3 * s.vertex + 1] - frame[3 * v + 1], frame[3 * s.vertex + 2] - frame[3 * v + 2]) < sepMm)) continue;
    spots.push({ vertex: v, risk: field.risk[v], strain: field.strain[v], thin: field.thin[v], weld: !!ix.nearWeld[v] });
  }
  return spots;
}

/** "on the seam, stretched 34%, 0.71 mm left" */
export function spotText(s: SplitSpot, thicknessMm?: number): string {
  const left = thicknessMm && s.thin > 0.005 ? `, ${(thicknessMm * (1 - s.thin)).toFixed(2)} mm left` : '';
  return `${s.weld ? 'on the seam' : 'in the sheet'}, stretched ${Math.round(s.strain * 100)}%${left}`;
}

/** Longer side of the flat piece, mm, from a flat frame (x, y). */
export function spanOf(flat: Float32Array): number {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < flat.length; i += 3) {
    x0 = Math.min(x0, flat[i]);
    x1 = Math.max(x1, flat[i]);
    y0 = Math.min(y0, flat[i + 1]);
    y1 = Math.max(y1, flat[i + 1]);
  }
  return Math.max(x1 - x0, y1 - y0, 1);
}

/** Longer side of the drawn outlines, mm (as the viewer works it out). */
export function spanOfOutlines(outlines: [number, number][][]): number | null {
  const pts = outlines.flat();
  if (!pts.length) return null;
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), 1);
}

// ── The alert: the first frame of a run where somewhere goes red ─────────────

export interface SplitAlert {
  /** The first red frame itself (live runs thin out old frames, so look its
   *  place up with `alertIndex`). */
  at: Float32Array;
  spot: SplitSpot;
}

interface SplitState {
  live: SplitAlert | null;
  library: SplitAlert | null;
}

export const useSplit = create<SplitState>(() => ({ live: null, library: null }));

/** Where the alert's frame is now, or -1. */
export const alertIndex = (a: SplitAlert | null, frames: Float32Array[] | undefined) => (a && frames ? frames.indexOf(a.at) : -1);

/** Watches one source's frames as they arrive and records the first red one. */
export function makeWatcher(which: keyof SplitState) {
  let key: unknown = null;
  let seen = new WeakSet<Float32Array>();
  let ix: SplitIndex | null = null;
  let later: ReturnType<typeof setTimeout> | null = null;
  const watch = (mesh: SimMesh | null, frames: Float32Array[], span: number | null, runKey: unknown) => {
    if (later) clearTimeout(later);
    later = null;
    if (runKey !== key) {
      key = runKey;
      seen = new WeakSet();
      ix = null;
      if (useSplit.getState()[which]) useSplit.setState({ [which]: null } as Partial<SplitState>);
    }
    if (!mesh || !frames.length || useSplit.getState()[which]) return;
    ix ??= splitIndex(mesh, span ?? spanOf(frames[0]), frames[0]);
    // A slice at a time, so a fast live run never stutters.
    const t0 = performance.now();
    for (const f of frames) {
      if (seen.has(f)) continue;
      if (performance.now() - t0 > 12) {
        later = setTimeout(() => watch(mesh, frames, span, runKey), 30);
        return;
      }
      seen.add(f);
      if (f.length !== mesh.vertexCount * 3) continue;
      const field = splitField(ix, f);
      if (field.max >= 1 && field.worst) {
        useSplit.setState({ [which]: { at: f, spot: field.worst } } as Partial<SplitState>);
        return;
      }
    }
  };
  return watch;
}
