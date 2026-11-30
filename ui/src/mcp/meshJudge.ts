// Is the mesh fine enough for each piece's narrow parts? (session 41, Guy)
//
// The mesh has a fixed number of points for the whole drawing (draft / medium
// / final / xfine), spread evenly over every piece's area. A narrow stroke
// with only a few triangles across can't bend into a round section, so it
// stays nearly flat (Guy: the letter B in a whole word). But not every narrow
// part matters: the tip of a pointy star is narrow near its corner whatever
// the mesh, and never inflates fully — that's expected. So narrow cells are
// split into
//   tips:    within a wedge's narrow end, next to an acute corner — ignore;
//   strokes: narrow elsewhere (bars, bowls, thin arms) — need a finer mesh
//            once they are a real share of the piece.
// Widths come from a grid inside each piece: the distance to the nearest
// weld (outline, cut-out, weld line), and each cell's local width is the
// biggest circle inside the piece that covers it.

import { signedArea, type Vec2 } from '../model/geometry';
import type { Piece } from '../model/pieces';
import type { Quality } from '../model/presets';
import { meshSpacingMm } from '../model/tucks';

/** Triangles across a stroke for it to inflate into a round section.
 *  Measured (session 41, a B with 60 mm bars, same pressure): roundness 0.32
 *  at 4.3 across, 0.39 at 6.4, 0.51 at 9.6, 0.02 at 1. */
export const TRIS_ACROSS = 8;
/** Strokes narrower than that over this share of a piece's area: flag it. */
const STROKE_SHARE = 0.03;
/** Corners sharper than this (interior angle) make tips. */
const TIP_ANGLE = 100;
const QUALITIES: Quality[] = ['draft', 'medium', 'final', 'xfine'];

interface Grid {
  x0: number;
  y0: number;
  h: number;
  nx: number;
  ny: number;
  /** Distance to the nearest weld; -1 outside the piece. */
  d: Float32Array;
  /** Local width (mm); 0 outside. */
  w: Float32Array;
  /** 1 tip, 2 stroke (narrow cells only). */
  kind: Uint8Array;
}

function inside(p: Vec2, poly: Vec2[]): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

function segDist(p: Vec2, a: Vec2, b: Vec2): number {
  const vx = b[0] - a[0], vy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / (vx * vx + vy * vy || 1)));
  return Math.hypot(p[0] - a[0] - t * vx, p[1] - a[1] - t * vy);
}

/** Acute corners of the closed loops (apex, its interior angle in degrees). */
function sharpCorners(pc: Piece): { at: Vec2; deg: number }[] {
  const out: { at: Vec2; deg: number }[] = [];
  const loops = [pc.outer, ...pc.holes];
  for (const [li, l] of loops.entries()) {
    const n = l.length;
    if (n < 3) continue;
    // The inside of the piece: left of the outer's travel when it runs anticlockwise; holes the other way.
    const ccw = signedArea(l) > 0;
    const sideSign = (li === 0 ? 1 : -1) * (ccw ? 1 : -1);
    for (let i = 0; i < n; i++) {
      const a = l[(i + n - 1) % n], b = l[i], c = l[(i + 1) % n];
      const u = [a[0] - b[0], a[1] - b[1]], v = [c[0] - b[0], c[1] - b[1]];
      const lu = Math.hypot(u[0], u[1]), lv = Math.hypot(v[0], v[1]);
      if (lu < 1e-9 || lv < 1e-9) continue;
      const ang = (Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / (lu * lv)))) * 180) / Math.PI;
      // Convex for the piece (pointing out of it): the turn at b goes the inside's way.
      const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
      if (cross * sideSign > 0 && ang < TIP_ANGLE) out.push({ at: b, deg: ang });
    }
  }
  return out;
}

