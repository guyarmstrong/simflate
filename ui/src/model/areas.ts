// Areas drawn under the lines, the same in Draft and in the 3D view before
// inflating (session 30, Guy):
//   material   the sheet being inflated: each piece, cut-outs left open (grey)
//   held       where it won't inflate: weld loops kept flat (light red).
//              Not clamps: the gap on Inflate decides what they do.
// Worked out as polygons, so overlapping areas make one area, never two
// layers on top of each other.

import pc from 'polygon-clipping';
import type { MultiPolygon, Polygon, Ring } from 'polygon-clipping';
import type { Vec2 } from './geometry';
import type { Clamp, Piece } from './pieces';

const ring = (pts: Vec2[]): Ring => [...pts.map(([x, y]) => [x, y] as [number, number]), [pts[0][0], pts[0][1]]];
const loopsOf = (mp: MultiPolygon): Vec2[][] => mp.flatMap((p) => p.map((r) => r.slice(0, -1).map(([x, y]) => [x, y] as Vec2)));

export function materialArea(pieces: Piece[]): MultiPolygon {
  const polys = pieces.map((p) => [ring(p.outer), ...p.holes.map(ring)] as Polygon);
  if (!polys.length) return [];
  return polys.length === 1 ? [polys[0]] : pc.union(polys[0], ...polys.slice(1));
}

const unionOf = (loops: Vec2[][]): MultiPolygon => {
  const polys = loops.filter((l) => l.length > 2).map((l) => [ring(l)] as Polygon);
  return polys.length ? pc.union(polys[0], ...polys.slice(1)) : [];
};

/** One plate's shape: its clamp areas joined, its holes cut out. A plate
 *  with only holes is a full plate (`full`, e.g. the material) less them.
 *  Null: nothing drawn on it, a full plate. */
export function plateArea(clamps: Clamp[], side: 'top' | 'bottom', full: MultiPolygon): MultiPolygon | null {
  const on = clamps.filter((c) => c.side === side || c.side === 'both');
  if (!on.length) return null;
  const solid = on.filter((c) => !c.hole).map((c) => c.pts);
  const holes = unionOf(on.filter((c) => c.hole).map((c) => c.pts));
  const base = solid.length ? unionOf(solid) : full;
  return holes.length ? pc.difference(base, holes) : base;
}

/** Weld loops kept flat (Inflate unticked), inside the material. Clamps
 *  never count here: what they hold depends on the gap set on Inflate. */
export function heldArea(pieces: Piece[]): MultiPolygon {
  const material = materialArea(pieces);
  const flats = pieces.flatMap((p) => p.flats ?? []);
  if (!material.length || !flats.length) return [];
  const fp = flats.map((f) => [ring(f)] as Polygon);
  return pc.intersection(material, pc.union(fp[0], ...fp.slice(1)));
}

/** Every ring of an area (outer and holes), for SVG paths drawn even-odd. */
export function areaLoops(mp: MultiPolygon): Vec2[][] {
  return loopsOf(mp);
}

/** An area's polygons as [outer, ...holes] rings (open: last ≠ first). */
export function areaPolygons(mp: MultiPolygon): Vec2[][][] {
  return mp.map((p) => p.map((r) => r.slice(0, -1).map(([x, y]) => [x, y] as Vec2)));
}

/** Signed distance to a plate's edge (+ inside), as the solver has it
 *  (plates.rs): areas joined (largest), holes cut out (smallest); no areas
 *  = a full plate. */
export function plateDepth(p: Vec2, solid: Vec2[][], holes: Vec2[][]): number {
  let d = solid.length ? -Infinity : Infinity;
  for (const l of solid) d = Math.max(d, signedDist(p, l));
  for (const h of holes) d = Math.min(d, -signedDist(p, h));
  return d;
}

function signedDist(p: Vec2, l: Vec2[]): number {
  let d = Infinity;
  let inside = false;
  for (let i = 0, j = l.length - 1; i < l.length; j = i++) {
    const a = l[j];
    const b = l[i];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
    d = Math.min(d, Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy));
  }
  return inside ? d : -d;
}

/** The largest edge radius that still changes a plate: half its widest part
 *  (sampled, as the solver caps it). Infinity: a plate with only holes. */
export function widestRadius(solid: Vec2[][], holes: Vec2[][]): number {
  if (!solid.length) return Infinity;
  const pts = [...solid, ...holes].flat();
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const n = 120;
  let best = 0;
  for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) best = Math.max(best, plateDepth([x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * j) / n], solid, holes));
  return best;
}

/** A plate's clamp loops, split into areas and holes. */
export function plateLoops(clamps: Clamp[], side: 'top' | 'bottom'): { solid: Vec2[][]; holes: Vec2[][] } | null {
  const on = clamps.filter((c) => c.side === side || c.side === 'both');
  if (!on.length) return null;
  return { solid: on.filter((c) => !c.hole).map((c) => c.pts), holes: on.filter((c) => c.hole).map((c) => c.pts) };
}
