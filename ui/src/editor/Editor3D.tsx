// The 3D drawing board (Simflate 2.0): solids in an orbit view. Red is held
// (can't move or bend): rigid panel, rigid edge, rigid line. Welded edges are
// white (they move with the panels); open panels are a faint ghost; picked blue. Click to
// pick, Ctrl+click to add or remove, double-click for the whole solid,
// right-click for the menu. Numbers only for size and place (no handles yet).

import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { edgeKey, edgesOf, faceNormal, lineWorld, panelType, solidGeom, toShares, toLocal, placeLocal, scaled, solidQuat, turnedSolid, type Quat, type Solid, type Turn, type SolidGeom, type V3 } from '../model/solids';
import { groupOf, parsePick, partsOf, pickKey, solids as solidsApi, solidsOfPick, useSolids, withGroups, type PickKey } from '../state/solids';
import { bodyBox, bodyOfPlane, planeGrid, scaledBody, clampCrossing, faceTriangles, turnedBody, planeCorners, planeOfFace, polyNormal, type Body, type PlaneFrame } from '../model/bodies';
import { useApp } from '../state/store';
import { SolidDialog, type DialogResult, type PlaneOpts, type ShapeKind } from './SolidDialog';
import { STIFF_HELD, stiffOf, MAX_SIDES, MIN_ROUND_SIDES, POLY_FACES, sideEdges } from '../model/solids';
import { makeInfiniteGrid } from '../viewer/infiniteGrid';
import { flat as flatApi, useFlat, viewKey, withDraft } from '../state/flat';
import { useView3d } from '../state/view3d';
import { edgeFaces, faceOwners, resolvePieces, seamCorners, steelSlabs, unfold, type FlatPattern } from '../model/unfold';
import { foldPattern } from '../model/fold';
import { sheetAround } from '../model/sheetFit';

const SHAPES: ShapeKind[] = ['box', 'prism', 'pyramid', 'polyhedron', 'cylinder', 'cone', 'ball', 'plane'];
/** The solid a tool makes: a cylinder is a prism, a cone a pyramid, with smooth sides. */
// A flat rectangle shows as a 1 mm box while drawn (it is made as a flat item).
const solidKindOf = (k: ShapeKind): Solid['kind'] => (k === 'cylinder' ? 'prism' : k === 'cone' ? 'pyramid' : k === 'plane' ? 'box' : k);
/** Fewest sides by drag keys: a smooth cylinder or cone at least 12 (Guy, s66). */
const minSides = (k: ShapeKind) => (k === 'cylinder' || k === 'cone' ? MIN_ROUND_SIDES : 3);
const isShape = (t: string): t is ShapeKind => (SHAPES as string[]).includes(t);
/** Last sizes typed or drawn per tool (this session), so the next one starts there.
 *  Startup: 500 mm standard sizes (Guy s60). */
/** A face a plane is offset from: what it is called, its corners and outward normal. */
type FaceRef = { name: string; pts: V3[]; n: V3 };
/** The Plane's last choices this session (s66). */
/** The grid lines a new plane gets (Guy s70), if its Grid is ticked. */
const gridOf = (frame: PlaneFrame, o: PlaneOpts) => (o.grid ? planeGrid(frame, o.cols ?? 1, o.rows ?? 1, o.gridRole === 'construction') : []);
let planeOpts: PlaneOpts = { role: 'rigid', dist: 20, flip: false, size: 'same', grow: 20, growIn: false };
/** Where a plane goes: off the face (its own directions, the offset along
 *  its normal, Flip the other way), or flat on the floor at `at`. */
function planeFrameOf(at: [number, number], face: FaceRef | undefined, r: DialogResult): PlaneFrame {
  const l = r.l ?? 500;
  const w = r.w ?? 500;
  if (!face) return { o: [at[0], at[1], 0], u: [1, 0, 0], v: [0, 1, 0], l, w };
  const base = planeOfFace(face.pts, face.n);
  const d = (r.plane?.flip ? -1 : 1) * (r.plane?.dist ?? 0);
  return { ...base, o: [base.o[0] + face.n[0] * d, base.o[1] + face.n[1] * d, base.o[2] + face.n[2] * d], l, w };
}

const lastShape: Record<ShapeKind, Partial<Solid>> = {
  box: { l: 500, w: 500, h: 500 },
  prism: { l: 500, w: 500, h: 500, sides: 6 },
  pyramid: { l: 500, w: 500, h: 500, sides: 4, top: 0 },
  polyhedron: { l: 500, w: 500, h: 500, faces: 12 },
  cylinder: { l: 500, w: 500, h: 500, sides: 24 },
  cone: { l: 500, w: 500, h: 500, sides: 24, top: 0 },
  ball: { l: 600, w: 600, h: 600, method: 'map', sides: 8, rows: 8, top: 0.3, chamfer: 0.25 },
  plane: { l: 500, w: 500, h: 1 },
};
function ghostSolid(kind: ShapeKind, at: [number, number], size: Partial<Solid>): Solid {
  return { id: 'ghost', name: '', kind: solidKindOf(kind), x: at[0], y: at[1], l: 200, w: 200, h: 200, sides: 6, top: 0, faces: 12, rigid: [], framed: [], lines: [], ...lastShape[kind], ...size };
}

/** The 2D problem circle as a point sprite: 24 px across, a 2 px ring of --bad (#ff6b6b). */
let ringTex: THREE.CanvasTexture | null = null;
/** A picked line's end handle: a white dot ringed in the pick blue (s66). */
let endTex: THREE.CanvasTexture | null = null;
function endDot(): THREE.CanvasTexture {
  if (endTex) return endTex;
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#ffffff';
  g.strokeStyle = '#7cc4ff';
  g.lineWidth = 10;
  g.beginPath();
  g.arc(32, 32, 24, 0, Math.PI * 2);
  g.fill();
  g.stroke();
  endTex = new THREE.CanvasTexture(cv);
  endTex.colorSpace = THREE.SRGBColorSpace;
  return endTex;
}

/** A scale grip: the 2D handle look, a dark square edged in the pick blue (s66). */
let gripTexture: THREE.CanvasTexture | null = null;
function gripTex(): THREE.CanvasTexture {
  if (gripTexture) return gripTexture;
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#0b0e12';
  g.strokeStyle = '#7cc4ff';
  g.lineWidth = 9;
  g.fillRect(10, 10, 44, 44);
  g.strokeRect(10, 10, 44, 44);
  gripTexture = new THREE.CanvasTexture(cv);
  gripTexture.colorSpace = THREE.SRGBColorSpace;
  return gripTexture;
}

/** An item's own box for scaling (s66, SketchUp's Scale): its frame (local
 *  origin o, turn q) and the box lo..hi in that frame. Lines have none. */
interface ScaleFrame {
  id: string;
  o: V3;
  q: Quat;
  lo: V3;
  hi: V3;
  solid?: Solid;
  body?: Body;
}
function scaleFrameOf(id: string): ScaleFrame | null {
  const st = useSolids.getState();
  const s = st.solids.find((x) => x.id === id && !x.hidden);
  const lo: V3 = [Infinity, Infinity, Infinity];
  const hi: V3 = [-Infinity, -Infinity, -Infinity];
  const grow = (v: V3) => v.forEach((x, i) => { lo[i] = Math.min(lo[i], x); hi[i] = Math.max(hi[i], x); });
  if (s) {
    for (const v of solidGeom(s).verts) grow(toLocal(s, v));
    return { id, o: [s.x, s.y, s.z ?? 0], q: solidQuat(s), lo, hi, solid: s };
  }
  const b = st.bodies.find((x) => x.id === id && !x.hidden);
  if (!b) return null;
  if (b.plane) {
    const p = b.plane;
    const u = new THREE.Vector3(...p.u);
    const v = new THREE.Vector3(...p.v);
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(u, v, u.clone().cross(v)));
    return { id, o: p.o, q: [q.x, q.y, q.z, q.w], lo: [-p.l / 2, -p.w / 2, 0], hi: [p.l / 2, p.w / 2, 0], body: b };
  }
  const bx = bodyBox(b);
  return { id, o: [0, 0, 0], q: [0, 0, 0, 1], lo: bx.lo, hi: bx.hi, body: b };
}
const frameMatrix = (f: ScaleFrame) => new THREE.Matrix4().compose(new THREE.Vector3(...f.o), new THREE.Quaternion(...f.q), new THREE.Vector3(1, 1, 1));
/** The grips: corners, edge middles and face middles of the box (flat ways skipped). */
function gripsOf(f: ScaleFrame): { s: V3; p: V3 }[] {
  const live = [0, 1, 2].map((i) => f.hi[i] - f.lo[i] > 1e-6);
  const m = frameMatrix(f);
  const out: { s: V3; p: V3 }[] = [];
  for (const sx of [-1, 0, 1]) for (const sy of [-1, 0, 1]) for (const sz of [-1, 0, 1]) {
    const sg: V3 = [sx, sy, sz];
    if (!sx && !sy && !sz) continue;
    if (sg.some((x, i) => x && !live[i])) continue;
    const l = sg.map((x, i) => (x < 0 ? f.lo[i] : x > 0 ? f.hi[i] : (f.lo[i] + f.hi[i]) / 2));
    const w = new THREE.Vector3(...l).applyMatrix4(m);
    out.push({ s: sg, p: [w.x, w.y, w.z] });
  }
  return out;
}
/** A grip dragged to new box sizes: the scale per own axis and the shift that
 *  keeps the opposite grip still. Shift (or a polyhedron) keeps the shape. */
function gripScale(f: ScaleFrame, sg: V3, to: V3, even: boolean, mid = false): { k: V3; shift: V3 } {
  const size = [0, 1, 2].map((i) => f.hi[i] - f.lo[i]);
  const k: V3 = [1, 1, 1];
  // Alt (mid): both sides move, about the middle (Guy, s66).
  for (let i = 0; i < 3; i++)
    if (sg[i] && size[i] > 1e-6) k[i] = mid ? Math.max(1, 2 * sg[i] * (to[i] - (f.lo[i] + f.hi[i]) / 2)) / size[i] : Math.max(1, sg[i] > 0 ? to[i] - f.lo[i] : f.hi[i] - to[i]) / size[i];
  const ball = f.solid?.kind === 'ball';
  const used = [0, 1, 2].filter((i) => sg[i] && size[i] > 1e-6);
  if (even || f.solid?.kind === 'polyhedron') {
    const e = used.reduce((a, i) => a + k[i], 0) / (used.length || 1);
    for (let i = 0; i < 3; i++) if (size[i] > 1e-6) k[i] = e;
  } else if (ball && (sg[0] || sg[1])) {
    // A ball stays round across: length and width together.
    const e = sg[0] ? k[0] : k[1];
    k[0] = k[1] = e;
  }
  const shift: V3 = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    const a = !mid && sg[i] > 0 ? f.lo[i] : !mid && sg[i] < 0 ? f.hi[i] : (f.lo[i] + f.hi[i]) / 2;
    shift[i] = a * (1 - k[i]);
  }
  return { k, shift };
}
/** The live look of a grip drag: the item's group stretched in its own frame. */
const gripMatrix = (f: ScaleFrame, k: V3, shift: V3) => {
  const m = frameMatrix(f);
  return m.clone().multiply(new THREE.Matrix4().makeTranslation(...shift)).multiply(new THREE.Matrix4().makeScale(...k)).multiply(m.clone().invert());
};
/** A grip drag kept: the item's new size and place. */
function commitGrip(f: ScaleFrame, k: V3, shift: V3) {
  if (f.solid) {
    const s = f.solid;
    const at = placeLocal(s, shift);
    const r1 = (x: number) => Math.round(x * 10) / 10;
    const kk = s.kind === 'polyhedron' ? [k[0], k[0], k[0]] : k;
    solidsApi.update(s.id, { ...scaled(s, kk[0], kk[1], kk[2]), x: r1(at[0]), y: r1(at[1]), z: r1(at[2]) || undefined }, true);
  } else if (f.body?.plane) {
    const p = f.body.plane;
    const o: V3 = [0, 1, 2].map((i) => p.o[i] + p.u[i] * shift[0] + p.v[i] * shift[1]) as V3;
    solidsApi.updateBody(f.id, bodyOfPlane(f.body, { ...p, o, l: p.l * k[0], w: p.w * k[1] }));
  } else if (f.body) {
    const a: V3 = [0, 1, 2].map((i) => (k[i] === 1 ? 0 : shift[i] / (1 - k[i]))) as V3;
    solidsApi.updateBody(f.id, scaledBody(f.body, k, a));
  }
}

/** A flat item's size tags (s66, the 2D look): per live axis, the dimension
 *  line's ends and its middle (where the tag sits), in place, and the size. */
interface DimDef {
  axis: number;
  a: V3;
  b: V3;
  mid: V3;
  size: number;
}
const DIM_COL = '#8ee6d2';
/** Which edges a solid's tags sit on, from the view (s66): length and width on
 *  the sides facing you, height on the left or right outline corner, the one
 *  further from the move control on screen. */
interface DimSides {
  x: -1 | 1;
  y: -1 | 1;
  corner: [-1 | 1, -1 | 1];
}
function dimSides(f: ScaleFrame, camera: THREE.Camera, live: THREE.Matrix4 = new THREE.Matrix4()): DimSides {
  const m = live.clone().multiply(frameMatrix(f));
  const camL = camera.position.clone().applyMatrix4(m.clone().invert());
  const mid = [0, 1, 2].map((i) => (f.lo[i] + f.hi[i]) / 2);
  const x: -1 | 1 = camL.x > mid[0] ? 1 : -1;
  const y: -1 | 1 = camL.y > mid[1] ? 1 : -1;
  const c = new THREE.Vector3(...mid).applyMatrix4(m).project(camera);
  let corner: [-1 | 1, -1 | 1] = [1, -1];
  let far = -1;
  let lo = Infinity;
  let hi = -Infinity;
  const pts: { s: [-1 | 1, -1 | 1]; sx: number }[] = [];
  for (const sx of [-1, 1] as const)
    for (const sy of [-1, 1] as const) {
      const v = new THREE.Vector3(sx < 0 ? f.lo[0] : f.hi[0], sy < 0 ? f.lo[1] : f.hi[1], mid[2]).applyMatrix4(m).project(camera);
      pts.push({ s: [sx, sy], sx: v.x });
      lo = Math.min(lo, v.x);
      hi = Math.max(hi, v.x);
    }
  // The outline corners are the left-most and right-most; take the one further from the middle.
  for (const q of pts) {
    if (q.sx !== lo && q.sx !== hi) continue;
    const d = Math.abs(q.sx - c.x);
    if (d > far) {
      far = d;
      corner = q.s;
    }
  }
  return { x, y, corner };
}
function flatDims(f: ScaleFrame, sides?: DimSides): { defs: DimDef[]; segs: [V3, V3][] } | null {
  const live = [0, 1, 2].filter((i) => f.hi[i] - f.lo[i] > 1e-6);
  if (live.length < 2) return null;
  const size = [0, 1, 2].map((i) => f.hi[i] - f.lo[i]);
  const off = Math.max(15, 0.12 * Math.max(...size));
  const m = frameMatrix(f);
  const W = (l: number[]): V3 => {
    const v = new THREE.Vector3(...l).applyMatrix4(m);
    return [v.x, v.y, v.z];
  };
  const defs: DimDef[] = [];
  const segs: [V3, V3][] = [];
  /** A size along ax, on the edge through `base` (ax not used), set off by `dir` (a unit direction in the frame). */
  const dim = (ax: number, base: number[], dir: number[]) => {
    const pt = (t: number, d: number) => W(base.map((b, i) => (i === ax ? t : b + dir[i] * d)));
    const a = pt(f.lo[ax], off);
    const b = pt(f.hi[ax], off);
    const over = Math.min(off * 0.35, 8);
    segs.push([pt(f.lo[ax], 3), pt(f.lo[ax], off + over)], [pt(f.hi[ax], 3), pt(f.hi[ax], off + over)], [a, b]);
    // Arrowheads, a little in from each end.
    const k = Math.min(size[ax] * 0.06, off * 0.4);
    const h = k * 0.45;
    segs.push([a, pt(f.lo[ax] + k, off + h)], [a, pt(f.lo[ax] + k, off - h)], [b, pt(f.hi[ax] - k, off + h)], [b, pt(f.hi[ax] - k, off - h)]);
    defs.push({ axis: ax, a, b, mid: pt((f.lo[ax] + f.hi[ax]) / 2, off), size: size[ax] });
  };
  const e = (i: number, k = 1) => [0, 1, 2].map((j) => (j === i ? k : 0));
  if (live.length === 2) {
    // Flat: the first size below the item, the second to its right (as in 2D).
    const [p, q] = live;
    const flat = [0, 1, 2].find((i) => !live.includes(i))!;
    const base = (i: number, v: number) => {
      const b = [0, 0, 0];
      b[flat] = (f.lo[flat] + f.hi[flat]) / 2;
      b[i] = v;
      return b;
    };
    dim(p, base(q, f.lo[q]), e(q, -1));
    dim(q, base(p, f.hi[p]), e(p, 1));
  } else {
    // A solid: length and width on the bottom edges facing you, height up an
    // outline corner. A polyhedron has one size; a ball's width is its length.
    const sd = sides ?? { x: 1, y: -1, corner: [1, -1] };
    const kind = f.solid?.kind;
    const side = (i: number, k: number) => (k < 0 ? f.lo[i] : f.hi[i]);
    dim(0, [0, side(1, sd.y), f.lo[2]], e(1, sd.y));
    if (kind !== 'polyhedron' && kind !== 'ball') dim(1, [side(0, sd.x), 0, f.lo[2]], e(0, sd.x));
    if (kind !== 'polyhedron') dim(2, [side(0, sd.corner[0]), side(1, sd.corner[1]), 0], [sd.corner[0] * Math.SQRT1_2, sd.corner[1] * Math.SQRT1_2, 0]);
  }
  return { defs, segs };
}