function gridOf(pc: Piece, spacing: number): Grid {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pc.outer) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  // Fine enough to see a stroke a few triangles wide; at most ~40 000 cells.
  const area = Math.max((x1 - x0) * (y1 - y0), 1e-6);
  const h = Math.max(spacing / 3, Math.sqrt(area / 40000));
  const nx = Math.max(1, Math.ceil((x1 - x0) / h));
  const ny = Math.max(1, Math.ceil((y1 - y0) / h));
  const segs: [Vec2, Vec2][] = [];
  for (const l of [pc.outer, ...pc.holes]) for (let i = 0; i < l.length; i++) segs.push([l[i], l[(i + 1) % l.length]]);
  // Weld lines pin the sheets together too: they narrow what can inflate.
  for (const s of pc.seams) for (let i = 0; i + 1 < s.length; i++) segs.push([s[i], s[i + 1]]);
  for (const f of pc.flats ?? []) segs.push([f[f.length - 1], f[0]]);
  const d = new Float32Array(nx * ny).fill(-1);
  // Segments into buckets so each cell only checks nearby ones.
  const B = Math.max(h * 6, (Math.max(x1 - x0, y1 - y0) || 1) / 24);
  const bx = Math.ceil((x1 - x0) / B) + 1, by = Math.ceil((y1 - y0) / B) + 1;
  const buckets: number[][] = Array.from({ length: bx * by }, () => []);
  segs.forEach(([a, b], k) => {
    const i0 = Math.floor((Math.min(a[0], b[0]) - x0) / B), i1 = Math.floor((Math.max(a[0], b[0]) - x0) / B);
    const j0 = Math.floor((Math.min(a[1], b[1]) - y0) / B), j1 = Math.floor((Math.max(a[1], b[1]) - y0) / B);
    for (let i = Math.max(0, i0); i <= Math.min(bx - 1, i1); i++) for (let j = Math.max(0, j0); j <= Math.min(by - 1, j1); j++) buckets[j * bx + i].push(k);
  });
  const nearest = (p: Vec2): number => {
    const ci = Math.floor((p[0] - x0) / B), cj = Math.floor((p[1] - y0) / B);
    let best = Infinity;
    for (let r = 0; r < Math.max(bx, by); r++) {
      // Ring r of buckets; stop once nothing closer can be beyond it.
      if (best < (r - 1) * B) break;
      for (let i = ci - r; i <= ci + r; i++)
        for (let j = cj - r; j <= cj + r; j++) {
          if (Math.max(Math.abs(i - ci), Math.abs(j - cj)) !== r || i < 0 || j < 0 || i >= bx || j >= by) continue;
          for (const k of buckets[j * bx + i]) best = Math.min(best, segDist(p, segs[k][0], segs[k][1]));
        }
    }
    return best;
  };
  const flats = pc.flats ?? [];
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const p: Vec2 = [x0 + (i + 0.5) * h, y0 + (j + 0.5) * h];
      if (!inside(p, pc.outer) || pc.holes.some((l) => inside(p, l)) || flats.some((l) => inside(p, l))) continue;
      d[j * nx + i] = nearest(p);
    }
  // Local width: each ridge cell (a local top of the distance) paints its
  // circle with its diameter, biggest first.
  const w = new Float32Array(nx * ny);
  const ridge: number[] = [];
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const v = d[j * nx + i];
      if (v < 0) continue;
      // On the middle line: a top across at least one direction (a tapering
      // arm's middle rises along it, so it's never a top in every direction).
      const at = (ii: number, jj: number) => (ii >= 0 && jj >= 0 && ii < nx && jj < ny ? d[jj * nx + ii] : -1);
      const mid = [
        [1, 0],
        [0, 1],
        [1, 1],
        [1, -1],
      ].some(([di, dj]) => v >= at(i + di, j + dj) - 1e-6 && v >= at(i - di, j - dj) - 1e-6);
      if (mid) ridge.push(j * nx + i);
    }
  ridge.sort((a, b) => d[b] - d[a]);
  for (const c of ridge) {
    const r = d[c], ci = c % nx, cj = Math.floor(c / nx);
    const rc = Math.ceil(r / h);
    for (let j = Math.max(0, cj - rc); j <= Math.min(ny - 1, cj + rc); j++)
      for (let i = Math.max(0, ci - rc); i <= Math.min(nx - 1, ci + rc); i++) {
        const k = j * nx + i;
        if (d[k] < 0 || w[k] > 0) continue;
        if (Math.hypot((i - ci) * h, (j - cj) * h) <= r + h) w[k] = 2 * r;
      }
  }
  // Any cell the circles missed (grid steps): its neighbours' width.
  for (let pass = 0; pass < 3; pass++)
    for (let k = 0; k < w.length; k++) {
      if (d[k] < 0 || w[k] > 0) continue;
      const i = k % nx, j = Math.floor(k / nx);
      let best = 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) if (i + di >= 0 && j + dj >= 0 && i + di < nx && j + dj < ny) best = Math.max(best, w[(j + dj) * nx + i + di]);
      if (best > 0) w[k] = best;
    }
  for (let k = 0; k < w.length; k++) if (d[k] >= 0 && w[k] === 0) w[k] = 2 * d[k];
  return { x0, y0, h, nx, ny, d, w, kind: new Uint8Array(nx * ny) };
}

