// Flat patterns as a laser DXF (session 57): pieces nested on sheets.
// Layers: CUT (outlines, relief circles), BEND (dashed, "DOWN 90°"), MARK
// (seam letters, piece names, grain, rigid lines if on, the sheet edges).
// AutoCAD R12, mm.

import { unfold, type FlatPattern, type FlatPieceOut, type FlatSettings, type P2 } from '../model/unfold';
import type { Solid } from '../model/solids';
import { sheetFit, turnP } from '../model/sheetFit';

const num = (v: number) => (Math.abs(v) < 1e-9 ? '0' : String(Math.round(v * 10000) / 10000));

export interface NestPart {
  label: string;
  piece: FlatPieceOut;
  /** Turned to fit (radians): a quarter, or any angle when only that fits (s58). */
  angle: number;
  /** Its box's low corner once turned, in its own frame. */
  bx: number;
  by: number;
  /** Where its bounding box's low corner goes, and on which sheet. */
  x: number;
  y: number;
  sheet: number;
  /** Size as placed (after any turn). */
  w: number;
  h: number;
}

export interface Nested {
  parts: NestPart[];
  sheets: number;
  sheetW: number;
  sheetH: number;
  /** Pieces bigger than the sheet (placed alone, sticking out). */
  tooBig: string[];
  /** Where each sheet starts across the drawing: sheets side by side, far
   *  enough apart that a part sticking out of one never lands on the next. */
  sheetX: number[];
  /** The first pattern's settings (what the export carries). */
  settings?: FlatSettings;
}


/** Shelf nesting: biggest first, rows across the sheet, a new sheet when full. */
export function nest(items: { label: string; piece: FlatPieceOut }[], sheetW: number, sheetH: number, gap: number): Nested {
  const parts: NestPart[] = [];
  const tooBig: string[] = [];
  const sized = items.map((it) => {
    const f = sheetFit(it.piece.outline.flat(), sheetW, sheetH, gap);
    return { ...it, angle: f.angle, bx: f.x0, by: f.y0, w: f.w, h: f.h, fits: f.fits };
  });
  sized.sort((a, b) => b.h - a.h || b.w - a.w);
  let sheet = 0;
  let x = gap;
  let y = gap;
  let rowH = 0;
  for (const it of sized) {
    if (!it.fits) tooBig.push(it.label);
    if (x > gap && x + it.w + gap > sheetW) {
      x = gap;
      y += rowH + gap;
      rowH = 0;
    }
    if (y > gap && y + it.h + gap > sheetH) {
      sheet += 1;
      x = gap;
      y = gap;
      rowH = 0;
    }
    parts.push({ label: it.label, piece: it.piece, angle: it.angle, bx: it.bx, by: it.by, x, y, sheet, w: it.w, h: it.h });
    x += it.w + gap;
    rowH = Math.max(rowH, it.h);
  }
  const sheets = parts.length ? sheet + 1 : 0;
  const sheetX: number[] = [];
  let at = 0;
  for (let i = 0; i < sheets; i++) {
    sheetX.push(at);
    const reach = Math.max(sheetW, ...parts.filter((p) => p.sheet === i).map((p) => p.x + p.w + gap));
    at += reach + 200;
  }
  return { parts, sheets, sheetW, sheetH, tooBig, sheetX };
}

/** Every piece of these patterns, copies included, nested by the first pattern's sheet. */
/** A pattern to draw; `only`: just these pieces (by index). */
export interface FlatJob {
  solid: Solid;
  pattern: FlatPattern;
  only?: number[];
}

export function nestPatterns(list: FlatJob[]): Nested {
  const items: { label: string; piece: FlatPieceOut }[] = [];
  for (const { solid, pattern, only } of list) {
    const r0 = unfold(solid, pattern);
    const r = { ...r0, pieces: only ? r0.pieces.filter((p) => only.includes(p.index)) : r0.pieces };
    const n = Math.max(1, Math.round(pattern.settings.copies));
    for (let c = 0; c < n; c++) for (const p of r.pieces) items.push({ label: `${solid.name} · ${pattern.name} · ${p.name}${n > 1 ? ` (${c + 1} of ${n})` : ''}`, piece: p });
  }
  const st = list[0]?.pattern.settings;
  return { ...nest(items, st?.sheetW ?? 2500, st?.sheetH ?? 1250, st?.partGap ?? 10), settings: st };
}

