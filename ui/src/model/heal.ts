// Tidy up outlines whose parts touch. A shape built in Illustrator often walks
// through the same point twice: an island joined to the outside at one point,
// a lobe resting on a straight edge. The point is exact in Illustrator, but its
// clipboard rounds every move, so the touch arrives as a tiny crossing. Here,
// parts within `TOUCH_TOL` of each other share one exact point, a loop passing
// through a point twice is split into simple loops there, and copies and scraps
// are dropped. Loops that really cross stay crossed, and the weld check reports
// them. A drawing with no touches comes back unchanged.

import { distToSegment, signedArea, type Vec2 } from './geometry';

/** Parts of the outlines closer than this touch (mm). Well under a laser's cut width. */
export const TOUCH_TOL = 0.1;
/** Points this close along their own loop are neighbours, not a touch (mm).
 *  Without it the many short steps of a fine curve would all count. */
const NEIGHBOURS = 1;
/** Slivers smaller than this left by a split are dropped (mm²). */
const SLIVER = 2;
/** Open lines shorter than this are scraps, too small to weld (mm). */
const SCRAP = 0.5;

export interface HealLoop {
  shapeId: string;
  pts: Vec2[];
}

export interface Tidied {
  /** Points where a loop was split. */
  touches: number;
  /** Loops and weld lines drawn twice. */
  duplicates: number;
  /** Tiny stray lines. */
  scraps: number;
  /** Weld lines lying all along an outline's edge (kept: the edge is welded anyway). */
  onEdge?: number;
}

/** One vertex of a loop, or an end of an open line (`loop` < 0). */
interface Vert {
  loop: number;
  i: number;
  p: Vec2;
  /** Distance along its loop from the loop's start. */
  along: number;
}

export function heal(loops: HealLoop[], lines: HealLoop[]): { loops: HealLoop[]; lines: HealLoop[]; tidied: Tidied } {
  const tidied: Tidied = { touches: 0, duplicates: 0, scraps: 0 };
  const keptLines = lines.filter((l) => {
    const long = pathLength(l.pts) >= SCRAP;
    if (!long) tidied.scraps += 1;
    return long;
  });

  const perimeter = loops.map((l) => pathLength([...l.pts, l.pts[0]]));
  const verts: Vert[] = [];
  const alongOf: number[][] = loops.map(() => []);
  loops.forEach((l, k) => {
    let along = 0;
    l.pts.forEach((p, i) => {
      verts.push({ loop: k, i, p, along });
      alongOf[k].push(along);
      along += dist(p, l.pts[(i + 1) % l.pts.length]);
    });
  });
  keptLines.forEach((l, k) => {
    verts.push({ loop: -1 - 2 * k, i: 0, p: l.pts[0], along: 0 });
    verts.push({ loop: -2 - 2 * k, i: l.pts.length - 1, p: l.pts[l.pts.length - 1], along: 0 });
  });
  const neighbours = (a: Vert, b: { loop: number; along: number }) => {
    if (a.loop !== b.loop || a.loop < 0) return false;
    const d = Math.abs(a.along - b.along);
    return Math.min(d, perimeter[a.loop] - d) < NEIGHBOURS;
  };

  // Points that touch take the position of the first of them.
  const parent = verts.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const grid = new Map<string, number[]>();
  const cell = (p: Vec2) => [Math.floor(p[0] / TOUCH_TOL), Math.floor(p[1] / TOUCH_TOL)];
  verts.forEach((v, n) => {
    const [cx, cy] = cell(v.p);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const o of grid.get(`${cx + dx},${cy + dy}`) ?? []) {
          if (dist(v.p, verts[o].p) <= TOUCH_TOL && !neighbours(v, verts[o])) {
            const [a, b] = [find(n), find(o)];
            parent[Math.max(a, b)] = Math.min(a, b);
          }
        }
    const key = `${cx},${cy}`;
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key)!.push(n);
  });
  const at = verts.map((_, n) => verts[find(n)].p);
  const snapped = loops.map((l) => [...l.pts]);
  const snappedLines = keptLines.map((l) => [...l.pts]);
  verts.forEach((v, n) => {
    if (v.loop >= 0) snapped[v.loop][v.i] = at[n];
    else snappedLines[Math.floor((-1 - v.loop) / 2)][v.i] = at[n];
  });

  // A point resting on another part's straight stretch becomes a corner of it.
  const byX = verts.map((v, n) => ({ v, p: at[n] })).sort((a, b) => a.p[0] - b.p[0]);
  const firstAt = (x: number) => {
    let lo = 0;
    let hi = byX.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (byX[m].p[0] < x) lo = m + 1;
      else hi = m;
    }
    return lo;
  };
  const cornered = snapped.map((pts, k) => {
    const out: Vec2[] = [];
    pts.forEach((a, i) => {
      const b = pts[(i + 1) % pts.length];
      out.push(a);
      const adds: { t: number; p: Vec2 }[] = [];
      const [minX, maxX] = a[0] < b[0] ? [a[0], b[0]] : [b[0], a[0]];
      const [minY, maxY] = a[1] < b[1] ? [a[1], b[1]] : [b[1], a[1]];
      const l2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
      const here = { loop: k, along: alongOf[k][i] };
      for (let m = firstAt(minX - TOUCH_TOL); m < byX.length && byX[m].p[0] <= maxX + TOUCH_TOL; m++) {
        const { v, p } = byX[m];
        if (p[1] < minY - TOUCH_TOL || p[1] > maxY + TOUCH_TOL || same(p, a) || same(p, b) || neighbours(v, here)) continue;
        if (distToSegment(p, a, b) > TOUCH_TOL) continue;
        const t = ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / (l2 || 1);
        if (t > 0 && t < 1 && !adds.some((x) => same(x.p, p))) adds.push({ t, p });
      }
      adds.sort((x, y) => x.t - y.t);
      out.push(...adds.map((x) => x.p));
    });
    return out.filter((p, i) => !same(p, out[(i + out.length - 1) % out.length]));
  });

  // A loop passing through a point twice comes apart there.
  let out: HealLoop[] = [];
  cornered.forEach((pts, k) => {
    const walked: Vec2[] = [];
    for (const p of pts) {
      const seen = walked.findIndex((q) => same(q, p));
      if (seen < 0) {
        walked.push(p);
        continue;
      }
      const piece = walked.splice(seen + 1);
      tidied.touches += 1;
      if (Math.abs(signedArea(piece.length ? [p, ...piece] : [])) >= SLIVER) out.push({ shapeId: loops[k].shapeId, pts: [p, ...piece] });
    }
    if (walked.length >= 3) out.push({ shapeId: loops[k].shapeId, pts: walked });
  });

  // The same loop drawn twice (keep the first).
  const before = out.length;
  out = out.filter((a, i) => !out.slice(0, i).some((b) => sameLoop(a.pts, b.pts)));
  tidied.duplicates += before - out.length;

  // The same weld line drawn twice, or doubling back along itself.
  const seen = new Map<string, Vec2[][]>();
  const healedLines: HealLoop[] = [];
  snappedLines.forEach((raw, k) => {
    const pts = unfold(raw);
    if (pts.length < raw.length) tidied.duplicates += 1;
    const [s, e] = [pts[0], pts[pts.length - 1]];
    const ends = [`${s[0]},${s[1]}`, `${e[0]},${e[1]}`].sort().join('|');
    const twins = seen.get(ends) ?? [];
    if (twins.some((t) => pts.every((p) => nearPath(p, t)) && t.every((p) => nearPath(p, pts)))) {
      tidied.duplicates += 1;
      return;
    }
    seen.set(ends, [...twins, pts]);
    healedLines.push({ shapeId: keptLines[k].shapeId, pts });
  });

  return { loops: out, lines: healedLines, tidied };
}

