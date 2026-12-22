// Distance (mm, measured in the flat cut pattern) from each point to the TIG
// weld — the outline and the holes, where the two sheets' edges are welded —
// and how far along that weld the nearest point is (mm), for the bead's
// ripples. Internal laser weld lines are not included: they leave no heat
// tint.
//
// Mesh UVs are the flat pattern scaled to 0–1 across its longer side from
// its lower-left corner (`flat_uvs` in blown-core), and the flat pattern's
// box is the outline's box, so a point's flat position is lo + uv · span.

import type { Vec2 } from '../model/geometry';

/** Spacing of the TIG pulses (ripples) along the bead, mm. The same
 *  everywhere; each loop's length is stretched by a hair so it holds a whole
 *  number of pulses (no half pulse where the loop closes). */
export const TIG_PITCH = 1.6;
/** TIG_PITCH as a GLSL float literal, for the shaders. */
export const TIG_PITCH_GLSL = TIG_PITCH.toFixed(3);
/** Distances stop growing here (the shader only looks within ~20 mm). They must
 *  run smoothly up to it: a jump across a tiny triangle makes the edge pixels
 *  read a distance beside the weld, which drew dotted hairlines across the sheet. */
const REACH = 40;

export interface TigFields {
  /** Distance to the weld, mm. */
  dist: Float32Array;
  /** Position along the weld, mm. */
  along: Float32Array;
  /** Solids (s67): seam joints, 16 floats per point (see seamJoints): the
   *  offset (mm) from the nearest joint (xyz) and its radius (w; 1e4: none
   *  near), then up to 3 seams running out of it, each a unit direction
   *  (xyz; zero: none) and the position along the weld at the joint packed
   *  as w = ±(s + 1), + where s grows away from the joint. All linear in
   *  position, so they blend exactly across a triangle and the shader finds
   *  the true distance to the seams per pixel: weld corners and free ends
   *  are drawn round, not the shape of the triangles. */
  joints?: Float32Array;
  /** Original method ("Shading", kept as it was): per point, the offset
   *  (mm) from the nearest free seam end (xyz) and, as w, minus how far past
   *  that end it lies (w < 0: past it). */
  ends?: Float32Array;
  /** Solids: per point, the nearest seam segment's two seam points (indices
   *  into the seam positions; -1: none) and how far along it, for tigBisect. */
  seg?: Int32Array;
  segT?: Float32Array;
  /** Solids: per point, its distance to the weld less its distance to the
   *  joint's straight seams (the seams curve away from them near a corner);
   *  added back per pixel so the bead stays on the real weld. */
  corr?: Float32Array;
  seamCount?: number;
  /** Wrapped: the smoothed seam points and their directions (wrappedBisect),
   *  the seam chains, and per seam point (by position) the crown direction
   *  and the finished surface's depth below the curve (wrappedBead). */
  sm?: Float32Array;
  tan?: Float32Array;
  seamsW?: Uint32Array;
  bead?: Map<string, number[]>;
  /** Wrapped (s69): per seam point, the crown direction (xyz) and the half
   *  angle between its panels (w), from wrappedBisect; zero where unknown. */
  crownPt?: Float32Array;
}

// ── Solids (s67): the weld is a set of 3D seams, not a flat outline ────────
// A solid's fields are worked out in 3D (setSolidTig) and kept against its
// geometry's uv array, so every caller of tigDistances (the view, forms,
// baked exports, KeyShot parts) gets them as it gets a 2D piece's.
const solidTig = new WeakMap<Float32Array, TigFields>();
export function setSolidTig(uv: Float32Array, f: TigFields) {
  solidTig.set(uv, f);
}
export const hasSolidTig = (uv: Float32Array) => solidTig.has(uv);
/** The same for weld method Wrapped (fields from the fitted seam curves),
 *  so baked exports of a Wrapped form follow the curve as the view does. */
const solidTigW = new WeakMap<Float32Array, TigFields>();
/** s70: the points the Wrapped fields were measured at (the curves' space). */
const solidTigWPos = new WeakMap<Float32Array, ArrayLike<number>>();
export function setSolidTigWrapped(uv: Float32Array, f: TigFields, pos?: ArrayLike<number>) {
  solidTigW.set(uv, f);
  if (pos) solidTigWPos.set(uv, pos);
}
export const hasSolidTigWrapped = (uv: Float32Array) => solidTigW.has(uv);

/** s70: a Wrapped form's seam curves as a block of their own (base 0, as
 *  TIG_CURVE_GLSL reads them), crowns included, and the points they were
 *  measured at, so baked exports draw the weld per texel as the view does
 *  per pixel. nrm: the points' normals, for the crowns if the view has not
 *  worked them out yet. Null: not a Wrapped solid. */
export function wrappedCurvesOf(uv: Float32Array, nrm: (pos: ArrayLike<number>) => ArrayLike<number>): { block: Float32Array; pos: ArrayLike<number> } | null {
  const f = solidTigW.get(uv);
  const pos = solidTigWPos.get(uv);
  if (!f || !pos || !f.sm || !f.seamsW) return null;
  if (!f.crownPt) wrappedBisect(f, pos, nrm(pos), new Float32Array(4 * (pos.length / 3)));
  const block = curveBlock(f.sm, f.seamsW, f.crownPt);
  return block ? { block, pos } : null;
}

/** Distance (mm) from each point of `pos` to the seams and position along
 *  them. Seam chains are point indices into `seamPos` (SEAM_BREAK between). */
export function solidTigFields(pos: ArrayLike<number>, seamPos: ArrayLike<number>, seams: Uint32Array, maxRad = 12): TigFields {
  const n = pos.length / 3;
  const dist = new Float32Array(n).fill(REACH);
  const along = new Float32Array(n);
  const P = (i: number): [number, number, number] => [seamPos[3 * i], seamPos[3 * i + 1], seamPos[3 * i + 2]];
  // Segments: a, b, start along, stretch (whole pulses per chain, as 2D).
  const segs: [number[], number[], number, number, number, number][] = [];
  let chain: number[] = [];
  const flush = () => {
    if (chain.length > 1) {
      const ids = chain;
      const pts = chain.map(P);
      let total = 0;
      for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]);
      const fit = total > 0 ? (Math.max(1, Math.round(total / TIG_PITCH)) * TIG_PITCH) / total : 1;
      let s0 = 0;
      for (let i = 1; i < pts.length; i++) {
        segs.push([pts[i - 1], pts[i], s0, fit, ids[i - 1], ids[i]]);
        s0 += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]) * fit;
      }
    }
    chain = [];
  };
  for (const i of seams) {
    if (i === 0xffffffff) flush();
    else chain.push(i);
  }
  flush();
  if (!segs.length) return { dist, along };
  const seg = new Int32Array(2 * n).fill(-1);
  const segT = new Float32Array(n);
  const cell = REACH;
  const grid = new Map<string, number[]>();
  segs.forEach(([a, b], k) => {
    const lo = [0, 1, 2].map((c) => Math.floor(Math.min(a[c], b[c]) / cell));
    const hi = [0, 1, 2].map((c) => Math.floor(Math.max(a[c], b[c]) / cell));
    for (let x = lo[0]; x <= hi[0]; x++)
      for (let y = lo[1]; y <= hi[1]; y++)
        for (let z = lo[2]; z <= hi[2]; z++) {
          const key = `${x},${y},${z}`;
          let list = grid.get(key);
          if (!list) grid.set(key, (list = []));
          list.push(k);
        }
  });
  for (let i = 0; i < n; i++) {
    const p = [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]];
    const g = p.map((v) => Math.floor(v / cell));
    let best = REACH * REACH;
    let bestS = 0;
    let bestK = -1, bestT = 0;
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++) {
          const list = grid.get(`${g[0] + dx},${g[1] + dy},${g[2] + dz}`);
          if (!list) continue;
          for (const k of list) {
            const [a, b, s0, fit] = segs[k];
            const e = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
            const l2 = e[0] * e[0] + e[1] * e[1] + e[2] * e[2];
            const t = l2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * e[0] + (p[1] - a[1]) * e[1] + (p[2] - a[2]) * e[2]) / l2)) : 0;
            const q = [a[0] + e[0] * t - p[0], a[1] + e[1] * t - p[1], a[2] + e[2] * t - p[2]];
            const d2 = q[0] * q[0] + q[1] * q[1] + q[2] * q[2];
            if (d2 < best) {
              best = d2;
              bestS = s0 + t * Math.sqrt(l2) * fit;
              bestK = k;
              bestT = t;
            }
          }
        }
    dist[i] = Math.sqrt(best);
    along[i] = bestS;
    if (bestK >= 0) {
      seg[2 * i] = segs[bestK][4];
      seg[2 * i + 1] = segs[bestK][5];
      segT[i] = bestT;
    }
  }
  const corr = new Float32Array(n);
  const joints = seamJoints(pos, seamPos, seams, dist, corr, maxRad);
  return { dist, along, joints, ends: seamEnds(pos, seamPos, seams), seg, segT, corr, seamCount: seamPos.length / 3 };
}

/** Original method (kept as it was): see TigFields.ends. Free ends: a chain's first or last point that no other
 *  chain reaches (a weld running out into a bend or an open side), with the
 *  direction it runs out in. Points with no end near read w = 1e4. */
function seamEnds(pos: ArrayLike<number>, seamPos: ArrayLike<number>, seams: Uint32Array): Float32Array | undefined {
  const P = (i: number) => [seamPos[3 * i], seamPos[3 * i + 1], seamPos[3 * i + 2]];
  const chains: number[][] = [[]];
  for (const i of seams) {
    if (i === 0xffffffff) chains.push([]);
    else chains[chains.length - 1].push(i);
  }
  const live = chains.filter((c) => c.length > 1);
  const key = (p: number[]) => p.map((v) => Math.round(v * 10)).join(',');
  const count = new Map<string, number>();
  for (const c of live) {
    const seen = new Set(c.map((i) => key(P(i))));
    for (const k of seen) count.set(k, (count.get(k) ?? 0) + 1);
  }
  const ends: { e: number[]; dir: number[] }[] = [];
  for (const c of live) {
    const first = P(c[0]), last = P(c[c.length - 1]);
    if (key(first) === key(last)) continue; // a closed loop
    for (const [a, b] of [[first, P(c[1])], [last, P(c[c.length - 2])]]) {
      if ((count.get(key(a)) ?? 0) > 1) continue; // another seam goes on from here
      const d = [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
      const l = Math.hypot(d[0], d[1], d[2]) || 1;
      ends.push({ e: a, dir: d.map((v) => v / l) });
    }
  }
  if (!ends.length) return undefined;
  const n = pos.length / 3;
  const out = new Float32Array(4 * n);
  for (let i = 0; i < n; i++) {
    const p = [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]];
    let best = REACH * REACH;
    let pick = -1;
    ends.forEach((en, k) => {
      const d2 = (p[0] - en.e[0]) ** 2 + (p[1] - en.e[1]) ** 2 + (p[2] - en.e[2]) ** 2;
      if (d2 < best) {
        best = d2;
        pick = k;
      }
    });
    if (pick < 0) {
      out[4 * i + 3] = 1e4;
      continue;
    }
    const en = ends[pick];
    const v = [p[0] - en.e[0], p[1] - en.e[1], p[2] - en.e[2]];
    out.set([v[0], v[1], v[2], -(v[0] * en.dir[0] + v[1] * en.dir[1] + v[2] * en.dir[2])], 4 * i);
  }
  return out;
}

