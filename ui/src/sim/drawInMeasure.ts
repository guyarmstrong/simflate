// Draw-in correction: read the last live run's seam movement (see model/drawIn.ts).
// The solver's points are centred on the piece (mm); the flat first frame is
// matched back onto the drawing to put them in drawing coordinates.

import { useSim } from './simStore';
import { buildPieces } from '../model/pieces';
import { densify, type SeamMove } from '../model/drawIn';
import type { Vec2 } from '../model/geometry';
import type { Shape } from '../model/shapes';

/** `at`: the frame to measure (default the last). */
export function seamMoveFromRun(shapes: Shape[], at?: number): SeamMove & { fit: number; flatZ: number } {
  const s = useSim.getState();
  if (s.source !== 'live' || !s.mesh) throw new Error('Inflate the drawing first: the correction measures the last run.');
  if (s.reference) throw new Error('The Reference solver keeps its own mesh: run the correction on Fast or Balanced.');
  if (s.status === 'running' || s.status === 'meshing') throw new Error('The run is still going: stop it or let it settle first.');
  if (s.frames.length < 2) throw new Error('The run has no inflated frames yet.');
  const f0 = s.frames[0];
  const fN = s.frames[Math.max(1, Math.min(s.frames.length - 1, at ?? s.frames.length - 1))];
  const idx: number[] = [];
  for (let i = 0; i < s.mesh.vertexCount; i++) if (s.mesh.weld[i]) idx.push(i);
  if (!idx.length) throw new Error('No seam points in the run.');

  // The drawing's welds, densified, to place the flat frame on it.
  const lines: Vec2[] = [];
  for (const p of buildPieces(shapes).pieces) {
    for (const c of [p.outer, ...p.holes]) lines.push(...densify(c, true, 0.5));
    for (const c of p.seams) lines.push(...densify(c, false, 0.5));
  }
  if (!lines.length) throw new Error('The drawing has no outline.');
  const box = (pts: Vec2[]) => {
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
    for (const [x, y] of pts) {
      a = Math.min(a, x); b = Math.min(b, y); c = Math.max(c, x); d = Math.max(d, y);
    }
    return [(a + c) / 2, (b + d) / 2] as Vec2;
  };
  let flatZ = 0;
  const flat: Vec2[] = idx.map((i) => {
    flatZ = Math.max(flatZ, Math.abs(f0[i * 3 + 2]));
    return [f0[i * 3], f0[i * 3 + 1]];
  });
  const cd = box(lines);
  const cf = box(flat);
  let off: Vec2 = [cd[0] - cf[0], cd[1] - cf[1]];
  // Two nudges onto the nearest drawn point (grid lookup).
  const cell = 5;
  const grid = new Map<string, Vec2[]>();
  for (const p of lines) {
    const k = `${Math.floor(p[0] / cell)},${Math.floor(p[1] / cell)}`;
    (grid.get(k) ?? grid.set(k, []).get(k)!).push(p);
  }
  const nearest = (p: Vec2): Vec2 | null => {
    const gx = Math.floor(p[0] / cell);
    const gy = Math.floor(p[1] / cell);
    let best: Vec2 | null = null;
    let bd = Infinity;
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const q of grid.get(`${gx + dx},${gy + dy}`) ?? []) {
          const d = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2;
          if (d < bd) { bd = d; best = q; }
        }
    return best;
  };
  let fit = 0;
  for (let it = 0; it < 3; it++) {
    let sx = 0, sy = 0, n = 0, e = 0;
    for (const p of flat) {
      const w: Vec2 = [p[0] + off[0], p[1] + off[1]];
      const q = nearest(w);
      if (!q) continue;
      sx += q[0] - w[0]; sy += q[1] - w[1]; n += 1;
      e += Math.hypot(q[0] - w[0], q[1] - w[1]);
    }
    if (!n) break;
    fit = e / n;
    if (it < 2) off = [off[0] + sx / n, off[1] + sy / n];
  }
  const rest = flat.map((p) => [p[0] + off[0], p[1] + off[1]] as Vec2);
  // Every drawn weld needs seam points beside it: otherwise this run was of
  // an earlier drawing (e.g. before the corrected copy was added).
  const rgrid = new Map<string, number>();
  for (const p of rest) {
    const k = `${Math.floor(p[0] / cell)},${Math.floor(p[1] / cell)}`;
    rgrid.set(k, (rgrid.get(k) ?? 0) + 1);
  }
  let missing = 0;
  for (const p of lines) {
    const gx = Math.floor(p[0] / cell);
    const gy = Math.floor(p[1] / cell);
    let hit = false;
    for (let dx = -2; dx <= 2 && !hit; dx++) for (let dy = -2; dy <= 2 && !hit; dy++) hit = rgrid.has(`${gx + dx},${gy + dy}`);
    if (!hit) missing += 1;
  }
  if (missing > lines.length * 0.02) throw new Error('The last run was of a different drawing: inflate again first.');
  const move = idx.map((i) => [fN[i * 3] - f0[i * 3], fN[i * 3 + 1] - f0[i * 3 + 1]] as Vec2);
  return { rest, move, fit: Math.round(fit * 100) / 100, flatZ: Math.round(flatZ * 100) / 100 };
}