/** Where a piece's own point lands on the sheets. */
export function placer(p: NestPart, n: Nested): (q: P2) => P2 {
  const ox = n.sheetX[p.sheet] ?? 0;
  return (q: P2): P2 => {
    const [rx, ry] = turnP(q, p.angle);
    return [ox + p.x + rx - p.bx, p.y + ry - p.by];
  };
}

/** The DXF text. */
export function buildFlatDxf(list: FlatJob[]): string {
  const n = nestPatterns(list);
  const L: string[] = [];
  const g = (code: number, value: string | number) => L.push(String(code), typeof value === 'number' ? num(value) : value);
  g(0, 'SECTION'); g(2, 'HEADER'); g(9, '$ACADVER'); g(1, 'AC1009'); g(9, '$INSUNITS'); g(70, 4); g(9, '$LTSCALE'); g(40, 1); g(0, 'ENDSEC');
  g(0, 'SECTION'); g(2, 'TABLES');
  g(0, 'TABLE'); g(2, 'LTYPE'); g(70, 2);
  g(0, 'LTYPE'); g(2, 'CONTINUOUS'); g(70, 0); g(3, 'Solid line'); g(72, 65); g(73, 0); g(40, 0);
  g(0, 'LTYPE'); g(2, 'DASHED'); g(70, 0); g(3, '__ __ __'); g(72, 65); g(73, 2); g(40, 9); g(49, 6); g(49, -3);
  g(0, 'ENDTAB');
  const layers: [string, number, string][] = [['CUT', 7, 'CONTINUOUS'], ['BEND', 5, 'DASHED'], ['MARK', 3, 'CONTINUOUS'], ['SHEET', 8, 'CONTINUOUS']];
  g(0, 'TABLE'); g(2, 'LAYER'); g(70, layers.length);
  for (const [name, aci, lt] of layers) {
    g(0, 'LAYER'); g(2, name); g(70, 0); g(62, aci); g(6, lt);
  }
  g(0, 'ENDTAB');
  // Text in Arial: the default txt.shx is AutoCAD's own and Illustrator
  // complains it is missing (Guy, s57).
  g(0, 'TABLE'); g(2, 'STYLE'); g(70, 1);
  g(0, 'STYLE'); g(2, 'STANDARD'); g(70, 0); g(40, 0); g(41, 1); g(50, 0); g(71, 0); g(42, 2.5); g(3, 'arial.ttf'); g(4, '');
  g(0, 'ENDTAB');
  g(0, 'ENDSEC');
  g(0, 'SECTION'); g(2, 'ENTITIES');
  const line = (layer: string, a: P2, b: P2) => {
    g(0, 'LINE'); g(8, layer); g(10, a[0]); g(20, a[1]); g(30, 0); g(11, b[0]); g(21, b[1]); g(31, 0);
  };
  const poly = (layer: string, pts: P2[]) => {
    g(0, 'POLYLINE'); g(8, layer); g(66, 1); g(10, 0); g(20, 0); g(30, 0); g(70, 1);
    for (const q of pts) {
      g(0, 'VERTEX'); g(8, layer); g(10, q[0]); g(20, q[1]); g(30, 0);
    }
    g(0, 'SEQEND'); g(8, layer);
  };
  const text = (layer: string, at: P2, h: number, t: string, angle = 0) => {
    g(0, 'TEXT'); g(8, layer); g(7, 'STANDARD'); g(10, at[0]); g(20, at[1]); g(30, 0); g(40, h); g(1, t.replace(/·/g, '-').replace(/×/g, 'x').replace(/[^ -~]/g, '')); if (angle) g(50, angle); g(72, 1); g(73, 2); g(11, at[0]); g(21, at[1]); g(31, 0);
  };
  drawFlat(n, line, poly, text);
  g(0, 'ENDSEC');
  g(0, 'EOF');
  return L.join('\n') + '\n';
}