/** The ends attribute for a geometry (all "no end near" when there are none). */
export function tigEndsAttr(f: TigFields, n: number): Float32Array {
  if (f.ends && f.ends.length === 4 * n) return f.ends;
  const out = new Float32Array(4 * n);
  for (let i = 0; i < n; i++) out[4 * i + 3] = 1e4;
  return out;
}

/** See TigFields.joints. Joints: a chain's ends (free, or where seams
 *  meet) and its sharp turns (over 20°); a point where two seams just carry
 *  straight on is not one. Each is drawn exactly within its radius (12 mm,
 *  less where joints are close together). */
function seamJoints(pos: ArrayLike<number>, seamPos: ArrayLike<number>, seams: Uint32Array, dist: Float32Array, corr: Float32Array, maxRad = 12): Float32Array {
  const P = (i: number) => [seamPos[3 * i], seamPos[3 * i + 1], seamPos[3 * i + 2]];
  const chains: number[][] = [[]];
  for (const i of seams) {
    if (i === 0xffffffff) chains.push([]);
    else chains[chains.length - 1].push(i);
  }
  const key = (p: number[]) => p.map((v) => Math.round(v * 10)).join(',');
  const unit = (a: number[], b: number[]) => {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const l = Math.hypot(d[0], d[1], d[2]);
    return l > 1e-9 ? d.map((v) => v / l) : null;
  };
  const joints = new Map<string, { p: number[]; rays: number[][] }>();
  const through = new Map<string, [number[] | null, number][]>();
  const add = (p: number[], dir: number[] | null, w: number) => {
    if (!dir) return;
    const k = key(p);
    let j = joints.get(k);
    if (!j) joints.set(k, (j = { p, rays: [] }));
    if (j.rays.some((r) => r[0] * dir[0] + r[1] * dir[1] + r[2] * dir[2] > 0.98)) return;
    j.rays.push([dir[0], dir[1], dir[2], w]);
  };
  for (const c of chains) {
    if (c.length < 2) continue;
    const pts = c.map(P);
    const closed = key(pts[0]) === key(pts[pts.length - 1]);
    const m = closed ? pts.length - 1 : pts.length;
    if (m < 2) continue;
    // Along the weld at each point, stretched as solidTigFields does.
    const s = [0];
    for (let i = 1; i < pts.length; i++) s.push(s[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]));
    const total = s[s.length - 1];
    const fit = total > 0 ? (Math.max(1, Math.round(total / TIG_PITCH)) * TIG_PITCH) / total : 1;
    for (let i = 0; i < s.length; i++) s[i] *= fit;
    // The seam's way out of a joint: towards its point CHORD mm on (the first
    // short segment can point well off the seam's line, drawing the bead
    // beside the weld), stopping at the next joint-like turn or end.
    const CHORD = 14;
    const away = (i: number, step: number) => {
      let j = i, run = 0;
      for (let n = 0; n < m && run < CHORD; n++) {
        const k = j + step;
        if (!closed && (k < 0 || k >= m)) break;
        const kk = (k + m) % m;
        run += Math.hypot(pts[kk][0] - pts[j][0], pts[kk][1] - pts[j][1], pts[kk][2] - pts[j][2]);
        j = kk;
      }
      return j === i ? null : unit(pts[i], pts[j]);
    };
    for (let i = 0; i < m; i++) {
      const hasPrev = closed || i > 0, hasNext = closed || i < m - 1;
      const prev = hasPrev ? pts[(i - 1 + m) % m] : null;
      const next = hasNext ? pts[(i + 1) % m] : null;
      const toPrev = prev && unit(pts[i], prev), toNext = next && unit(pts[i], next);
      const outPrev = hasPrev ? away(i, -1) : null, outNext = hasNext ? away(i, 1) : null;
      const sHere = s[i], sBack = closed && i === 0 ? total * fit : sHere;
      if (toPrev && toNext) {
        const turn = -(toPrev[0] * toNext[0] + toPrev[1] * toNext[1] + toPrev[2] * toNext[2]);
        if (turn > Math.cos((20 * Math.PI) / 180)) {
          // Straight on: not a joint itself, but if another chain ends here
          // its seam runs on through (else that end reads as a free end).
          const k = key(pts[i]);
          const list = through.get(k) ?? [];
          list.push([outPrev, -(sBack + 1)], [outNext, sHere + 1]);
          through.set(k, list);
          continue;
        }
      }
      add(pts[i], outPrev, -(sBack + 1));
      add(pts[i], outNext, sHere + 1);
    }
  }
  for (const [k, list] of through) {
    const j = joints.get(k);
    if (j) for (const [dir, w] of list) add(j.p, dir, w);
  }
  // Open chains meeting end to end in a straight line are not joints.
  const list = [...joints.values()].filter((j) => {
    if (j.rays.length !== 2) return true;
    const [a, b] = j.rays;
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2] > -Math.cos((20 * Math.PI) / 180);
  });
  if (!list.length) {
    const none = new Float32Array(16 * (pos.length / 3));
    for (let i = 3; i < none.length; i += 16) none[i] = -1e4;
    return none;
  }
  const rad = list.map((j, k) => {
    let near = Infinity;
    list.forEach((o, l) => {
      if (l !== k) near = Math.min(near, Math.hypot(o.p[0] - j.p[0], o.p[1] - j.p[1], o.p[2] - j.p[2]));
    });
    return Math.max(1, Math.min(maxRad, 0.45 * near));
  });
  const n = pos.length / 3;
  const out = new Float32Array(16 * n);
  for (let i = 0; i < n; i++) {
    const p = [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]];
    let best = Infinity;
    let pick = -1;
    list.forEach((j, k) => {
      const d = Math.hypot(p[0] - j.p[0], p[1] - j.p[1], p[2] - j.p[2]);
      // Only near its joint: a point between two joints given either's
      // offsets blends garbage across its triangles (hook lines).
      if (d < rad[k] * 1.3 + 3 && d < best) {
        best = d;
        pick = k;
      }
    });
    if (pick < 0) {
      out[16 * i + 3] = -1e4;
      continue;
    }
    const j = list[pick];
    out.set([p[0] - j.p[0], p[1] - j.p[1], p[2] - j.p[2], rad[pick]], 16 * i);
    j.rays.slice(0, 3).forEach((r, k) => out.set(r, 16 * i + 4 + 4 * k));
    let rd = Infinity;
    const q = [p[0] - j.p[0], p[1] - j.p[1], p[2] - j.p[2]];
    for (const r of j.rays.slice(0, 3)) {
      const t = Math.max(0, q[0] * r[0] + q[1] * r[1] + q[2] * r[2]);
      rd = Math.min(rd, Math.hypot(q[0] - t * r[0], q[1] - t * r[1], q[2] - t * r[2]));
    }
    if (rd < Infinity) corr[i] = dist[i] - rd;
  }
  return out;
}

/** Solids: the direction halfway between the panels at the nearest point of
 *  the weld, per point. Taken from the solver mesh as it is now (`seamPos`,
 *  its triangles `tris`, wound the same way all round so its normals all
 *  face out): each seam point's angle-weighted normal over every panel it
 *  joins, so where a bead's two halves meet they turn to the same normal (no
 *  crease down the bead) and at a corner the three meet in one knuckle. */
export function tigBisect(f: TigFields, seamPos: ArrayLike<number>, tris: ArrayLike<number>, out: Float32Array) {
  // out: 4 per point, w (the joint correction) kept.
  for (let i = 0; i < out.length; i += 4) out[i] = out[i + 1] = out[i + 2] = 0;
  const { seg, segT, seamCount } = f;
  if (!seg || !segT || !seamCount || seamPos.length !== 3 * seamCount) return;
  const acc = new Float32Array(3 * seamCount);
  const P = (i: number) => [seamPos[3 * i], seamPos[3 * i + 1], seamPos[3 * i + 2]];
  for (let t = 0; t + 2 < tris.length; t += 3) {
    const ids = [tris[t], tris[t + 1], tris[t + 2]];
    const p = ids.map(P);
    const e1 = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]];
    const e2 = [p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]];
    const nx = e1[1] * e2[2] - e1[2] * e2[1], ny = e1[2] * e2[0] - e1[0] * e2[2], nz = e1[0] * e2[1] - e1[1] * e2[0];
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-12) continue;
    for (let c = 0; c < 3; c++) {
      const o = p[c], u = p[(c + 1) % 3], v = p[(c + 2) % 3];
      const a = [u[0] - o[0], u[1] - o[1], u[2] - o[2]], b = [v[0] - o[0], v[1] - o[1], v[2] - o[2]];
      const la = Math.hypot(a[0], a[1], a[2]), lb = Math.hypot(b[0], b[1], b[2]);
      if (la < 1e-12 || lb < 1e-12) continue;
      const ang = Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (la * lb))));
      const j = ids[c];
      acc[3 * j] += (nx / l) * ang;
      acc[3 * j + 1] += (ny / l) * ang;
      acc[3 * j + 2] += (nz / l) * ang;
    }
  }
  // Panels kept as separate points along a weld: add up the points that sit
  // together (only the seam points matter).
  const seamIds = new Set<number>();
  for (let i = 0; i < seg.length; i++) if (seg[i] >= 0) seamIds.add(seg[i]);
  const key = (j: number) => `${Math.round(seamPos[3 * j] * 100)},${Math.round(seamPos[3 * j + 1] * 100)},${Math.round(seamPos[3 * j + 2] * 100)}`;
  const sum = new Map<string, number[]>();
  for (const j of seamIds) {
    const k = key(j);
    const v = sum.get(k) ?? [0, 0, 0];
    v[0] += acc[3 * j]; v[1] += acc[3 * j + 1]; v[2] += acc[3 * j + 2];
    sum.set(k, v);
  }
  const bis = new Float32Array(3 * seamCount);
  for (const j of seamIds) {
    const v = sum.get(key(j))!;
    const l = Math.hypot(v[0], v[1], v[2]);
    if (l > 1e-9) bis.set([v[0] / l, v[1] / l, v[2] / l], 3 * j);
  }
  const n = f.dist.length;
  for (let i = 0; i < n; i++) {
    const a = seg[2 * i], b = seg[2 * i + 1];
    if (a < 0) continue;
    const t = segT[i];
    const x = bis[3 * a] * (1 - t) + bis[3 * b] * t, y = bis[3 * a + 1] * (1 - t) + bis[3 * b + 1] * t, z = bis[3 * a + 2] * (1 - t) + bis[3 * b + 2] * t;
    const l = Math.hypot(x, y, z);
    if (l > 1e-9) out.set([x / l, y / l, z / l], 4 * i);
  }
}