export interface PieceMeshCheck {
  piece: number;
  /** Narrowest stroke (a typical narrow width there), mm. */
  narrowest_stroke_mm?: number;
  /** Triangles across that stroke at the chosen mesh. */
  triangles_across?: number;
  /** Share of the piece's area in strokes too narrow for the mesh, %. */
  narrow_strokes_pct: number;
  /** Share in narrow tips by sharp corners, %: expected, ignore. */
  narrow_tips_pct: number;
  verdict: 'ok' | 'too coarse';
}

export interface MeshCheck {
  mesh: Quality;
  spacing_mm: number;
  pieces: PieceMeshCheck[];
  advice?: string;
  grids: Grid[];
}

/** Narrow parts of every piece at a mesh, with advice. */
export function meshCheck(pieces: Piece[], quality: Quality, effective: (q: Quality) => Quality = (q) => q): MeshCheck {
  const spacing = meshSpacingMm(pieces, effective(quality));
  const need = TRIS_ACROSS * spacing;
  const grids: Grid[] = [];
  const out: PieceMeshCheck[] = [];
  let worstStroke = Infinity;
  pieces.forEach((pc, idx) => {
    const g = gridOf(pc, spacing);
    grids.push(g);
    const corners = sharpCorners(pc);
    let inside = 0, tips = 0, strokes = 0;
    const strokeW: number[] = [];
    for (let k = 0; k < g.w.length; k++) {
      if (g.d[k] < 0) continue;
      inside++;
      if (g.w[k] >= need) continue;
      const p: Vec2 = [g.x0 + ((k % g.nx) + 0.5) * g.h, g.y0 + (Math.floor(k / g.nx) + 0.5) * g.h];
      // In the narrow end of a corner's wedge: within need / (2 sin(angle / 2))
      // of the apex, AND as wide as the wedge itself makes it there
      // (2 · distance · sin(angle / 2)). A bar of even width running on from a
      // square corner is narrower than its corner's wedge: a stroke, not a tip.
      const tip = corners.some((c) => {
        const dist = Math.hypot(p[0] - c.at[0], p[1] - c.at[1]);
        const sh = Math.sin(((c.deg * Math.PI) / 180) / 2);
        return dist <= (1.15 * need) / (2 * sh) + 2 * g.h && g.w[k] >= 0.6 * 2 * Math.max(0, dist - 2 * g.h) * sh;
      });
      if (tip) {
        tips++;
        g.kind[k] = 1;
      } else {
        strokes++;
        g.kind[k] = 2;
        strokeW.push(g.w[k]);
      }
    }
    const share = inside ? strokes / inside : 0;
    strokeW.sort((a, b) => a - b);
    const typical = strokeW.length ? strokeW[Math.floor(strokeW.length * 0.5)] : undefined;
    const bad = share >= STROKE_SHARE;
    if (bad && typical !== undefined) worstStroke = Math.min(worstStroke, typical);
    out.push({
      piece: idx + 1,
      ...(typical !== undefined && strokes ? { narrowest_stroke_mm: Math.round(typical * 10) / 10, triangles_across: Math.round((typical / spacing) * 10) / 10 } : {}),
      narrow_strokes_pct: Math.round(share * 1000) / 10,
      narrow_tips_pct: inside ? Math.round((tips / inside) * 1000) / 10 : 0,
      verdict: bad ? 'too coarse' : 'ok',
    });
  });
  let advice: string | undefined;
  if (Number.isFinite(worstStroke)) {
    const fine = QUALITIES.slice(QUALITIES.indexOf(quality) + 1).find((q) => meshSpacingMm(pieces, effective(q)) * TRIS_ACROSS <= worstStroke && effective(q) === q);
    advice = fine
      ? `Narrow strokes have under ${TRIS_ACROSS} triangles across and will stay flatter than they should: use quality "${fine}". The mesh's points are shared by every piece in the drawing, so a whole word gets fewer per letter.`
      : `Narrow strokes are too thin for even the finest mesh this solver offers with this many pieces: inflate the narrow piece on its own (fewer pieces share the mesh), draw it bigger, or use the Steel solver (X fine).`;
  }
  const hasTips = out.some((p) => p.narrow_tips_pct > 0);
  if (hasTips) advice = (advice ? advice + ' ' : '') + 'Narrow tips at sharp corners never inflate fully: that is expected, ignore them.';
  return { mesh: quality, spacing_mm: Math.round(spacing * 10) / 10, pieces: out, ...(advice ? { advice } : {}), grids };
}

