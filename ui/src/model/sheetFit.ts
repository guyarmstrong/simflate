// Fitting a flat piece onto a sheet (Guy, s58): kept as drawn when it fits,
// else a quarter turn, else whatever angle fits best. Shared by the wizard's
// Show sheets view and the DXF/SVG nesting, so both turn a piece the same way.

import pc from 'polygon-clipping';
import type { MultiPolygon, Ring } from 'polygon-clipping';
import type { P2 } from './unfold';

export interface SheetFit {
  /** Turn applied to the piece, radians (anticlockwise). */
  angle: number;
  /** Its box once turned: low corner and size. */
  x0: number;
  y0: number;
  w: number;
  h: number;
  /** Fits inside the sheet less its edge gap. */
  fits: boolean;
}

export const turnP = (p: P2, a: number): P2 => {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [p[0] * c - p[1] * s, p[0] * s + p[1] * c];
};

function at(pts: P2[], a: number, iw: number, ih: number) {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of pts) {
    const [x, y] = turnP(p, a);
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  if (!pts.length) x0 = y0 = x1 = y1 = 0;
  const w = x1 - x0;
  const h = y1 - y0;
  return { angle: a, x0, y0, w, h, fits: w <= iw + 1e-6 && h <= ih + 1e-6, score: Math.max(w / iw, h / ih) };
}

export function sheetFit(pts: P2[], sheetW: number, sheetH: number, gap: number): SheetFit {
  const iw = Math.max(1, sheetW - 2 * gap);
  const ih = Math.max(1, sheetH - 2 * gap);
  const a0 = at(pts, 0, iw, ih);
  // Long side along the sheet's long side first, as the nesting always did.
  const quarter = at(pts, Math.PI / 2, iw, ih);
  const [first, second] = (a0.w < a0.h) === sheetW >= sheetH ? [quarter, a0] : [a0, quarter];
  let best = first.fits ? first : second.fits ? second : null;
  if (!best) {
    // Every degree, then tenths round the best.
    best = a0.score <= quarter.score ? a0 : quarter;
    for (let d = 1; d < 180; d++) {
      const t = at(pts, (d * Math.PI) / 180, iw, ih);
      if (t.score < best.score) best = t;
    }
    const mid = best.angle;
    for (let d = -10; d <= 10; d++) {
      const t = at(pts, mid + (d * Math.PI) / 1800, iw, ih);
      if (t.score < best.score) best = t;
    }
  }
  const { angle, x0, y0, w, h, fits } = best;
  return { angle, x0, y0, w, h, fits };
}

/** The sheet drawn round a piece (its own frame), centred on it, and red
 *  hatching on any part that hangs over its edge (Guy, s58). */
export function sheetAround(outline: P2[][], sheetW: number, sheetH: number, gap: number, spacing: number): { rect: P2[]; hatch: [P2, P2][]; fits: boolean } {
  const f = sheetFit(outline.flat(), sheetW, sheetH, gap);
  const cx = f.x0 + f.w / 2;
  const cy = f.y0 + f.h / 2;
  const back = (p: P2) => turnP(p, -f.angle);
  const rectT: P2[] = [
    [cx - sheetW / 2, cy - sheetH / 2],
    [cx + sheetW / 2, cy - sheetH / 2],
    [cx + sheetW / 2, cy + sheetH / 2],
    [cx - sheetW / 2, cy + sheetH / 2],
  ];
  const rect = rectT.map(back);
  const hatch: [P2, P2][] = [];
  const outside = outline.flat().some((p) => {
    const [x, y] = turnP(p, f.angle);
    return x < rectT[0][0] - 1e-6 || x > rectT[1][0] + 1e-6 || y < rectT[0][1] - 1e-6 || y > rectT[2][1] + 1e-6;
  });
  if (!outside) return { rect, hatch, fits: f.fits };
  // The overhang, worked out in the turned frame where the sheet is square on.
  const snap = (v: number) => Math.round(v * 1e4) / 1e4;
  const ring = (r: P2[]): Ring => r.map((p) => turnP(p, f.angle)).map(([x, y]) => [snap(x), snap(y)] as [number, number]);
  let over: MultiPolygon = [];
  try {
    const piece = outline.slice(1).reduce<MultiPolygon>((acc, r) => pc.xor(acc, [ring(r)]), [[ring(outline[0])]]);
    over = pc.difference(piece, [rectT.map(([x, y]) => [snap(x), snap(y)] as [number, number])]);
  } catch {
    return { rect, hatch, fits: false };
  }
  const edges: [P2, P2][] = [];
  let lo = Infinity;
  let hi = -Infinity;
  for (const poly of over)
    for (const r of poly)
      for (let i = 0; i + 1 < r.length; i++) {
        const a = r[i] as P2;
        const b = r[i + 1] as P2;
        edges.push([a, b]);
        lo = Math.min(lo, a[0] - a[1]);
        hi = Math.max(hi, a[0] - a[1]);
      }
  // Lines x - y = k at 45 degrees, kept where they are inside the overhang.
  for (let k = Math.ceil(lo / spacing) * spacing; k <= hi; k += spacing) {
    const ts: number[] = [];
    for (const [a, b] of edges) {
      const da = a[0] - a[1] - k;
      const db = b[0] - b[1] - k;
      if (da > 0 === db > 0) continue;
      const t = da / (da - db);
      ts.push(a[0] + (b[0] - a[0]) * t);
    }
    ts.sort((p, q) => p - q);
    for (let i = 0; i + 1 < ts.length; i += 2) hatch.push([back([ts[i], ts[i] - k]), back([ts[i + 1], ts[i + 1] - k])]);
  }
  return { rect, hatch, fits: false };
}