// ── Wrapped (s67, 4th weld method) ─────────────────────────────────────────
// After the run, a clean curve is fitted through where each seam ended up
// (the seam points smoothed along the seam, corners, ends and meeting points
// held), and the weld is drawn from that curve per pixel: every point near
// it carries the offset to its nearest curve point and the curve's direction
// there, so the bead follows the curve, not the triangles.

/** Seam points smoothed along each seam (same layout as seamPos). */
export function smoothSeams(seamPos: ArrayLike<number>, seams: Uint32Array): Float32Array {
  const out = Float32Array.from(seamPos);
  const key = (i: number) => `${Math.round(seamPos[3 * i] * 10)},${Math.round(seamPos[3 * i + 1] * 10)},${Math.round(seamPos[3 * i + 2] * 10)}`;
  const id = new Map<string, number>();
  const nodeOf: number[] = [];
  const pts: number[][] = [];
  const members: number[][] = [];
  const nodeFor = (i: number) => {
    const k = key(i);
    let v = id.get(k);
    if (v === undefined) {
      id.set(k, (v = pts.length));
      pts.push([seamPos[3 * i], seamPos[3 * i + 1], seamPos[3 * i + 2]]);
      members.push([]);
    }
    members[v].push(i);
    nodeOf[i] = v;
    return v;
  };
  const nb: Set<number>[] = [];
  let prev = -1;
  for (const i of seams) {
    if (i === 0xffffffff) {
      prev = -1;
      continue;
    }
    const v = nodeFor(i);
    while (nb.length < pts.length) nb.push(new Set());
    if (prev >= 0 && prev !== v) {
      nb[v].add(prev);
      nb[prev].add(v);
    }
    prev = v;
  }
  const m = pts.length;
  const adj = nb.map((s) => [...s]);
  const dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  // Direction out of node v towards neighbour w, over a 15 mm chord (a single
  // short segment wobbles too much to judge a turn by).
  const away = (v: number, w: number) => {
    let a = v, b = w, run = dist(pts[v], pts[w]);
    while (run < 15 && adj[b].length === 2) {
      const c = adj[b][0] === a ? adj[b][1] : adj[b][0];
      run += dist(pts[b], pts[c]);
      a = b;
      b = c;
    }
    const d = [pts[b][0] - pts[v][0], pts[b][1] - pts[v][1], pts[b][2] - pts[v][2]];
    const l = Math.hypot(d[0], d[1], d[2]) || 1;
    return d.map((x) => x / l);
  };
  const free = adj.map((a, v) => {
    if (a.length !== 2) return false;
    const u = away(v, a[0]), w = away(v, a[1]);
    // s68: only real corners held (over 45 deg across 15 mm): the seam's own
    // zigzags near corners were held as corners and kept their kinks.
    return -(u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) > Math.cos((45 * Math.PI) / 180);
  });
  // s68 (Guy: lay the weld from the end result, nothing in the run throwing
  // it off): each run between held points (corners, ends, meeting points) is
  // smoothed by arc length with a Gaussian (sigma SIGMA mm), applied twice
  // ("twicing": smooth, then add back the smoothed remainder) so real curves
  // keep their size while wobbles up to ~40 mm long go. Past a held end the
  // run is mirrored through it, so a straight seam stays straight to the end.
  const SIGMA = 12;
  const p = pts.map((q) => q.slice());
  const seen = new Uint8Array(m);
  const runs: { nodes: number[]; closed: boolean }[] = [];
  for (let v = 0; v < m; v++) {
    if (free[v]) continue;
    for (const w of adj[v]) {
      if (!free[w] || seen[w]) continue;
      const nodes = [v];
      let a = v, b = w;
      while (free[b] && !seen[b]) {
        seen[b] = 1;
        nodes.push(b);
        const c = adj[b][0] === a ? adj[b][1] : adj[b][0];
        a = b;
        b = c;
      }
      nodes.push(b);
      runs.push({ nodes, closed: false });
    }
  }
  for (let v = 0; v < m; v++) {
    if (!free[v] || seen[v]) continue;
    // A loop with no held point (a ring seam).
    const nodes = [v];
    seen[v] = 1;
    let a = v, b = adj[v][0];
    while (b !== v && free[b] && !seen[b]) {
      seen[b] = 1;
      nodes.push(b);
      const c = adj[b][0] === a ? adj[b][1] : adj[b][0];
      a = b;
      b = c;
    }
    runs.push({ nodes, closed: true });
  }
  const gauss = (xs: number[][], s: number[], closed: boolean, total: number): number[][] => {
    const N = xs.length;
    const res: number[][] = [];
    const reach = 3 * SIGMA;
    for (let i = 0; i < N; i++) {
      if (!closed && (i === 0 || i === N - 1)) {
        res.push(xs[i].slice());
        continue;
      }
      const acc = [0, 0, 0];
      let wsum = 0;
      const addPt = (x: number[], ds: number) => {
        if (Math.abs(ds) > reach) return;
        const w = Math.exp((-ds * ds) / (2 * SIGMA * SIGMA));
        acc[0] += w * x[0]; acc[1] += w * x[1]; acc[2] += w * x[2];
        wsum += w;
      };
      for (let j = 0; j < N; j++) {
        let ds = s[j] - s[i];
        if (closed) ds -= total * Math.round(ds / total);
        addPt(xs[j], ds);
        if (!closed) {
          // Mirrored through each held end (odd reflection).
          const e0 = xs[0], e1 = xs[N - 1];
          addPt([2 * e0[0] - xs[j][0], 2 * e0[1] - xs[j][1], 2 * e0[2] - xs[j][2]], -s[j] - s[i]);
          addPt([2 * e1[0] - xs[j][0], 2 * e1[1] - xs[j][1], 2 * e1[2] - xs[j][2]], 2 * s[N - 1] - s[j] - s[i]);
        }
      }
      res.push(wsum > 0 ? acc.map((x) => x / wsum) : xs[i].slice());
    }
    return res;
  };
  for (const { nodes, closed } of runs) {
    if (nodes.length < 3) continue;
    const xs = nodes.map((v) => pts[v]);
    const s = [0];
    for (let i = 1; i < xs.length; i++) s.push(s[i - 1] + dist(xs[i - 1], xs[i]));
    const total = closed ? s[s.length - 1] + dist(xs[xs.length - 1], xs[0]) : s[s.length - 1];
    const g1 = gauss(xs, s, closed, total);
    // The remainder is 0 at the held ends, so mirroring it as a point works.
    const rem = xs.map((x, i) => [x[0] - g1[i][0], x[1] - g1[i][1], x[2] - g1[i][2]]);
    const g2 = gauss(rem, s, closed, total);
    nodes.forEach((v, i) => {
      if (!free[v]) return;
      p[v] = [g1[i][0] + g2[i][0], g1[i][1] + g2[i][1], g1[i][2] + g2[i][2]];
    });
  }
  for (let v = 0; v < m; v++) for (const i of members[v]) out.set(p[v], 3 * i);
  void nodeOf;
  return out;
}

/** Wrapped fields: distance and along from the smoothed seams, the corners
 *  as seamJoints draws them, and everywhere else near a seam a "joint" on
 *  the curve itself (w = 500: radius 40; a triangle mixing these with a
 *  corner's reads 12 < w < 499 and falls back to the plain distance) with the curve's direction both ways. */