/** The size tags' lines for the picked item, on the edges the view calls for;
 *  redrawn only when those edges change (the view turned past a corner). */
function placeDims(c: Ctx, f: ScaleFrame) {
  const g = c.solidGroups.get(f.id) ?? c.group;
  const live = [0, 1, 2].filter((i) => f.hi[i] - f.lo[i] > 1e-6).length;
  const sides = live === 3 ? dimSides(f, c.camera, g.matrixWorld) : undefined;
  const sig = sides ? `${sides.x}${sides.y}${sides.corner.join('')}` : 'flat';
  if (sig === c.dimSig && c.dimLine) return;
  const fd = flatDims(f, sides);
  if (c.dimLine) {
    c.dimLine.removeFromParent();
    c.dimLine.geometry.dispose();
  }
  c.dimLine = null;
  c.dimSig = sig;
  c.dims = fd ? fd.defs : [];
  if (!fd) return;
  const mats: LineMaterial[] = [];
  const ln = fatLines(fd.segs, DIM_COL, 1.2, mats);
  const el = c.renderer.domElement;
  for (const mt of mats) {
    mt.resolution.set(el.clientWidth, el.clientHeight);
    c.mats.push(mt);
  }
  ln.renderOrder = 10;
  g.add(ln);
  c.dimLine = ln;
}

/** Whether a grip faces the camera: one of the box faces it sits on looks
 *  towards it (a flat item's grips always do). m: the item's live move. */
function gripFront(f: ScaleFrame, sg: V3, p: V3, cam: THREE.Vector3, m: THREE.Matrix4): boolean {
  if ([0, 1, 2].some((i) => f.hi[i] - f.lo[i] <= 1e-6)) return true;
  const q = new THREE.Quaternion(...f.q);
  const w = new THREE.Vector3(...p).applyMatrix4(m);
  const toCam = cam.clone().sub(w);
  for (let i = 0; i < 3; i++) {
    if (!sg[i]) continue;
    const n = new THREE.Vector3(i === 0 ? sg[i] : 0, i === 1 ? sg[i] : 0, i === 2 ? sg[i] : 0).applyQuaternion(q).transformDirection(m);
    if (n.dot(toCam) > 0) return true;
  }
  return false;
}
/** Grips behind the item: gone, or faint in X-ray. Every frame (the view turns). */
function gripShade(c: Ctx) {
  const g = c.grips;
  if (!g) return;
  const m = g.dots.parent?.matrixWorld ?? new THREE.Matrix4();
  const col = g.dots.geometry.getAttribute('color') as THREE.BufferAttribute;
  let changed = false;
  g.list.forEach((q, i) => {
    const a = gripFront(g.f, q.s, q.p, c.camera.position, m) ? 1 : g.xray ? 0.3 : 0;
    if (col.getW(i) !== a) {
      col.setW(i, a);
      changed = true;
    }
  });
  if (changed) col.needsUpdate = true;
}

/** The one line picked (Select tool), its owner and its ends in place. */
function onePickedLine(picked: PickKey[]): { key: PickKey; owner: string; i: number; body: Body | null; solid: Solid | null; ends: [V3, V3] } | null {
  if (picked.length !== 1 || !picked[0].includes(':l:')) return null;
  const p = parsePick(picked[0]);
  const i = Number(p.ref);
  const st = useSolids.getState();
  const b = st.bodies.find((q) => q.id === p.solid);
  if (b) return b.lines[i] ? { key: picked[0], owner: b.id, i, body: b, solid: null, ends: [b.lines[i].a, b.lines[i].b] } : null;
  const s = st.solids.find((q) => q.id === p.solid);
  const ln = s?.lines[i];
  return s && ln ? { key: picked[0], owner: s.id, i, body: null, solid: s, ends: lineWorld(s, ln) } : null;
}

function problemRing(): THREE.CanvasTexture {
  if (ringTex) return ringTex;
  const cv = document.createElement('canvas');
  cv.width = cv.height = 96;
  const g = cv.getContext('2d')!;
  g.strokeStyle = '#ff6b6b';
  g.lineWidth = 8;
  g.beginPath();
  g.arc(48, 48, 40, 0, Math.PI * 2);
  g.stroke();
  ringTex = new THREE.CanvasTexture(cv);
  ringTex.colorSpace = THREE.SRGBColorSpace;
  return ringTex;
}

/** While an item is dragged (Guy, s66): the crossing ring follows at once,
 *  vanishing when it is clear, instead of waiting for the drop. */
let ringFrame = 0;
/** The move and turn since the control was picked up: d(p) = c1 + q1·q0⁻¹·(p − c0). */
function heldTurn(h: NonNullable<Ctx['held']>, pivot: THREE.Object3D): Turn {
  const dq = pivot.quaternion.clone().multiply(h.q0.clone().invert()).normalize();
  const t = h.c0.clone().applyQuaternion(dq).negate().add(pivot.position);
  return { q: [dq.x, dq.y, dq.z, dq.w], t: [t.x, t.y, t.z] };
}
const turnMatrix = (d: Turn) => new THREE.Matrix4().compose(new THREE.Vector3(...d.t), new THREE.Quaternion(...d.q), new THREE.Vector3(1, 1, 1));

function liveRing(c: Ctx) {
  if (ringFrame) return;
  ringFrame = requestAnimationFrame(() => {
    ringFrame = 0;
    const h = c.held;
    if (!c.ring || !h) return;
    const st = useSolids.getState();
    const d = heldTurn(h, c.pivot);
    const moving = withGroups(h.ids);
    const steel = st.solids.filter((s) => !s.hidden).map((s) => (moving.has(s.id) ? turnedSolid(s, d) : s));
    const items = st.bodies.filter((b) => !b.hidden).map((b) => (moving.has(b.id) ? turnedBody(b, d) : b));
    const hit = items.length ? clampCrossing(steel, items) : null;
    c.ring.visible = !!hit;
    if (hit) {
      (c.ring.geometry.getAttribute('position') as THREE.BufferAttribute).set(hit.at).needsUpdate = true;
      c.ring.geometry.computeBoundingSphere();
    }
  });
}

/** X-ray panels' stencil mark (drawn with the opaque things, before the grid): no colour, no depth. */
const XRAY_MASK = new THREE.MeshBasicMaterial({
  colorWrite: false,
  depthWrite: false,
  side: THREE.DoubleSide,
  stencilWrite: true,
  stencilRef: 1,
  stencilFunc: THREE.AlwaysStencilFunc,
  stencilZPass: THREE.ReplaceStencilOp,
});

const C = {
  bg: 0x08090b,
  panel: 0x4a525c,
  rigid: 0x8a2e33,
  picked: 0x3d7ab8,
  pickedRigid: 0x6a4f9a,
  weld: '#e6e8eb',
  framed: '#ff5252',
  open: 0x8a929c,
  pickLine: '#7cc4ff',
  construction: '#8a929c',
  smooth: '#4e555e',
  /** A Rigid item not part of the steel (a clamp): the 2D clamp yellow. */
  clamp: '#f2d43f',
};

type EdgeTarget = { key: PickKey; a: V3; b: V3 };
type FaceHit = { solid: Solid; face: number; point: THREE.Vector3 };
/** face: an item's face under the pointer (for Offset plane…). */
type Menu = { x: number; y: number; key: PickKey; face?: number };

interface Ctx {
  grid: THREE.Object3D;
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  group: THREE.Group;
  faces: THREE.Mesh[];
  edges: EdgeTarget[];
  lines: EdgeTarget[];
  /** Rigid and Construction items' faces (userData.body, face). */
  bodyFaces: THREE.Mesh[];
  mats: LineMaterial[];
  preview: THREE.Group;
  /** Each solid's own group (moved live while its handles are dragged). */
  solidGroups: Map<string, THREE.Group>;
  /** The Scenes handles: arrows (along the floor) and the turn ring (about the vertical). */
  tcs: TransformControls[];
  pivot: THREE.Object3D;
  /** The solid on the handles, where it was when they were put on. */
  /** What the move-and-turn control holds: the items, and where the control started. */
  held: { ids: string[]; c0: THREE.Vector3; q0: THREE.Quaternion } | null;
  /** The pointer went down on a handle: that press is not a pick. */
  onHandle: boolean;
  /** Per-frame updates (the flat pattern unfolding); each returns true when done. */
  ticks: ((now: number) => boolean)[];
  /** The clamp crossing ring (red, as 2D); moved or hidden live while dragging. */
  ring: THREE.Points | null;
  /** The one item picked: its box and scale grips (s66). */
  grips: { f: ScaleFrame; list: { s: V3; p: V3 }[]; dots: THREE.Points; xray: boolean } | null;
  /** The picked item's size tags (s66), their lines, and which edges they sit on. */
  dims: DimDef[];
  dimLine: LineSegments2 | null;
  dimSig: string;
}

function faceTris(g: SolidGeom, f: number[]): number[][] {
  const n = faceNormal(g, f);
  const o = g.verts[f[0]];
  const e = new THREE.Vector3(...g.verts[f[1]]).sub(new THREE.Vector3(...o)).normalize();
  const nn = new THREE.Vector3(...n);
  const v = new THREE.Vector3().crossVectors(nn, e);
  const pts = f.map((i) => {
    const p = new THREE.Vector3(...g.verts[i]).sub(new THREE.Vector3(...o));
    return new THREE.Vector2(p.dot(e), p.dot(v));
  });
  return THREE.ShapeUtils.triangulateShape(pts, []).map((t) => t.map((k) => f[k]));
}

function fatLines(segs: [V3, V3][], color: string, width: number, mats: LineMaterial[], dashed = false, dotted = false, dash = 0): LineSegments2 {
  const geo = new LineSegmentsGeometry();
  geo.setPositions(segs.flatMap(([a, b]) => [...a, ...b]));
  // Dotted: construction, as on the 2D board (short dots, wide gaps).
  const mat = new LineMaterial({ color: new THREE.Color(color).getHex(), linewidth: width, dashed, dashSize: dash || (dotted ? 3 : 10), gapSize: dash ? dash * 0.6 : dotted ? 9 : 6, depthTest: true });
  mats.push(mat);
  const l = new LineSegments2(geo, mat);
  if (dashed) l.computeLineDistances();
  l.renderOrder = 2;
  return l;
}

/** Piece colours in the Edit overlaps view (Guy, s57): A orange, B light
 *  blue, C yellow, then lighter and darker turns of the same three. */
const STEEL_EDGE = '#e8dccf';
const PIECE_COLS = ['#ff9d3c', '#7cc4ff', '#f2d43f'];
function pieceColour(i: number): THREE.Color {
  const c = new THREE.Color(PIECE_COLS[i % 3]);
  const turn = Math.floor(i / 3);
  if (turn % 2 === 1) c.lerp(new THREE.Color('#ffffff'), 0.45);
  else if (turn) c.multiplyScalar(0.6);
  return c;
}

/** Edit overlaps (Guy, s57): the flat itself folded back up, each piece its
 *  own colour: real bend radii, relief holes, seam cut-backs and weld gaps,
 *  exactly as cut. The cut line shows on both faces of the sheet, so an
 *  overlap reads as two lines. An arrow on the panel that runs over (on both
 *  at a mitre) is the quick way to change it; seams click too. */
function buildCornerLook(c: Ctx, sg: THREE.Group, s: Solid, pat: FlatPattern) {
  const g = solidGeom(s);
  const size = Math.max(s.l, s.w, s.h) || 100;
  // A little over real so the ends read (Guy, s57): at least 1.5 mm.
  const T = Math.max(pat.settings.thickness, 1.5);
  // The cuts worked out for the thickness drawn (Guy, s57: cuts for 1 mm on
  // 1.5 mm steel left seams unevenly open), so what shows is self-consistent.
  const shadowPos: number[] = [];
  const shadowDist: number[] = [];
  for (const fp of foldPattern(s, { ...pat, settings: { ...pat.settings, thickness: T } }, T, size * 0.035)) {
    shadowPos.push(...fp.shade.pos);
    shadowDist.push(...fp.shade.dist);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(fp.tris, 3));
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: pieceColour(fp.index), side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
    m.userData = { solid: s.id, face: -1, folded: true };
    sg.add(m);
    c.faces.push(m);
    if (fp.lines.length) sg.add(fatLines(fp.lines, STEEL_EDGE, 1, c.mats));
  }
  // Shadows on the panels running under (Guy, s57): on the steel's own face,
  // not lifted off it (zoomed right in, any gap shows); drawn on top by depth
  // offset alone.
  if (shadowPos.length) {
    // A set width on screen (Guy, s57: zoomed in, a fixed width looked
    // strange), never wider than when the whole part is in view.
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(shadowPos, 3));
    geo.setAttribute('dSeam', new THREE.Float32BufferAttribute(shadowDist, 1));
    const mat = new THREE.ShaderMaterial({
      uniforms: { uPx: { value: 0.001 }, uMax: { value: size * 0.035 } },
      vertexShader: /* glsl */ `
        attribute float dSeam;
        varying float vD;
        varying vec3 vW;
        void main() {
          vD = dSeam;
          vec4 w = modelMatrix * vec4(position, 1.0);
          vW = w.xyz;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uPx;
        uniform float uMax;
        varying float vD;
        varying vec3 vW;
        void main() {
          float w = min(uMax, length(cameraPosition - vW) * uPx);
          float a = 0.55 * (1.0 - vD / w);
          if (a <= 0.0) discard;
          gl_FragColor = vec4(0.0, 0.0, 0.0, a);
        }`,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const sh = new THREE.Mesh(geo, mat);
    // About 14 pixels wide wherever the camera is.
    sh.onBeforeRender = (r, _s, cam) => {
      const pc = cam as THREE.PerspectiveCamera;
      mat.uniforms.uPx.value = ((2 * Math.tan(THREE.MathUtils.degToRad(pc.fov / 2))) / (r.domElement.clientHeight || 1)) * 14;
    };
    sh.renderOrder = 1;
    sg.add(sh);
  }
  // Arrows: on the panel that runs over, pointing across the seam; at a mitre
  // a smaller red one on each side. Clicking one (or the seam) changes it.
  const arrowPos: number[] = [];
  const mitrePos: number[] = [];
  // On the steel's outside face itself (no lift: zoomed in, a gap shows).
  const lift = pat.settings.drawn === 'inside' ? T : 0;
  for (const [k, { faces, corner }] of seamCorners(s, pat)) {
    const [va, vb] = k.split('-').map(Number);
    c.edges.push({ key: pickKey(s.id, 'e', k), a: g.verts[va], b: g.verts[vb] });
    const on = corner === 'mitre' ? faces : [corner];
    for (const f of on) {
      const fv = g.faces[f];
      const i = fv.findIndex((v, j) => edgeKey(v, fv[(j + 1) % fv.length]) === k);
      if (i < 0) continue;
      const n = new THREE.Vector3(...faceNormal(g, fv));
      const a = new THREE.Vector3(...g.verts[fv[i]]);
      const b = new THREE.Vector3(...g.verts[fv[(i + 1) % fv.length]]);
      const along = b.clone().sub(a);
      const len = along.length();
      along.normalize();
      const into = new THREE.Vector3().crossVectors(n, along).normalize();
      const hs = Math.min(size * 0.03, len * 0.2) * (corner === 'mitre' ? 0.7 : 1);
      const mid = a.clone().add(b).multiplyScalar(0.5).addScaledVector(n, lift).addScaledVector(into, hs * 0.4 + T);
      const tip = mid;
      const back = mid.clone().addScaledVector(into, hs * 1.4);
      const l = back.clone().addScaledVector(along, hs * 0.8);
      const r = back.clone().addScaledVector(along, -hs * 0.8);
      (corner === 'mitre' ? mitrePos : arrowPos).push(tip.x, tip.y, tip.z, l.x, l.y, l.z, r.x, r.y, r.z);
      c.edges.push({ key: pickKey(s.id, 'e', k), a: [tip.x, tip.y, tip.z], b: [back.x, back.y, back.z] });
    }
  }
  const tris = (pos: number[], col: string) => {
    if (!pos.length) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const ar = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
    ar.renderOrder = 2;
    sg.add(ar);
  };
  tris(arrowPos, '#ffffff');
  tris(mitrePos, '#ff5252');
}

/** A solid in flat pattern colours: each piece its own colour (its base face
 *  lighter), bends dashed, weld seams solid, open panels a ghost. In the wizard
 *  the panels are the steel itself (thickness, cut back at seams) so corners
 *  can be checked zoomed in. Faces and edges stay clickable. */
