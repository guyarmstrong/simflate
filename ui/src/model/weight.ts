// Weight of the metal (F1): flat area less cut-outs × thickness × density ×
// 2 sheets. Taken from the drawing, so it doesn't depend on the solver:
// inflating stretches the sheet but doesn't change its mass. Weld lines and
// flat areas don't change it either. Frames, fittings and weld filler are not
// included.

import { signedArea } from './geometry';
import type { Piece } from './pieces';
import { panelType, solidGeom, type Solid } from './solids';

/** Stainless 1.4301 / 304, g/cm³ (EN 10088-1). The one place density lives
 *  until the metal library (F11) adds more metals. */
export const STAINLESS_DENSITY = 7.9;

/** Flat area of one sheet of a piece, mm². */
export function pieceAreaMm2(p: Piece): number {
  return Math.abs(signedArea(p.outer)) - p.holes.reduce((s, h) => s + Math.abs(signedArea(h)), 0);
}

/** Both sheets of one piece, kg. mm² × mm = mm³; × g/cm³ / 1e6 = kg. */
export function pieceWeightKg(p: Piece, thicknessMm: number, density = STAINLESS_DENSITY): number {
  return (2 * pieceAreaMm2(p) * thicknessMm * density) / 1e6;
}

export function weightKg(pieces: Piece[], thicknessMm: number, density = STAINLESS_DENSITY): number {
  return pieces.reduce((s, p) => s + pieceWeightKg(p, thicknessMm, density), 0);
}

/** "1.42 kg", "12.3 kg", "148 kg"; grams under 1 kg ("850 g"). */
export function fmtWeight(kg: number): string {
  if (!Number.isFinite(kg) || kg <= 0) return '–';
  if (kg < 1) return `${Math.round(kg * 1000)} g`;
  return `${kg < 10 ? kg.toFixed(2) : kg < 100 ? kg.toFixed(1) : Math.round(kg).toLocaleString('en-GB')} kg`;
}

/** Tooltip: what the figure is, and each piece's share when there are several. */
export function weightNote(pieces: Piece[], thicknessMm: number): string {
  const base = `Both sheets of stainless (${STAINLESS_DENSITY} g/cm³) at ${thicknessMm} mm: drawn area less cut-outs. Leaves out frames, fittings and weld filler.`;
  if (pieces.length < 2) return base;
  return `${base}\n${pieces.map((p, i) => `Piece ${i + 1}: ${fmtWeight(pieceWeightKg(p, thicknessMm))}`).join('\n')}`;
}

/** A 3D drawing's steel (s72: 2D and 3D forms alike): every panel that isn't
 *  open, one sheet each, as drawn, kg. Hidden solids left out. */
export function solidsWeightKg(solids: Solid[], thicknessMm: number, density = STAINLESS_DENSITY): number {
  let mm2 = 0;
  for (const s of solids) {
    if (s.hidden) continue;
    const g = solidGeom(s);
    g.faces.forEach((f, i) => {
      if (panelType(s, i) === 'open') return;
      // Newell: a flat polygon's area in 3D.
      let x = 0, y = 0, z = 0;
      for (let k = 0; k < f.length; k++) {
        const a = g.verts[f[k]], b = g.verts[f[(k + 1) % f.length]];
        x += (a[1] - b[1]) * (a[2] + b[2]);
        y += (a[2] - b[2]) * (a[0] + b[0]);
        z += (a[0] - b[0]) * (a[1] + b[1]);
      }
      mm2 += Math.hypot(x, y, z) / 2;
    });
  }
  return (mm2 * thicknessMm * density) / 1e6;
}

export const solidsWeightNote = (thicknessMm: number) => `Stainless (${STAINLESS_DENSITY} g/cm³) at ${thicknessMm} mm: every panel of the 3D drawing that isn't open, one sheet each, as drawn. Leaves out frames, fittings and weld filler.`;