export function wrappedTigFields(pos: ArrayLike<number>, seamPos: ArrayLike<number>, seams: Uint32Array, index?: ArrayLike<number>): TigFields {
  const sm = smoothSeams(seamPos, seams);
  // Corners drawn exactly within 6 mm (Seams: 12): the curve takes over
  // sooner, so fewer triangles mix the two (s68).
  const f = solidTigFields(pos, sm, seams, 6);
  const { dist, seg, segT, joints, corr } = f;
  if (!seg || !segT || !joints || !corr) return f;
  const S = sm.length / 3;
  // Per seam point: direction along its chain (central difference) and
  // whether it is a chain end that no other chain carries on from.
  const tan = new Float32Array(3 * S);
  const ends = new Uint8Array(S);
  const key = (i: number) => `${Math.round(sm[3 * i] * 10)},${Math.round(sm[3 * i + 1] * 10)},${Math.round(sm[3 * i + 2] * 10)}`;
  const count = new Map<string, number>();
  const chains: number[][] = [[]];
  for (const i of seams) {
    if (i === 0xffffffff) chains.push([]);
    else chains[chains.length - 1].push(i);
  }
  for (const c of chains) {
    if (c.length < 2) continue;
    for (const k of new Set(c.map(key))) count.set(k, (count.get(k) ?? 0) + 1);
  }
  for (const c of chains) {
    if (c.length < 2) continue;
    const closed = key(c[0]) === key(c[c.length - 1]);
    for (let j = 0; j < c.length; j++) {
      const a = c[j > 0 ? j - 1 : closed ? c.length - 2 : 0];
      const b = c[j < c.length - 1 ? j + 1 : closed ? 1 : c.length - 1];
      const d = [sm[3 * b] - sm[3 * a], sm[3 * b + 1] - sm[3 * a + 1], sm[3 * b + 2] - sm[3 * a + 2]];
      const l = Math.hypot(d[0], d[1], d[2]);
      if (l > 1e-9) tan.set([d[0] / l, d[1] / l, d[2] / l], 3 * c[j]);
    }
    if (!closed) for (const e of [c[0], c[c.length - 1]]) if ((count.get(key(e)) ?? 0) < 2) ends[e] = 1;
  }
  const n = dist.length;
  for (let i = 0; i < n; i++) {
    if (joints[16 * i + 3] > 0) continue; // a corner or end: drawn as before
    const a = seg[2 * i], b = seg[2 * i + 1];
    // Only close to the seam (bead and tint): further out, points between two
    // seams would blend two curves' offsets across a triangle.
    if (a < 0 || dist[i] >= 12) continue;
    const t = segT[i];
    const q = [0, 1, 2].map((k) => sm[3 * a + k] * (1 - t) + sm[3 * b + k] * t);
    let d = [0, 1, 2].map((k) => tan[3 * a + k] * (1 - t) + tan[3 * b + k] * t);
    let l = Math.hypot(d[0], d[1], d[2]);
    if (l < 1e-6) {
      d = [sm[3 * b] - sm[3 * a], sm[3 * b + 1] - sm[3 * a + 1], sm[3 * b + 2] - sm[3 * a + 2]];
      l = Math.hypot(d[0], d[1], d[2]);
      if (l < 1e-9) continue;
    }
    d = d.map((x) => x / l);
    // Point the way along grows (a to b), so ray "towards b" is d.
    const ab = [sm[3 * b] - sm[3 * a], sm[3 * b + 1] - sm[3 * a + 1], sm[3 * b + 2] - sm[3 * a + 2]];
    if (ab[0] * d[0] + ab[1] * d[1] + ab[2] * d[2] < 0) d = d.map((x) => -x);
    // Neighbouring points must fill the ray slots the same way round (two
    // chains can run a seam in opposite directions; flipped slots cancel
    // across a triangle): slot 1 always the ray facing a fixed direction.
    const flip = d[0] * 0.83 + d[1] * 0.47 + d[2] * 0.31 < 0;
    const s = f.along[i];
    const o = 16 * i;
    joints.fill(0, o, o + 16);
    joints.set([pos[3 * i] - q[0], pos[3 * i + 1] - q[1], pos[3 * i + 2] - q[2], 500], o);
    // At a free end only the ray back along the weld (no bead past the end).
    const atEnd = (t <= 1e-4 && ends[a]) || (t >= 1 - 1e-4 && ends[b]);
    const endIsB = t >= 1 - 1e-4 && ends[b];
    const toB = [d[0], d[1], d[2], s + 1], toA = [-d[0], -d[1], -d[2], -(s + 1)];
    const [r1, r2] = flip ? [toA, toB] : [toB, toA];
    const use1 = !atEnd || (flip ? endIsB : !endIsB), use2 = !atEnd || (flip ? !endIsB : endIsB);
    if (use1) joints.set(r1, o + 4);
    if (use2) joints.set(r2, o + 8);
    corr[i] = 0;
  }
  // A triangle whose points sit on different curves (between two seams near
  // a corner) would blend them into a line through nowhere: those points
  // keep no curve, so the triangle reads the plain distance.
  if (index) {
    const drop = new Uint8Array(n);
    const dir = (i: number) => (joints[16 * i + 7] !== 0 ? 4 : 8);
    for (let t = 0; t + 2 < index.length; t += 3) {
      const v = [index[t], index[t + 1], index[t + 2]];
      if (!v.every((i) => joints[16 * i + 3] === 500)) continue;
      let bad = false;
      for (let x = 0; x < 3 && !bad; x++)
        for (let y = x + 1; y < 3 && !bad; y++) {
          const A = 16 * v[x] + dir(v[x]), B = 16 * v[y] + dir(v[y]);
          // Directions as lines (a slot may hold either way at an end).
          const c = Math.abs(joints[A] * joints[B] + joints[A + 1] * joints[B + 1] + joints[A + 2] * joints[B + 2]);
          const pa = [0, 1, 2].map((k) => pos[3 * v[x] + k] - joints[16 * v[x] + k]);
          const pb = [0, 1, 2].map((k) => pos[3 * v[y] + k] - joints[16 * v[y] + k]);
          if (c < 0.95 || Math.hypot(pa[0] - pb[0], pa[1] - pb[1], pa[2] - pb[2]) > 8) bad = true;
        }
      if (bad) for (const i of v) drop[i] = 1;
    }
    for (let i = 0; i < n; i++)
      if (drop[i]) {
        joints.fill(0, 16 * i, 16 * i + 16);
        joints[16 * i + 3] = -1e4;
      }
  }
  // tigEnd (unused by Wrapped otherwise): x = 1 on a corner's own points.
  const flag = new Float32Array(4 * n);
  for (let i = 0; i < n; i++) {
    flag[4 * i + 3] = 1e4;
    const w = joints[16 * i + 3];
    if (w > 0 && w <= 12.5) flag[4 * i] = 1;
  }
  f.ends = flag;
  f.sm = sm;
  f.tan = tan;
  f.seamsW = seams;
  return f;
}

/** Wrapped (s68): the weld's crown direction and the half angle between its
 *  panels (the shader builds a clean round edge from them), read off the
 *  finished surface only (render points `pos`, their
 *  normals `nrm`): at each smoothed seam point, the surface normals in a
 *  slice across the seam 8 to 16 mm out (past the rounded edge, so its facets
 *  do not count) are averaged on each side; the crown faces halfway between,
 *  and both are smoothed along the seam. out: 4 per point, xyz the crown
 *  direction, w the half angle (radians). */
export function wrappedBisect(f: TigFields, pos: ArrayLike<number>, nrm: ArrayLike<number>, out: Float32Array) {
  out.fill(0);
  const { sm, tan, seg, segT, joints } = f;
  if (!sm || !tan || !seg || !segT || !joints) return;
  const S = sm.length / 3;
  const n = pos.length / 3;
  // Seam points by position (chains repeat shared points).
  const key = (i: number) => `${Math.round(sm[3 * i] * 10)},${Math.round(sm[3 * i + 1] * 10)},${Math.round(sm[3 * i + 2] * 10)}`;
  const used = new Set<number>();
  for (let i = 0; i < n; i++) if (seg[2 * i] >= 0) { used.add(seg[2 * i]); used.add(seg[2 * i + 1]); }
  const nodeOf = new Map<string, number>();
  const nodes: number[] = []; // a representative seam point per node
  const node = new Int32Array(S).fill(-1);
  for (const i of used) {
    const k = key(i);
    let v = nodeOf.get(k);
    if (v === undefined) { nodeOf.set(k, (v = nodes.length)); nodes.push(i); }
    node[i] = v;
  }
  const M = nodes.length;
  // Render points in a grid.
  const cell = 17;
  const grid = new Map<string, number[]>();
  for (let i = 0; i < n; i++) {
    const g = `${Math.floor(pos[3 * i] / cell)},${Math.floor(pos[3 * i + 1] / cell)},${Math.floor(pos[3 * i + 2] / cell)}`;
    let l = grid.get(g);
    if (!l) grid.set(g, (l = []));
    l.push(i);
  }
  // Corners and ends: the joints' own points.
  const corner = new Uint8Array(M);
  for (let i = 0; i < n; i++) {
    const w = joints[16 * i + 3];
    if (!(w > 0 && w <= 12.5)) continue;
    const c = nodeOf.get(`${Math.round((pos[3 * i] - joints[16 * i]) * 10)},${Math.round((pos[3 * i + 1] - joints[16 * i + 1]) * 10)},${Math.round((pos[3 * i + 2] - joints[16 * i + 2]) * 10)}`);
    if (c !== undefined) corner[c] = 1;
  }
  const H = new Float32Array(3 * M), A = new Float32Array(M), ok = new Uint8Array(M);
  for (let v = 0; v < M; v++) {
    const i0 = nodes[v];
    const q = [sm[3 * i0], sm[3 * i0 + 1], sm[3 * i0 + 2]];
    const t = [tan[3 * i0], tan[3 * i0 + 1], tan[3 * i0 + 2]];
    const hasT = !corner[v] && Math.hypot(t[0], t[1], t[2]) > 0.5;
    const samp: number[] = [];
    const avg = [0, 0, 0];
    const gx = Math.floor(q[0] / cell), gy = Math.floor(q[1] / cell), gz = Math.floor(q[2] / cell);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++) {
          const l = grid.get(`${gx + dx},${gy + dy},${gz + dz}`);
          if (!l) continue;
          for (const i of l) {
            const d = [pos[3 * i] - q[0], pos[3 * i + 1] - q[1], pos[3 * i + 2] - q[2]];
            const r = Math.hypot(d[0], d[1], d[2]);
            if (r < 8 || r > 16) continue;
            if (hasT && Math.abs(d[0] * t[0] + d[1] * t[1] + d[2] * t[2]) > 4) continue;
            samp.push(i);
            avg[0] += nrm[3 * i]; avg[1] += nrm[3 * i + 1]; avg[2] += nrm[3 * i + 2];
          }
        }
    const la = Math.hypot(avg[0], avg[1], avg[2]);
    if (!samp.length || la < 1e-9) continue;
    const a0 = avg.map((x) => x / la);
    let h = a0, half = 0;
    if (hasT) {
      // Split by side: across the seam, perpendicular to the average normal.
      const side = [t[1] * a0[2] - t[2] * a0[1], t[2] * a0[0] - t[0] * a0[2], t[0] * a0[1] - t[1] * a0[0]];
      const n1 = [0, 0, 0], n2 = [0, 0, 0];
      for (const i of samp) {
        const d = (pos[3 * i] - q[0]) * side[0] + (pos[3 * i + 1] - q[1]) * side[1] + (pos[3 * i + 2] - q[2]) * side[2];
        const tgt = d >= 0 ? n1 : n2;
        tgt[0] += nrm[3 * i]; tgt[1] += nrm[3 * i + 1]; tgt[2] += nrm[3 * i + 2];
      }
      const l1 = Math.hypot(n1[0], n1[1], n1[2]), l2 = Math.hypot(n2[0], n2[1], n2[2]);
      if (l1 > 1e-9 && l2 > 1e-9) {
        const u1 = n1.map((x) => x / l1), u2 = n2.map((x) => x / l2);
        const hh = [u1[0] + u2[0], u1[1] + u2[1], u1[2] + u2[2]];
        const lh = Math.hypot(hh[0], hh[1], hh[2]);
        if (lh > 1e-6) {
          h = hh.map((x) => x / lh);
          half = 0.5 * Math.acos(Math.max(-1, Math.min(1, u1[0] * u2[0] + u1[1] * u2[1] + u1[2] * u2[2])));
        }
      }
    } else {
      // A corner (no one direction): the mean tilt of the panels round it.
      let s = 0;
      for (const i of samp) s += Math.acos(Math.max(-1, Math.min(1, nrm[3 * i] * a0[0] + nrm[3 * i + 1] * a0[1] + nrm[3 * i + 2] * a0[2])));
      half = s / samp.length;
    }
    H.set(h, 3 * v);
    A[v] = half;
    ok[v] = 1;
  }
  // Smooth along the seams: neighbours along the chains (nodes linked where
  // consecutive seam points are), corners (no direction) held.
  const nb: Set<number>[] = Array.from({ length: M }, () => new Set());
  for (let i = 0; i < n; i++) {
    const a = seg[2 * i], b = seg[2 * i + 1];
    if (a < 0 || node[a] < 0 || node[b] < 0 || node[a] === node[b]) continue;
    nb[node[a]].add(node[b]);
    nb[node[b]].add(node[a]);
  }
  for (let it = 0; it < 30; it++) {
    const H2 = H.slice(), A2 = A.slice();
    for (let v = 0; v < M; v++) {
      if (!ok[v] || corner[v] || nb[v].size !== 2) continue;
      let c = 1;
      const acc = [H[3 * v], H[3 * v + 1], H[3 * v + 2]];
      let aa = A[v];
      for (const w of nb[v]) {
        if (!ok[w]) continue;
        acc[0] += H[3 * w]; acc[1] += H[3 * w + 1]; acc[2] += H[3 * w + 2];
        aa += A[w];
        c++;
      }
      const l = Math.hypot(acc[0], acc[1], acc[2]);
      if (l > 1e-9) H2.set(acc.map((x) => x / l), 3 * v);
      A2[v] = aa / c;
    }
    H.set(H2);
    A.set(A2);
  }
  // Per render point: along its nearest curve segment; near a corner (within
  // RC mm) eased into the corner's own, as a smooth function of the distance
  // to it (no per-triangle cases).
  const RC = 12;
  const corners: number[] = [];
  for (let v = 0; v < M; v++) if (corner[v] && ok[v]) corners.push(v);
  const sstep = (e0: number, e1: number, x: number) => {
    const u = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
    return u * u * (3 - 2 * u);
  };
  for (let i = 0; i < n; i++) {
    const a = seg[2 * i], b = seg[2 * i + 1];
    if (a < 0) continue;
    const va = node[a], vb = node[b];
    if (va < 0 || vb < 0) continue;
    const t = segT[i];
    let h = [0, 1, 2].map((k) => H[3 * va + k] * (1 - t) + H[3 * vb + k] * t);
    let al = A[va] * (1 - t) + A[vb] * t;
    let bc = -1, br = RC;
    for (const c of corners) {
      const i0 = nodes[c];
      const r = Math.hypot(pos[3 * i] - sm[3 * i0], pos[3 * i + 1] - sm[3 * i0 + 1], pos[3 * i + 2] - sm[3 * i0 + 2]);
      if (r < br) { br = r; bc = c; }
    }
    if (bc >= 0) {
      const m = sstep(0.15 * RC, RC, br);
      h = h.map((x, k) => H[3 * bc + k] + (x - H[3 * bc + k]) * m);
      al = A[bc] + (al - A[bc]) * m;
    }
    const l = Math.hypot(h[0], h[1], h[2]);
    if (l < 1e-9) continue;
    out.set([h[0] / l, h[1] / l, h[2] / l, al], 4 * i);
  }
  // For the swept bead (wrappedBead): per seam point, the crown direction and
  // how far the finished surface lies below the curve along it (the nearest
  // finished point's depth), by position.
  const bead = new Map<string, number[]>();
  for (let v = 0; v < M; v++) {
    if (!ok[v]) continue;
    const i0 = nodes[v];
    const q = [sm[3 * i0], sm[3 * i0 + 1], sm[3 * i0 + 2]];
    const h = [H[3 * v], H[3 * v + 1], H[3 * v + 2]];
    let best = 6, depth = 0;
    const gx = Math.floor(q[0] / cell), gy = Math.floor(q[1] / cell), gz = Math.floor(q[2] / cell);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++) {
          const l = grid.get(`${gx + dx},${gy + dy},${gz + dz}`);
          if (!l) continue;
          for (const i of l) {
            const d = Math.hypot(pos[3 * i] - q[0], pos[3 * i + 1] - q[1], pos[3 * i + 2] - q[2]);
            if (d < best) {
              best = d;
              depth = (q[0] - pos[3 * i]) * h[0] + (q[1] - pos[3 * i + 1]) * h[1] + (q[2] - pos[3 * i + 2]) * h[2];
            }
          }
        }
    bead.set(key(i0), [h[0], h[1], h[2], Math.max(0, depth)]);
  }
  f.bead = bead;
  const cp = new Float32Array(4 * S);
  for (let i = 0; i < S; i++) {
    const v = node[i] >= 0 ? node[i] : nodeOf.get(key(i));
    if (v === undefined || v < 0 || !ok[v]) continue;
    // Eased into the nearest corner's own over RC mm (as the points above):
    // a crown that turned within one segment drew a streak below the corner.
    let h = [H[3 * v], H[3 * v + 1], H[3 * v + 2]];
    let al = A[v];
    let bc = -1, br = RC;
    for (const c of corners) {
      const i0 = nodes[c];
      const r = Math.hypot(sm[3 * i] - sm[3 * i0], sm[3 * i + 1] - sm[3 * i0 + 1], sm[3 * i + 2] - sm[3 * i0 + 2]);
      if (r < br) { br = r; bc = c; }
    }
    if (bc >= 0) {
      const mm = sstep(0.15 * RC, RC, br);
      h = h.map((x, k) => H[3 * bc + k] + (x - H[3 * bc + k]) * mm);
      al = A[bc] + (al - A[bc]) * mm;
    }
    const lh = Math.hypot(h[0], h[1], h[2]);
    if (lh < 1e-9) continue;
    cp.set([h[0] / lh, h[1] / lh, h[2] / lh, al], 4 * i);
  }
  f.crownPt = cp;
}

