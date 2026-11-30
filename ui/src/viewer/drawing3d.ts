// What the 3D view draws round the form (session 30, Guy):
//  - Before inflating: the drawing as Draft shows it, laid flat at the weld:
//    grey material, light red weld loops kept flat, white outlines, red
//    weld lines, orange / yellow dashed clamps (construction left out).
//  - Once inflating: only the starting outline of the material, faded.
//    Welds have their own switch (the weld look), clamps show as plates.
//  - Plates: a full plate is a flat sheet; a clamp-shaped plate takes its
//    clamp areas, face at the weld, edge rounded with its radius.
// Colours are read from the stylesheet, so Draft and 3D can't drift apart.

import * as THREE from 'three';
import pc from 'polygon-clipping';
import type { Polygon, Ring } from 'polygon-clipping';
import type { Vec2 } from '../model/geometry';
import type { Piece } from '../model/pieces';
import { areaPolygons, heldArea, materialArea, plateDepth, widestRadius } from '../model/areas';

export interface ShapedPlate {
  /** Clamp areas of this plate (joined) and its holes, mm. */
  solid: Vec2[][];
  holes: Vec2[][];
  /** Edge radius, mm. */
  r: number;
}

/** Plates as the 3D view draws them (z in mm). `shaped`: clamp areas drawn;
 *  a side that is null there is a full plate. */
export interface PlateView {
  bottom: number;
  top: number;
  shaped?: { top: ShapedPlate | null; bottom: ShapedPlate | null };
}

export function cssColour(name: string, fallback: string): THREE.Color {
  let v = '';
  try {
    v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  } catch {
    /* no document (tests) */
  }
  try {
    return new THREE.Color(v || fallback);
  } catch {
    return new THREE.Color(fallback);
  }
}

const v3 = (p: Vec2, z = 0) => new THREE.Vector3(p[0], p[1], z);

function line(pts: Vec2[], closed: boolean, mat: THREE.LineBasicMaterial | THREE.LineDashedMaterial, z = 0, shift = 0): THREE.Line {
  const g = new THREE.BufferGeometry().setFromPoints(pts.map((p) => v3(p, z)));
  const l = closed ? new THREE.LineLoop(g, mat) : new THREE.Line(g, mat);
  if (mat instanceof THREE.LineDashedMaterial) {
    l.computeLineDistances();
    if (shift) {
      const d = g.getAttribute('lineDistance') as THREE.BufferAttribute;
      for (let i = 0; i < d.count; i++) d.setX(i, d.getX(i) + shift);
    }
  }
  return l;
}

function fill(polys: Vec2[][][], colour: THREE.Color, opacity: number, z: number): THREE.Mesh | null {
  const shapes = polys
    .filter((p) => p[0]?.length > 2)
    .map((p) => {
      const sh = new THREE.Shape(p[0].map((q) => new THREE.Vector2(q[0], q[1])));
      sh.holes = p.slice(1).map((h) => new THREE.Path(h.map((q) => new THREE.Vector2(q[0], q[1]))));
      return sh;
    });
  if (!shapes.length) return null;
  const m = new THREE.Mesh(
    new THREE.ShapeGeometry(shapes),
    new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false }),
  );
  m.position.z = z;
  return m;
}

/** The drawing round the form: everything before inflating, the faded
 *  starting outline once it has started. */