type Line = (layer: string, a: P2, b: P2) => void;
type Poly = (layer: string, pts: P2[]) => void;
type Text = (layer: string, at: P2, h: number, t: string, angle?: number) => void;

/** Everything on the sheets, drawn through the format's own line, outline
 *  and text writers (DXF and SVG share it). */
function drawFlat(n: Nested, line: Line, poly: Poly, text: Text) {
  const st = n.settings;
  const bends = st?.exportBends !== false;
  const notes = st?.exportBendNotes !== false;
  for (let sh = 0; sh < (st?.exportSheets === false ? 0 : n.sheets); sh++) {
    const ox = n.sheetX[sh];
    // The sheet's edge on its own layer, so it can be hidden or deleted
    // without touching the parts (Guy, s57: it is not something to cut).
    poly('SHEET', [[ox, 0], [ox + n.sheetW, 0], [ox + n.sheetW, n.sheetH], [ox, n.sheetH]]);
    text('SHEET', [ox + n.sheetW / 2, n.sheetH + 25], 20, `Sheet ${sh + 1} of ${n.sheets} · ${n.sheetW} x ${n.sheetH} mm`);
  }
  for (const p of n.parts) {
    const at = placer(p, n);
    const pc = p.piece;
    for (const ring of pc.outline) poly('CUT', ring.map(at));
    const th = Math.max(4, Math.min(14, Math.min(pc.w, pc.h) * 0.05));
    for (const b of pc.bends) {
      const a = at(b.a);
      const c = at(b.b);
      if (bends) line('BEND', a, c);
      if (!notes) continue;
      const ang = (Math.atan2(c[1] - a[1], c[0] - a[0]) * 180) / Math.PI;
      const upright = ang > 90 || ang < -90 ? ang + 180 : ang;
      text('BEND', [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2 + th * 0.9], th * 0.8, `${b.up ? 'UP' : 'DOWN'} ${num(b.angle)}%%d`, upright);
    }
    for (const m of pc.marks) text('MARK', at(m.at), th, m.text);
    for (const [a, b] of pc.rigid) line('MARK', at(a), at(b));
    // Name and grain arrow at the base face's middle.
    const base = pc.facePolys.find((f) => f.face === pc.base)?.pts ?? pc.outline[0];
    const c: P2 = [base.reduce((s, q) => s + q[0], 0) / base.length, base.reduce((s, q) => s + q[1], 0) / base.length];
    const cc = at(c);
    text('MARK', [cc[0], cc[1] + th * 1.4], th, p.label.split(' · ').slice(-1)[0]);
    text('MARK', [cc[0], cc[1] - th * 0.2], th * 0.7, p.label.split(' · ').slice(0, 2).join(' · '));
    const gl = Math.min(60, Math.min(pc.w, pc.h) * 0.25);
    const g0 = at([c[0] - (pc.grain[0] * gl) / 2, c[1] - th * 2 - (pc.grain[1] * gl) / 2]);
    const g1 = at([c[0] + (pc.grain[0] * gl) / 2, c[1] - th * 2 + (pc.grain[1] * gl) / 2]);
    line('MARK', g0, g1);
    const dx = g1[0] - g0[0];
    const dy = g1[1] - g0[1];
    const l = Math.hypot(dx, dy) || 1;
    const ux = dx / l;
    const uy = dy / l;
    const hl = Math.min(8, gl * 0.25);
    line('MARK', g1, [g1[0] - ux * hl - uy * hl * 0.5, g1[1] - uy * hl + ux * hl * 0.5]);
    line('MARK', g1, [g1[0] - ux * hl + uy * hl * 0.5, g1[1] - uy * hl - ux * hl * 0.5]);
    text('MARK', [g1[0] + ux * th, g1[1] + uy * th], th * 0.6, 'GRAIN');
  }
}

/** Illustrator's biggest artboard side, mm (227 in); it will not open or
 *  place an SVG bigger than this (Guy, s58). */