/** Wrapped (s68, Guy: "like a pen of weld", independent of the mesh): a
 *  half-round bead swept along each seam curve, as its own geometry (tube of
 *  radius R, standing PROUD mm above the finished surface, its crest facing
 *  the crown direction), with a round blob where seams meet or end. Arrays
 *  for a BufferGeometry: tig = distance from the crest round the bead (mm),
 *  tigS = along the weld (whole pulses per seam, as the fields). */
export function wrappedBead(f: TigFields, rpos: ArrayLike<number>): { pos: Float32Array; nrm: Float32Array; tan: Float32Array; tig: Float32Array; tigS: Float32Array; index: Uint32Array } | null {
  const { sm, bead, seamsW } = f;
  if (!sm || !bead || !seamsW) return null;
  const R = 2.2, PROUD = 0.9, SEG = 16, STEP = 1.2;
  const key = (i: number) => `${Math.round(sm[3 * i] * 10)},${Math.round(sm[3 * i + 1] * 10)},${Math.round(sm[3 * i + 2] * 10)}`;
  const norm = (v: number[]) => {
    const l = Math.hypot(v[0], v[1], v[2]);
    return l > 1e-12 ? v.map((x) => x / l) : v;
  };
  const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  // The finished surface's points, to sit the bead on (depth per sample).
  const cell = 8;
  const grid = new Map<string, number[]>();
  const nr = rpos.length / 3;
  for (let i = 0; i < nr; i++) {
    const g = `${Math.floor(rpos[3 * i] / cell)},${Math.floor(rpos[3 * i + 1] / cell)},${Math.floor(rpos[3 * i + 2] / cell)}`;
    let l = grid.get(g);
    if (!l) grid.set(g, (l = []));
    l.push(i);
  }
  const depthAt = (q: number[], h: number[]) => {
    let best = 8, depth = NaN;
    const gx = Math.floor(q[0] / cell), gy = Math.floor(q[1] / cell), gz = Math.floor(q[2] / cell);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++) {
          const l = grid.get(`${gx + dx},${gy + dy},${gz + dz}`);
          if (!l) continue;
          for (const i of l) {
            const d = Math.hypot(rpos[3 * i] - q[0], rpos[3 * i + 1] - q[1], rpos[3 * i + 2] - q[2]);
            if (d < best) {
              best = d;
              depth = (q[0] - rpos[3 * i]) * h[0] + (q[1] - rpos[3 * i + 1]) * h[1] + (q[2] - rpos[3 * i + 2]) * h[2];
            }
          }
        }
    return depth;
  };
  // Seam runs: chains cut where seams meet (a point in 2+ chains, or a chain
  // end) and at sharp turns (over 40 deg across ~10 mm): each run is one
  // stroke; the cut points get a round blob.
  const chains: number[][] = [[]];
  for (const i of seamsW) {
    if (i === 0xffffffff) chains.push([]);
    else chains[chains.length - 1].push(i);
  }
  const count = new Map<string, number>();
  for (const c of chains) if (c.length > 1) for (const k of new Set(c.map(key))) count.set(k, (count.get(k) ?? 0) + 1);
  const runs: number[][] = [];
  const cuts = new Set<string>();
  const P3 = (i: number) => [sm[3 * i], sm[3 * i + 1], sm[3 * i + 2]];
  for (const c0 of chains) {
    if (c0.length < 2) continue;
    const closed = key(c0[0]) === key(c0[c0.length - 1]);
    const c = closed ? c0.slice(0, -1) : c0;
    const m = c.length;
    const pt = c.map(P3);
    const reachOut = (k: number, dir: number) => {
      let j = k, run = 0;
      for (let n = 0; n < m && run < 10; n++) {
        const nj = closed ? (j + dir + m) % m : j + dir;
        if (nj < 0 || nj >= m) break;
        run += Math.hypot(pt[nj][0] - pt[j][0], pt[nj][1] - pt[j][1], pt[nj][2] - pt[j][2]);
        j = nj;
      }
      return j;
    };
    const isCut = (k: number) => {
      if (!closed && (k === 0 || k === m - 1)) return true;
      if ((count.get(key(c[k])) ?? 0) > 1) return true;
      const a = pt[reachOut(k, -1)], b = pt[reachOut(k, 1)], p = pt[k];
      const u = norm([p[0] - a[0], p[1] - a[1], p[2] - a[2]]), w = norm([b[0] - p[0], b[1] - p[1], b[2] - p[2]]);
      return u[0] * w[0] + u[1] * w[1] + u[2] * w[2] < Math.cos((40 * Math.PI) / 180);
    };
    const hard = (k: number) => (!closed && (k === 0 || k === m - 1)) || (count.get(key(c[k])) ?? 0) > 1;
    const cand: number[] = [];
    for (let k = 0; k < m; k++) if (isCut(k)) cand.push(k);
    // One cut per corner: meeting points and ends first, then turns more
    // than 10 mm from any kept cut.
    const cutIdx = cand.filter(hard);
    const far = (k: number) => cutIdx.every((j) => Math.hypot(pt[j][0] - pt[k][0], pt[j][1] - pt[k][1], pt[j][2] - pt[k][2]) > 10);
    for (const k of cand) if (!hard(k) && far(k)) cutIdx.push(k);
    cutIdx.sort((x, y) => x - y);
    if (!cutIdx.length) {
      runs.push([...c, c[0]]);
      continue;
    }
    for (const k of cutIdx) cuts.add(key(c[k]));
    const order = closed ? [...cutIdx, cutIdx[0] + m] : cutIdx;
    for (let q = 0; q + 1 < order.length; q++) {
      const r: number[] = [];
      for (let k = order[q]; k <= order[q + 1]; k++) r.push(c[k % m]);
      if (r.length > 1) runs.push(r);
    }
  }
  const P: number[] = [], N: number[] = [], Tn: number[] = [], D: number[] = [], S: number[] = [], I: number[] = [];
  for (const c of runs) {
    const pts = c.map(P3);
    let dat = c.map((i) => bead.get(key(i)) ?? null);
    // Cut points (corners) take their neighbour's crown direction.
    if (dat.length > 2) {
      if (cuts.has(key(c[0]))) dat[0] = dat[1];
      if (cuts.has(key(c[c.length - 1]))) dat[dat.length - 1] = dat[dat.length - 2];
    }
    if (dat.some((d) => !d)) {
      const any = dat.find((d) => d);
      if (!any) continue;
      dat = dat.map((d) => d ?? any);
    }
    const closed = key(c[0]) === key(c[c.length - 1]) && !cuts.has(key(c[0]));
    const at = (k: number) => {
      const m = pts.length;
      if (closed) return pts[((k % (m - 1)) + (m - 1)) % (m - 1)];
      return pts[Math.max(0, Math.min(m - 1, k))];
    };
    const samp: { p: number[]; h: number[]; depth: number }[] = [];
    for (let k = 0; k < pts.length - 1; k++) {
      const p0 = at(k - 1), p1 = pts[k], p2 = pts[k + 1], p3 = at(k + 2);
      const len = Math.hypot(p2[0] - p1[0], p2[1] - p1[1], p2[2] - p1[2]);
      const steps = Math.max(1, Math.ceil(len / STEP));
      for (let j = 0; j < steps; j++) {
        const t = j / steps, t2 = t * t, t3 = t2 * t;
        const p = [0, 1, 2].map((q) => 0.5 * (2 * p1[q] + (-p0[q] + p2[q]) * t + (2 * p0[q] - 5 * p1[q] + 4 * p2[q] - p3[q]) * t2 + (-p0[q] + 3 * p1[q] - 3 * p2[q] + p3[q]) * t3));
        const a = dat[k]!, b = dat[k + 1]!;
        samp.push({ p, h: norm([0, 1, 2].map((q) => a[q] * (1 - t) + b[q] * t)), depth: 0 });
      }
    }
    const last = dat[dat.length - 1]!;
    samp.push({ p: pts[pts.length - 1], h: norm(last.slice(0, 3)), depth: 0 });
    const m = samp.length;
    // Crown direction smoothed along the seam (Gaussian, 6 mm), then the
    // depth to the finished surface at each sample (smoothed, 3 mm).
    {
      const smooth = (vals: number[][], sg: number) => {
        const reach = Math.ceil((3 * sg) / STEP);
        return vals.map((_, k) => {
          const acc = vals[0].map(() => 0);
          let wsum = 0;
          for (let j = Math.max(0, k - reach); j <= Math.min(m - 1, k + reach); j++) {
            const w = Math.exp(-(((j - k) * STEP) ** 2) / (2 * sg * sg));
            vals[j].forEach((x, q) => (acc[q] += w * x));
            wsum += w;
          }
          return acc.map((x) => x / wsum);
        });
      };
      const hs = smooth(samp.map((x) => x.h), 6);
      hs.forEach((h, k) => (samp[k].h = norm(h)));
      const raw = samp.map((x) => depthAt(x.p, x.h));
      const okv = raw.filter((x) => Number.isFinite(x));
      const fill = okv.length ? okv.reduce((a, b) => a + b, 0) / okv.length : 0;
      const ds = smooth(raw.map((x) => [Number.isFinite(x) ? x : fill]), 3);
      ds.forEach((d, k) => (samp[k].depth = d[0]));
    }
    let total = 0;
    const sl = [0];
    for (let k = 1; k < m; k++) sl.push((total += Math.hypot(samp[k].p[0] - samp[k - 1].p[0], samp[k].p[1] - samp[k - 1].p[1], samp[k].p[2] - samp[k - 1].p[2])));
    const fit = total > 0 ? (Math.max(1, Math.round(total / TIG_PITCH)) * TIG_PITCH) / total : 1;
    const base = P.length / 3;
    for (let k = 0; k < m; k++) {
      const a = samp[Math.max(0, k - 1)].p, b = samp[Math.min(m - 1, k + 1)].p;
      const T = norm([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
      const hd = samp[k].h;
      const th = hd[0] * T[0] + hd[1] * T[1] + hd[2] * T[2];
      const h = norm([hd[0] - th * T[0], hd[1] - th * T[1], hd[2] - th * T[2]]);
      const bn = cross(T, h);
      const ctr = samp[k].p.map((x, q) => x - h[q] * (samp[k].depth + R - PROUD));
      for (let j = 0; j < SEG; j++) {
        const phi = (2 * Math.PI * j) / SEG - Math.PI;
        const dir = [0, 1, 2].map((q) => Math.cos(phi) * h[q] + Math.sin(phi) * bn[q]);
        P.push(ctr[0] + R * dir[0], ctr[1] + R * dir[1], ctr[2] + R * dir[2]);
        N.push(dir[0], dir[1], dir[2]);
        Tn.push(T[0], T[1], T[2], 1);
        D.push(R * Math.abs(phi));
        S.push(sl[k] * fit);
      }
      if (k > 0)
        for (let j = 0; j < SEG; j++) {
          const j2 = (j + 1) % SEG;
          const a0 = base + (k - 1) * SEG + j, a1 = base + (k - 1) * SEG + j2, b0 = base + k * SEG + j, b1 = base + k * SEG + j2;
          I.push(a0, b0, a1, a1, b0, b1);
        }
    }
  }
  // Round blobs at the cut points (corners, meeting points, free ends), sat
  // on the finished surface below the point along its crown direction.
  const LAT = 8, LON = 16;
  const done = new Set<string>();
  for (const c of runs)
    for (const i of [c[0], c[c.length - 1]]) {
      const k = key(i);
      if (!cuts.has(k) || done.has(k)) continue;
      done.add(k);
      const bd = bead.get(k);
      if (!bd) continue;
      const h = norm(bd.slice(0, 3));
      const q = P3(i);
      const dep = depthAt(q, h);
      const ctr = q.map((x, j) => x - h[j] * ((Number.isFinite(dep) ? dep : bd[3]) + R - PROUD));
      const u = norm(cross(h, Math.abs(h[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
      const w = cross(h, u);
      const base = P.length / 3;
      for (let a = 0; a <= LAT; a++) {
        const th = (Math.PI * a) / LAT; // 0 at the crest
        for (let b = 0; b < LON; b++) {
          const ph = (2 * Math.PI * b) / LON;
          const dir = [0, 1, 2].map((j) => Math.cos(th) * h[j] + Math.sin(th) * (Math.cos(ph) * u[j] + Math.sin(ph) * w[j]));
          P.push(ctr[0] + R * dir[0], ctr[1] + R * dir[1], ctr[2] + R * dir[2]);
          N.push(dir[0], dir[1], dir[2]);
          Tn.push(u[0], u[1], u[2], 1);
          D.push(R * th);
          S.push(0);
        }
        if (a > 0)
          for (let b = 0; b < LON; b++) {
            const b2 = (b + 1) % LON;
            const a0 = base + (a - 1) * LON + b, a1 = base + (a - 1) * LON + b2, b0 = base + a * LON + b, b1 = base + a * LON + b2;
            I.push(a0, b0, a1, a1, b0, b1);
          }
      }
    }
  if (!I.length) return null;
  return { pos: Float32Array.from(P), nrm: Float32Array.from(N), tan: Float32Array.from(Tn), tig: Float32Array.from(D), tigS: Float32Array.from(S), index: Uint32Array.from(I) };
}

/** Wrapped on for this geometry (the swept bead shows only then). */
export const isTigWrapped = (g: TigGeom) => wrappedFor(g);

/** The joint attributes for a geometry (tigJ, tigR1-3). tigJ.w: the joint's
 *  radius (1 to 12 mm), -1e4 on a solid with no joint near, 1e4 on a 2D
 *  piece (the shader rolls a solid's welded edges over in 3D). */
export function tigJointAttrs(f: TigFields, n: number): Float32Array[] {
  const src = f.joints && f.joints.length === 16 * n ? f.joints : null;
  const parts = [0, 1, 2, 3].map(() => new Float32Array(4 * n));
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 4; k++) {
      if (src) parts[k].set(src.subarray(16 * i + 4 * k, 16 * i + 4 * k + 4), 4 * i);
    }
    if (!src) parts[0][4 * i + 3] = 1e4;
  }
  return parts;
}

/** GLSL: the weld distance and position along it, made exact near a seam
 *  joint (needs varyings vTigJ, vTigR1-3). */
export const TIG_JOINT_GLSL = /* glsl */ `
void tigRay(vec4 R, vec3 q, inout float bd, inout float bs) {
  if (dot(R.xyz, R.xyz) < 0.25) return;
  float t = max(dot(q, R.xyz), 0.0);
  float dk = length(q - t * R.xyz);
  if (dk < bd) { bd = dk; bs = abs(R.w) - 1.0 + sign(R.w) * t; }
}
float tigRayD(vec4 R, vec3 q) {
  if (dot(R.xyz, R.xyz) < 0.25) return 1e9;
  return length(q - max(dot(q, R.xyz), 0.0) * R.xyz);
}
// d: distance to the weld, s: along it, dS: a soft minimum of the distances
// to the seams meeting at a joint (its slope blends their directions, so a
// corner's edges roll over into one rounded knuckle, not a mitre).
void tigJoint(float dIn, float sIn, float corr, out float d, out float s, out float dS) {
  d = dIn; s = sIn; dS = dIn;
  float r = length(vTigJ.xyz);
  // Wrapped: w 500 on the curve (radius 40); between 12.5 and 499 a triangle
  // half corner, half curve (garbage blend): the plain distance.
  float W = vTigJ.w > 499.0 ? 40.0 : vTigJ.w;
  if (vTigJ.w <= 0.0 || vTigJ.w > 1e3 || (vTigJ.w > 12.5 && vTigJ.w < 499.0) || r > W) return;
  // Wrapped: a corner's own points carry tigEnd.x = 1; a corner-sized w
  // without it is a sliver blending curve points with none (a fleck).
  if (tigMethod > 2.5 && vTigJ.w <= 12.5 && vTigEnd.x < 0.999) return;
  float bd = 1e9, bs = sIn;
  tigRay(vTigR1, vTigJ.xyz, bd, bs);
  tigRay(vTigR2, vTigJ.xyz, bd, bs);
  tigRay(vTigR3, vTigJ.xyz, bd, bs);
  if (bd > 1e8) return;
  float k = 0.35;
  float e = exp(-(tigRayD(vTigR1, vTigJ.xyz) - bd) / k) + exp(-(tigRayD(vTigR2, vTigJ.xyz) - bd) / k) + exp(-(tigRayD(vTigR3, vTigJ.xyz) - bd) / k);
  float soft = bd - k * log(e) + corr;
  bd += corr;
  float b = smoothstep(0.6 * W, W, r);
  d = mix(bd, dIn, b);
  s = mix(bs, sIn, b);
  dS = mix(soft, dIn, b);
}
`;

export function tigDistances(uv: Float32Array, outlines: Vec2[][], wrapped = false): TigFields {
  const kept = (wrapped ? solidTigW.get(uv) : undefined) ?? solidTig.get(uv);
  if (kept) return kept;
  const n = uv.length / 2;
  const dist = new Float32Array(n).fill(REACH);
  const along = new Float32Array(n);
  const pts = outlines.flat();
  if (!pts.length) return { dist, along };
  let lx = Infinity, ly = Infinity, hx = -Infinity, hy = -Infinity;
  for (const [x, y] of pts) {
    lx = Math.min(lx, x);
    ly = Math.min(ly, y);
    hx = Math.max(hx, x);
    hy = Math.max(hy, y);
  }
  const span = Math.max(hx - lx, hy - ly, 1e-9);

  // Segments (with the arc length where each starts) into a grid of
  // REACH-sized cells.
  const cell = REACH;
  const grid = new Map<string, number[]>();
  // x0, y0, x1, y1, position along the weld at the start, its stretch.
  const segs: [number, number, number, number, number, number][] = [];
  for (const loop of outlines) {
    let total = 0;
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i], b = loop[(i + 1) % loop.length];
      total += Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
    const fit = total > 0 ? (Math.max(1, Math.round(total / TIG_PITCH)) * TIG_PITCH) / total : 1;
    let s0 = 0;
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i];
      const b = loop[(i + 1) % loop.length];
      const k = segs.length;
      segs.push([a[0], a[1], b[0], b[1], s0, fit]);
      s0 += Math.hypot(b[0] - a[0], b[1] - a[1]) * fit;
      const x0 = Math.floor(Math.min(a[0], b[0]) / cell), x1 = Math.floor(Math.max(a[0], b[0]) / cell);
      const y0 = Math.floor(Math.min(a[1], b[1]) / cell), y1 = Math.floor(Math.max(a[1], b[1]) / cell);
      for (let gx = x0; gx <= x1; gx++)
        for (let gy = y0; gy <= y1; gy++) {
          const key = `${gx},${gy}`;
          let list = grid.get(key);
          if (!list) grid.set(key, (list = []));
          list.push(k);
        }
    }
  }

  for (let i = 0; i < n; i++) {
    const px = lx + uv[i * 2] * span;
    const py = ly + uv[i * 2 + 1] * span;
    const gx = Math.floor(px / cell);
    const gy = Math.floor(py / cell);
    let best = REACH * REACH;
    let bestS = 0;
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++) {
        const list = grid.get(`${gx + dx},${gy + dy}`);
        if (!list) continue;
        for (const k of list) {
          const [ax, ay, bx, by, s0, fit] = segs[k];
          const ex = bx - ax, ey = by - ay;
          const l2 = ex * ex + ey * ey;
          const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * ex + (py - ay) * ey) / l2)) : 0;
          const qx = ax + ex * t - px, qy = ay + ey * t - py;
          const d2 = qx * qx + qy * qy;
          if (d2 < best) {
            best = d2;
            bestS = s0 + t * Math.sqrt(l2) * fit;
          }
        }
      }
    dist[i] = Math.sqrt(best);
    along[i] = bestS;
  }
  return { dist, along };
}