export function buildDrawing(g: THREE.Group, pieces: Piece[] | null, outlines: Vec2[][], started: boolean, spanMm: number) {
  const white = cssColour('--shape', '#eef1f4');
  if (started || !pieces?.length) {
    const mat = new THREE.LineBasicMaterial({ color: white, transparent: true, opacity: 0.3 });
    for (const loop of outlines) g.add(line(loop, true, mat));
    return;
  }
  // Fills just under the lines, so the lines stay crisp on top.
  const lift = -spanMm * 1e-4;
  try {
    const mat = fill(areaPolygons(materialArea(pieces)), white, 0.07, lift * 2);
    if (mat) g.add(mat);
    const held = fill(areaPolygons(heldArea(pieces)), cssColour('--weldline', '#ff5252'), 0.22, lift);
    if (held) g.add(held);
  } catch {
    /* odd geometry: lines only */
  }
  const outlineMat = new THREE.LineBasicMaterial({ color: white, transparent: true, opacity: 0.9 });
  for (const p of pieces) for (const loop of [p.outer, ...p.holes]) g.add(line(loop, true, outlineMat));
  const weldMat = new THREE.LineBasicMaterial({ color: cssColour('--weldline', '#ff5252') });
  for (const p of pieces) for (const s of p.seams) g.add(line(s, false, weldMat));
  const dash = spanMm / 110;
  const dashed = (c: THREE.Color, gap: number) => new THREE.LineDashedMaterial({ color: c, dashSize: dash, gapSize: gap });
  const top = cssColour('--clamp-top', '#ff9d3c');
  const bottom = cssColour('--clamp-bottom', '#f2d43f');
  const topMat = dashed(top, dash * 0.55);
  const botMat = dashed(bottom, dash * 0.55);
  // Both plates: orange and yellow dashes end to end, as on the board.
  const bothTop = dashed(top, dash);
  const bothBot = dashed(bottom, dash);
  for (const c of pieces.flatMap((p) => p.clamps ?? [])) {
    if (c.side === 'top') g.add(line(c.pts, true, topMat));
    else if (c.side === 'bottom') g.add(line(c.pts, true, botMat));
    else g.add(line(c.pts, true, bothTop), line(c.pts, true, bothBot, 0, dash));
  }
}

/** A clamp-shaped plate, drawn from the solver's own rule (plates.rs): the
 *  face stands back by the quarter circle of radius r over the last r in
 *  from the area's edge, so it is exactly what the sheet meets and can't
 *  fold over itself, whatever is drawn. Sampled on a grid; cells the edge
 *  crosses are cut at the edge. `bounds` frames a plate with only holes. */