function buildFlatLook(c: Ctx, sg: THREE.Group, s: Solid, pat: FlatPattern, editing: boolean, active: number, _edgeMode: 'bend' | 'corner' = 'bend', only?: Set<number>) {
  const g = solidGeom(s);
  // A piece dulled: in the wizard, any piece you're not on; viewing from the
  // tree, any piece not picked there (Guy, s57).
  const awayP = (pi: number) => (editing ? pi !== active : only ? !only.has(pi) : false);
  // Which pieces' flats show: viewing some pieces, just those.
  const showsFlat = (pi: number, bendCount: number) => (only && !editing ? only.has(pi) : pi < pat.pieces.length || bendCount > 0);
  const pieces = resolvePieces(s, pat);
  const own = faceOwners(s, pieces);
  const bases = new Set(pieces.map((p) => p.base));
  const bends = new Set(pieces.flatMap((p) => p.bends));
  // One colour for the shape, one for its flat (Guy, s57); the flat is
  // see-through so where the two overlap both show.
  const colourOf = (f: number) => {
    const col = new THREE.Color(FLAT_SHAPE);
    // Panels a piece has taken mirror the flat (Guy, s57): its first face
    // yellow, the rest orange; panels not in a piece yet stay grey.
    const inPiece = own[f] >= 0 && own[f] < pat.pieces.length;
    if (inPiece) col.lerp(new THREE.Color(bases.has(f) ? FLAT_FIRST : FLAT_FLAT), 0.7);
    // Other pieces than the one you're on: well dulled (Guy, s57: half was not enough).
    if (inPiece && awayP(own[f])) col.lerp(new THREE.Color(FLAT_SHAPE), 0.6).multiplyScalar(0.55);
    return col;
  };
  const meshOf = (pts: V3[], col: THREE.Color | number, opacity = 1, back = 1) => {
    const pos: number[] = [];
    const fg: SolidGeom = { verts: pts, faces: [pts.map((_, i) => i)], names: [] };
    for (const t of faceTris(fg, fg.faces[0])) for (const i of t) pos.push(...pts[i]);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.computeVertexNormals();
    return new THREE.Mesh(
      geo,
      new THREE.MeshLambertMaterial({ color: col, transparent: opacity < 1, opacity, depthWrite: opacity >= 1, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: back, polygonOffsetUnits: back }),
    );
  };
  const slabs = editing ? new Map(steelSlabs(s, pat).map((q) => [q.face, q])) : null;
  g.faces.forEach((f, fi) => {
    if (own[fi] < 0) {
      const ghost = meshOf(f.map((i) => g.verts[i]), C.open, 0.1);
      ghost.userData = { solid: s.id, face: fi };
      sg.add(ghost);
      c.faces.push(ghost);
      return;
    }
    const col = colourOf(fi);
    const slab = slabs?.get(fi);
    const outer = slab ? slab.outer : f.map((i) => g.verts[i]);
    const m = meshOf(outer, col);
    m.userData = { solid: s.id, face: fi };
    sg.add(m);
    c.faces.push(m);
    if (slab) {
      // The inside face and the cut edges round it: the steel's thickness.
      // Pushed well back in depth so the outside face always wins (Guy, s57:
      // the two 1 mm apart shimmered against each other from a distance).
      sg.add(meshOf(slab.inner, col.clone().multiplyScalar(0.7), 1, 8));
      const n = slab.outer.length;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        sg.add(meshOf([slab.outer[i], slab.outer[j], slab.inner[j], slab.inner[i]], col.clone().multiplyScalar(0.5), 1, 8));
      }
    }
  });
  const ef = edgeFaces(g);
  // Three looks for edges in the wizard (Guy, s57): one you can click now
  // (bright), a fold already collected (amber dashed), not available (dim).
  const placed = (f: number) => (own[f] >= 0 && own[f] < pat.pieces.length ? own[f] : -1);
  const clickable = (k: string) => {
    const fs = ef.get(k) ?? [];
    if (fs.length !== 2 || fs.some((f) => own[f] < 0)) return false;
    if (bends.has(k)) return false;
    const [f1, f2] = fs;
    if (active >= 0 && ((placed(f1) === active && placed(f2) < 0) || (placed(f2) === active && placed(f1) < 0))) return true;
    return isSeam(k);
  };
  // A weld seam between two placed panels: click it to change its corner.
  const isSeam = (k: string) => {
    const fs = ef.get(k) ?? [];
    return fs.length === 2 && !bends.has(k) && fs.every((f) => placed(f) >= 0);
  };
  const seams: [V3, V3][] = [];
  const bent: [V3, V3][] = [];
  // Lines of pieces you're not on, dulled like their fill (Guy, s57). A seam
  // touching the piece you're on stays strong.
  const seamsDim: [V3, V3][] = [];
  const bentDim: [V3, V3][] = [];
  const away = (k: string) => (editing || !!only) && (ef.get(k) ?? []).every((f) => awayP(own[f]));
  const free: [V3, V3][] = [];
  const live: [V3, V3][] = [];
  for (const [a, b] of edgesOf(g)) {
    const k = edgeKey(a, b);
    const seg: [V3, V3] = [g.verts[a], g.verts[b]];
    const steel = (ef.get(k) ?? []).filter((fi) => own[fi] >= 0).length;
    if (editing) {
      // Only what a click can change is a click target.
      if (bends.has(k) || clickable(k)) c.edges.push({ key: pickKey(s.id, 'e', k), a: seg[0], b: seg[1] });
      if (bends.has(k)) (away(k) ? bentDim : bent).push(seg);
      else if (isSeam(k)) (away(k) ? seamsDim : seams).push(seg);
      else if (clickable(k)) live.push(seg);
      else free.push(seg);
      continue;
    }
    c.edges.push({ key: pickKey(s.id, 'e', k), a: seg[0], b: seg[1] });
    if (bends.has(k)) bent.push(seg);
    else if (steel === 2) seams.push(seg);
    else free.push(seg);
  }
  // In the wizard seams click too (to change their corner), so they get
  // their own colour, not white like the edges you bend.
  // Red means weld here, editing or just viewing (Guy, s57): held edges and
  // rigid lines aren't cut, so the flat look leaves them out.
  if (seams.length) sg.add(fatLines(seams, FLAT_SEAM, 2.5, c.mats));
  if (seamsDim.length) sg.add(fatLines(seamsDim, dull(FLAT_SEAM), 1.5, c.mats));
  // Rigid lines marked on the panels (Rigid lines setting): thin white dots.
  if (pat.settings.rigidLines) {
    const marks = s.lines.filter((ln) => !ln.construction).map((ln) => lineWorld(s, ln));
    if (marks.length) sg.add(fatLines(marks, '#e6e8eb', 1.2, c.mats, true, true));
  }
  // Dashes sized to the part, so they stay readable zoomed out (Guy, s57).
  const size = Math.max(s.l, s.w, s.h) || 100;
  const dash = size * 0.025;
  // Captured folds: the flat's colour, dashed, as thin as the cut line so
  // nothing (relief circles) hides under them (Guy, s57).
  if (bent.length) sg.add(fatLines(bent, FLAT_FIRST, 1.8, c.mats, true, false, dash));
  if (bentDim.length) sg.add(fatLines(bentDim, dull(FLAT_FIRST), 1.2, c.mats, true, false, dash));
  if (free.length) sg.add(fatLines(free, editing ? '#3a4048' : C.construction, 1.5, c.mats));

  // The flat pattern itself, in the view (Guy, s57): glued to each piece's
  // first face, a copy of that face, and every bent panel turned out flat
  // about its bend. A new bend unfolds live. Its faces and edges click like
  // the shape's own.
  // The flat floats well clear of the shape (Guy, s57: a hair's gap read
  // as a clash of faces and lines): a quarter of the part's size.
  const gap = size * 0.25;
  const drawLive = () => {
    if (live.length) sg.add(onTop(fatLines(live, FLAT_PICK, 2.5, c.mats)));
  };
  const seen = flatSeen.get(pat.id) ?? new Set<number>();
  const born = new Map<number, number>();
  const now = performance.now();
  const nrm = (f: number) => new THREE.Vector3(...faceNormal(g, g.faces[f]));
  type Link = { parent: number; a: number; b: number; angle: number };
  const link = new Map<number, Link>();
  const shown: number[] = [];
  for (const [pi, p] of pieces.entries()) {
    // Pieces you started show at once (their first face), even before a bend.
    if (!showsFlat(pi, p.bends.length)) continue;
    shown.push(p.base);
    let frontier = [p.base];
    while (frontier.length) {
      const next: number[] = [];
      for (const pf of frontier)
        for (const k of p.bends) {
          const fs = ef.get(k) ?? [];
          if (!fs.includes(pf)) continue;
          const cf = fs.find((x) => x !== pf)!;
          if (cf === undefined || cf === p.base || link.has(cf)) continue;
          const [a, b] = k.split('-').map(Number);
          const axis = new THREE.Vector3(...g.verts[b]).sub(new THREE.Vector3(...g.verts[a])).normalize();
          const theta = Math.acos(THREE.MathUtils.clamp(nrm(pf).dot(nrm(cf)), -1, 1));
          // Turn the way that lays the child's normal on its parent's.
          const angle = nrm(cf).applyAxisAngle(axis, theta).dot(nrm(pf)) > 0.999 ? theta : -theta;
          link.set(cf, { parent: pf, a, b, angle });
          shown.push(cf);
          next.push(cf);
        }
      frontier = next;
    }
  }
  if (!shown.length) {
    drawLive();
    flatSeen.set(pat.id, new Set());
    return;
  }
  for (const f of shown) if (!seen.has(f) && link.has(f)) born.set(f, now);
  flatSeen.set(pat.id, new Set(shown));
  const ease = (t: number) => t * t * (3 - 2 * t);
  const tOf = (f: number, at: number) => {
    const b0 = born.get(f);
    return b0 === undefined ? 1 : ease(THREE.MathUtils.clamp((at - b0) / 450, 0, 1));
  };
  const matrixOf = (f: number, at: number, memo: Map<number, THREE.Matrix4>): THREE.Matrix4 => {
    const m0 = memo.get(f);
    if (m0) return m0;
    const l = link.get(f);
    let m: THREE.Matrix4;
    if (!l) {
      const off = nrm(f).multiplyScalar(gap);
      m = new THREE.Matrix4().makeTranslation(off.x, off.y, off.z);
    } else {
      const pa = new THREE.Vector3(...g.verts[l.a]);
      const axis = new THREE.Vector3(...g.verts[l.b]).sub(pa).normalize();
      const turn = new THREE.Matrix4()
        .makeTranslation(pa.x, pa.y, pa.z)
        .multiply(new THREE.Matrix4().makeRotationAxis(axis, l.angle * tOf(f, at)))
        .multiply(new THREE.Matrix4().makeTranslation(-pa.x, -pa.y, -pa.z));
      m = matrixOf(l.parent, at, memo).clone().multiply(turn);
    }
    memo.set(f, m);
    return m;
  };
  const groups = new Map<number, THREE.Group>();
  const finalM = new Map<number, THREE.Matrix4>();
  for (const f of shown) matrixOf(f, Infinity, finalM);
  // The real cut shape, from the unfold maths (bend strips, seam trims,
  // relief circles, kerf), laid in each piece's first-face plane.
  const res = unfold(s, pat);
  const flatTo3 = (base: number) => {
    const fv = g.faces[base];
    const o = new THREE.Vector3(...g.verts[fv[0]]);
    const n = nrm(base);
    const u = new THREE.Vector3(...g.verts[fv[1]]).sub(o).normalize();
    const v = new THREE.Vector3().crossVectors(n, u);
    return (p: [number, number]): V3 => {
      const q = o.clone().addScaledVector(u, p[0]).addScaledVector(v, p[1]).addScaledVector(n, gap);
      return [q.x, q.y, q.z];
    };
  };
  const fill = new THREE.Color(FLAT_FLAT);
  for (const pc of res.pieces) {
    if (!showsFlat(pc.index, pc.bends.length)) continue;
    const to3 = flatTo3(pc.base);
    for (const { face: f, pts } of pc.facePolys) {
      const fg = new THREE.Group();
      fg.matrixAutoUpdate = false;
      const fc = fill.clone();
      if (bases.has(f)) fc.set(FLAT_FIRST);
      const away = awayP(pc.index);
      if (away) fc.lerp(new THREE.Color(FLAT_SHAPE), 0.6).multiplyScalar(0.55);
      const m = meshOf(pts.map(to3), fc, away ? 0.3 : 0.55);
      m.renderOrder = 1;
      m.userData = { solid: s.id, face: f };
      fg.add(m);
      c.faces.push(m);
      // Click targets on the flat's edges (each face's own, in order).
      const fv = g.faces[f];
      const liveHere: [V3, V3][] = [];
      const seamHere: [V3, V3][] = [];
      pts.forEach((p0, i) => {
        const k = edgeKey(fv[i], fv[(i + 1) % fv.length]);
        const seg: [V3, V3] = [to3(p0), to3(pts[(i + 1) % pts.length])];
        if (editing && !clickable(k)) return;
        c.edges.push({ key: pickKey(s.id, 'e', k), a: seg[0], b: seg[1] });
        // Seams red on the flat too, where they will be welded (Guy, s57).
        if (editing && isSeam(k)) seamHere.push(seg);
        if (editing && !isSeam(k)) {
          liveHere.push(seg);
          // The flat floats clear, so the shape shows these edges too.
        }
      });
      // Edges you can bend now show on the flat too.
      if (liveHere.length) fg.add(onTop(fatLines(liveHere, FLAT_PICK, 2.5, c.mats)));
      if (seamHere.length) fg.add(onTop(away ? fatLines(seamHere, dull(FLAT_SEAM), 1.5, c.mats) : fatLines(seamHere, FLAT_SEAM, 2.5, c.mats)));
      sg.add(fg);
      groups.set(f, fg);
    }
    // Bend strips (their width is the bend allowance) and fold lines down their middle.
    for (const st of pc.strips) {
      const sc = fill.clone().lerp(new THREE.Color(0xffffff), 0.35);
      if (awayP(pc.index)) sc.lerp(new THREE.Color(FLAT_SHAPE), 0.6).multiplyScalar(0.55);
      const m = meshOf(st.map(to3), sc, awayP(pc.index) ? 0.3 : 0.6);
      m.renderOrder = 1;
      sg.add(m);
    }
    // Folds click on the flat too: folding that panel back (Guy, s57).
    if (editing) for (const b of pc.bends) c.edges.push({ key: pickKey(s.id, 'e', b.key), a: to3(b.a), b: to3(b.b) });
    const pcAway = awayP(pc.index);
    if (pc.bends.length) sg.add(fatLines(pc.bends.map((b) => [to3(b.a), to3(b.b)] as [V3, V3]), pcAway ? dull(FLAT_FIRST) : FLAT_FIRST, pcAway ? 1.2 : 1.8, c.mats, true, false, dash));
    // The cut outline (relief circles and kerf included).
    const segs: [V3, V3][] = [];
    for (const ring of pc.outline) ring.forEach((p0, i) => segs.push([to3(p0), to3(ring[(i + 1) % ring.length])]));
    // The cut outline: thin dark orange, the sheet's own edge (Guy, s57).
    if (segs.length) sg.add(fatLines(segs, pcAway ? dull(FLAT_CUT) : FLAT_CUT, pcAway ? 1 : 1.5, c.mats));
    // Show sheets (Guy, s58): the sheet round each piece, green when it fits, else thin grey, no fill,
    // turned to fit; red hatching where the piece hangs over its edge.
    if (editing && useFlat.getState().sheets && pc.outline.length) {
      const st = pat.settings;
      const { rect, hatch, fits } = sheetAround(pc.outline, st.sheetW, st.sheetH, st.partGap, size * 0.013);
      sg.add(fatLines(rect.map((p0, i) => [to3(p0), to3(rect[(i + 1) % 4])] as [V3, V3]), fits ? FLAT_SHEET_OK : FLAT_SHEET, fits ? 1.5 : 1, c.mats));
      if (hatch.length) sg.add(onTop(fatLines(hatch.map(([a, b]) => [to3(a), to3(b)] as [V3, V3]), FLAT_SEAM, 1.2, c.mats)));
    }
  }
  drawLive();
  // Faces swing out from folded to flat: each face's real flat shape is
  // carried by its hinge turn (now) undone from the final turn.
  const place = (at: number) => {
    const memo = new Map<number, THREE.Matrix4>();
    for (const [f, fg] of groups) fg.matrix.copy(matrixOf(f, at, memo).clone().multiply(finalM.get(f)!.clone().invert()));
  };
  place(now);
  if (born.size)
    c.ticks.push((at) => {
      place(at);
      return [...born.values()].every((b0) => at - b0 >= 450);
    });
}

/** The shape and its flat pattern, each one colour. */
// All warm (Guy, s57): shape grey like 3D Draw panels, flat orange, first
// face yellow, clickable edges bright white, cut outline dark orange, folds
// yellow dashed, seams red like welds.
export const FLAT_SHAPE = '#5a636e';
export const FLAT_FLAT = '#ff9d3c';
/** Edges you can click now. */
export const FLAT_PICK = '#ffffff';
/** A piece's first face, and folds. */
export const FLAT_FIRST = '#f2d43f';
/** The cut outline on the flat. */
export const FLAT_CUT = '#b8662a';
/** The sheet outline in Show sheets (thin grey, Guy s58; blue if it is lost). */
export const FLAT_SHEET = '#9aa0a6';
/** The sheet outline when the piece fits (green, Guy s58: green is not used elsewhere). */
export const FLAT_SHEET_OK = '#3ecf6e';
/** Weld seams in the wizard (clickable, for their corner). */
export const FLAT_SEAM = '#ff5252';
/** A line colour dulled for pieces you're not on. */
const dull = (hex: string) => '#' + new THREE.Color(hex).lerp(new THREE.Color(0x08090b), 0.6).getHexString();
/** Clickable edges draw over the cut outline that runs along them. */
const onTop = (l: LineSegments2) => {
  l.renderOrder = 3;
  return l;
};

/** Which faces each pattern's flat already showed (so only new bends unfold live). */
const flatSeen = new Map<string, Set<number>>();

type SnapKind = 'end' | 'mid' | 'edge' | 'face';
/** A rigid line's end: where, what it snapped to, and the faces it lies on. */
interface Snap {
  /** The solid's id, or the body's (with body set). */
  solid: string;
  body?: boolean;
  p: V3;
  kind: SnapKind;
  faces: number[];
}
// SketchUp's inference colours.
const SNAP_COLOURS: Record<SnapKind, string> = { end: '#3ddc84', mid: '#4dd0e1', edge: '#ff5252', face: '#7cc4ff' };
const SNAP_NAMES: Record<SnapKind, string> = { end: 'Endpoint', mid: 'Midpoint', edge: 'On edge', face: 'On face' };