// ── Switching a solid's weld fields between methods (s67) ──────────────────
// Each solid geometry keeps both sets (its own seams, and Wrapped's smoothed
// ones); the weld method picks which its attributes hold.
type TigAttr = { array: ArrayLike<number> & { set(a: ArrayLike<number>, o?: number): void }; needsUpdate: boolean };
interface TigGeom {
  getAttribute(name: string): unknown;
  addEventListener(type: 'dispose', fn: () => void): void;
  userData: Record<string, unknown>;
}
type TigSet = Record<string, Float32Array>;
const tigGeoms = new Set<TigGeom>();
let tigWrapped = false;

/** The weld fields as attributes want them (copies: the attributes are
 *  overwritten when the method changes). */
export function tigSet(f: TigFields): TigSet {
  const n = f.dist.length;
  const [tigJ, tigR1, tigR2, tigR3] = tigJointAttrs(f, n);
  return { tig: f.dist.slice(), tigS: f.along.slice(), tigJ, tigR1, tigR2, tigR3, tigEnd: tigEndsAttr(f, n).slice(), corr: f.corr ? f.corr.slice() : new Float32Array(n) };
}

/** Wrapped on for this geometry: its own (a saved form's method, set by
 *  setTigWrappedFor), else the Inflate view's (setTigWrapped). */
