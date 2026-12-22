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
import { DRAW_IN_ADJUSTED, DRAW_IN_ORIGINAL } from '../model/drawIn';
import { areaPolygons, heldArea, materialArea, plateDepth, widestRadius } from '../model/areas';
import { edgeKey, edgesOf, faceNormal, lineWorld, panelType, solidGeom, type Solid, type SolidGeom, type V3 } from '../model/solids';
import { faceTriangles, type Body } from '../model/bodies';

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

/** Draw-in correction overlay (session 55, Guy): placed as Draw shows them,
 *  the drawing (`target`: each original, and its ghost under the adjusted
 *  copy) in dashed yellow, the adjusted outline (`corrected`) in light blue, and red
 *  circles where the adjusted outline overlaps (red only means a problem). */
export interface DrawInLines {
  target: Vec2[][];
  corrected: Vec2[][];
  /** Where the corrected outline overlaps: red circles, as Draw marks them. */
  marks?: Vec2[];
}

/** A flat band `w` mm wide along a loop (WebGL lines are one pixel), the
 *  same width all the way round: each corner is mitred, so both sides keep
 *  their full width (a very sharp corner is capped rather than spiking). */
function band(raw: Vec2[], closed: boolean, w: number, mat: THREE.Material, z: number): THREE.Mesh {
  // Repeated points have no direction: drop them.
  const pts: Vec2[] = [];
  for (const p of raw) {
    const q = pts[pts.length - 1];
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6) pts.push(p);
  }
  if (closed && pts.length > 2) {
    const f = pts[0], l = pts[pts.length - 1];
    if (Math.hypot(f[0] - l[0], f[1] - l[1]) <= 1e-6) pts.pop();
  }
  const n = pts.length;
  const pos: number[] = [];
  const idx: number[] = [];
  const h = w * 0.5;
  // Unit normal of the segment from point i to point i+1.
  const nrm = (i: number): Vec2 => {
    const p = pts[i], q = pts[(i + 1) % n];
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    return [-(q[1] - p[1]) / l, (q[0] - p[0]) / l];
  };
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const hasPrev = closed || i > 0;
    const hasNext = closed || i < n - 1;
    const n0 = hasPrev ? nrm((i - 1 + n) % n) : nrm(i);
    const n1 = hasNext ? nrm(i) : n0;
    let mx = n0[0] + n1[0];
    let my = n0[1] + n1[1];
    const ml = Math.hypot(mx, my);
    if (ml < 1e-6) { mx = n1[0]; my = n1[1]; } else { mx /= ml; my /= ml; }
    // Miter length so each side sits h from its own segment.
    const k = Math.min(4, 1 / Math.max(0.25, mx * n1[0] + my * n1[1]));
    pos.push(p[0] + mx * h * k, p[1] + my * h * k, z, p[0] - mx * h * k, p[1] - my * h * k, z);
  }
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % n;
    idx.push(2 * i, 2 * i + 1, 2 * j, 2 * j, 2 * i + 1, 2 * j + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  const m = new THREE.Mesh(g, mat);
  m.renderOrder = 10;
  return m;
}

/** A closed loop cut into dashes `dash` long with `gap` between, along its length. */
function dashes(loop: Vec2[], dash: number, gap: number): Vec2[][] {
  const pts = [...loop, loop[0]];
  const out: Vec2[][] = [];
  let cur: Vec2[] | null = [pts[0]];
  let left = dash;
  let on = true;
  for (let i = 1; i < pts.length; i++) {
    let p = pts[i - 1];
    const q = pts[i];
    let seg = Math.hypot(q[0] - p[0], q[1] - p[1]);
    while (seg > 1e-9) {
      const step = Math.min(seg, left);
      const t = step / seg;
      const m: Vec2 = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
      if (on) cur!.push(m);
      seg -= step;
      left -= step;
      p = m;
      if (left <= 1e-9) {
        if (on && cur!.length > 1) out.push(cur!);
        on = !on;
        left = on ? dash : gap;
        cur = on ? [m] : null;
      }
    }
  }
  if (on && cur && cur.length > 1) out.push(cur);
  return out;
}

export function buildDrawInLines(g: THREE.Group, d: DrawInLines, _spanMm: number) {
  // Sized by the pieces, not the whole drawing: the corrected copies double
  // its width, which made the lines and dashes twice as big (Guy, s55).
  const sizes = d.target.filter((l) => l.length > 1).map((l) => {
    let a = Infinity, b = Infinity, c = -Infinity, e = -Infinity;
    for (const [x, y] of l) { a = Math.min(a, x); b = Math.min(b, y); c = Math.max(c, x); e = Math.max(e, y); }
    return Math.hypot(c - a, e - b);
  }).sort((x, y) => x - y);
  const ref = sizes.length ? sizes[Math.floor(sizes.length / 2)] : 300;
  const w = Math.max(0.3, ref / 85);
  const over = { side: THREE.DoubleSide, depthTest: false, depthWrite: false, transparent: true };
  const yellow = new THREE.MeshBasicMaterial({ color: new THREE.Color(DRAW_IN_ORIGINAL), opacity: 0.8, ...over });
  const blue = new THREE.MeshBasicMaterial({ color: new THREE.Color(DRAW_IN_ADJUSTED), opacity: 0.8, ...over });
  // The drawing dashed (Guy): the form's edge shows in the gaps, so you see how close it lands.
  for (const loop of d.target) if (loop.length > 1) for (const ds of dashes(loop, w * 5, w * 3.5)) g.add(band(ds, false, w * 0.3, yellow, 0));
  for (const loop of d.corrected) if (loop.length > 1) g.add(band(loop, true, w * 0.3, blue, 0));
  if (d.marks?.length) {
    const warn = new THREE.MeshBasicMaterial({ color: cssColour('--bad', '#ff5c5c'), opacity: 0.95, ...over });
    const r = ref / 14;
    for (const [cx, cy] of d.marks) {
      const ring: Vec2[] = Array.from({ length: 48 }, (_, i) => [cx + r * Math.cos((i / 48) * Math.PI * 2), cy + r * Math.sin((i / 48) * Math.PI * 2)] as Vec2);
      g.add(band(ring, true, w * 0.45, warn, 0));
    }
  }
}