function shapedPlate(g: THREE.Group, sp: ShapedPlate, z: number, dir: 1 | -1, colour: THREE.Color, bounds: THREE.Box3) {
  // Snapshots saved before holes kept every loop in `loops`.
  const old = (sp as { loops?: Vec2[][] }).loops;
  const solid = (sp.solid ?? old ?? []).filter((l) => l.length > 2);
  const holes = (sp.holes ?? []).filter((l) => l.length > 2);
  if (!solid.length && !holes.length) return;
  const r = Math.max(0, Math.min(sp.r, widestRadius(solid, holes)));
  const lift = (d: number) => (d >= r ? 0 : r - Math.sqrt(Math.max(0, r * r - (r - d) * (r - d))));
  // Grid over the plate.
  let [x0, y0, x1, y1] = [bounds.min.x, bounds.min.y, bounds.max.x, bounds.max.y];
  if (solid.length) {
    const pts = solid.flat();
    x0 = Math.min(...pts.map((q) => q[0]));
    x1 = Math.max(...pts.map((q) => q[0]));
    y0 = Math.min(...pts.map((q) => q[1]));
    y1 = Math.max(...pts.map((q) => q[1]));
  }
  const span = Math.max(x1 - x0, y1 - y0) || 1;
  const h = Math.max(span / 260, Math.min(span / 140, r > 0 ? r / 4 : span / 140));
  const nx = Math.ceil((x1 - x0) / h) + 1;
  const ny = Math.ceil((y1 - y0) / h) + 1;
  const dep = new Float64Array((nx + 1) * (ny + 1));
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) dep[j * (nx + 1) + i] = plateDepth([x0 + i * h, y0 + j * h], solid, holes);
  const pos: number[] = [];
  const put = (x: number, y: number, d: number) => pos.push(x, y, z + dir * lift(Math.max(0, d)));
  // Keep the part of a triangle inside the plate (depth ≥ 0).
  const tri = (a: number[], b: number[], c: number[]) => {
    const vs = [a, b, c];
    const inside = vs.filter((v) => v[2] >= 0).length;
    if (inside === 0) return;
    if (inside === 3) return vs.forEach((v) => put(v[0], v[1], v[2]));
    const poly: number[][] = [];
    for (let k = 0; k < 3; k++) {
      const p = vs[k];
      const q = vs[(k + 1) % 3];
      if (p[2] >= 0) poly.push(p);
      if (p[2] >= 0 !== q[2] >= 0) {
        const t = p[2] / (p[2] - q[2]);
        poly.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, 0]);
      }
    }
    for (let k = 1; k + 1 < poly.length; k++) [poly[0], poly[k], poly[k + 1]].forEach((v) => put(v[0], v[1], v[2]));
  };
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const v = (ii: number, jj: number) => [x0 + ii * h, y0 + jj * h, dep[jj * (nx + 1) + ii]];
      const [a, b, c, d] = [v(i, j), v(i + 1, j), v(i + 1, j + 1), v(i, j + 1)];
      tri(a, b, c);
      tri(a, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity: 0.07, side: THREE.DoubleSide, depthWrite: false })));
  // The plate's edge, where it stands furthest back.
  const ring = (l: Vec2[]): Ring => [...l.map(([x, y]) => [x, y] as [number, number]), [l[0][0], l[0][1]]];
  try {
    const frame: Polygon = [ring([[x0, y0], [x1, y0], [x1, y1], [x0, y1]])];
    const base = solid.length ? pc.union([ring(solid[0])], ...solid.slice(1).map((l) => [ring(l)] as Polygon)) : [frame];
    const area = holes.length ? pc.difference(base, ...holes.map((l) => [ring(l)] as Polygon)) : base;
    const edgeMat = new THREE.LineBasicMaterial({ color: colour, transparent: true, opacity: 0.55 });
    for (const p of area) for (const rr of p) g.add(line(rr.slice(0, -1).map(([x, y]) => [x, y] as Vec2), true, edgeMat, z + dir * r));
  } catch {
    /* odd geometry: the face alone */
  }
}

export function buildPlates(g: THREE.Group, plates: PlateView, outlines: Vec2[][]) {
  const colour = cssColour('--plate', '#f2c48d');
  const box = new THREE.Box3();
  outlines.flat().forEach((p) => box.expandByPoint(v3(p)));
  const size = box.getSize(new THREE.Vector3());
  const c = box.getCenter(new THREE.Vector3());
  const w = size.x * 1.35 + 20;
  const h = size.y * 1.35 + 20;
  const full = (z: number) => {
    const plane = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity: 0.07, side: THREE.DoubleSide, depthWrite: false }),
    );
    plane.position.set(c.x, c.y, z);
    const edge = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(w, h)), new THREE.LineBasicMaterial({ color: colour, transparent: true, opacity: 0.55 }));
    edge.position.copy(plane.position);
    g.add(plane, edge);
  };
  // Clamp faces touch the sheet: stand them a hair off it, or the two
  // surfaces flicker through each other.
  const nudge = plates.shaped ? Math.max(size.x, size.y) * 0.002 : 0;
  const sides: [number, ShapedPlate | null | undefined, 1 | -1][] = [
    [plates.bottom - nudge, plates.shaped?.bottom, -1],
    [plates.top + nudge, plates.shaped?.top, 1],
  ];
  for (const [z, sp, dir] of sides) {
    if (sp) shapedPlate(g, sp, z, dir, colour, new THREE.Box3(new THREE.Vector3(c.x - w / 2, c.y - h / 2, 0), new THREE.Vector3(c.x + w / 2, c.y + h / 2, 0)));
    else full(z);
  }
}