const wrappedFor = (g: TigGeom) => (g.userData.tigWrappedOwn as boolean | undefined) ?? tigWrapped;

function applyTigSet(g: TigGeom) {
  const sets = g.userData.tigSets as { base: TigSet; wrapped: TigSet } | undefined;
  if (!sets) return;
  const set = wrappedFor(g) ? sets.wrapped : sets.base;
  for (const name of ['tig', 'tigS', 'tigEnd', 'tigJ', 'tigR1', 'tigR2', 'tigR3']) {
    const a = g.getAttribute(name) as TigAttr | undefined;
    if (!a || a.array.length !== set[name].length) continue;
    a.array.set(set[name]);
    a.needsUpdate = true;
  }
  const b = g.getAttribute('tigB') as TigAttr | undefined;
  if (b && set.tigB && b.array.length === set.tigB.length) {
    // s68: the full set (crown direction worked out for this method).
    b.array.set(set.tigB);
    b.needsUpdate = true;
  } else if (b && b.array.length === 4 * set.corr.length) {
    const arr = b.array as unknown as Float32Array;
    for (let i = 0; i < set.corr.length; i++) arr[4 * i + 3] = set.corr[i];
    b.needsUpdate = true;
  }
}

/** Keep both sets on a solid's geometry and fill its attributes for the
 *  current method. */
export function registerTigSets(g: TigGeom, base: TigSet, wrapped: TigSet) {
  const had = !!g.userData.tigSets;
  g.userData.tigSets = { base, wrapped };
  if (!had) {
    tigGeoms.add(g);
    g.addEventListener('dispose', () => tigGeoms.delete(g));
  }
  // s69: Wrapped drawn per pixel from its curves (a piece shares its parent's).
  const fw = g.userData.tigW as TigFields | undefined;
  if (fw && !g.userData.tigCurvePiece) addCurves(g, fw, wrapped);
  applyTigSet(g);
}

/** s68: after the normals: each set's tigB (Seams: tigBisect from the
 *  solver mesh; Wrapped: wrappedBisect from the finished surface), then the
 *  current one into the attribute. */
export function updateTigSets(g: TigGeom, base: (out: Float32Array) => void, pos: ArrayLike<number>, nrm: ArrayLike<number>, live = false) {
  const sets = g.userData.tigSets as { base: TigSet; wrapped: TigSet } | undefined;
  const fw = g.userData.tigW as TigFields | undefined;
  if (!sets) return false;
  const n = sets.base.corr.length;
  const bb = new Float32Array(4 * n);
  for (let i = 0; i < n; i++) bb[4 * i + 3] = sets.base.corr[i];
  base(bb);
  sets.base.tigB = bb;
  // Wrapped's own (crown directions, the swept bead): only while Wrapped is
  // on and not during a live run (worked out when switched to, else).
  delete sets.wrapped.tigB;
  g.userData.tigBead = undefined;
  g.userData.tigWArgs = fw && !live ? { pos, nrm } : undefined;
  if (wrappedFor(g)) buildWrapped(g);
  applyTigSet(g);
  return true;
}

function buildWrapped(g: TigGeom) {
  const sets = g.userData.tigSets as { base: TigSet; wrapped: TigSet } | undefined;
  const fw = g.userData.tigW as TigFields | undefined;
  const args = g.userData.tigWArgs as { pos: ArrayLike<number>; nrm: ArrayLike<number> } | undefined;
  if (!sets || !fw || !args) return;
  g.userData.tigWArgs = undefined;
  const wb = new Float32Array(4 * sets.base.corr.length);
  wrappedBisect(fw, args.pos, args.nrm, wb);
  sets.wrapped.tigB = wb;
  // s69: the crowns into the form's curves (same size, in place).
  const e = g.userData.tigCurve as CurveEntry | undefined;
  if (e && fw.sm && fw.seamsW && fw.crownPt) {
    const block = curveBlock(fw.sm, fw.seamsW, fw.crownPt);
    if (block && block.length === e.block.length) {
      e.block = block;
      if (e.base >= 0) curveAtlas.data.set(block, 4 * e.base);
      curveAtlas.onChange?.();
    }
  }
  // The swept tube (physical bead) is off for now (Guy s68: bump map and
  // gradient first, the physical bead once that works).
  if (WRAPPED_TUBE) g.userData.tigBead = wrappedBead(fw, args.pos);
}

/** Wrapped's swept tube (wrappedBead) on or off. */
const WRAPPED_TUBE = false;

/** Weld method Wrapped on or off (materials, applying the finish). */
export function setTigWrapped(on: boolean) {
  if (on === tigWrapped) return;
  tigWrapped = on;
  for (const g of tigGeoms) {
    if (g.userData.tigWrappedOwn !== undefined) continue;
    if (on) buildWrapped(g);
    applyTigSet(g);
  }
}

/** A saved form's geometry (Scenes, Forms): Wrapped or not by the form's
 *  own method, whatever the Inflate view shows. */
export function setTigWrappedFor(g: TigGeom, on: boolean) {
  if (g.userData.tigWrappedOwn === on) return;
  g.userData.tigWrappedOwn = on;
  if (on) buildWrapped(g);
  applyTigSet(g);
}

/** The weld attributes a geometry's method switches (a twin needs its own copies). */
export const TIG_ATTRS = ['tig', 'tigS', 'tigEnd', 'tigJ', 'tigR1', 'tigR2', 'tigR3', 'tigB'];

/** A twin of a form's geometry for the other weld method (s70: the same form
 *  placed twice, Original and Wrapped). It shares the form's sets and curves
 *  (its userData is a copy) and has its own weld attributes; registered so a
 *  compacted atlas stamps it too. */
export function registerTigTwin(t: TigGeom, on: boolean) {
  tigGeoms.add(t);
  t.addEventListener('dispose', () => tigGeoms.delete(t));
  t.userData.tigWrappedOwn = undefined;
  setTigWrappedFor(t, on);
}

/** A piece copied out of a solid's geometry (its vertices `used`, in order)
 *  keeps both sets too, so the method still switches it. */