/** 3D drawings in Inflate (Guy, s59): before inflating, the solids as 2D's
 *  drawing shows, in the same colours: panels a faint fill (rigid panels
 *  light red), welded edges white, held edges and rigid lines red, open
 *  panels left empty, construction lines left out. Once inflating: only the
 *  edges, faded, so you see how far the panels have moved. */
export function buildSolidsDrawing(g: THREE.Group, list: Solid[], started: boolean, bodies: Body[] = []) {
  const white = cssColour('--shape', '#eef1f4');
  const red = cssColour('--weldline', '#ff5252');
  // Clamps (Rigid items not part of the steel) stay all the way through: the
  // steel stops on them. Yellow, as 2D's clamps. Construction is left out.
  const yellow = '#f2d43f';
  const clampFill = new THREE.MeshBasicMaterial({ color: yellow, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false });
  const clampLine = new THREE.LineBasicMaterial({ color: yellow, transparent: true, opacity: 0.85 });
  for (const b of bodies) {
    if (b.hidden || b.role !== 'rigid') continue;
    const pos: number[] = [];
    for (const f of b.faces) for (const t of faceTriangles(f)) for (const v of t) pos.push(...v);
    if (pos.length) {
      const bg = new THREE.BufferGeometry();
      bg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.add(new THREE.Mesh(bg, clampFill));
    }
    for (const f of b.faces) for (const loop of [f.o, ...(f.h ?? [])]) loop.forEach((p, i) => g.add(seg(p, loop[(i + 1) % loop.length], clampLine)));
    for (const ln of b.lines) if (!ln.construction) g.add(seg(ln.a, ln.b, clampLine));
  }
  if (started) {
    const mat = new THREE.LineBasicMaterial({ color: white, transparent: true, opacity: 0.3 });
    for (const s of list) {
      const geo = solidGeom(s);
      for (const [a, b] of edgesOf(geo)) g.add(seg(geo.verts[a], geo.verts[b], mat));
    }
    return;
  }
  const fillMat = new THREE.MeshBasicMaterial({ color: white, transparent: true, opacity: 0.07, side: THREE.DoubleSide, depthWrite: false });
  const heldMat = new THREE.MeshBasicMaterial({ color: red, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false });
  const edgeMat = new THREE.LineBasicMaterial({ color: white, transparent: true, opacity: 0.9 });
  const redMat = new THREE.LineBasicMaterial({ color: red });
  for (const s of list) {
    const geo = solidGeom(s);
    geo.faces.forEach((f, fi) => {
      if (panelType(s, fi) === 'open') return;
      const m = faceMesh(geo, f, panelType(s, fi) === 'rigid' ? heldMat : fillMat);
      if (m) g.add(m);
    });
    const framed = new Set(s.framed);
    const soft = new Set(s.soft ?? []);
    for (const [a, b] of edgesOf(geo)) {
      const k = edgeKey(a, b);
      if (soft.has(k) && !framed.has(k)) continue; // smooth: one sheet, no line
      g.add(seg(geo.verts[a], geo.verts[b], framed.has(k) ? redMat : edgeMat));
    }
    for (const ln of s.lines) {
      if (ln.construction) continue;
      const [a, b] = lineWorld(s, ln);
      g.add(seg(a, b, redMat));
    }
  }
}

function seg(a: V3, b: V3, mat: THREE.LineBasicMaterial): THREE.Line {
  return new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...a), new THREE.Vector3(...b)]), mat);
}

/** One panel filled, in its own plane (non-convex panels too). */
function faceMesh(geo: SolidGeom, f: number[], mat: THREE.Material): THREE.Mesh | null {
  if (f.length < 3) return null;
  const n = new THREE.Vector3(...faceNormal(geo, f));
  const o = new THREE.Vector3(...geo.verts[f[0]]);
  const u = new THREE.Vector3(...geo.verts[f[1]]).sub(o).normalize();
  const v = new THREE.Vector3().crossVectors(n, u);
  const pts3 = f.map((i) => new THREE.Vector3(...geo.verts[i]));
  const flat = pts3.map((p) => new THREE.Vector2(p.clone().sub(o).dot(u), p.clone().sub(o).dot(v)));
  let idx: number[][];
  try {
    idx = THREE.ShapeUtils.triangulateShape(flat, []);
  } catch {
    return null;
  }
  const pos: number[] = [];
  for (const t of idx) for (const i of t) pos.push(pts3[i].x, pts3[i].y, pts3[i].z);
  const bg = new THREE.BufferGeometry();
  bg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return new THREE.Mesh(bg, mat);
}
