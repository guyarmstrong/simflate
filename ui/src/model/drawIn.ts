// Draw-in correction (feature 9, session 55). An inflated piece pulls its
// edge in: an L folds towards a V and bold strokes go thin. This measures
// how far each point of the seam moved in the last run and proposes an
// outline that, once inflated, lands back on the drawing:
//   next = current + (target - (current + pull-in))
// The proposal is a copy placed beside the drawing (same run, same
// settings, so the two can be compared side by side), with the original
// drawn into it as a construction ghost. Pull-in is smoothed along the
// edge, so only the slow draw-in is corrected and ripples stay.

import { boxOf, multiply, translate, type Vec2 } from './geometry';
import { newId, roleOf, worldContours, type Contour, type Shape } from './shapes';

/** What the run gives us: weld points flat (before) and inflated (after), same frame. */
export interface SeamMove {
  /** Flat weld points, world mm (drawing coordinates). */
  rest: Vec2[];
  /** Their XY movement in the run (mm). */
  move: Vec2[];
}

export interface DrawInInfo {
  /** Id of the shape this one corrects. */
  of: string;
  /** Passes so far. */
  pass: number;
  /** Where the drawing sits relative to this copy (mm): copy - offset = drawing. */
  offset: Vec2;
  /** The target (original, densified) in drawing coordinates, contour by contour. */
  target: Vec2[][];
  /** Settings the correction was made for (material, pressure, thickness, solver…). */
  settingsKey: string;
  /** Furthest the inflated edge was from the drawing at the last measure (mm). */
  offBy?: number;
  /** The ghost of the original inside the copy. */
  ghost?: boolean;
  /** Sample spacing along the sides (mm). */
  step?: number;
}

/** The settings a correction depends on, as one comparable string. */
export function settingsKey(s: Record<string, unknown>): string {
  const keys = ['inflateBy', 'pressure', 'pressureCurve', 'heightMm', 'thicknessMm', 'character', 'material', 'solver', 'solverRev', 'bottomStiffness', 'seamStiffness', 'platesOn', 'plateOffsetMm', 'fixOutline', 'quality'];
  return keys.map((k) => `${k}=${JSON.stringify(s[k] ?? null)}`).join(';');
}

/** Points no further apart than `step` mm (closed: back round to the start). */
export function densify(pts: Vec2[], closed: boolean, step: number): Vec2[] {
  const out: Vec2[] = [];
  const n = pts.length;
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const k = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let j = 0; j < k; j++) out.push([a[0] + ((b[0] - a[0]) * j) / k, a[1] + ((b[1] - a[1]) * j) / k]);
  }
  if (!closed && n) out.push(pts[n - 1]);
  return out;
}