export function registerTigPiece(g: TigGeom, parent: TigGeom, used: number[], nParent: number) {
  const sets = parent.userData.tigSets as { base: TigSet; wrapped: TigSet } | undefined;
  if (!sets) return;
  const cut = (set: TigSet): TigSet => {
    const out: TigSet = {};
    for (const [name, arr] of Object.entries(set)) {
      const size = arr.length / nParent;
      const a = new Float32Array(used.length * size);
      used.forEach((v, k) => {
        for (let c = 0; c < size; c++) a[k * size + c] = arr[v * size + c];
      });
      out[name] = a;
    }
    return out;
  };
  // The parent's Wrapped normals first, so a piece can be switched to Wrapped later.
  buildWrapped(parent);
  if (parent.userData.tigWrappedOwn !== undefined) g.userData.tigWrappedOwn = parent.userData.tigWrappedOwn;
  g.userData.tigCurvePiece = true;
  g.userData.tigCurve = parent.userData.tigCurve;
  registerTigSets(g, cut(sets.base), cut(sets.wrapped));
}

// ── Wrapped per pixel (s69) ────────────────────────────────────────────────
// Guy: the weld must lie over the mesh like a CAD model, whatever the
// triangles. Wrapped's smoothed seam curves go to the GPU (one shared
// texture, the "atlas"), and each pixel measures its own distance to them and
// its position along them; nothing is interpolated across a triangle. Each
// form's curves: a header, a grid of cells (each a run in a list of segment
// numbers), and the segments (two texels: start xyz + along, end xyz + along).
// A vertex carries its form's place in the atlas as tigEnd.z (+1; 0: none,
// then the per-vertex fields are drawn as before).

/** Texels per row of the atlas texture (RGBA float). */
export const CURVE_W = 1024;
/** Rows (fixed: the texture keeps its size). */
export const CURVE_H = 512;
/** How far the pixel looks for a curve, mm (past it: no weld). */
export const CURVE_REACH = 24;
export const curveAtlas = { data: new Float32Array(CURVE_W * CURVE_H * 4), used: 0, onChange: null as null | (() => void) };
interface CurveEntry { block: Float32Array; base: number }

/** One form's block (offsets relative to its start), or null with no seams. */
function curveBlock(sm: ArrayLike<number>, seams: Uint32Array, crown?: ArrayLike<number>): Float32Array | null {
  const segs: number[] = []; // ax ay az sa bx by bz sb
  const cr: number[] = []; // crown at a (xyz, half angle), at b
  let prev = -1, s = 0;
  for (const i of seams) {
    if (i === 0xffffffff) { prev = -1; continue; }
    if (prev < 0) { prev = i; s = 0; continue; }
    const l = Math.hypot(sm[3 * i] - sm[3 * prev], sm[3 * i + 1] - sm[3 * prev + 1], sm[3 * i + 2] - sm[3 * prev + 2]);
    if (l > 1e-6) {
      segs.push(sm[3 * prev], sm[3 * prev + 1], sm[3 * prev + 2], s, sm[3 * i], sm[3 * i + 1], sm[3 * i + 2], s + l);
      for (const j of [prev, i]) for (let c = 0; c < 4; c++) cr.push(crown ? crown[4 * j + c] : 0);
      s += l;
    }
    prev = i;
  }
  const ns = segs.length / 8;
  if (!ns) return null;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < ns; k++)
    for (const o of [0, 4])
      for (let c = 0; c < 3; c++) {
        lo[c] = Math.min(lo[c], segs[8 * k + o + c]);
        hi[c] = Math.max(hi[c], segs[8 * k + o + c]);
      }
  // Cells at least the reach (a pixel searches its cell and the 26 round
  // it), and no more than ~20k of them.
  const pad = CURVE_REACH;
  for (let c = 0; c < 3; c++) { lo[c] -= pad; hi[c] += pad; }
  const vol = (hi[0] - lo[0]) * (hi[1] - lo[1]) * (hi[2] - lo[2]);
  const cell = Math.max(CURVE_REACH, Math.cbrt(vol / 20000));
  const nn = [0, 1, 2].map((c) => Math.max(1, Math.ceil((hi[c] - lo[c]) / cell)));
  const nCells = nn[0] * nn[1] * nn[2];
  const lists: number[][] = Array.from({ length: nCells }, () => []);
  const cellOf = (x: number, c: number) => Math.min(nn[c] - 1, Math.max(0, Math.floor((x - lo[c]) / cell)));
  for (let k = 0; k < ns; k++) {
    const a = [0, 1, 2].map((c) => cellOf(Math.min(segs[8 * k + c], segs[8 * k + 4 + c]), c));
    const b = [0, 1, 2].map((c) => cellOf(Math.max(segs[8 * k + c], segs[8 * k + 4 + c]), c));
    for (let z = a[2]; z <= b[2]; z++)
      for (let y = a[1]; y <= b[1]; y++)
        for (let x = a[0]; x <= b[0]; x++) lists[x + nn[0] * (y + nn[1] * z)].push(k);
  }
  const nList = lists.reduce((t, l) => t + l.length, 0);
  const hdr = 3, list = hdr + nCells, seg = list + nList;
  const out = new Float32Array(4 * (seg + 4 * ns));
  out.set([lo[0], lo[1], lo[2], cell, nn[0], nn[1], nn[2], 0, hdr, list, seg, ns], 0);
  let at = 0;
  lists.forEach((l, ci) => {
    out[4 * (hdr + ci)] = at;
    out[4 * (hdr + ci) + 1] = l.length;
    for (const k of l) out[4 * (list + at++)] = k;
  });
  for (let k = 0; k < ns; k++) {
    out.set(segs.slice(8 * k, 8 * k + 8), 4 * (seg + 4 * k));
    out.set(cr.slice(8 * k, 8 * k + 8), 4 * (seg + 4 * k + 2));
  }
  return out;
}

/** Copy every live form's block into the atlas again, from the start. */
function compactCurves() {
  const live = new Set<CurveEntry>();
  for (const g of tigGeoms) {
    const e = g.userData.tigCurve as CurveEntry | undefined;
    if (e) live.add(e);
  }
  curveAtlas.used = 0;
  for (const e of live) {
    const n = e.block.length / 4;
    if (curveAtlas.used + n > CURVE_W * CURVE_H) { e.base = -1; continue; }
    e.base = curveAtlas.used;
    curveAtlas.data.set(e.block, 4 * e.base);
    curveAtlas.used += n;
  }
  for (const g of tigGeoms) {
    const e = g.userData.tigCurve as CurveEntry | undefined;
    const sets = g.userData.tigSets as { base: TigSet; wrapped: TigSet } | undefined;
    if (!e || !sets) continue;
    stampCurve(sets.wrapped, e);
    applyTigSet(g);
  }
  curveAtlas.onChange?.();
}

function stampCurve(set: TigSet, e: CurveEntry) {
  const te = set.tigEnd;
  for (let i = 0; i < te.length / 4; i++) te[4 * i + 2] = e.base >= 0 ? e.base + 1 : 0;
}

/** Add a form's Wrapped curves to the atlas and mark its Wrapped set with
 *  where they are. */
function addCurves(g: TigGeom, f: TigFields, set: TigSet) {
  if (!f.sm || !f.seamsW) return;
  const block = curveBlock(f.sm, f.seamsW);
  if (!block) return;
  const e: CurveEntry = { block, base: -1 };
  g.userData.tigCurve = e;
  const n = block.length / 4;
  if (curveAtlas.used + n > CURVE_W * CURVE_H) {
    tigGeoms.add(g);
    compactCurves();
    return;
  }
  e.base = curveAtlas.used;
  curveAtlas.data.set(block, 4 * e.base);
  curveAtlas.used += n;
  stampCurve(set, e);
  curveAtlas.onChange?.();
}

/** GLSL: the distance to the nearest Wrapped curve (within CURVE_REACH) and
 *  the position along it, per pixel. base: the form's place in the atlas. */
export const TIG_CURVE_GLSL = /* glsl */ `
uniform highp sampler2D tigCurve;
vec4 tigCF(int i) { return texelFetch(tigCurve, ivec2(i % ${CURVE_W}, i / ${CURVE_W}), 0); }
bool tigCurveD(vec3 p, int B, out float d, out float s, out vec4 crown) {
  vec4 h0 = tigCF(B), h1 = tigCF(B + 1), h2 = tigCF(B + 2);
  ivec3 nn = ivec3(h1.xyz + 0.5);
  int hdr = B + int(h2.x + 0.5), lst = B + int(h2.y + 0.5), sg = B + int(h2.z + 0.5);
  ivec3 c = ivec3(floor((p - h0.xyz) / h0.w));
  float best = ${(CURVE_REACH * CURVE_REACH).toFixed(1)};
  float bs = 0.0;
  bool hit = false;
  // Crown: a soft minimum over the curves near (k mm), so it turns smoothly
  // round a corner instead of jumping where the nearest seam changes.
  float m = 1e9;
  vec4 cs = vec4(0.0);
  float ws = 0.0;
  const float K = 0.8;
  for (int dz = -1; dz <= 1; dz++)
  for (int dy = -1; dy <= 1; dy++)
  for (int dx = -1; dx <= 1; dx++) {
    ivec3 q = c + ivec3(dx, dy, dz);
    if (any(lessThan(q, ivec3(0))) || any(greaterThanEqual(q, nn))) continue;
    vec4 hc = tigCF(hdr + q.x + nn.x * (q.y + nn.y * q.z));
    int st = int(hc.x + 0.5), cnt = int(hc.y + 0.5);
    for (int k = 0; k < 256; k++) {
      if (k >= cnt) break;
      int si = int(tigCF(lst + st + k).x + 0.5);
      vec4 a = tigCF(sg + 4 * si), b = tigCF(sg + 4 * si + 1);
      vec3 e = b.xyz - a.xyz;
      float l2 = dot(e, e);
      float t = l2 > 0.0 ? clamp(dot(p - a.xyz, e) / l2, 0.0, 1.0) : 0.0;
      vec3 v = p - a.xyz - e * t;
      float d2 = dot(v, v);
      if (d2 < best) { best = d2; bs = mix(a.w, b.w, t); hit = true; }
      float dk = sqrt(d2);
      vec4 ca = tigCF(sg + 4 * si + 2), cb = tigCF(sg + 4 * si + 3);
      // A point with no crown (none found there) takes its neighbour's: a
      // blend towards zero drew a ring on the edge.
      if (dot(ca.xyz, ca.xyz) < 0.25) ca = cb;
      if (dot(cb.xyz, cb.xyz) < 0.25) cb = ca;
      if (dk < ${CURVE_REACH.toFixed(1)} && dot(ca.xyz, ca.xyz) > 0.25) {
        vec4 c = mix(ca, cb, t);
        if (dk < m) { float r = exp((dk - m) / K); cs *= r; ws *= r; m = dk; }
        float w = exp(-(dk - m) / K);
        cs += w * c;
        ws += w;
      }
    }
  }
  d = sqrt(best);
  s = bs;
  float lc = length(cs.xyz);
  crown = lc > 1e-6 && ws > 0.0 ? vec4(cs.xyz / lc, cs.w / ws) : vec4(0.0);
  return hit;
}
`;
