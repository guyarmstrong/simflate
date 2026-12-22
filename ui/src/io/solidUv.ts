// Solids (s67): every panel laid flat in its own patch of the texture
// (crates/blown-core/src/solid_uv.rs), UVs 0-1 across the layout's longer
// side, `uvSpan` mm. Exports bake as for a flat pattern that size.

import type { Vec2 } from '../model/geometry';
import { hasSolidTig, setSolidTig } from '../viewer/tigBand';

/** The flat "outline" an export bakes a solid's layout against: its square. */
export function uvSquare(span: number): Vec2[][] {
  return [[[0, 0], [span, 0], [span, span], [0, span]]];
}

/** Outlines for an export: a solid's layout square, else the flat outlines.
 *  A solid with no weld bead known yet gets none (not one round the square). */
export function exportOutlines(geom: { uv: Float32Array; uvSpan?: number }, outlines: Vec2[][]): Vec2[][] {
  if (!geom.uvSpan) return outlines;
  if (!hasSolidTig(geom.uv)) {
    const n = geom.uv.length / 2;
    setSolidTig(geom.uv, { dist: new Float32Array(n).fill(1e4), along: new Float32Array(n) });
  }
  return uvSquare(geom.uvSpan);
}