export function Editor3D() {
  const host = useRef<HTMLDivElement>(null);
  const ctx = useRef<Ctx | null>(null);
  const list = useSolids((s) => s.solids);
  const bodies = useSolids((s) => s.bodies);
  const picked = useSolids((s) => s.picked);
  const tool = useSolids((s) => s.tool);
  const fitRequest = useSolids((s) => s.fitRequest);
  // Flat pattern: the wizard (one solid, piece colours, steel slabs) or viewing patterns from the tree.
  const flatEditing = useFlat((s) => s.editing);
  const flatViewing = useFlat((s) => s.viewing);
  const flatActive = useFlat((s) => s.active);
  const flatNewPiece = useFlat((s) => s.newPiece);
  const flatEdgeMode = useFlat((s) => s.edgeMode);
  const flatCorners = useFlat((s) => s.corners);
  const flatSheets = useFlat((s) => s.sheets);
  const xray = useView3d((s) => s.xray);
  const dimsOn = useView3d((s) => s.dims);
  const [dimDefs, setDimDefs] = useState<DimDef[]>([]);
  const dimEls = useRef<(HTMLDivElement | null)[]>([]);
  /** A size tag clicked: typing its new size. */
  const [dimEdit, setDimEdit] = useState<{ axis: number; x: number; y: number; value: string } | null>(null);
  const dimTick = useRef<() => void>(() => {});
  const [menu, setMenu] = useState<Menu | null>(null);
  const [lineStart, setLineStart] = useState<Snap | null>(null);
  /** What the rigid line tool snaps to under the pointer (marker + label). */
  const [snapTip, setSnapTip] = useState<{ x: number; y: number; kind: SnapKind } | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ kind: ShapeKind; at: [number, number]; screen: [number, number]; face?: FaceRef } | null>(null);
  /** The Plane popup is waiting for a face to be clicked (it hides meanwhile). */
  const [pickingFace, setPickingFace] = useState(false);
  // A shape popup is open (s71): the board still turns and zooms, but its
  // clicks don't pick, draw or close the popup (Cancel or Esc does).
  const dialogRef = useRef(false);
  dialogRef.current = !!dialog;
  const closeDialog = useRef(() => {});
  closeDialog.current = () => {
    showGhost(null);
    setPickingFace(false);
    setHint(null);
    setDialog(null);
  };
  const pickingRef = useRef(false);
  pickingRef.current = pickingFace;
  /** Drawing a solid by dragging on the floor: where it started, and sides / faces so far. */
  const drawing = useRef<{ kind: ShapeKind; a: THREE.Vector3; b: THREE.Vector3; sides: number; faces: number; moved: boolean } | null>(null);

  // --- Set up once.
  useEffect(() => {
    const el = host.current!;
    // A stencil buffer: in X-ray the panels mark where they are, and the floor grid skips those pixels.
    const renderer = new THREE.WebGLRenderer({ antialias: true, stencil: true });
    renderer.setPixelRatio(window.devicePixelRatio);
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(C.bg);
    const camera = new THREE.PerspectiveCamera(35, 1, 1, 100000);
    camera.up.set(0, 0, 1);
    camera.position.set(700, -1000, 700);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    // As the Scenes camera (s47): the wheel zooms towards what is under the
    // pointer and the turning point goes with it, so any corner can be looked
    // at closely (Guy, s57: bend strips and relief circles in the flat pattern).
    controls.zoomToCursor = true;
    controls.enableDamping = true;
    controls.dampingFactor = 0.12;
    scene.add(new THREE.HemisphereLight(0xffffff, 0x334050, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(0.6, -1, 1.4);
    scene.add(sun);
    // The same endless floor grid as every 3D view.
    const grid = makeInfiniteGrid(50);
    // Not drawn where an X-ray panel marked the stencil (Guy, s66: the grid
    // shining through see-through panels made shapes look fuzzy from above).
    const gm = grid.material as THREE.Material;
    gm.stencilWrite = true; // turns the stencil test on; the grid writes nothing
    gm.stencilRef = 1;
    gm.stencilFunc = THREE.NotEqualStencilFunc;
    gm.stencilFail = gm.stencilZFail = gm.stencilZPass = THREE.KeepStencilOp;
    scene.add(grid);
    const group = new THREE.Group();
    const preview = new THREE.Group();
    scene.add(group, preview);
    const pivot = new THREE.Object3D();
    scene.add(pivot);
    const c: Ctx = { grid, renderer, scene, camera, controls, group, faces: [], edges: [], lines: [], bodyFaces: [], mats: [], preview, solidGroups: new Map(), tcs: [], pivot, held: null, onHandle: false, ticks: [], ring: null, grips: null, dims: [], dimLine: null, dimSig: '' };
    ctx.current = c;
    // Move and turn with the same handles as Scenes (Guy, s56), now all ways
    // for every item but lines (s66): free, Shift for 5 mm and 15° steps.
    c.tcs = (['translate', 'rotate'] as const).map((mode) => {
      const t = new TransformControls(camera, renderer.domElement);
      t.setMode(mode);
      t.setSpace('local');
      t.setSize(mode === 'rotate' ? 0.68 : 0.75);
      const giz = t.getHelper().children.find((q) => (q as unknown as { isTransformControlsGizmo?: boolean }).isTransformControlsGizmo) as unknown as
        | { gizmo: Record<string, THREE.Object3D>; picker: Record<string, THREE.Object3D> }
        | undefined;
      const drop = mode === 'rotate' ? ['E', 'XYZE'] : ['XYZ', 'XY', 'YZ', 'XZ'];
      for (const g of giz ? [giz.gizmo[mode], giz.picker[mode]] : []) for (const q of [...g.children]) if (drop.includes(q.name)) g.remove(q);
      t.addEventListener('objectChange', () => {
        const h = c.held;
        if (!h) return;
        // Everything held follows the control: turned about its middle, then moved.
        const m = turnMatrix(heldTurn(h, pivot));
        for (const id of withGroups(h.ids)) {
          const q = c.solidGroups.get(id);
          if (!q) continue;
          q.matrixAutoUpdate = false;
          q.matrix.copy(m);
          q.updateMatrixWorld(true);
        }
        liveRing(c);
      });
      t.addEventListener('dragging-changed', (e) => {
        const on = (e as unknown as { value: boolean }).value;
        controls.enabled = !on;
        for (const o of c.tcs) if (o !== t) o.enabled = !on;
        const h = c.held;
        if (on || !h) return;
        const d = heldTurn(h, pivot);
        const still = Math.abs(d.q[3]) > 1 - 1e-10 && Math.hypot(...d.t) < 0.05;
        if (!still) solidsApi.transformMany(h.ids, d);
      });
      scene.add(t.getHelper());
      return t;
    });
    const resize = () => {
      const w = el.clientWidth || 1;
      const h = el.clientHeight || 1;
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      for (const m of c.mats) m.resolution.set(w, h);
    };
    // Shift held: 5 mm and 15° steps; else free (Guy, s66). Read while dragging too.
    const steps = (e: KeyboardEvent) => {
      const on = e.shiftKey;
      c.tcs[0]?.setTranslationSnap(on ? 5 : null);
      c.tcs[1]?.setRotationSnap(on ? THREE.MathUtils.degToRad(15) : null);
    };
    window.addEventListener('keydown', steps);
    window.addEventListener('keyup', steps);
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();
    let raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      controls.update();
      // Close up, the near limit comes in too (down to 0.05 mm), so small detail is never cut off.
      const dist = camera.position.distanceTo(controls.target);
      const near = THREE.MathUtils.clamp(dist / 2000, 0.05, 1);
      if (Math.abs(near - camera.near) > near * 0.2) {
        camera.near = near;
        camera.updateProjectionMatrix();
      }
      if (c.ticks.length) {
        const t = performance.now();
        c.ticks = c.ticks.filter((f) => !f(t));
      }
      gripShade(c);
      dimTick.current();
      renderer.render(scene, camera);
    };
    loop();
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener('keydown', steps);
      window.removeEventListener('keyup', steps);
      for (const t of c.tcs) t.dispose();
      controls.dispose();
      renderer.dispose();
      el.removeChild(renderer.domElement);
      ctx.current = null;
    };
  }, []);

  // --- Rebuild the solids whenever they or the pick change.
  useEffect(() => {
    const c = ctx.current;
    if (!c) return;
    c.group.clear();
    c.solidGroups.clear();
    c.faces = [];
    c.edges = [];
    c.lines = [];
    c.bodyFaces = [];
    c.mats = [];
    c.ticks = [];
    // No floor grid while a flat pattern shows: flats may unfold below the floor.
    c.grid.visible = !flatEditing?.solid && !flatViewing.length;
    const pick = new Set(picked);
    const w = host.current?.clientWidth ?? 1;
    const h = host.current?.clientHeight ?? 1;
    for (const s of list) {
      if (s.hidden) continue; // hidden on the board (view only)
      // The wizard on a solid: the others step aside for clarity.
      if (flatEditing?.solid && flatEditing.solid !== s.id) continue;
      const editPat = flatEditing?.solid === s.id ? s.patterns?.find((p) => p.id === flatEditing.pattern) : undefined;
      const viewPat = !flatEditing ? s.patterns?.find((p) => flatViewing.some((k) => k === viewKey(s.id, p.id) || k.startsWith(`${viewKey(s.id, p.id)}/`))) : undefined;
      // Viewing single pieces (tree rows under the pattern): just those.
      const only =
        viewPat && !flatViewing.includes(viewKey(s.id, viewPat.id))
          ? new Set(flatViewing.filter((k) => k.startsWith(`${viewKey(s.id, viewPat.id)}/`)).map((k) => Number(k.split('/')[2])))
          : undefined;
      const pat: FlatPattern | undefined = editPat ?? viewPat;
      if (pat) {
        const sg = new THREE.Group();
        sg.userData = { solid: s.id };
        c.group.add(sg);
        c.solidGroups.set(s.id, sg);
        if (editPat && flatCorners) {
          buildCornerLook(c, sg, s, withDraft(editPat, flatCorners));
          continue;
        }
        buildFlatLook(c, sg, s, pat, !!editPat, flatNewPiece ? -1 : flatActive, flatEdgeMode, editPat ? undefined : only);
        continue;
      }
      const sg = new THREE.Group();
      sg.userData = { solid: s.id };
      c.group.add(sg);
      c.solidGroups.set(s.id, sg);
      const g = solidGeom(s);
      const whole = pick.has(s.id);
      g.faces.forEach((f, fi) => {
        const type = panelType(s, fi);
        const rigid = type === 'rigid';
        const open = type === 'open';
        const on = whole || pick.has(pickKey(s.id, 'p', fi));
        const pos: number[] = [];
        for (const t of faceTris(g, f)) for (const i of t) pos.push(...g.verts[i]);
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        geo.computeVertexNormals();
        const mat = new THREE.MeshLambertMaterial({
          color: on ? (rigid ? C.pickedRigid : C.picked) : rigid ? C.rigid : open ? C.open : C.panel,
          // X-ray (s66): stained glass, the colour kept, what is behind shows.
          transparent: open || xray,
          opacity: open ? (on ? 0.35 : 0.12) : xray ? (on ? 0.6 : 0.45) : 1,
          depthWrite: !open && !xray,
          side: THREE.DoubleSide,
          polygonOffset: true,
          polygonOffsetFactor: 1,
          polygonOffsetUnits: 1,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.userData = { solid: s.id, face: fi };
        sg.add(mesh);
        c.faces.push(mesh);
        // X-ray: an invisible copy drawn first marks the stencil, so the floor grid stays out of the panel.
        if (xray && !open) sg.add(new THREE.Mesh(geo, XRAY_MASK));
      });
      const welded: [V3, V3][] = [];
      const framed: [V3, V3][] = [];
      const smooth: [V3, V3][] = [];
      const soft = new Set(s.soft ?? []);
      const pickedEdges: [V3, V3][] = [];
      for (const [a, b] of edgesOf(g)) {
        const k = edgeKey(a, b);
        const seg: [V3, V3] = [g.verts[a], g.verts[b]];
        const key = pickKey(s.id, 'e', k);
        c.edges.push({ key, a: seg[0], b: seg[1] });
        if (pick.has(key)) pickedEdges.push(seg);
        else if (s.framed.includes(k)) framed.push(seg);
        else if (soft.has(k)) smooth.push(seg);
        else welded.push(seg);
      }
      // Smooth edges (no seam): faint, so a cylinder reads as one sheet.
      if (smooth.length) sg.add(fatLines(smooth, C.smooth, 1, c.mats));
      if (welded.length) sg.add(fatLines(welded, C.weld, 2, c.mats));
      if (framed.length) sg.add(fatLines(framed, C.framed, 5, c.mats));
      if (pickedEdges.length) sg.add(fatLines(pickedEdges, C.pickLine, 5, c.mats));
      s.lines.forEach((ln, i) => {
        const seg = lineWorld(s, ln);
        const key = pickKey(s.id, 'l', i);
        c.lines.push({ key, a: seg[0], b: seg[1] });
        if (pick.has(key)) sg.add(Object.assign(fatLines([seg], C.pickLine, 3.5, c.mats, !!ln.construction), { userData: { dragHide: key } }));
        else if (ln.construction) sg.add(fatLines([seg], C.construction, 2, c.mats, true, true));
        else sg.add(fatLines([seg], C.framed, 3.5, c.mats));
      });
    }
    // Rigid (yellow: a clamp, the steel stops on it) and Construction (grey
    // dotted: for drawing on) items. Not while a flat pattern shows.
    if (!flatEditing?.solid && !flatViewing.length)
      for (const b of bodies) {
        if (b.hidden) continue;
        const bg = new THREE.Group();
        bg.userData = { body: b.id };
        c.group.add(bg);
        c.solidGroups.set(b.id, bg);
        const on = pick.has(b.id);
        const rigid = b.role === 'rigid';
        b.faces.forEach((f, fi) => {
          const pos: number[] = [];
          for (const t of faceTriangles(f)) for (const v of t) pos.push(...v);
          const geo = new THREE.BufferGeometry();
          geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
          geo.computeVertexNormals();
          const mat = new THREE.MeshLambertMaterial({
            color: on ? C.picked : rigid ? C.clamp : C.open,
            transparent: true,
            opacity: on ? 0.4 : rigid ? (xray ? 0.3 : 0.22) : 0.08,
            depthWrite: false,
            side: THREE.DoubleSide,
            polygonOffset: true,
            polygonOffsetFactor: 1,
            polygonOffsetUnits: 1,
          });
          const mesh = new THREE.Mesh(geo, mat);
          mesh.userData = { body: b.id, face: fi };
          bg.add(mesh);
          c.bodyFaces.push(mesh);
        });
        const outline: [V3, V3][] = [];
        for (const f of b.faces) for (const loop of [f.o, ...(f.h ?? [])]) loop.forEach((p, i) => outline.push([p, loop[(i + 1) % loop.length]]));
        if (outline.length) bg.add(on ? fatLines(outline, C.pickLine, 2.5, c.mats) : rigid ? fatLines(outline, C.clamp, 2.5, c.mats) : fatLines(outline, C.construction, 1.5, c.mats, true, true));
        b.lines.forEach((ln, i) => {
          const key = pickKey(b.id, 'l', i);
          const seg: [V3, V3] = [ln.a, ln.b];
          c.lines.push({ key, a: ln.a, b: ln.b });
          const cons = !!ln.construction;
          if (pick.has(key) || on) bg.add(Object.assign(fatLines([seg], C.pickLine, 3.5, c.mats, !!cons), { userData: { dragHide: key } }));
          else if (cons) bg.add(fatLines([seg], C.construction, 2, c.mats, true, true));
          else bg.add(fatLines([seg], C.clamp, 3.5, c.mats));
        });
      }
    // A clamp crossing the steel at the start: marked (the run is refused).
    const crossing = !flatEditing?.solid && !flatViewing.length && bodies.length ? clampCrossing(list.filter((s) => !s.hidden), bodies.filter((b) => !b.hidden)) : null;
    {
      const dot = new THREE.Points(
        new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(crossing?.at ?? [0, 0, 0], 3)),
        // The 2D problem mark (Guy, s66: one look): a hollow red ring, 10 px radius.
        new THREE.PointsMaterial({ map: problemRing(), size: 24, sizeAttenuation: false, depthTest: false, transparent: true }),
      );
      dot.renderOrder = 10;
      dot.visible = !!crossing;
      // Not while a flat pattern shows: then nothing re-checks it live either.
      c.ring = flatEditing?.solid || flatViewing.length ? null : dot;
      c.group.add(dot);
    }
    for (const m of c.mats) {
      m.resolution.set(w, h);
      // X-ray: edges behind the panels show too.
      if (xray) m.depthTest = false;
    }
    // One line picked: its two ends as handles, drag one to move it (s66).
    const pl = tool === 'select' ? onePickedLine(picked) : null;
    if (pl) {
      const dots = new THREE.Points(
        new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pl.ends.flat(), 3)),
        new THREE.PointsMaterial({ map: endDot(), size: 14, sizeAttenuation: false, depthTest: false, transparent: true }),
      );
      dots.renderOrder = 11;
      dots.userData = { dragHide: pl.key };
      c.group.add(dots);
    }
    // One whole item picked: scale grips on its own box, as SketchUp (s66).
    c.grips = null;
    const gf = tool === 'select' && picked.length === 1 && !picked[0].includes(':') && !flatEditing?.solid && !flatViewing.length ? scaleFrameOf(picked[0]) : null;
    if (gf) {
      const list = gripsOf(gf);
      // A hair outside the box, so a face the grip sits on never hides it.
      const q = new THREE.Quaternion(...gf.q);
      const pad = Math.max(1, Math.hypot(...[0, 1, 2].map((i) => gf.hi[i] - gf.lo[i])) * 0.003);
      const pos = list.flatMap((g) => {
        const o = new THREE.Vector3(...g.s).applyQuaternion(q).multiplyScalar(pad);
        return [g.p[0] + o.x, g.p[1] + o.y, g.p[2] + o.z];
      });
      const geo = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(list.flatMap(() => [1, 1, 1, 1]), 4));
      // Behind the item: hidden, or faint in X-ray (Guy, s66); behind others: hidden.
      const dots = new THREE.Points(geo, new THREE.PointsMaterial({ map: gripTex(), size: 11, sizeAttenuation: false, depthTest: !xray, transparent: true, vertexColors: true }));
      dots.renderOrder = 11;
      dots.userData = { grips: true };
      // In the item's own group: it follows the item live as it moves, turns or stretches.
      (c.solidGroups.get(gf.id) ?? c.group).add(dots);
      c.grips = { f: gf, list, dots, xray };
      gripShade(c);
      // A flat item's size tags (s66): lines here, the tags drawn over the board.
      c.dimSig = '';
      c.dimLine = null;
      c.dims = [];
      if (dimsOn) placeDims(c, gf);
    } else {
      c.dims = [];
      c.dimLine = null;
      // One line picked: its length on a tag at its middle (s66), click to type.
      if (pl && dimsOn) {
        const [a, b] = pl.ends;
        c.dims = [{ axis: -1, a, b, mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], size: Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) }];
      }
    }
    const key = (l: DimDef[]) => JSON.stringify(l.map((d) => [d.axis, Math.round(d.size * 100)]));
    const nd = c.dims;
    setDimDefs((was) => (key(was) === key(nd) ? was : nd));
    // The handles: on the one whole item picked (Select tool), else off.
    // One move-and-turn control (s66): on the whole item(s) picked, at the
    // middle of their box. Every item moves and turns all ways but lines.
    const ids = tool === 'select' && picked.length && picked.every((k) => !k.includes(':')) ? picked.filter((k) => list.some((q) => q.id === k && !q.hidden) || bodies.some((q) => q.id === k && !q.hidden)) : [];
    if (ids.length) {
      const lo: V3 = [Infinity, Infinity, Infinity];
      const hi: V3 = [-Infinity, -Infinity, -Infinity];
      const grow = (v: V3) => v.forEach((x, i) => { lo[i] = Math.min(lo[i], x); hi[i] = Math.max(hi[i], x); });
      for (const s of list) if (ids.includes(s.id)) solidGeom(s).verts.forEach(grow);
      for (const b of bodies) if (ids.includes(b.id)) { const bx = bodyBox(b); grow(bx.lo); grow(bx.hi); }
      const at = new THREE.Vector3((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2);
      // One item: the control lines up with it (a tilted plane spins in its own plane).
      const q = new THREE.Quaternion();
      if (ids.length === 1) {
        const s1 = list.find((x) => x.id === ids[0]);
        const b1 = bodies.find((x) => x.id === ids[0]);
        if (s1) q.set(...solidQuat(s1));
        else if (b1?.plane) {
          const u = new THREE.Vector3(...b1.plane.u);
          const v = new THREE.Vector3(...b1.plane.v);
          q.setFromRotationMatrix(new THREE.Matrix4().makeBasis(u, v, u.clone().cross(v)));
        }
      }
      c.pivot.position.copy(at);
      c.pivot.quaternion.copy(q);
      c.pivot.updateMatrixWorld(true);
      c.held = { ids, c0: at.clone(), q0: q.clone() };
      for (const t of c.tcs) t.attach(c.pivot);
    } else {
      c.held = null;
      for (const t of c.tcs) t.detach();
    }
  }, [list, bodies, picked, tool, flatEditing, flatViewing, flatActive, flatNewPiece, flatEdgeMode, flatCorners, flatSheets, xray, dimsOn]);

  // --- Fit the view to the solids.
  const fit = () => {
    const c = ctx.current;
    if (!c) return;
    const box = new THREE.Box3();
    // Only what shows: in the flat pattern wizard, the solid being edited.
    const fe = useFlat.getState().editing;
    for (const s of useSolids.getState().solids) {
      if (s.hidden || (fe?.solid && fe.solid !== s.id)) continue;
      for (const v of solidGeom(s).verts) box.expandByPoint(new THREE.Vector3(...v));
    }
    if (!fe?.solid)
      for (const b of useSolids.getState().bodies) {
        if (b.hidden || !b.faces.length && !b.lines.length) continue;
        const bx = bodyBox(b);
        box.expandByPoint(new THREE.Vector3(...bx.lo));
        box.expandByPoint(new THREE.Vector3(...bx.hi));
      }
    // Flat patterns shown in the view count too (their final, unfolded place).
    for (const e of c.edges) {
      box.expandByPoint(new THREE.Vector3(...e.a));
      box.expandByPoint(new THREE.Vector3(...e.b));
    }
    if (box.isEmpty()) box.set(new THREE.Vector3(-200, -200, 0), new THREE.Vector3(200, 200, 200));
    const centre = box.getCenter(new THREE.Vector3());
    const r = box.getSize(new THREE.Vector3()).length() / 2 || 200;
    const dist = r / Math.sin(THREE.MathUtils.degToRad(c.camera.fov / 2)) * 1.1;
    const dir = new THREE.Vector3(0.75, -1.25, 0.85).normalize();
    c.camera.position.copy(centre).addScaledVector(dir, dist);
    c.controls.target.copy(centre);
    c.controls.update();
  };
  useEffect(fit, [fitRequest]);
  // Edit overlaps on or off: the flats come or go, so orbit about what is
  // left (Guy, s57: the turn centre was left hanging where the flats were).
  const cornersOn = flatCorners !== null;
  const cornersWas = useRef(cornersOn);
  useEffect(() => {
    if (ctx.current) {
      ctx.current.controls.enableRotate = !cornersOn;
      ctx.current.controls.enableZoom = !cornersOn;
    }
    if (cornersWas.current !== cornersOn && ctx.current) fit();
    cornersWas.current = cornersOn;
  }, [cornersOn]);

  // --- Shape tools: ghost preview and the floor under the pointer.
  const showGhost = (s: Solid | null) => {
    const c = ctx.current;
    if (!c) return;
    c.preview.clear();
    if (!s) return;
    const g = solidGeom(s);
    const pos: number[] = [];
    for (const f of g.faces) for (const t of faceTris(g, f)) for (const i of t) pos.push(...g.verts[i]);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.computeVertexNormals();
    c.preview.add(new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: C.picked, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false })));
    const mats: LineMaterial[] = [];
    c.preview.add(fatLines(edgesOf(g).map(([a, b]) => [g.verts[a], g.verts[b]] as [V3, V3]), C.pickLine, 2, mats));
    for (const m of mats) m.resolution.set(c.renderer.domElement.clientWidth, c.renderer.domElement.clientHeight);
  };
  /** The plane being placed, as the solids' ghost: see-through blue with its outline. */
  const showPlaneGhost = (f: PlaneFrame | null, opts?: PlaneOpts) => {
    const c = ctx.current;
    if (!c) return;
    c.preview.clear();
    if (!f) return;
    const q = planeCorners(f);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([q[0], q[1], q[2], q[0], q[2], q[3]].flat(), 3));
    c.preview.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: C.picked, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false })));
    const mats: LineMaterial[] = [];
    c.preview.add(fatLines(q.map((p, i) => [p, q[(i + 1) % 4]] as [V3, V3]), C.pickLine, 2, mats));
    // Its grid, live as the popup changes (Guy s71): Clamp bars or Construction.
    const grid = opts ? gridOf(f, opts) : [];
    if (grid.length) {
      const cons = opts?.gridRole === 'construction';
      c.preview.add(fatLines(grid.map((g) => [g.a, g.b] as [V3, V3]), cons ? C.construction : C.clamp, cons ? 1.5 : 2.5, mats, cons, cons));
    }
    for (const m of mats) m.resolution.set(c.renderer.domElement.clientWidth, c.renderer.domElement.clientHeight);
  };
  /** The face under the pointer, steel or item, as a FaceRef (the nearer one). */
  const faceRefAt = (mx: number, my: number): FaceRef | null => {
    const hit = faceAt(mx, my);
    const bh = bodyAt(mx, my);
    if (bh && (!hit || bh.dist <= steelDist(mx, my) + 0.5)) {
      const f = bh.body.faces[bh.face];
      return { name: bh.body.name, pts: f.o, n: polyNormal(f.o) };
    }
    if (!hit) return null;
    const g = solidGeom(hit.solid);
    const f = g.faces[hit.face];
    return { name: `${hit.solid.name} ${g.names[hit.face] ?? 'panel'}`, pts: f.map((v) => g.verts[v]), n: faceNormal(g, f) };
  };
  /** Open the Plane popup off a face (right-click Offset plane…). */
  const offsetPlane = (face: FaceRef, screen: [number, number]) => {
    setMenu(null);
    setDialog({ kind: 'plane', at: [0, 0], screen, face });
  };
  // Plane with one panel picked (Guy, s67): the popup opens at once, offset
  // off that panel (as right-click Offset plane). Nothing picked: as before.
  useEffect(() => {
    if (tool !== 'plane') return;
    const st = useSolids.getState();
    if (st.picked.length !== 1) return;
    const p = parsePick(st.picked[0]);
    const s = p.kind === 'p' ? st.solids.find((q) => q.id === p.solid) : undefined;
    if (!s) return;
    const g = solidGeom(s);
    const f = g.faces[Number(p.ref)];
    if (!f) return;
    const r = ctx.current?.renderer.domElement.getBoundingClientRect();
    solidsApi.setTool('select');
    offsetPlane({ name: `${s.name} ${g.names[Number(p.ref)] ?? 'panel'}`, pts: f.map((v) => g.verts[v]), n: faceNormal(g, f) }, [(r?.left ?? 0) + (r?.width ?? 0) / 2, (r?.top ?? 0) + (r?.height ?? 0) / 3]);
  }, [tool]);
  const floorAt = (mx: number, my: number): THREE.Vector3 | null => {
    const c = ctx.current!;
    const r = c.renderer.domElement.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((mx / r.width) * 2 - 1, -(my / r.height) * 2 + 1), c.camera);
    return ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), new THREE.Vector3());
  };
  const snap = (v: number) => Math.round(v / 5) * 5;
  /** The solid a drag from a to b draws: a box corner to corner, the others from the centre out. */
  const dragSolid = (d: NonNullable<typeof drawing.current>): Solid => {
    const { a, b, kind } = d;
    // The height grows with the base: the last one's proportions (Guy: a big
    // pyramid came out shallow).
    const last = lastShape[kind];
    const ratio = (last.h ?? 200) / Math.max(1, ((last.l ?? 200) + (last.w ?? last.l ?? 200)) / 2);
    const tall = (across: number) => Math.max(10, snap(across * ratio));
    if (kind === 'box' || kind === 'plane') {
      const l = Math.max(10, snap(Math.abs(b.x - a.x)));
      const w = Math.max(10, snap(Math.abs(b.y - a.y)));
      return ghostSolid(kind, [snap((a.x + b.x) / 2), snap((a.y + b.y) / 2)], { l, w, h: kind === 'plane' ? 1 : tall((l + w) / 2) });
    }
    const size = Math.max(10, snap(2 * Math.hypot(b.x - a.x, b.y - a.y)));
    if (kind === 'polyhedron') return ghostSolid(kind, [snap(a.x), snap(a.y)], { l: size, w: size, h: size, faces: d.faces });
    // A ball keeps its method's own numbers (its sides may be gores).
    if (kind === 'ball') return ghostSolid(kind, [snap(a.x), snap(a.y)], { l: size, w: size, h: tall(size) });
    return ghostSolid(kind, [snap(a.x), snap(a.y)], { l: size, w: size, h: tall(size), sides: d.sides });
  };
  const placeShape = (kind: ShapeKind, at: [number, number], size: Partial<Solid>) => {
    lastShape[kind] = { ...lastShape[kind], ...size };
    showGhost(null);
    if (kind === 'plane') {
      const frame = planeFrameOf([Math.round(at[0]), Math.round(at[1])], undefined, lastShape.plane);
      solidsApi.addPlane(frame, planeOpts.role, gridOf(frame, planeOpts));
      return;
    }
    const made = solidsApi.add(solidKindOf(kind), { ...lastShape[kind], x: Math.round(at[0]), y: Math.round(at[1]) });
    // Cylinder and cone: every side edge smooth, named for what they are.
    if (kind === 'cylinder' || kind === 'cone') solidsApi.update(made.id, { soft: sideEdges(made), name: made.name.replace(/^(Prism|Pyramid)/, kind === 'cylinder' ? 'Cylinder' : 'Cone') });
  };

  // --- Picking.
  const toScreen = (p: V3): THREE.Vector2 => {
    const c = ctx.current!;
    const v = new THREE.Vector3(...p).project(c.camera);
    const r = c.renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2(((v.x + 1) / 2) * r.width, ((1 - v.y) / 2) * r.height);
  };
  const segDist = (m: THREE.Vector2, a: THREE.Vector2, b: THREE.Vector2) => {
    const d = b.clone().sub(a);
    const t = THREE.MathUtils.clamp(m.clone().sub(a).dot(d) / Math.max(1e-9, d.lengthSq()), 0, 1);
    return a.clone().addScaledVector(d, t).distanceTo(m);
  };
  const faceAt = (mx: number, my: number): FaceHit | null => {
    const c = ctx.current!;
    const r = c.renderer.domElement.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((mx / r.width) * 2 - 1, -(my / r.height) * 2 + 1), c.camera);
    const hit = ray.intersectObjects(c.faces, false)[0];
    if (!hit) return null;
    const s = useSolids.getState().solids.find((q) => q.id === hit.object.userData.solid);
    return s ? { solid: s, face: hit.object.userData.face, point: hit.point } : null;
  };
  /** A Rigid or Construction item's face under the pointer, and how far. */
  const bodyAt = (mx: number, my: number): { body: Body; face: number; point: THREE.Vector3; dist: number } | null => {
    const c = ctx.current!;
    const r = c.renderer.domElement.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((mx / r.width) * 2 - 1, -(my / r.height) * 2 + 1), c.camera);
    const hit = ray.intersectObjects(c.bodyFaces, false)[0];
    if (!hit) return null;
    const b = useSolids.getState().bodies.find((q) => q.id === hit.object.userData.body);
    return b ? { body: b, face: hit.object.userData.face, point: hit.point, dist: hit.distance } : null;
  };
  /** How far the steel face under the pointer is (Infinity: none). */
  const steelDist = (mx: number, my: number) => {
    const hit = faceAt(mx, my);
    return hit ? ctx.current!.camera.position.distanceTo(hit.point) : Infinity;
  };
  const nearest = (targets: EdgeTarget[], m: THREE.Vector2, px: number): EdgeTarget | null => {
    let best: EdgeTarget | null = null;
    let bd = px;
    for (const t of targets) {
      const d = segDist(m, toScreen(t.a), toScreen(t.b));
      if (d < bd) {
        bd = d;
        best = t;
      }
    }
    return best;
  };
  /** The thing under the pointer, as the Pick filter allows. */
  const hitKey = (mx: number, my: number): PickKey | null => {
    const c = ctx.current!;
    const f = useSolids.getState().filter;
    const m = new THREE.Vector2(mx, my);
    if (f === 'all' || f === 'lines') {
      const l = nearest(c.lines, m, 8);
      if (l) return l.key;
    }
    if (f === 'all' || f === 'edges') {
      const e = nearest(c.edges, m, f === 'edges' ? 14 : 7);
      if (e) return e.key;
    }
    if (f === 'all' || f === 'panels') {
      const hit = faceAt(mx, my);
      const b = bodyAt(mx, my);
      // Rigid and Construction items are picked whole (their faces are not panels).
      if (b && (!hit || b.dist < steelDist(mx, my))) return b.body.id;
      if (hit) return pickKey(hit.solid.id, 'p', hit.face);
    }
    return null;
  };

  // Rigid line: snap like SketchUp: corners, then midpoints (of edges and of
  // other rigid lines), then along an edge, else anywhere on the face.
  const snapAt = (mx: number, my: number): Snap | null => {
    const hit = faceAt(mx, my);
    const bh = bodyAt(mx, my);
    // A clamp lying on a steel face (same distance) wins: it is what was drawn on top.
    if (bh && (!hit || bh.dist <= steelDist(mx, my) + 0.5)) return bodySnap(bh, mx, my);
    if (!hit) return null;
    const s = hit.solid;
    const g = solidGeom(s);
    const m = new THREE.Vector2(mx, my);
    const near = g.faces[hit.face];
    // Faces round the one under the pointer (they share a corner with it).
    const around = g.faces.map((_, i) => i).filter((i) => i === hit.face || g.faces[i].some((v) => near.includes(v)));
    const facesWith = (vs: number[]) => g.faces.map((_, i) => i).filter((i) => vs.every((v) => g.faces[i].includes(v)));
    let best: Snap | null = null;
    let bd = Infinity;
    const offer = (p: V3, kind: SnapKind, faces: number[], px: number) => {
      const d = toScreen(p).distanceTo(m);
      if (d < Math.min(bd, px) && faces.length) {
        bd = d;
        best = { solid: s.id, p, kind, faces };
      }
    };
    for (const i of around) for (const v of g.faces[i]) offer(g.verts[v], 'end', facesWith([v]), 14);
    if (best) return best;
    for (const i of around) {
      const f = g.faces[i];
      for (let k = 0; k < f.length; k++) {
        const [va, vb] = [f[k], f[(k + 1) % f.length]];
        const [a, b] = [g.verts[va], g.verts[vb]];
        offer([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], 'mid', facesWith([va, vb]), 14);
      }
    }
    s.lines.forEach((ln) => {
      const [a, b] = lineWorld(s, ln);
      offer(a, 'end', [ln.face], 12);
      offer(b, 'end', [ln.face], 12);
      offer([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], 'mid', [ln.face], 12);
    });
    if (best) return best;
    for (const i of around) {
      const f = g.faces[i];
      for (let k = 0; k < f.length; k++) {
        const [va, vb] = [f[k], f[(k + 1) % f.length]];
        // The point of the edge nearest the pointer, measured on screen.
        const sa = toScreen(g.verts[va]);
        const ab = toScreen(g.verts[vb]).sub(sa);
        const t = ab.lengthSq() > 1e-9 ? Math.max(0, Math.min(1, m.clone().sub(sa).dot(ab) / ab.lengthSq())) : 0;
        const q = new THREE.Vector3(...g.verts[va]).lerp(new THREE.Vector3(...g.verts[vb]), t);
        offer([q.x, q.y, q.z], 'edge', facesWith([va, vb]), 10);
      }
    }
    return best ?? { solid: s.id, p: [hit.point.x, hit.point.y, hit.point.z], kind: 'face', faces: [hit.face] };
  };
  /** Snapping on a Rigid or Construction item's face: its corners, middles
   *  and lines, then its edges, else anywhere on the face (a bar drawn there). */
  const bodySnap = (bh: NonNullable<ReturnType<typeof bodyAt>>, mx: number, my: number): Snap => {
    const b = bh.body;
    const m = new THREE.Vector2(mx, my);
    const f = b.faces[bh.face];
    const loops = [f.o, ...(f.h ?? [])];
    let best: Snap | null = null;
    let bd = Infinity;
    const offer = (p: V3, kind: SnapKind, px: number) => {
      const d = toScreen(p).distanceTo(m);
      if (d < Math.min(bd, px)) {
        bd = d;
        best = { solid: b.id, body: true, p, kind, faces: [bh.face] };
      }
    };
    const mid = (a: V3, q: V3): V3 => [(a[0] + q[0]) / 2, (a[1] + q[1]) / 2, (a[2] + q[2]) / 2];
    for (const lp of loops) for (const p of lp) offer(p, 'end', 14);
    for (const ln of b.lines) {
      offer(ln.a, 'end', 12);
      offer(ln.b, 'end', 12);
    }
    if (best) return best;
    for (const lp of loops) lp.forEach((p, i) => offer(mid(p, lp[(i + 1) % lp.length]), 'mid', 14));
    for (const ln of b.lines) offer(mid(ln.a, ln.b), 'mid', 12);
    if (best) return best;
    for (const lp of loops)
      lp.forEach((p, i) => {
        const q = lp[(i + 1) % lp.length];
        const sa = toScreen(p);
        const ab = toScreen(q).sub(sa);
        const t = ab.lengthSq() > 1e-9 ? Math.max(0, Math.min(1, m.clone().sub(sa).dot(ab) / ab.lengthSq())) : 0;
        const v = new THREE.Vector3(...p).lerp(new THREE.Vector3(...q), t);
        offer([v.x, v.y, v.z], 'edge', 10);
      });
    return best ?? { solid: b.id, body: true, p: [bh.point.x, bh.point.y, bh.point.z], kind: 'face', faces: [bh.face] };
  };
  /** The face a line between two ends lies on (both ends on it), or none. */
  // On a Rigid or Construction item a line is a bar in space (Guy, s66): any
  // two points of the same item, across its faces; on steel, one face.
  const sharedFace = (a: Snap, b: Snap) => (a.solid !== b.solid ? undefined : a.body && b.body ? a.faces[0] : a.faces.find((f) => b.faces.includes(f)));
  const showSnap = (sn: Snap | null, mx: number, my: number) => {
    // A shape popup's ghost owns the preview while it is open.
    if (dialogRef.current) return;
    const c = ctx.current!;
    c.preview.clear();
    setSnapTip(sn ? { x: mx, y: my, kind: sn.kind } : null);
    if (!sn) return;
    const dot = new THREE.Points(
      new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(sn.p, 3)),
      new THREE.PointsMaterial({ color: SNAP_COLOURS[sn.kind], size: sn.kind === 'face' ? 7 : 11, sizeAttenuation: false, depthTest: false }),
    );
    dot.renderOrder = 10;
    c.preview.add(dot);
    if (lineStart) {
      const ok = sharedFace(lineStart, sn) !== undefined;
      const mats: LineMaterial[] = [];
      const cons = useSolids.getState().lineType === 'construction';
      c.preview.add(fatLines([[lineStart.p, sn.p]], ok ? (cons ? C.construction : C.framed) : '#5c636b', cons ? 2 : 3, mats, true, cons));
      for (const mt of mats) mt.resolution.set(c.renderer.domElement.clientWidth, c.renderer.domElement.clientHeight);
    }
  };

  const down = useRef<{ x: number; y: number } | null>(null);
  const local = (e: React.PointerEvent | React.MouseEvent) => {
    const r = ctx.current!.renderer.domElement.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };
  // Edit overlaps turns about the point on the steel under the pointer, as
  // SolidWorks does (Guy, s57: zoomed right in, the old turning point was
  // somewhere else and the part swung away).
  const spin = useRef<{ x: number; y: number; pivot: THREE.Vector3 } | null>(null);
  /** Dragging one end of the picked line: on its face (steel) or its item's face, else a plane through it facing you. */
  const endDrag = useRef<{ line: NonNullable<ReturnType<typeof onePickedLine>>; end: 0 | 1; plane: THREE.Plane; face?: number; p: V3 } | null>(null);
  /** Dragging a scale grip: the box at the start, which grip, and its sizes now. */
  const gripDrag = useRef<{ f: ScaleFrame; s: V3; p: V3; k: V3; shift: V3 } | null>(null);
  /** The scale grip under the pointer (within 8 px), if any. */
  const gripAt = (mx: number, my: number) => {
    const g = ctx.current?.grips;
    if (!g || useSolids.getState().tool !== 'select') return null;
    const m = new THREE.Vector2(mx, my);
    let best: { s: V3; p: V3 } | null = null;
    let bd = 8;
    const mw = g.dots.parent?.matrixWorld ?? new THREE.Matrix4();
    for (const q of g.list) {
      if (!g.xray && !gripFront(g.f, q.s, q.p, ctx.current!.camera.position, mw)) continue;
      const d = toScreen(q.p).distanceTo(m);
      if (d <= bd) {
        bd = d;
        best = q;
      }
    }
    return best ? { f: g.f, ...best } : null;
  };
  /** Where the pointer puts a grip, in the item's own frame: along its one
   *  axis, in its two axes' plane, or (a corner) square to the view. */
  const gripTarget = (gd: { f: ScaleFrame; s: V3; p: V3 }, mx: number, my: number): V3 | null => {
    const c = ctx.current!;
    const r = c.renderer.domElement.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((mx / r.width) * 2 - 1, -(my / r.height) * 2 + 1), c.camera);
    const q = new THREE.Quaternion(...gd.f.q);
    const axes = [0, 1, 2].filter((i) => gd.s[i]).map((i) => new THREE.Vector3(i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0).applyQuaternion(q));
    const p = new THREE.Vector3(...gd.p);
    let w: THREE.Vector3 | null = null;
    if (axes.length === 1) {
      const pt = new THREE.Vector3();
      ray.ray.distanceSqToSegment(p.clone().addScaledVector(axes[0], -1e6), p.clone().addScaledVector(axes[0], 1e6), undefined, pt);
      w = pt;
    } else {
      const n = axes.length === 2 ? axes[0].clone().cross(axes[1]).normalize() : c.camera.getWorldDirection(new THREE.Vector3());
      w = ray.ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(n, p), new THREE.Vector3());
    }
    if (!w) return null;
    w.applyMatrix4(frameMatrix(gd.f).invert());
    return [w.x, w.y, w.z];
  };
  /** The picked line's end under the pointer (within 10 px), if any. */
  const endAt = (mx: number, my: number) => {
    if (useSolids.getState().tool !== 'select') return null;
    const line = onePickedLine(useSolids.getState().picked);
    if (!line) return null;
    const m = new THREE.Vector2(mx, my);
    const d = line.ends.map((p) => toScreen(p).distanceTo(m));
    const end: 0 | 1 = d[0] <= d[1] ? 0 : 1;
    return d[end] <= 10 ? { line, end } : null;
  };
  /** The plane an end moves in. */
  const endPlane = (line: NonNullable<ReturnType<typeof onePickedLine>>): { plane: THREE.Plane; face?: number } => {
    const [a, b] = line.ends.map((p) => new THREE.Vector3(...p));
    if (line.solid) {
      const g = solidGeom(line.solid);
      const fi = line.solid.lines[line.i].face;
      const n = faceNormal(g, g.faces[fi]);
      return { plane: new THREE.Plane().setFromNormalAndCoplanarPoint(new THREE.Vector3(...n), new THREE.Vector3(...g.verts[g.faces[fi][0]])), face: fi };
    }
    for (const f of line.body!.faces) {
      const n = new THREE.Vector3(...polyNormal(f.o));
      const pl = new THREE.Plane().setFromNormalAndCoplanarPoint(n, new THREE.Vector3(...f.o[0]));
      if (Math.abs(pl.distanceToPoint(a)) < 0.5 && Math.abs(pl.distanceToPoint(b)) < 0.5) return { plane: pl };
    }
    // A bar in space: the plane through it that faces the camera most.
    const cam = new THREE.Vector3();
    ctx.current!.camera.getWorldDirection(cam);
    const dir = b.clone().sub(a).normalize();
    const n = dir.clone().cross(cam.clone().cross(dir)).normalize();
    return { plane: new THREE.Plane().setFromNormalAndCoplanarPoint(n.lengthSq() > 0.5 ? n : cam.negate(), a) };
  };
  /** Shows or hides the picked line as drawn (and its end dots). */
  const hideDragged = (key: string, show: boolean) =>
    ctx.current?.group.traverse((o) => {
      if (o.userData.dragHide === key) o.visible = show;
    });
  // A picked line's end: caught before the orbit and the handles see the
  // press, so dragging it never turns the view as well.
  const onPointerDownCapture = (e: React.PointerEvent) => {
    if (e.button !== 0 || !ctx.current || pickingRef.current || dialogRef.current) return;
    const [mx, my] = local(e);
    const grip = gripAt(mx, my);
    if (grip) {
      e.stopPropagation();
      setMenu(null);
      gripDrag.current = { ...grip, k: [1, 1, 1], shift: [0, 0, 0] };
      down.current = null;
      try {
        (e.target as Element).setPointerCapture?.(e.pointerId);
      } catch {
        /* not a live pointer */
      }
      return;
    }
    const hit = endAt(mx, my);
    if (!hit) return;
    e.stopPropagation();
    setMenu(null);
    const { plane, face } = endPlane(hit.line);
    endDrag.current = { line: hit.line, end: hit.end, plane, face, p: hit.line.ends[hit.end] };
    // Only the moving line shows while dragging, as in SketchUp (Guy, s66).
    hideDragged(hit.line.key, false);
    down.current = null;
    try {
      (e.target as Element).setPointerCapture?.(e.pointerId);
    } catch {
      /* not a live pointer */
    }
  };
  const onPointerDown = (e: React.PointerEvent) => {
    setMenu(null);
    down.current = { x: e.clientX, y: e.clientY };
    if (e.button === 0 && useFlat.getState().corners && ctx.current) {
      const [mx, my] = local(e);
      const hit = faceAt(mx, my);
      spin.current = { x: e.clientX, y: e.clientY, pivot: hit ? hit.point.clone() : ctx.current.controls.target.clone() };
      try {
        (e.target as Element).setPointerCapture?.(e.pointerId);
      } catch {
        /* not a live pointer */
      }
    }
    // On a handle: it moves or turns the solid; not a pick.
    const c0 = ctx.current;
    c0!.onHandle = !!c0?.tcs.some((t) => t.object && (t as unknown as { axis: string | null }).axis);
    if (c0?.onHandle) return;
    const t = useSolids.getState().tool;
    if (e.button === 0 && isShape(t) && !pickingRef.current && !dialogRef.current) {
      const [mx, my] = local(e);
      const a = floorAt(mx, my);
      if (a) {
        drawing.current = { kind: t, a, b: a.clone(), sides: lastShape[t].sides ?? 6, faces: lastShape[t].faces ?? 12, moved: false };
        (e.target as Element).setPointerCapture?.(e.pointerId);
      }
    }
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const c = ctx.current;
    const gd = gripDrag.current;
    if (c && gd) {
      const [mx, my] = local(e);
      const to = gripTarget(gd, mx, my);
      if (!to) return;
      const { k, shift } = gripScale(gd.f, gd.s, to, e.shiftKey, e.altKey);
      gd.k = k;
      gd.shift = shift;
      const g = c.solidGroups.get(gd.f.id);
      if (g) {
        g.matrixAutoUpdate = false;
        g.matrix.copy(gripMatrix(gd.f, k, shift));
        g.updateMatrixWorld(true);
      }
      const size = [0, 1, 2].map((i) => (gd.f.hi[i] - gd.f.lo[i]) * k[i]);
      const live = [0, 1, 2].filter((i) => gd.f.hi[i] - gd.f.lo[i] > 1e-6);
      setHint(`${live.map((i) => Math.round(size[i])).join(' × ')} mm · Shift: keep the shape · Alt: from the middle`);
      return;
    }
    const ed = endDrag.current;
    if (c && ed) {
      const [mx, my] = local(e);
      // Snaps (corners, middles, edges) on the same face or item, else the plane under the pointer.
      const sn = snapAt(mx, my);
      let p: V3 | null = null;
      if (sn && sn.solid === ed.line.owner && (ed.line.body || (ed.face !== undefined && sn.faces.includes(ed.face)))) p = sn.p;
      if (!p) {
        const r = c.renderer.domElement.getBoundingClientRect();
        const ray = new THREE.Raycaster();
        ray.setFromCamera(new THREE.Vector2((mx / r.width) * 2 - 1, -(my / r.height) * 2 + 1), c.camera);
        const q = ray.ray.intersectPlane(ed.plane, new THREE.Vector3());
        if (q) p = [q.x, q.y, q.z];
      }
      if (!p) return;
      ed.p = p;
      const other = ed.line.ends[1 - ed.end];
      c.preview.clear();
      const mats: LineMaterial[] = [];
      c.preview.add(fatLines([[other, p]], C.pickLine, 3.5, mats));
      for (const m of mats) m.resolution.set(c.renderer.domElement.clientWidth, c.renderer.domElement.clientHeight);
      const dot = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(p, 3)), new THREE.PointsMaterial({ map: endDot(), size: 14, sizeAttenuation: false, depthTest: false, transparent: true }));
      dot.renderOrder = 12;
      c.preview.add(dot);
      setHint(`${Math.round(Math.hypot(p[0] - other[0], p[1] - other[1], p[2] - other[2]))} mm long${sn && p === sn.p ? ` · ${SNAP_NAMES[sn.kind]}` : ''}`);
      return;
    }
    // Over a picked line's end: the move cursor says it can be dragged.
    if (c && !(e.buttons & 1)) {
      const [mx, my] = local(e);
      c.renderer.domElement.style.cursor = gripAt(mx, my) ? 'nwse-resize' : endAt(mx, my) ? 'move' : '';
    }
    const sp = spin.current;
    if (c && sp && e.buttons & 1) {
      const h = c.renderer.domElement.clientHeight || 1;
      const yaw = (-2 * Math.PI * (e.clientX - sp.x)) / h;
      // Drag down: look from higher (view tilts down), as the normal orbit.
      const dTilt = (-2 * Math.PI * (e.clientY - sp.y)) / h;
      sp.x = e.clientX;
      sp.y = e.clientY;
      const cam = c.camera;
      const turn = (axis: THREE.Vector3, ang: number) => {
        const q = new THREE.Quaternion().setFromAxisAngle(axis, ang);
        cam.position.sub(sp.pivot).applyQuaternion(q).add(sp.pivot);
        c.controls.target.sub(sp.pivot).applyQuaternion(q).add(sp.pivot);
      };
      turn(new THREE.Vector3(0, 0, 1), yaw);
      // Up and down, short of looking straight up or down.
      const view = c.controls.target.clone().sub(cam.position).normalize();
      const tilt = Math.asin(THREE.MathUtils.clamp(view.z, -1, 1));
      const lim = Math.PI / 2 - 0.05;
      // Never over the top or bottom (Guy, s57: it flipped 180° there every frame).
      const step = THREE.MathUtils.clamp(tilt + dTilt, -lim, lim) - tilt;
      const right = new THREE.Vector3().crossVectors(view, new THREE.Vector3(0, 0, 1)).normalize();
      // A turn about view × up by +a tilts the view up by a.
      if (right.lengthSq() > 0.5) turn(right, step);
      c.controls.update();
      return;
    }
    const d = drawing.current;
    if (c && d && down.current) {
      if (Math.hypot(e.clientX - down.current.x, e.clientY - down.current.y) > 4) d.moved = true;
      const [mx, my] = local(e);
      const b = floorAt(mx, my);
      if (b && d.moved) {
        d.b = b;
        const g = dragSolid(d);
        showGhost(g);
        setHint(d.kind === 'plane' ? `${g.l} × ${g.w} mm, flat` : `${g.kind === 'box' ? `${g.l} × ${g.w}` : `${g.l} across`}, ${g.h} high, mm${g.kind === 'prism' || g.kind === 'pyramid' ? ` · ${g.sides} sides (↑ ↓)` : g.kind === 'polyhedron' ? ` · ${g.faces} faces (↑ ↓)` : ''}`);
      }
      return;
    }
    if (!c || useSolids.getState().tool !== 'rigidLine' || e.buttons & 1) return;
    const [mx, my] = local(e);
    showSnap(snapAt(mx, my), mx, my);
  };
  // Edit overlaps zoom (Guy, s57: zooming in flashed, showed the shapes
  // twice and then stuck): toward the steel under the pointer, a share of the
  // way each notch so it slows near the surface and never goes through it;
  // the turning point stays on that surface.
  const onWheel = (e: React.WheelEvent) => {
    const c = ctx.current;
    if (!c || !useFlat.getState().corners || !e.deltaY) return;
    const [mx, my] = local(e);
    const r = c.renderer.domElement.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((mx / r.width) * 2 - 1, -(my / r.height) * 2 + 1), c.camera);
    const cam = c.camera.position;
    const hit = faceAt(mx, my)?.point ?? ray.ray.origin.clone().addScaledVector(ray.ray.direction, cam.distanceTo(c.controls.target));
    const d = cam.distanceTo(hit);
    const notch = Math.min(3, Math.abs(e.deltaY) / 100);
    // In: stop about a millimetre off the steel (closer only takes longer to come back).
    const move = e.deltaY < 0 ? Math.max(0, Math.min(d * (1 - Math.pow(0.8, notch)), d - 1)) : -d * (Math.pow(1.25, notch) - 1);
    cam.addScaledVector(ray.ray.direction, move);
    const fwd = new THREE.Vector3();
    c.camera.getWorldDirection(fwd);
    const depth = Math.max(hit.clone().sub(cam).dot(fwd), 0.05);
    c.controls.target.copy(cam).addScaledVector(fwd, depth);
    c.controls.update();
  };
  // Size tags follow the item each frame (moving, turning, stretching): placed
  // over their line's middle, the live size written in, hidden edge-on.
  dimTick.current = () => {
    const c = ctx.current;
    if (!c) return;
    const g = c.grips;
    const mw = (g && c.solidGroups.get(g.f.id)?.matrixWorld) || new THREE.Matrix4();
    const gd = gripDrag.current;
    if (g && c.dimLine && !gd) placeDims(c, g.f);
    c.dims.forEach((d, i) => {
      const el = dimEls.current[i];
      if (!el) return;
      const at = toScreen(new THREE.Vector3(...d.mid).applyMatrix4(mw).toArray() as V3);
      const a = toScreen(new THREE.Vector3(...d.a).applyMatrix4(mw).toArray() as V3);
      const b = toScreen(new THREE.Vector3(...d.b).applyMatrix4(mw).toArray() as V3);
      const show = (d.axis >= 0 ? a.distanceTo(b) > 50 : !endDrag.current) && Number.isFinite(at.x);
      el.style.display = show ? '' : 'none';
      el.style.left = `${at.x}px`;
      el.style.top = `${at.y}px`;
      const k = gd && g && gd.f.id === g.f.id ? gd.k[d.axis] : 1;
      const txt = String(Math.round(d.size * k * 10) / 10);
      if (el.textContent !== txt) el.textContent = txt;
    });
  };
  /** A size tag typed: the item takes that size, from its middle (the chain links both). */
  const commitDim = (axis: number, v: number) => {
    if (axis < 0) {
      // A line's length: its first end stays, the other moves along it.
      const ln = onePickedLine(useSolids.getState().picked);
      if (!ln || !(v >= 1)) return;
      const [a, b] = ln.ends;
      const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) || 1;
      const p: V3 = [0, 1, 2].map((i) => a[i] + ((b[i] - a[i]) * v) / len) as V3;
      if (ln.body) solidsApi.updateBody(ln.owner, { lines: ln.body.lines.map((l, i) => (i === ln.i ? { ...l, b: p } : l)) });
      else if (ln.solid) {
        const s = ln.solid;
        solidsApi.update(s.id, { lines: s.lines.map((l, i) => (i === ln.i ? { ...l, b: toShares(s, p) } : l)) });
      }
      solidsApi.pick([ln.key]);
      return;
    }
    const g = ctx.current?.grips;
    if (!g || !(v >= 1)) return;
    const f = g.f;
    const size = [0, 1, 2].map((i) => f.hi[i] - f.lo[i]);
    const r = v / size[axis];
    const kind = f.solid?.kind;
    const k: V3 =
      useApp.getState().lockProportions || kind === 'polyhedron'
        ? (size.map((x) => (x > 1e-6 ? r : 1)) as V3)
        : ([0, 1, 2].map((i) => (i === axis || (kind === 'ball' && axis < 2 && i < 2) ? r : 1)) as V3);
    const shift: V3 = [0, 1, 2].map((i) => ((f.lo[i] + f.hi[i]) / 2) * (1 - k[i])) as V3;
    commitGrip(f, k, shift);
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const gd = gripDrag.current;
    if (gd) {
      gripDrag.current = null;
      setHint(null);
      const moved = gd.k.some((x) => Math.abs(x - 1) > 1e-4);
      if (moved) commitGrip(gd.f, gd.k, gd.shift);
      else {
        const g = ctx.current?.solidGroups.get(gd.f.id);
        if (g) {
          g.matrix.identity();
          g.updateMatrixWorld(true);
        }
      }
      return;
    }
    const ed = endDrag.current;
    if (ed) {
      endDrag.current = null;
      const c = ctx.current;
      c?.preview.clear();
      setHint(null);
      const other = ed.line.ends[1 - ed.end];
      const moved = Math.hypot(ed.p[0] - ed.line.ends[ed.end][0], ed.p[1] - ed.line.ends[ed.end][1], ed.p[2] - ed.line.ends[ed.end][2]);
      // Under 1 mm long is not a line (and no move is no change).
      if (moved < 0.01 || Math.hypot(ed.p[0] - other[0], ed.p[1] - other[1], ed.p[2] - other[2]) < 1) {
        hideDragged(ed.line.key, true);
        return;
      }
      const k = ed.end === 0 ? 'a' : 'b';
      if (ed.line.body) solidsApi.updateBody(ed.line.owner, { lines: ed.line.body.lines.map((l, i) => (i === ed.line.i ? { ...l, [k]: ed.p } : l)) });
      else if (ed.line.solid) {
        const s = ed.line.solid;
        solidsApi.update(s.id, { lines: s.lines.map((l, i) => (i === ed.line.i ? { ...l, [k]: toShares(s, ed.p) } : l)) });
      }
      solidsApi.pick([ed.line.key]);
      return;
    }
    spin.current = null;
    const d = down.current;
    down.current = null;
    if (ctx.current?.onHandle) {
      ctx.current.onHandle = false;
      return;
    }
    const dr = drawing.current;
    drawing.current = null;
    if (dr && e.button === 0) {
      if (dr.moved) {
        const g = dragSolid(dr);
        const size: Partial<Solid> = { l: g.l, w: g.w, h: g.h, sides: g.sides, faces: g.faces };
        placeShape(dr.kind, [g.x, g.y], size);
        setHint(null);
      } else {
        const [mx, my] = local(e);
        const at: [number, number] = [snap(dr.a.x), snap(dr.a.y)];
        setDialog({ kind: dr.kind, at, screen: [e.clientX, e.clientY] });
        showGhost(ghostSolid(dr.kind, at, {}));
        void mx;
        void my;
      }
      return;
    }
    if (!d || e.button !== 0 || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) return;
    const [mx, my] = local(e);
    // The Plane popup is waiting for a face: this click picks it.
    if (pickingRef.current) {
      const f = faceRefAt(mx, my);
      if (!f) {
        setHint('Click a face: steel, a clamp or a construction item (Esc: back)');
        return;
      }
      setDialog((q) => (q ? { ...q, face: f } : q));
      setPickingFace(false);
      setHint(null);
      return;
    }
    if (dialogRef.current) return;
    // Flat pattern wizard: faces start pieces, edges bend or set seam corners.
    const fe = useFlat.getState();
    if (fe.editing) {
      const pickFace = fe.newPiece || !fe.editing.pattern;
      if (!pickFace) {
        const ed = nearest(ctx.current!.edges, new THREE.Vector2(mx, my), 12);
        if (ed) {
          const p = parsePick(ed.key);
          flatApi.edge(p.solid, p.ref);
          return;
        }
      }
      const hit = faceAt(mx, my);
      if (hit) flatApi.face(hit.solid.id, hit.face);
      return;
    }
    if (useSolids.getState().tool === 'rigidLine') {
      const sn = snapAt(mx, my);
      if (!sn) return;
      const face = lineStart ? sharedFace(lineStart, sn) : undefined;
      if (!lineStart || face === undefined) {
        setLineStart(sn);
        setHint('Click the end: a corner, midpoint, edge or anywhere on the same face (Esc to stop)');
        return;
      }
      const p = sn.p;
      if (Math.hypot(p[0] - lineStart.p[0], p[1] - lineStart.p[1], p[2] - lineStart.p[2]) < 1) return;
      if (sn.body) {
        // On a Rigid or Construction item: a bar in space (Rigid stops the steel).
        const cons = useSolids.getState().lineType === 'construction';
        solidsApi.addBodyLine(sn.solid, { a: lineStart.p, b: p, ...(cons ? { construction: true } : {}) });
        setLineStart(null);
        ctx.current?.preview.clear();
        setHint(`${cons ? 'Construction line' : 'Rigid bar'} added. Click to start another, or Esc`);
        return;
      }
      const solid = useSolids.getState().solids.find((q) => q.id === sn.solid);
      if (!solid) return;
      const cons = useSolids.getState().lineType === 'construction';
      solidsApi.addLine(solid.id, { face, a: toShares(solid, lineStart.p), b: toShares(solid, p), ...(cons ? { construction: true } : {}) });
      setLineStart(null);
      ctx.current?.preview.clear();
      setHint(`${cons ? 'Construction' : 'Rigid'} line added. Click to start another, or Esc`);
      return;
    }
    const k = hitKey(mx, my);
    const add = e.ctrlKey || e.metaKey || e.shiftKey;
    if (!k) {
      if (!add) {
        solidsApi.pick([]);
        flatApi.stopViewing();
      }
      return;
    }
    solidsApi.pick([k], add ? 'toggle' : 'replace');
  };
  const onDoubleClick = (e: React.MouseEvent) => {
    if (dialogRef.current) return;
    if (useSolids.getState().tool !== 'select' || useFlat.getState().editing) return;
    const [mx, my] = local(e);
    const hit = faceAt(mx, my);
    const b = bodyAt(mx, my);
    if (b && (!hit || b.dist < steelDist(mx, my))) solidsApi.pick([b.body.id], e.ctrlKey || e.metaKey ? 'add' : 'replace');
    else if (hit) solidsApi.pick([hit.solid.id], e.ctrlKey || e.metaKey ? 'add' : 'replace');
  };
  const onContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    if (dialogRef.current) return;
    const d = down.current;
    if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) return; // a pan, not a click
    const [mx, my] = local(e);
    if (useFlat.getState().editing) return;
    const k = hitKey(mx, my);
    if (!k) return setMenu(null);
    if (!useSolids.getState().picked.includes(k)) solidsApi.pick([k]);
    const bh = bodyAt(mx, my);
    setMenu({ x: mx, y: my, key: k, ...(bh && bh.body.id === k.split(':')[0] ? { face: bh.face } : {}) });
  };

  // --- Keys (only while the 3D board is showing).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (useApp.getState().mode !== 'shape') return;
      const k = e.key.toLowerCase();
      const ctrl = e.ctrlKey || e.metaKey;
      if (pickingRef.current && k === 'escape') {
        setPickingFace(false);
        setHint(null);
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      // Esc after a turn of the board: the shape popup closes, as Cancel.
      if (dialogRef.current && k === 'escape') {
        closeDialog.current();
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      const dr = drawing.current;
      if (dr && dr.moved && (k === 'arrowup' || k === 'arrowdown')) {
        const up = k === 'arrowup';
        if (dr.kind === 'polyhedron') {
          const i = POLY_FACES.indexOf(dr.faces as (typeof POLY_FACES)[number]);
          dr.faces = POLY_FACES[Math.min(POLY_FACES.length - 1, Math.max(0, i + (up ? 1 : -1)))];
        } else if (dr.kind !== 'ball') dr.sides = Math.min(MAX_SIDES, Math.max(minSides(dr.kind), dr.sides + (up ? 1 : -1)));
        showGhost(dragSolid(dr));
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      let done = true;
      if (ctrl && k === 'z' && !e.shiftKey) solidsApi.undo();
      else if (ctrl && (k === 'y' || (k === 'z' && e.shiftKey))) solidsApi.redo();
      else if (ctrl && k === 'd') solidsApi.duplicatePicked();
      else if (ctrl && k === 'g') {
        // Group (Ctrl+G) or ungroup (Ctrl+Shift+G): moved and picked together, never joined.
        const ok = e.shiftKey ? solidsApi.ungroupPicked() : solidsApi.groupPicked();
        useApp.getState().showToast(ok ? (e.shiftKey ? 'Ungrouped' : 'Grouped: they move together and never join') : e.shiftKey ? 'Nothing picked is grouped' : 'Pick two or more whole items to group');
      }
      else if (ctrl && (k === 'c' || k === 'x') && !e.shiftKey) {
        // Copy (and Cut) the picked solids: Simflate's own copy, plus a SketchUp copy (io/solidClip.ts).
        const st = useSolids.getState();
        const ids = solidsOfPick(st.picked);
        const list = st.solids.filter((s) => ids.includes(s.id));
        const items = st.bodies.filter((b) => ids.includes(b.id));
        // Nothing picked: nothing copied (and not the hidden 2D drawing's selection either).
        if (list.length || items.length) {
          const cut = k === 'x';
          void import('../io/solidClip').then(async ({ copySolids }) => {
            const all = list.length + items.length;
            const n = `${all} ${items.length ? 'item' : 'solid'}${all > 1 ? 's' : ''}`;
            try {
              const su = await copySolids(list, items);
              if (cut) solidsApi.deleteSolids([...list.map((s) => s.id), ...items.map((b) => b.id)]);
              useApp.getState().showToast(`${cut ? 'Cut' : 'Copied'} ${n}${su ? ': paste here, or in SketchUp' : ''}.`);
            } catch (err) {
              useApp.getState().showToast(`Could not copy: ${err instanceof Error ? err.message : String(err)}`);
            }
          });
        }
      }
      else if (ctrl && k === 'v' && !e.shiftKey) {
        // Simflate's own copy first (nothing lost), else a SketchUp copy comes in as items (desktop app, Windows and Mac: Cmd+V).
        void Promise.all([import('../model/import3d'), import('../ui/Import3DDialog'), import('../io/solidClip')]).then(async ([imp, dlg, clip]) => {
          const own = await clip.ownSolids();
          if (own) return solidsApi.paste(own.solids, own.bodies);
          try {
            const set = await imp.importSetFromSketchUp();
            if (set) dlg.openImport3d(set);
          } catch (err) {
            useApp.getState().showToast(`SketchUp copy: ${err instanceof Error ? err.message : String(err)}`);
          }
        });
      }
      else if (ctrl && k === 'a') {
        const st = useSolids.getState();
        const kind = st.filter === 'edges' ? 'e' : st.filter === 'lines' ? 'l' : 'p';
        // Everything (Guy, s66): clamps and construction items too, to delete or move them all.
        solidsApi.pick(st.filter === 'all' ? [...st.solids.map((s) => s.id), ...st.bodies.map((b) => b.id)] : st.solids.flatMap((s) => partsOf(s, kind)));
      } else if (!ctrl && (k === 'delete' || k === 'backspace')) {
        if (!flatApi.deleteViewed()) solidsApi.deletePicked();
      }
      else if (!ctrl && k === 'escape' && useFlat.getState().corners) flatApi.cancelCorners();
      else if (!ctrl && k === 'escape' && useFlat.getState().editing) flatApi.close();
      else if (!ctrl && k === 'escape') {
        flatApi.stopViewing();
        setLineStart(null);
        setHint(null);
        ctx.current?.preview.clear();
        setMenu(null);
        if (useSolids.getState().tool !== 'select') solidsApi.setTool('select');
        else solidsApi.pick([]);
      } else if (!ctrl && k === 'f') fit();
      else if (!ctrl && k === 'v') solidsApi.setTool('select');
      else done = false;
      if (done) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  useEffect(() => {
    // Shape tools draw with the left button: orbit moves to the middle button.
    // A shape popup open (s71): nothing draws, so the left button orbits again.
    const c = ctx.current;
    if (c) {
      c.controls.mouseButtons = isShape(tool) && !dialog
        ? ({ LEFT: null, MIDDLE: THREE.MOUSE.ROTATE, RIGHT: THREE.MOUSE.PAN } as unknown as typeof c.controls.mouseButtons)
        : { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    }
    if (isShape(tool)) {
      setHint(`Drag on the floor to draw a ${tool === 'plane' ? 'flat plane' : tool}${tool === 'box' || tool === 'plane' ? ' (corner to corner)' : ' (from its centre)'}${tool === 'ball' ? ', or click once to pick how it is cut and type its size' : ', or click once to type sizes'}. Middle-drag: orbit`);
      return;
    }
    if (tool === 'rigidLine') setHint('Line: click a point on a face, then a second point on the same face. Rigid or Construction: in the Shapes panel');
    else {
      setHint(null);
      setSnapTip(null);
      setLineStart(null);
      ctx.current?.preview.clear();
    }
  }, [tool, !!dialog]);

  return (
    <div className="board3d" data-testid="board-3d">
      <div
        ref={host}
        className="board3d-canvas"
        onPointerDownCapture={onPointerDownCapture}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onWheel={onWheel}
        onPointerUp={onPointerUp}
        onPointerLeave={() => {
          setSnapTip(null);
          if (!lineStart && !dialogRef.current && useSolids.getState().tool === 'rigidLine') ctx.current?.preview.clear();
        }}
        onDoubleClick={onDoubleClick}
        onContextMenu={onContextMenu}
        style={{ cursor: tool === 'rigidLine' || isShape(tool) ? 'crosshair' : 'default' }}
      />
      {menu && (
        <PickMenu
          menu={menu}
          close={() => setMenu(null)}
          offset={(f) => {
            const r = ctx.current?.renderer.domElement.getBoundingClientRect();
            offsetPlane(f, [(r?.left ?? 0) + menu.x, (r?.top ?? 0) + menu.y]);
          }}
        />
      )}
      {dialog && (
        // Stays up while a face is picked for the plane (Guy, s66: it dropping
        // looked like the tool had ended); the board takes the clicks.
        <div style={{ display: 'contents' }}>
          <SolidDialog
            picking={pickingFace}
            onStopPicking={() => {
              setPickingFace(false);
              setHint(null);
            }}
            kind={dialog.kind}
            screen={dialog.screen}
            initial={lastShape[dialog.kind]}
            planeOpts={planeOpts}
            planeFace={dialog.face ? { name: dialog.face.name, ...(({ l, w }) => ({ l, w }))(planeOfFace(dialog.face.pts, dialog.face.n)) } : null}
            onPickFace={() => {
              setPickingFace(true);
              setHint('Click the face to offset the plane from (Esc: back)');
            }}
            onClearFace={() => {
              setDialog((q) => (q ? { ...q, face: undefined } : q));
              setPickingFace(false);
              setHint(null);
            }}
            onChange={(size) => (dialog.kind === 'plane' ? showPlaneGhost(planeFrameOf(dialog.at, dialog.face, size), size.plane) : showGhost(ghostSolid(dialog.kind, dialog.at, size)))}
            onOk={(size) => {
              if (dialog.kind === 'plane') {
                showPlaneGhost(null);
                if (size.plane) planeOpts = size.plane;
                if (size.plane?.size === 'custom' || !dialog.face) lastShape.plane = { ...lastShape.plane, l: size.l, w: size.w };
                const frame = planeFrameOf(dialog.at, dialog.face, size);
                solidsApi.addPlane(frame, size.plane?.role ?? 'rigid', size.plane ? gridOf(frame, size.plane) : []);
              } else placeShape(dialog.kind, dialog.at, size);
              setDialog(null);
            }}
            onCancel={() => closeDialog.current()}
          />
        </div>
      )}
      {dimDefs.map((d, i) => (
        <div
          key={d.axis}
          ref={(el) => {
            dimEls.current[i] = el;
          }}
          className="dim3d"
          onPointerDown={(e) => {
            e.stopPropagation();
            e.preventDefault();
            const el = e.currentTarget;
            setDimEdit({ axis: d.axis, x: parseFloat(el.style.left), y: parseFloat(el.style.top), value: el.textContent ?? '' });
          }}
          title="Click to type its size"
          data-testid={`dim3d-${i}`}
        />
      ))}
      {dimEdit && (
        <input
          className="dim-input"
          style={{ left: dimEdit.x, top: dimEdit.y }}
          autoFocus
          onFocus={(e) => e.target.select()}
          defaultValue={dimEdit.value}
          onPointerDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Escape') setDimEdit(null);
            if (e.key === 'Enter') {
              commitDim(dimEdit.axis, Number((e.target as HTMLInputElement).value.replace(',', '.')));
              setDimEdit(null);
            }
          }}
          onBlur={() => setDimEdit(null)}
          data-testid="dim3d-input"
        />
      )}
      {hint && <div className="board3d-hint">{hint}</div>}
      {tool === 'rigidLine' && snapTip && (
        <div className="board3d-snap" style={{ left: snapTip.x + 14, top: snapTip.y + 12, color: SNAP_COLOURS[snapTip.kind] }}>
          {SNAP_NAMES[snapTip.kind]}
        </div>
      )}
      {!list.length && <div className="view-hint">Pick <b>Box</b>, <b>Prism</b>, <b>Pyramid</b> or <b>Polyhedron</b> on the left, or push out a 2D outline with <b>From 2D</b>.</div>}
      {flatCorners ? (
        <div className="board3d-key">
          <span><span className="swatch" style={{ background: PIECE_COLS[0] }} />Piece A</span>
          <span><span className="swatch" style={{ background: PIECE_COLS[1] }} />Piece B</span>
          <span><span className="swatch" style={{ background: PIECE_COLS[2] }} />Piece C</span>
          <span><span className="swatch sw-tri" style={{ color: '#ffffff' }} />Runs over</span>
          <span><span className="swatch sw-shadow" />Runs under</span>
          <span><span className="swatch sw-tri" style={{ color: FLAT_SEAM }} />Mitre</span>
          <span><span className="swatch sw-line" style={{ background: STEEL_EDGE }} />Steel edge</span>
          <span><span className="swatch sw-hole" />Relief hole</span>
          <span className="faint">Steel at least 1.5 mm thick here</span>
        </div>
      ) : flatEditing || flatViewing.length ? (
        <div className="board3d-key">
          <span><span className="swatch" style={{ background: FLAT_SHAPE }} />Shape</span>
          <span><span className="swatch" style={{ background: FLAT_FLAT }} />Flat</span>
          <span><span className="swatch" style={{ background: FLAT_FIRST }} />First face</span>
          <span><span className="swatch sw-line" style={{ background: FLAT_PICK }} />Can click</span>
          <span><span className="swatch sw-line" style={{ background: FLAT_CUT }} />Cut line</span>
          <span><span className="swatch sw-line" style={{ background: FLAT_SEAM }} />Weld</span>
          <span className="faint"><span className="swatch sw-line" style={{ background: '#3a4048' }} />Not available</span>
          <span><span className="swatch sw-dash" style={{ color: FLAT_FIRST }} />Fold</span>
          <span className="faint"><span className="swatch sw-open" />No steel</span>
          {flatEditing && flatSheets && (
            <>
              <span><span className="swatch sw-line" style={{ background: FLAT_SHEET_OK }} />Fits the sheet</span>
              <span><span className="swatch sw-line" style={{ background: FLAT_SHEET }} />Does not fit</span>
              <span><span className="swatch sw-hatch" />Off the sheet</span>
            </>
          )}
        </div>
      ) : (
      <div className="board3d-key">
        {/* The tree's own swatches, names and order (one look for both). */}
        <span><span className="swatch sw-inflates" />Inflating panel</span>
        <span><span className="swatch sw-rigid" />Rigid panel</span>
        <span className="faint"><span className="swatch sw-open" />Open panel</span>
        <span><span className="swatch sw-weld" />Welded edge</span>
        <span><span className="swatch sw-framed" />Rigid edge or line</span>
        <span className="faint"><span className="swatch sw-cons" />Construction line</span>
        <span><span className="swatch sw-picked" />Picked</span>
      </div>
      )}
      <div className="board3d-help">
        Click: pick · Ctrl+click: add or remove · Double-click: whole solid · Right-click: menu · Drag: orbit · Right-drag: pan · Wheel: zoom · F: fit · Ctrl+C: copy (also for SketchUp) · Ctrl+V: paste
      </div>
    </div>
  );
}

/** Right-click menu: select by face / edge / type, and change types. */

/** Snap to ground (Guy, s67): the whole items picked if this one is among
 *  them, else just this one; groups go as one. */
function snapGround(id: string) {
  const picked = useSolids.getState().picked.filter((k) => !k.includes(':'));
  const ids = picked.includes(id) ? picked : [id];
  if (!solidsApi.snapToGround(ids)) useApp.getState().showToast('Already on the ground');
}

/** The menu on a Rigid or Construction item (or a bar on one). */
function BodyMenu({ menu, body, close, offset }: { menu: Menu; body: Body; close: () => void; offset: (f: FaceRef) => void }) {
  const line = menu.key.includes(':') ? body.lines[Number(parsePick(menu.key).ref)] : undefined;
  const role = (r: 'inflate' | 'rigid' | 'construction') => () => {
    const why = solidsApi.setItemRole([body.id], r);
    if (why.length) useApp.getState().showToast(`Can't inflate ${why.join('; ')}`);
    close();
  };
  const item = (label: string, fn: () => void, testId?: string) => (
    <button className="menu-item" onClick={fn} data-testid={testId}>
      {label}
    </button>
  );
  return (
    <div className="pick-menu" style={{ left: menu.x, top: menu.y }} onPointerDown={(e) => e.stopPropagation()} data-testid="pick-menu">
      <div className="pick-menu-title">{line ? (line.construction ? 'Construction line' : 'Rigid bar') : body.name}</div>
      {line &&
        item(line.construction ? 'Make it a rigid bar' : 'Make it construction', () => {
          solidsApi.setLineType(line.construction ? 'rigid' : 'construction');
          close();
        })}
      {!line && body.faces.length > 0 && item('Offset plane…', () => {
        // The face right-clicked (one face: that one).
        const fi = menu.face ?? 0;
        offset({ name: body.name, pts: body.faces[fi].o, n: polyNormal(body.faces[fi].o) });
      }, 'menu-offset-plane')}
      {!line && (
        <>
          {item('Snap to ground', () => {
            snapGround(body.id);
            close();
          }, 'menu-snap-ground')}
          {item('Make it inflate (steel)', role('inflate'), 'menu-item-inflate')}
          {body.role !== 'rigid' && item('Make it rigid', role('rigid'), 'menu-item-rigid')}
          {body.role !== 'construction' && item('Make it construction', role('construction'), 'menu-item-construction')}
          {body.group &&
            item('Select its group', () => {
              solidsApi.pick(groupOf(body.id));
              close();
            })}
        </>
      )}
      <div className="menu-sep" />
      {item(line ? 'Delete line' : 'Delete', () => {
        solidsApi.deletePicked();
        close();
      })}
    </div>
  );
}

/** Stiffness in the right-click menu (s71): 1 to 10, Enter sets it; 10 = Rigid. */
function MenuStiff({ keys, x, close }: { keys: string[]; x: number | undefined; close: () => void }) {
  const [v, setV] = useState(x === undefined ? '10' : String(x));
  const go = () => {
    const n = Number(v.replace(',', '.'));
    if (!Number.isFinite(n)) return;
    solidsApi.setStiff(keys, n >= STIFF_HELD ? undefined : n);
    close();
  };
  return (
    <div className="menu-offset" title="1 to 10: 2 moves about half as far as plain sheet; 10 is Rigid (held)">
      <span>Stiffness</span>
      <input
        value={v}
        inputMode="decimal"
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') go();
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            const n = Number(v.replace(',', '.')) || 10;
            const step = (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 1 : 0.1);
            setV(String(Math.round(Math.min(STIFF_HELD, Math.max(1, n + step)) * 10) / 10));
          }
        }}
        data-testid="menu-stiff"
      />
      <span>x</span>
      <button className="btn" onClick={go}>
        Set
      </button>
    </div>
  );
}