function perimeter(pts: Vec2[], closed: boolean): number {
  let L = 0;
  for (let i = 0; i < (closed ? pts.length : pts.length - 1); i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    L += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return L;
}

/** Gaussian smoothing along a contour, sigma in mm (arc length). */
function smoothAlong(pts: Vec2[], vals: Vec2[], closed: boolean, sigma: number): Vec2[] {
  const n = pts.length;
  if (n < 3 || sigma <= 0) return vals;
  const s: number[] = [0];
  for (let i = 1; i < n; i++) s.push(s[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const L = closed ? s[n - 1] + Math.hypot(pts[0][0] - pts[n - 1][0], pts[0][1] - pts[n - 1][1]) : s[n - 1];
  const out: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    let wx = 0;
    let wy = 0;
    let w = 0;
    for (let j = 0; j < n; j++) {
      let d = Math.abs(s[j] - s[i]);
      if (closed) d = Math.min(d, L - d);
      if (d > 3 * sigma) continue;
      const g = Math.exp(-(d * d) / (2 * sigma * sigma));
      wx += g * vals[j][0];
      wy += g * vals[j][1];
      w += g;
    }
    out.push([wx / w, wy / w]);
  }
  return out;
}

/** A point's pull-in: from the nearest weld points (inverse distance, 3 nearest). */
function moveAt(p: Vec2, seam: SeamMove): Vec2 {
  const best: { d: number; i: number }[] = [];
  for (let i = 0; i < seam.rest.length; i++) {
    const d = Math.hypot(seam.rest[i][0] - p[0], seam.rest[i][1] - p[1]);
    if (best.length < 3 || d < best[best.length - 1].d) {
      best.push({ d, i });
      best.sort((a, b) => a.d - b.d);
      if (best.length > 3) best.pop();
    }
  }
  if (!best.length) return [0, 0];
  if (best[0].d < 1e-6) return seam.move[best[0].i];
  let x = 0;
  let y = 0;
  let w = 0;
  for (const b of best) {
    const g = 1 / (b.d * b.d);
    x += g * seam.move[b.i][0];
    y += g * seam.move[b.i][1];
    w += g;
  }
  return [x / w, y / w];
}

/** The lines a correction works on: everything that inflates. */
function inflating(s: Shape): boolean {
  const r = roleOf(s);
  return r === 'outline' || r === 'weld';
}

function pathShape(name: string, contours: Contour[], extra: Partial<Shape>): Shape {
  const all = contours.flatMap((c) => c.pts);
  const b = boxOf(all);
  const cx = (b.minX + b.maxX) / 2;
  const cy = (b.minY + b.maxY) / 2;
  return {
    id: newId(),
    kind: 'path',
    name,
    w: 0,
    h: 0,
    sides: 0,
    radius: 0,
    contours: contours.map((c) => ({ closed: c.closed, pts: c.pts.map((p) => [p[0] - cx, p[1] - cy] as Vec2) })),
    matrix: translate(cx, cy),
    rotation: 0,
    ...extra,
  };
}

export interface PassResult {
  shapes: Shape[];
  /** Copies made (first pass) or updated. */
  copies: number;
  pass: number;
  /** Furthest the inflated edge lands from the drawing, before this pass's change (mm). */
  offBy: number;
  /** Average distance (mm). */
  meanOff: number;
  /** Largest change made this pass (mm). */
  moved: number;
}

interface Sample {
  a: number;
  b: number;
  u: number;
}

/** Samples along each side, no more than `step` mm apart (u: 0 at a, 1 at b). */
function samplesOf(pts: Vec2[], closed: boolean, step: number): Sample[] {
  const out: Sample[] = [];
  const n = pts.length;
  const segs = closed ? n : n - 1;
  for (let a = 0; a < segs; a++) {
    const b = (a + 1) % n;
    const k = Math.max(1, Math.ceil(Math.hypot(pts[b][0] - pts[a][0], pts[b][1] - pts[a][1]) / step));
    for (let j = 0; j < k; j++) out.push({ a, b, u: j / k });
  }
  if (!closed && n > 1) out.push({ a: n - 2, b: n - 1, u: 1 });
  return out;
}

const at = (pts: Vec2[], q: Sample): Vec2 => [pts[q.a][0] + (pts[q.b][0] - pts[q.a][0]) * q.u, pts[q.a][1] + (pts[q.b][1] - pts[q.a][1]) * q.u];

/** A straight side (maybe split into collinear points): its ends and the points between. */
interface Run {
  a: number;
  b: number;
  inner: number[];
  /** Each inner point's place along the side, 0 at a, 1 at b. */
  u: number[];
  len: number;
}

/** Long straight sides, at least this long (mm), get a bow. */
const longSide = (step: number) => Math.max(30, 6 * step);

/** Split long straight sides into 8 so they can take a gentle bow (the points stay on the line). */
function splitLong(pts: Vec2[], closed: boolean, step: number): Vec2[] {
  const out: Vec2[] = [];
  const n = pts.length;
  const segs = closed ? n : n - 1;
  for (let i = 0; i < n; i++) {
    out.push(pts[i]);
    if (i >= segs) continue;
    const q = pts[(i + 1) % n];
    if (Math.hypot(q[0] - pts[i][0], q[1] - pts[i][1]) < longSide(step)) continue;
    for (let k = 1; k < 8; k++) out.push([pts[i][0] + ((q[0] - pts[i][0]) * k) / 8, pts[i][1] + ((q[1] - pts[i][1]) * k) / 8]);
  }
  return out;
}

/** The straight sides of a line: chains of collinear segments, long ones only. */
function runsOf(pts: Vec2[], closed: boolean, step: number): Run[] {
  const n = pts.length;
  if (n < 2) return [];
  const len = (i: number, j: number) => Math.hypot(pts[j][0] - pts[i][0], pts[j][1] - pts[i][1]);
  const through = (i: number) => {
    if (!closed && (i === 0 || i === n - 1)) return false;
    const a = (i - 1 + n) % n;
    const b = (i + 1) % n;
    const la = len(a, i);
    const lb = len(i, b);
    if (la < 1e-9 || lb < 1e-9) return false;
    const cross = ((pts[i][0] - pts[a][0]) * (pts[b][1] - pts[i][1]) - (pts[i][1] - pts[a][1]) * (pts[b][0] - pts[i][0])) / (la * lb);
    const dot = ((pts[i][0] - pts[a][0]) * (pts[b][0] - pts[i][0]) + (pts[i][1] - pts[a][1]) * (pts[b][1] - pts[i][1])) / (la * lb);
    return dot > 0 && Math.abs(cross) < 0.01;
  };
  let start = 0;
  if (closed) {
    start = -1;
    for (let i = 0; i < n; i++) if (!through(i)) { start = i; break; }
    if (start < 0) return [];
  }
  const runs: Run[] = [];
  const segs = closed ? n : n - 1;
  let k = 0;
  while (k < segs) {
    const a = (start + k) % n;
    const chain = [a];
    let L = 0;
    let j = a;
    do {
      const nx = (j + 1) % n;
      L += len(j, nx);
      j = nx;
      chain.push(j);
      k += 1;
    } while (k < segs && through(j));
    if (L >= longSide(step)) {
      let acc = 0;
      const inner: number[] = [];
      const u: number[] = [];
      for (let t = 1; t < chain.length - 1; t++) {
        acc += len(chain[t - 1], chain[t]);
        inner.push(chain[t]);
        u.push(acc / L);
      }
      runs.push({ a, b: j, inner, u, len: L });
    }
  }
  return runs;
}

/**
 * Where a long straight side runs smoothly (no corner) into a curve made of
 * short sides: that point belongs to the curve (session 55, Guy: a U's arm
 * jumped out where it met the bend).
 */
function smoothJoints(pts: Vec2[], closed: boolean, runs: Run[]): boolean[] {
  const n = pts.length;
  const pins = pts.map(() => false);
  const dir = (i: number, j: number): Vec2 => {
    const l = Math.hypot(pts[j][0] - pts[i][0], pts[j][1] - pts[i][1]) || 1;
    return [(pts[j][0] - pts[i][0]) / l, (pts[j][1] - pts[i][1]) / l];
  };
  const smooth = (u: Vec2, v: Vec2) => u[0] * v[0] + u[1] * v[1] > Math.cos((25 * Math.PI) / 180);
  for (const r of runs) {
    const first = r.inner[0] ?? r.b;
    const last = r.inner[r.inner.length - 1] ?? r.a;
    // Start: the segment before a, coming in.
    if (closed || r.a > 0) {
      const p = (r.a - 1 + n) % n;
      if (Math.hypot(pts[r.a][0] - pts[p][0], pts[r.a][1] - pts[p][1]) < r.len / 4 && smooth(dir(p, r.a), dir(r.a, first))) pins[r.a] = true;
    }
    if (closed || r.b < n - 1) {
      const q = (r.b + 1) % n;
      if (Math.hypot(pts[q][0] - pts[r.b][0], pts[q][1] - pts[r.b][1]) < r.len / 4 && smooth(dir(last, r.b), dir(r.b, q))) pins[r.b] = true;
    }
  }
  return pins;
}

/**
 * Move the drawing's own points so that, along every side, the line between
 * them follows the wanted change `e` (least squares). A long straight side
 * keeps straight ends and takes at most one gentle bow (session 55, Guy: an
 * inflated straight edge pulls in most in its middle, so the cut bows out a
 * little to land straight; no kinks). Curves are many short sides, so they
 * follow the change closely.
 */
function fitToPoints(n: number, smp: Sample[], e: Vec2[], runs: Run[], pins: boolean[]): Vec2[] {
  // Unknowns: each point's own move, plus one bow per straight side. A point
  // inside a straight side moves as its ends do, plus the bow (a parabola).
  const nv = n + runs.length;
  const basis: [number, number][][] = Array.from({ length: n }, (_, i) => [[i, 1]]);
  runs.forEach((r, k) =>
    r.inner.forEach((i, t) => {
      const u = r.u[t];
      basis[i] = [[r.a, 1 - u], [r.b, u], [n + k, 4 * u * (1 - u)]];
    }),
  );
  const rows: Map<number, number>[] = Array.from({ length: nv }, () => new Map());
  const rx = new Float64Array(nv);
  const ry = new Float64Array(nv);
  const add = (i: number, j: number, v: number) => rows[i].set(j, (rows[i].get(j) ?? 0) + v);
  const fit = (terms: Map<number, number>, ex: number, ey: number, W: number) => {
    for (const [v1, w1] of terms) {
      for (const [v2, w2] of terms) add(v1, v2, W * w1 * w2);
      rx[v1] += W * w1 * ex;
      ry[v1] += W * w1 * ey;
    }
  };
  smp.forEach((q, k) => {
    const terms = new Map<number, number>();
    for (const [v, w] of basis[q.a]) terms.set(v, (terms.get(v) ?? 0) + (1 - q.u) * w);
    for (const [v, w] of basis[q.b]) terms.set(v, (terms.get(v) ?? 0) + q.u * w);
    fit(terms, e[k][0], e[k][1], 1);
    // Pinned points (a straight side running smoothly into a curve) move as the
    // curve wants them to, so the straight side tilts from there, no step.
    if (q.u === 0 && pins[q.a]) fit(new Map([[q.a, 1]]), e[k][0], e[k][1], 1e3);
  });
  for (let i = 0; i < nv; i++) add(i, i, 1e-6);
  const mul = (x: Float64Array) => {
    const y = new Float64Array(nv);
    for (let i = 0; i < nv; i++) for (const [j, v] of rows[i]) y[i] += v * x[j];
    return y;
  };
  // Conjugate gradient (the matrix is symmetric, positive definite).
  const solve = (b: Float64Array) => {
    const x = new Float64Array(nv);
    const r = Float64Array.from(b);
    const p = Float64Array.from(b);
    let rr = r.reduce((s, v) => s + v * v, 0);
    for (let it = 0; it < 4 * nv + 20 && rr > 1e-12; it++) {
      const Ap = mul(p);
      const alpha = rr / p.reduce((s, v, i) => s + v * Ap[i], 0);
      for (let i = 0; i < nv; i++) {
        x[i] += alpha * p[i];
        r[i] -= alpha * Ap[i];
      }
      const rr2 = r.reduce((s, v) => s + v * v, 0);
      for (let i = 0; i < nv; i++) p[i] = r[i] + (rr2 / rr) * p[i];
      rr = rr2;
    }
    return x;
  };
  const dx = solve(rx);
  const dy = solve(ry);
  return basis.map((terms) => terms.reduce<Vec2>((d, [v, w]) => [d[0] + w * dx[v], d[1] + w * dy[v]], [0, 0]));
}

/**
 * One pass. The run just made must be of `shapes` as they stand. First pass:
 * copies of every outline / weld line go beside the drawing (`gap` mm to the
 * right), moved out by the measured pull-in. Later passes: the copies move by
 * what is still off. The error is smoothed along the edge (`sigma` mm,
 * default a 25th of each line, at least 6) and then fitted to the drawing's
 * own points, so ripples stay and straight sides stay straight.
 */
export function drawInPass(shapes: Shape[], seam: SeamMove, key: string, o: { gap?: number; sigma?: number; gain?: number } = {}): PassResult {
  const gain = o.gain ?? 1;
  let offBy = 0;
  let offSum = 0;
  let offN = 0;
  let moved = 0;
  const r1 = (v: number) => Math.round(v * 10) / 10;
  const sigmaFor = (pts: Vec2[], closed: boolean) => o.sigma ?? Math.max(6, perimeter(pts, closed) / 25);

  /** cur: the copy's points (its own place); target: the drawing's; off: copy - drawing. */
  const step1 = (cur: Vec2[], target: Vec2[], closed: boolean, off: Vec2, step: number): Vec2[] => {
    const smp = samplesOf(target, closed, step);
    const cs = smp.map((q) => at(cur, q));
    const err: Vec2[] = smp.map((q, k) => {
      const c = cs[k];
      const d = moveAt(c, seam);
      const t = at(target, q);
      return [t[0] - (c[0] + d[0] - off[0]), t[1] - (c[1] + d[1] - off[1])];
    });
    for (const v of err) {
      const len = Math.hypot(v[0], v[1]);
      offBy = Math.max(offBy, len);
      offSum += len;
      offN += 1;
    }
    const es = smoothAlong(cs, err, closed, sigmaFor(cs, closed));
    const runs = runsOf(target, closed, step);
    const D = fitToPoints(cur.length, smp, es, runs, smoothJoints(target, closed, runs));
    return cur.map((p, i) => {
      moved = Math.max(moved, gain * Math.hypot(D[i][0], D[i][1]));
      return [p[0] + gain * D[i][0], p[1] + gain * D[i][1]] as Vec2;
    });
  };

  const copies = shapes.filter((s) => s.drawIn && !s.drawIn.ghost);
  if (!copies.length) {
    const originals = shapes.filter((s) => inflating(s) && !s.drawIn);
    if (!originals.length) throw new Error('Nothing to correct: draw an outline first.');
    const box = boxOf(originals.flatMap((s) => worldContours(s).flatMap((c) => c.pts)));
    const span = Math.max(box.maxX - box.minX, box.maxY - box.minY);
    const offset: Vec2 = [box.maxX - box.minX + (o.gap ?? Math.max(20, span * 0.3)), 0];
    const step = Math.max(1, Math.min(4, span / 150));
    const group = newId();
    const made: Shape[] = [];
    for (const s of originals) {
      const cs = worldContours(s);
      // Long straight sides split (still straight) so they can take a bow.
      const target = cs.map((c) => splitLong(c.pts, c.closed, step));
      const contours: Contour[] = cs.map((c, k) => ({
        closed: c.closed,
        pts: step1(target[k], target[k], c.closed, [0, 0], step).map((p) => [p[0] + offset[0], p[1] + offset[1]] as Vec2),
      }));
      const info: DrawInInfo = { of: s.id, pass: 1, offset, target, settingsKey: key, step };
      made.push(pathShape(`${s.name} corrected`, contours, { role: roleOf(s), flat: s.flat, group, drawIn: info }));
      // The drawing inside the copy, dashed: what it should land on.
      made.push(pathShape(`${s.name} as drawn`, cs.map((c) => ({ closed: c.closed, pts: c.pts.map((p) => [p[0] + offset[0], p[1] + offset[1]] as Vec2) })), { role: 'construction', group, drawIn: { ...info, ghost: true, target: [] } }));
    }
    // Clamp areas go along unchanged (the plates hold them where they are), so
    // the copy inflates as the drawing does. Kept as ghosts: never corrected.
    for (const c of shapes.filter((x) => roleOf(x) === 'clamp' && !x.drawIn)) {
      const info: DrawInInfo = { of: c.id, pass: 1, offset, target: [], settingsKey: key, ghost: true };
      made.push({ ...c, id: newId(), group, matrix: multiply(translate(offset[0], offset[1]), c.matrix), drawIn: info });
    }
    for (const m of made) if (m.drawIn && !m.drawIn.ghost) m.drawIn.offBy = r1(offBy);
    return { shapes: [...shapes, ...made], copies: made.filter((m) => m.drawIn && !m.drawIn.ghost).length, pass: 1, offBy: r1(offBy), meanOff: r1(offSum / Math.max(1, offN)), moved: r1(moved) };
  }

  let pass = 1;
  const next = shapes.map((s) => {
    const info = s.drawIn;
    if (!info || info.ghost) return s;
    const contours: Contour[] = worldContours(s).map((c, k) => {
      const t = info.target[k];
      if (!t || t.length !== c.pts.length) return c;
      return { closed: c.closed, pts: step1(c.pts, t, c.closed, info.offset, info.step ?? 2) };
    });
    pass = info.pass + 1;
    const moved1 = pathShape(s.name, contours, { role: s.role, flat: s.flat, group: s.group });
    return { ...moved1, id: s.id, drawIn: { ...info, pass, settingsKey: key, offBy: r1(offBy) } };
  });
  return { shapes: next, copies: copies.length, pass, offBy: r1(offBy), meanOff: r1(offSum / Math.max(1, offN)), moved: r1(moved) };
}

/**
 * Has the drawing changed under the correction? Its original edited or
 * gone, or an outline added that the copy doesn't have: then the copy is
 * built again from the drawing. Null if it still fits.
 */
export function drawInStale(shapes: Shape[]): string | null {
  const copies = shapes.filter((s) => s.drawIn && !s.drawIn.ghost);
  if (!copies.length) return null;
  const of = new Set(copies.map((c) => c.drawIn!.of));
  for (const c of copies) {
    const o = shapes.find((s) => s.id === c.drawIn!.of);
    if (!o) return 'its original was deleted';
    const now = worldContours(o);
    const t = c.drawIn!.target;
    if (now.length !== t.length || now.some((k, i) => k.pts.length !== t[i].length || k.pts.some((p, j) => Math.hypot(p[0] - t[i][j][0], p[1] - t[i][j][1]) > 0.01))) return `${o.name} was changed`;
  }
  const added = shapes.find((s) => inflating(s) && !s.drawIn && !of.has(s.id));
  return added ? `${added.name} was added` : null;
}

/** The drawing without its correction (copies and their ghosts). */
export function withoutDrawIn(shapes: Shape[]): Shape[] {
  return shapes.filter((s) => !s.drawIn);
}

/** The 3D overlay in draw-in correction mode: on each inflated piece, the
 *  drawing it should land on (target) and the corrected outline. The
 *  original gets the corrected outline moved back onto it; the copy gets
 *  the drawing (its ghost) under it. */
/** Key colours in Inflate (Guy): the drawing yellow, the adjusted outline light blue. */
export const DRAW_IN_ORIGINAL = '#ffd43b';
export const DRAW_IN_ADJUSTED = '#2e8bff'; // light blue: red means a problem (Guy, s55)

export function drawInOverlay(shapes: Shape[]): { target: Vec2[][]; corrected: Vec2[][] } {
  const target: Vec2[][] = [];
  const corrected: Vec2[][] = [];
  const loops = (s: Shape) => worldContours(s).filter((c) => c.closed).map((c) => c.pts);
  const copies = shapes.filter((s) => s.drawIn && !s.drawIn.ghost);
  for (const s of shapes) {
    if (s.drawIn || roleOf(s) !== 'outline') continue;
    target.push(...loops(s));
  }
  for (const c of copies) {
    if (roleOf(c) !== 'outline') continue;
    corrected.push(...loops(c));
    const [ox, oy] = c.drawIn!.offset;
    const o = shapes.find((s) => s.id === c.drawIn!.of);
    if (o) target.push(...loops(o).map((l) => l.map((p) => [p[0] + ox, p[1] + oy] as Vec2)));
  }
  return { target, corrected };
}