/** After a run: how round the narrow strokes came out. A welded strip of
 *  flat width w inflated fully round is a circle of circumference 2w: each
 *  sheet rises w / π. Roundness = the stroke's height over that (1 = round).
 *  Too few triangles across can't make the curve, so it stays far lower; a
 *  stroke with no mesh points inside at all (only weld points) is flat.
 *  `pts`: flat x, y (drawing mm, lined up) and height |z| of each non-weld mesh point. */
export interface StrokeResult {
  piece: number;
  /** Median over the strokes' middle lines; 1 = fully round. */
  stroke_roundness: number;
  /** The same for the piece's wide parts (for comparison), when it has any. */
  wide_roundness?: number;
  verdict: string;
}
export function strokeHeights(check: MeshCheck, pieces: Piece[], pts: { x: number; y: number; z: number }[]): StrokeResult[] {
  const out: StrokeResult[] = [];
  // s52 newcomer: small leaves with a midrib came out flat at every quality; the cause was a
  // 1 mm sheet over ~70 mm chambers, not the mesh. Short codes per piece; the why once (strokeAdvice).
  const FLAT = 'flat';
  pieces.forEach((_pc, idx) => {
    const g = check.grids[idx];
    const pr = check.pieces[idx];
    if (!g || !pr || pr.verdict !== 'too coarse') return;
    const stroke: number[] = [];
    const wide: number[] = [];
    for (const p of pts) {
      const i = Math.floor((p.x - g.x0) / g.h), j = Math.floor((p.y - g.y0) / g.h);
      if (i < 0 || j < 0 || i >= g.nx || j >= g.ny) continue;
      const k = j * g.nx + i;
      if (g.d[k] < 0 || g.d[k] < 0.35 * g.w[k]) continue; // middle lines only: where the height shows
      const round = p.z / (g.w[k] / Math.PI);
      if (g.kind[k] === 2) stroke.push(round);
      else if (g.kind[k] === 0) wide.push(round);
    }
    const med = (a: number[]) => (a.sort((x, y) => x - y), a[Math.floor(a.length / 2)]);
    const r2 = (v: number) => Math.round(v * 100) / 100;
    if (!stroke.length) {
      out.push({ piece: idx + 1, stroke_roundness: 0, verdict: 'flat: no mesh points inside the strokes (raise quality)' });
      return;
    }
    const sr = med(stroke);
    const wr = wide.length ? med(wide) : undefined;
    // Judged against round, and against the piece's own wide parts when it
    // has them (a run at low pressure leaves everything low; that isn't the mesh).
    const behind = wr === undefined || sr < 0.6 * wr;
    const verdict =
      sr < 0.3 && behind
        ? FLAT
        : sr < 0.45 && behind
          ? 'a little flat'
          : 'fine';
    out.push({ piece: idx + 1, stroke_roundness: r2(sr), ...(wr !== undefined ? { wide_roundness: r2(wr) } : {}), verdict });
  });
  return out;
}

/** Said once under the per-piece rows, only when some came out flat. */
export function strokeAdvice(rows: StrokeResult[]): string | undefined {
  if (!rows.some((r) => r.verdict !== 'fine')) return undefined;
  return 'Flat strokes have two usual causes. 1) The sheet is stiff for the size: a weld line inside a small piece splits it into narrow chambers that a thick sheet barely bends (a leaf 110 mm wide with a midrib at 1 mm). Try thicknessMm lower (0.5), more pressure, or no weld inside. 2) Too few triangles across (check_drawing mesh_check): raise quality. If raising quality changed nothing, it is 1).';
}

/** Without the grids (for the tool answer). */
export function meshCheckView(c: MeshCheck) {
  const { grids: _g, ...rest } = c;
  return rest;
}