function PickMenu({ menu, close, offset }: { menu: Menu; close: () => void; offset: (f: FaceRef) => void }) {
  const st = useSolids.getState();
  const p = menu.key.includes(':') ? parsePick(menu.key) : { solid: menu.key, kind: 's' as const, ref: '' };
  const s = st.solids.find((q) => q.id === p.solid);
  const body = !s ? st.bodies.find((q) => q.id === p.solid) : undefined;
  if (body) return <BodyMenu menu={menu} body={body} close={close} offset={offset} />;
  if (!s) return null;
  const g = solidGeom(s);
  const allEdges = edgesOf(g);
  const faceEdges = (fi: number) => {
    const f = g.faces[fi];
    return f.map((a, i) => pickKey(s.id, 'e', edgeKey(a, f[(i + 1) % f.length])));
  };
  const facesOfEdge = (k: string) => {
    const [a, b] = k.split('-').map(Number);
    return g.faces.map((f, fi) => ({ f, fi })).filter(({ f }) => f.includes(a) && f.includes(b) && f.some((x, i) => edgeKey(x, f[(i + 1) % f.length]) === k)).map(({ fi }) => fi);
  };
  const run = (fn: () => void) => () => {
    fn();
    close();
  };
  const item = (label: string, fn: () => void, testId?: string) => (
    <button className="menu-item" onClick={run(fn)} data-testid={testId}>
      {label}
    </button>
  );
  const consHere = p.kind === 'l' && !!s.lines[Number(p.ref)]?.construction;
  const name = p.kind === 'p' ? g.names[Number(p.ref)] : p.kind === 'e' ? 'Edge' : p.kind === 'l' ? (consHere ? 'Construction line' : 'Rigid line') : s.name;
  const typeHere = p.kind === 'p' ? panelType(s, Number(p.ref)) : null;
  const framedHere = p.kind === 'e' && s.framed.includes(p.ref);
  return (
    <div className="pick-menu" style={{ left: menu.x, top: menu.y }} onPointerDown={(e) => e.stopPropagation()} data-testid="pick-menu">
      <div className="pick-menu-title">{name}</div>
      {p.kind === 'p' && (
        <>
          {item("Select this panel's edges", () => solidsApi.pick(faceEdges(Number(p.ref))), 'menu-panel-edges')}
          {item('Select panel and its edges', () => solidsApi.pick([menu.key, ...faceEdges(Number(p.ref))]))}
          {item('Offset plane…', () => offset({ name: `${s.name} ${g.names[Number(p.ref)] ?? 'panel'}`, pts: g.faces[Number(p.ref)].map((v) => g.verts[v]), n: faceNormal(g, g.faces[Number(p.ref)]) }), 'menu-offset-plane')}
          {item('Select panels next to it', () => {
            const mine = new Set(g.faces[Number(p.ref)]);
            solidsApi.pick(g.faces.map((f, fi) => ({ f, fi })).filter(({ f, fi }) => fi !== Number(p.ref) && f.filter((x) => mine.has(x)).length >= 2).map(({ fi }) => pickKey(s.id, 'p', fi)));
          })}
        </>
      )}
      {p.kind === 'e' && item('Select both panels', () => solidsApi.pick(facesOfEdge(p.ref).map((fi) => pickKey(s.id, 'p', fi))))}
      {item('Snap to ground', () => snapGround(s.id), 'menu-snap-ground')}
      <div className="menu-sep" />
      {item('Select all panels', () => solidsApi.pick(partsOf(s, 'p')), 'menu-all-panels')}
      {item('Select all edges', () => solidsApi.pick(partsOf(s, 'e')), 'menu-all-edges')}
      {p.kind === 'p' &&
        item(`Select all of this type (${typeHere})`, () => solidsApi.pick(g.faces.map((_, fi) => fi).filter((fi) => panelType(s, fi) === typeHere).map((fi) => pickKey(s.id, 'p', fi))))}
      {p.kind === 'e' &&
        item(`Select all of this type (${framedHere ? 'rigid' : 'welded'})`, () => solidsApi.pick(allEdges.filter(([a, b]) => s.framed.includes(edgeKey(a, b)) === framedHere).map(([a, b]) => pickKey(s.id, 'e', edgeKey(a, b)))))}
      {item('Select whole solid', () => solidsApi.pick([s.id]))}
      <div className="menu-sep" />
      {p.kind === 'p' && typeHere !== 'inflates' && item('Make it inflate', () => solidsApi.setPanelType('inflates'))}
      {p.kind === 'p' && typeHere !== 'rigid' && item('Make it rigid', () => solidsApi.setPanelType('rigid'), 'menu-make-rigid')}
      {p.kind === 'p' && typeHere !== 'open' && item('Make it open (no steel, on the mat)', () => solidsApi.setPanelType('open'), 'menu-make-open')}
      {p.kind === 'p' &&
        item('Make its edges rigid', () => {
          solidsApi.pick(faceEdges(Number(p.ref)));
          solidsApi.setEdgesFramed(true);
        })}
      {p.kind === 'e' && item(framedHere ? 'Make welded' : 'Make rigid', () => solidsApi.setEdgesFramed(!framedHere), 'menu-make-framed')}
      {p.kind === 'l' && item(consHere ? 'Make it rigid' : 'Make it construction', () => solidsApi.setLineType(consHere ? 'rigid' : 'construction'), 'menu-line-type')}
      {((p.kind === 'p' && typeHere === 'rigid') || framedHere || (p.kind === 'l' && !consHere)) && (
        <>
          <MenuStiff keys={st.picked.includes(menu.key) ? st.picked : [menu.key]} x={stiffOf(s, p.kind as 'p' | 'e' | 'l', p.ref)} close={close} />
          {item(`Copy stiffness (${stiffOf(s, p.kind as 'p' | 'e' | 'l', p.ref) ?? 'Rigid'}${stiffOf(s, p.kind as 'p' | 'e' | 'l', p.ref) ? 'x' : ''})`, () => solidsApi.copyStiff(stiffOf(s, p.kind as 'p' | 'e' | 'l', p.ref)), 'menu-stiff-copy')}
          {st.stiffClip !== undefined &&
            item(`Paste stiffness (${st.stiffClip === null ? 'Rigid' : `${st.stiffClip}x`})`, () => solidsApi.setStiff(st.picked.includes(menu.key) ? st.picked : [menu.key], st.stiffClip ?? undefined), 'menu-stiff-paste')}
        </>
      )}
      {(p.kind === 'l' || p.kind === 's') && item(p.kind === 'l' ? 'Delete line' : 'Delete solid', () => solidsApi.deletePicked())}
    </div>
  );
}