export const ILLUSTRATOR_MAX_MM = 5779;

/** A warning when this drawing is too big for Illustrator, else ''. */
export function illustratorWarning(list: FlatJob[]): string {
  const b = flatExtent(nestPatterns(list));
  const w = b.x1 - b.x0 + 80;
  const h = b.y1 - b.y0 + 110;
  if (Math.max(w, h) <= ILLUSTRATOR_MAX_MM) return '';
  return `Too big for Illustrator: ${Math.round(w)} x ${Math.round(h)} mm, and it takes at most ${ILLUSTRATOR_MAX_MM} mm a side. A piece bigger than the sheet makes it this size.`;
}

/** The toast after a flat save: where it went, plus the Illustrator warning for an SVG. */
export function flatSavedNote(at: string, list: FlatJob[]): string {
  const warn = /\.svg$/i.test(at) ? illustratorWarning(list) : '';
  return warn ? `Saved to ${at}. ${warn}` : `Saved to ${at}`;
}

function flatExtent(n: Nested) {
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  const see = (q: P2) => {
    b.x0 = Math.min(b.x0, q[0]);
    b.y0 = Math.min(b.y0, q[1]);
    b.x1 = Math.max(b.x1, q[0]);
    b.y1 = Math.max(b.y1, q[1]);
  };
  drawFlat(n, (_l, a, c) => (see(a), see(c)), (_l, pts) => pts.forEach(see), (_l, at) => see(at));
  return b;
}

/** The same drawing as SVG, in mm, one group per layer (Guy, s57: for
 *  Illustrator). Y flipped so it reads the right way up. */
export function buildFlatSvg(list: FlatJob[]): string {
  const n = nestPatterns(list);
  const layers: Record<string, string[]> = { SHEET: [], CUT: [], BEND: [], MARK: [] };
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const see = (q: P2) => {
    x0 = Math.min(x0, q[0]);
    y0 = Math.min(y0, q[1]);
    x1 = Math.max(x1, q[0]);
    y1 = Math.max(y1, q[1]);
  };
  const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/%%d/g, '°');
  drawFlat(
    n,
    (layer, a, b) => {
      see(a);
      see(b);
      layers[layer].push(`<line x1="${num(a[0])}" y1="${num(-a[1])}" x2="${num(b[0])}" y2="${num(-b[1])}"/>`);
    },
    (layer, pts) => {
      pts.forEach(see);
      layers[layer].push(`<polygon points="${pts.map((q) => `${num(q[0])},${num(-q[1])}`).join(' ')}"/>`);
    },
    (layer, at, h, t, angle = 0) => {
      see(at);
      const rot = angle ? ` transform="rotate(${num(-angle)} ${num(at[0])} ${num(-at[1])})"` : '';
      layers[layer].push(`<text x="${num(at[0])}" y="${num(-at[1])}" font-size="${num(h)}" text-anchor="middle" dominant-baseline="middle"${rot}>${esc(t)}</text>`);
    },
  );
  const pad = 40;
  const vx = x0 - pad;
  const vy = -y1 - pad - 30;
  const vw = x1 - x0 + 2 * pad;
  const vh = y1 - y0 + 2 * pad + 30;
  const style: Record<string, string> = {
    SHEET: 'fill="none" stroke="#9aa0a6" stroke-width="0.5"',
    CUT: 'fill="none" stroke="#000000" stroke-width="0.25"',
    BEND: 'fill="none" stroke="#2f6fe0" stroke-width="0.25" stroke-dasharray="6 3"',
    MARK: 'fill="#2a8a3a" stroke="#2a8a3a" stroke-width="0.25" font-family="Arial, sans-serif"',
  };
  const NL = String.fromCharCode(10);
  const groups = Object.entries(layers)
    .map(([name, els]) => `  <g id="${name}" ${style[name]}>${els.map((e) => `
    ${e}`).join('')}
  </g>`)
    .join(NL);
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${num(vw)}mm" height="${num(vh)}mm" viewBox="${num(vx)} ${num(vy)} ${num(vw)} ${num(vh)}">
${groups}
</svg>
`;
}