/** A point inside a simple loop, clear of its edges: a point on the outline
 *  says nothing about what the loop sits inside when loops share points. */
export function insidePoint(poly: Vec2[]): Vec2 {
  const ys = [...new Set(poly.map((p) => p[1]))].sort((a, b) => a - b);
  if (ys.length < 2) return poly[0];
  const m = Math.floor((ys.length - 1) / 2);
  const y = (ys[m] + ys[m + 1]) / 2;
  const xs: number[] = [];
  for (let i = 0; i < poly.length; i++) {
    const [a, b] = [poly[i], poly[(i + 1) % poly.length]];
    if (a[1] > y !== b[1] > y) xs.push(a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1]));
  }
  xs.sort((a, b) => a - b);
  return xs.length >= 2 ? [(xs[0] + xs[1]) / 2, y] : poly[0];
}

const dist = (a: Vec2, b: Vec2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const same = (a: Vec2, b: Vec2) => a[0] === b[0] && a[1] === b[1];

function pathLength(pts: Vec2[]): number {
  let n = 0;
  for (let i = 1; i < pts.length; i++) n += dist(pts[i - 1], pts[i]);
  return n;
}

function nearPath(p: Vec2, path: Vec2[]): boolean {
  for (let i = 1; i < path.length; i++) if (distToSegment(p, path[i - 1], path[i]) <= TOUCH_TOL) return true;
  return false;
}

function sameLoop(a: Vec2[], b: Vec2[]): boolean {
  const [aa, ab] = [Math.abs(signedArea(a)), Math.abs(signedArea(b))];
  if (Math.abs(aa - ab) > 0.01 * Math.max(aa, ab)) return false;
  return a.every((p) => nearPath(p, [...b, b[0]])) && b.every((p) => nearPath(p, [...a, a[0]]));
}

/** A line that turns right back along its last stretch is drawn twice: cut the return. */
function unfold(pts: Vec2[]): Vec2[] {
  const out = [...pts];
  for (let i = 1; i + 1 < out.length; ) {
    const [a, b, c] = [out[i - 1], out[i], out[i + 1]];
    const [ux, uy, vx, vy] = [b[0] - a[0], b[1] - a[1], c[0] - b[0], c[1] - b[1]];
    const back = ux * vx + uy * vy < 0 && distToSegment(c, a, b) <= TOUCH_TOL;
    if (back) out.splice(i + 1, 1);
    else i++;
  }
  return out;
}
