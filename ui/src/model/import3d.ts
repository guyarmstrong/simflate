// 3D imports as items (Guy, s65): a SketchUp copy or .skp, STEP, STL, OBJ…
// come in as items, each set to Inflate (steel), Rigid (a clamp),
// Construction or Leave out in the import dialog, as 2D's Line types.
// docs/private/3d-inflator/IMPORT-ROLES-AND-CURVES-2026-12-10.md
//
// SketchUp: each group / component's faces that share a SketchUp edge are one
// item (read in src-tauri/src/sketchup.rs); loose lines that meet are one
// item. Other files: each part (mesh) split where its triangles don't touch.

import * as THREE from 'three';
import { create } from 'zustand';
import { newId } from './shapes';
import { polyhedronFrom, polyhedronFromLoops, trianglesOf, type Polyhedron } from './solidImport';
import { edgeKey, MAX_FACES, MAX_FACETS, softGroups, solidFromPolyhedron, type Solid, type V3 } from './solids';
import type { Body, BodyFace, ItemRole } from './bodies';

export type ImportChoice = ItemRole | 'leave';

export interface ImportItem {
  key: string;
  name: string;
  /** Group, Component, Part or Lines. */
  kind: string;
  tag: string;
  /** Items of one SketchUp group / component (the outermost) stay together. */
  together: number | null;
  faces: BodyFace[];
  lines: [V3, V3][];
  /** SketchUp's soft edges between its faces: smooth (one curved sheet) as steel. */
  soft?: [V3, V3][];
  /** As steel, or why it can't be. */
  poly: Polyhedron | null;
  why: string | null;
  guess: ImportChoice;
}

export interface ImportSet {
  name: string;
  items: ImportItem[];
  /** Things left out (hidden in SketchUp). */
  hidden: number;
}

// ── SketchUp ────────────────────────────────────────────────────────────────

/** What the desktop app's SketchUp reader returns (sketchup.rs SkpPaste). */
export interface SkpRead {
  items: { name: string; tag: string; group: number | null; faces: { outer: V3[]; holes: V3[][]; edges: { soft: boolean; arc?: { center: V3; normal: V3; id: number } }[] }[]; lines: [V3, V3][] }[];
  groups: { name: string; tag: string; parent: number | null }[];
  hidden: number;
}

export function itemsFromSkp(read: SkpRead, fileName: string): ImportSet {
  const top = (g: number | null): number | null => {
    let at = g;
    for (let i = 0; at !== null && read.groups[at]?.parent != null && i < 64; i++) at = read.groups[at].parent;
    return at;
  };
  const items: ImportItem[] = read.items.map((it, i) => {
    const faces: BodyFace[] = it.faces.map((f) => ({ o: f.outer, ...(f.holes.length ? { h: f.holes } : {}) }));
    const kind = !faces.length ? 'Lines' : it.group === null ? 'Part' : 'Group';
    // Soft (smoothed) edges: a cylinder's facets are one sheet.
    const soft: [V3, V3][] = it.faces.flatMap((f) => f.edges.flatMap((e, k) => (e.soft ? [[f.outer[k], f.outer[(k + 1) % f.outer.length]] as [V3, V3]] : [])));
    return finish({ key: `skp${i}`, name: it.name || (faces.length ? 'Part' : 'Lines'), kind, tag: it.tag, together: top(it.group), faces, lines: it.lines, ...(soft.length ? { soft } : {}) });
  });
  numberNames(items);
  return { name: fileName, items, hidden: read.hidden };
}

// ── Other files: triangles ──────────────────────────────────────────────────

/** Each mesh of a model, split where its triangles don't touch. */
export function itemsFromRoot(root: THREE.Object3D, fileName: string): ImportSet {
  root.updateMatrixWorld(true);
  const items: ImportItem[] = [];
  const base = fileName.replace(/\.[^.]+$/, '');
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !m.geometry) return;
    const solo = new THREE.Group();
    const c = new THREE.Mesh(m.geometry);
    c.applyMatrix4(m.matrixWorld);
    solo.add(c);
    const tri = trianglesOf(solo);
    for (const part of splitParts(tri)) {
      const faces: BodyFace[] = [];
      const poly = polyhedronFrom(part);
      // Gaps Simflate filled (open panels) are not the model's own faces.
      if (typeof poly !== 'string') poly.faces.forEach((f, fi) => { if (!poly.open?.includes(fi)) faces.push({ o: f.map((v) => poly.verts[v]) }); });
      else for (let t = 0; t + 8 < part.length; t += 9) faces.push({ o: [[part[t], part[t + 1], part[t + 2]], [part[t + 3], part[t + 4], part[t + 5]], [part[t + 6], part[t + 7], part[t + 8]]] });
      const soft = typeof poly === 'string' ? [] : brepSoft(m, poly);
      items.push(finish({ key: `m${items.length}`, name: m.name || base || 'Part', kind: 'Part', tag: '', together: null, faces, lines: [], ...(soft.length ? { soft } : {}) }, poly));
    }
  });
  numberNames(items);
  return { name: fileName, items, hidden: 0 };
}

/** Edges between two of the polyhedron's faces that came from one curved
 *  face of a STEP / IGES solid (its facets merged flat): smooth (s66). */
function brepSoft(m: THREE.Mesh, p: Polyhedron): [V3, V3][] {
  const brep = m.geometry.userData?.brep as Int32Array | undefined;
  if (!brep) return [];
  const g = m.geometry as THREE.BufferGeometry;
  const pos = g.getAttribute('position');
  const idx = g.index;
  const v = new THREE.Vector3();
  const key = (x: number, y: number, z: number) => `${Math.round(x * 1000)},${Math.round(y * 1000)},${Math.round(z * 1000)}`;
  const at = (i: number) => {
    v.fromBufferAttribute(pos, idx ? idx.getX(i) : i).applyMatrix4(m.matrixWorld);
    return key(v.x, v.y, v.z);
  };
  // Every triangle edge: the faces of the solid either side.
  const sides = new Map<string, Set<number>>();
  const n = Math.floor((idx ? idx.count : pos.count) / 3);
  for (let t = 0; t < n; t++) {
    const c = [at(t * 3), at(t * 3 + 1), at(t * 3 + 2)];
    for (let k = 0; k < 3; k++) {
      const a = c[k];
      const b = c[(k + 1) % 3];
      const e = a < b ? `${a}|${b}` : `${b}|${a}`;
      let set = sides.get(e);
      if (!set) sides.set(e, (set = new Set()));
      set.add(brep[t] ?? -1);
    }
  }
  const out: [V3, V3][] = [];
  const seen = new Set<string>();
  for (const f of p.faces)
    f.forEach((ia, k) => {
      const ib = f[(k + 1) % f.length];
      const ek = edgeKey(ia, ib);
      if (seen.has(ek)) return;
      seen.add(ek);
      const A = p.verts[ia];
      const B = p.verts[ib];
      const a = key(A[0], A[1], A[2]);
      const b = key(B[0], B[1], B[2]);
      const set = sides.get(a < b ? `${a}|${b}` : `${b}|${a}`);
      if (set?.size === 1 && !set.has(-1)) out.push([A, B]);
    });
  return out;
}

/** Triangle soup (9 numbers a triangle) split into parts that touch. */
function splitParts(tri: Float32Array): Float32Array[] {
  const n = Math.floor(tri.length / 9);
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of tri) {
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  const tol = Math.max(hi - lo, 1) * 1e-5;
  const id = new Map<string, number>();
  const corner = (i: number) => {
    const k = `${Math.round(tri[i * 3] / tol)},${Math.round(tri[i * 3 + 1] / tol)},${Math.round(tri[i * 3 + 2] / tol)}`;
    let j = id.get(k);
    if (j === undefined) id.set(k, (j = id.size));
    return j;
  };
  const parent: number[] = [];
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const triV = Array.from({ length: n }, (_, t) => [corner(t * 3), corner(t * 3 + 1), corner(t * 3 + 2)]);
  for (let v = 0; v < id.size; v++) parent.push(v);
  for (const [a, b, c] of triV) {
    const r = find(a);
    for (const x of [b, c]) {
      const s = find(x);
      if (s !== r) parent[Math.max(r, s)] = Math.min(r, s);
    }
  }
  const parts = new Map<number, number[]>();
  triV.forEach(([a], t) => {
    const r = find(a);
    parts.set(r, [...(parts.get(r) ?? []), t]);
  });
  return [...parts.values()].map((ts) => {
    const out = new Float32Array(ts.length * 9);
    ts.forEach((t, i) => out.set(tri.subarray(t * 9, t * 9 + 9), i * 9));
    return out;
  });
}

// ── Guesses ─────────────────────────────────────────────────────────────────

const MEMORY = 'simflate.import3d.tags';
function remembered(): Record<string, ImportChoice> {
  try {
    return JSON.parse(localStorage.getItem(MEMORY) ?? '{}');
  } catch {
    return {};
  }
}
/** Keep what was picked for each tag (as 2D keeps it per layer). */
export function rememberChoices(items: ImportItem[], choices: Record<string, ImportChoice>) {
  const out = remembered();
  for (const it of items) if (it.tag) out[it.tag.toLowerCase()] = choices[it.key];
  try {
    localStorage.setItem(MEMORY, JSON.stringify(out));
  } catch {
    /* only a convenience */
  }
}

function tagGuess(tag: string): ImportChoice | null {
  const t = tag.toLowerCase();
  if (!t) return null;
  if (/construct|guide|sketch/.test(t)) return 'construction';
  if (/rigid|clamp|stop|mould|mold|frame/.test(t)) return 'rigid';
  if (/inflat|steel|blow/.test(t)) return 'inflate';
  if (/dim|text|note|label/.test(t)) return 'leave';
  return null;
}

/** Soft edges (segments, mm) as the polyhedron's corner pairs "a-b" (matched by place). */
function softKeys(p: Polyhedron, soft: [V3, V3][] | undefined): string[] {
  if (!soft?.length) return [];
  const near = (q: V3) => p.verts.findIndex((v) => Math.hypot(v[0] - q[0], v[1] - q[1], v[2] - q[2]) < 0.01);
  return [...new Set(soft.map(([a, b]) => [near(a), near(b)]).filter(([a, b]) => a >= 0 && b >= 0 && a !== b).map(([a, b]) => edgeKey(a, b)))];
}

/** Every corner within 1 mm of one face's plane: a sheet, not a solid. */
function flatPoly(p: Polyhedron): boolean {
  const f = p.faces.find((_, i) => !p.open?.includes(i)) ?? p.faces[0];
  const q = f.map((v) => p.verts[v]);
  const n: V3 = [0, 0, 0];
  q.forEach((a, i) => {
    const b = q[(i + 1) % q.length];
    n[0] += (a[1] - b[1]) * (a[2] + b[2]);
    n[1] += (a[2] - b[2]) * (a[0] + b[0]);
    n[2] += (a[0] - b[0]) * (a[1] + b[1]);
  });
  const l = Math.hypot(...n);
  if (l < 1e-9) return true;
  const o = q[0];
  return p.verts.every((v) => Math.abs(((v[0] - o[0]) * n[0] + (v[1] - o[1]) * n[1] + (v[2] - o[2]) * n[2]) / l) < 1);
}

function finish(it: Omit<ImportItem, 'poly' | 'why' | 'guess'>, known?: Polyhedron | string): ImportItem {
  let poly: Polyhedron | null = null;
  let why: string | null = null;
  if (!it.faces.length) why = 'Lines can not inflate';
  else if (it.faces.some((f) => f.h?.length)) why = 'A face has a hole in it: not supported for steel yet';
  else {
    const p = known ?? polyhedronFromLoops(it.faces.map((f) => f.o));
    if (typeof p === 'string') why = p;
    else {
      // A smooth group (soft edges: a cylinder's sides) counts as one face.
      const n = new Set(softGroups({ soft: softKeys(p, it.soft) } as Solid, { verts: p.verts, faces: p.faces, names: [] })).size;
      // Inflate only a closed solid, or one Simflate closes with a single
      // face, that has depth (Guy, s66): a flat sheet or a fold can't inflate.
      const gaps = p.open?.length ?? 0;
      if (gaps > 1) why = `Not closed: ${gaps} gaps. Only a solid with at most one open face can inflate`;
      else if (gaps && flatPoly(p)) why = 'Flat: not a solid, nothing to inflate';
      else if (n > MAX_FACES) why = `${n} faces: at most ${MAX_FACES} to inflate`;
      else if (p.faces.length > MAX_FACETS) why = `${p.faces.length} flat facets: at most ${MAX_FACETS} to inflate`;
      else poly = p;
    }
  }
  const mem = it.tag ? remembered()[it.tag.toLowerCase()] : undefined;
  // Inflatable (closed, or closed by one face) guesses Inflate; anything else Rigid.
  let guess: ImportChoice = mem ?? tagGuess(it.tag) ?? (poly ? 'inflate' : 'rigid');
  if (guess === 'inflate' && !poly) guess = 'rigid';
  return { ...it, poly, why, guess };
}

/** Same names numbered: Leaf 1, Leaf 2… */
function numberNames(items: ImportItem[]) {
  const count = new Map<string, number>();
  for (const it of items) count.set(it.name, (count.get(it.name) ?? 0) + 1);
  const at = new Map<string, number>();
  for (const it of items) {
    if ((count.get(it.name) ?? 0) < 2) continue;
    const k = (at.get(it.name) ?? 0) + 1;
    at.set(it.name, k);
    it.name = `${it.name} ${k}`;
  }
}

/** Faces and lines of an item, in a line (row tips). */
export function itemMeta(it: ImportItem): string {
  const parts = [it.faces.length ? `${it.faces.length} face${it.faces.length > 1 ? 's' : ''}` : '', it.lines.length ? `${it.lines.length} line${it.lines.length > 1 ? 's' : ''}` : ''];
  return parts.filter(Boolean).join(' · ');
}

// ── Into the drawing ────────────────────────────────────────────────────────

/** The items as chosen: steel solids and bodies, the set moved as one so it
 *  stands on the floor to the right of what is drawn (places kept between
 *  its items, so a clamp stays 20 mm under its panel). */
export function itemsToDrawing(set: ImportSet, choices: Record<string, ImportChoice>, right: number | null): { steel: Solid[]; bodies: Body[] } {
  const kept = set.items.filter((it) => (choices[it.key] ?? it.guess) !== 'leave');
  const pts = kept.flatMap((it) => [...it.faces.flatMap((f) => f.o), ...it.lines.flat()]);
  if (!pts.length) return { steel: [], bodies: [] };
  const lo = [0, 1, 2].map((k) => Math.min(...pts.map((p) => p[k])));
  const hi = [0, 1, 2].map((k) => Math.max(...pts.map((p) => p[k])));
  const d: V3 = right === null ? [-(lo[0] + hi[0]) / 2, -(lo[1] + hi[1]) / 2, -lo[2]] : [right + 80 - lo[0], -(lo[1] + hi[1]) / 2, -lo[2]];
  const mv = (p: V3): V3 => [p[0] + d[0], p[1] + d[1], p[2] + d[2]];
  // A SketchUp group / component with more than one item kept: grouped here.
  const per = new Map<number, number>();
  for (const it of kept) if (it.together !== null) per.set(it.together, (per.get(it.together) ?? 0) + 1);
  const gid = new Map<number, string>();
  const groupOf = (it: ImportItem) => {
    if (it.together === null || (per.get(it.together) ?? 0) < 2) return undefined;
    let g = gid.get(it.together);
    if (!g) gid.set(it.together, (g = newId()));
    return g;
  };
  const steel: Solid[] = [];
  const bodies: Body[] = [];
  for (const it of kept) {
    const c = choices[it.key] ?? it.guess;
    const group = groupOf(it);
    const extra = { ...(group ? { group } : {}), ...(it.tag ? { tag: it.tag } : {}) };
    if (c === 'inflate' && it.poly) {
      // The one gap is closed with steel (Guy, s66: a box with no top gets a
      // top); tag it Open in the tree to leave it out.
      const p = { ...it.poly, verts: it.poly.verts.map(mv), open: undefined };
      const soft = softKeys(it.poly, it.soft);
      steel.push({ id: newId(), name: it.name, kind: 'poly', sides: 6, top: 0, faces: 12, rigid: [], open: [], framed: [], lines: [], ...(solidFromPolyhedron(p) as Pick<Solid, 'x' | 'y' | 'l' | 'w' | 'h'>), ...(soft.length ? { soft } : {}), ...extra });
    } else {
      bodies.push({
        id: newId(),
        name: it.name,
        role: c === 'construction' ? 'construction' : 'rigid',
        faces: it.faces.map((f) => ({ o: f.o.map(mv), ...(f.h ? { h: f.h.map((h) => h.map(mv)) } : {}) })),
        lines: it.lines.map(([a, b]) => ({ a: mv(a), b: mv(b) })),
        ...extra,
      });
    }
  }
  return { steel, bodies };
}

// ── Reading ─────────────────────────────────────────────────────────────────

/** A model file as items. */
export async function importSetFromFile(name: string, data: ArrayBuffer): Promise<ImportSet> {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'skp') {
    if (!('__TAURI_INTERNALS__' in window)) throw new Error('SketchUp files open in the desktop app');
    const { invoke } = await import('@tauri-apps/api/core');
    return itemsFromSkp(await invoke<SkpRead>('sketchup_read', data), name);
  }
  const { MODEL_FORMATS, parseModel } = await import('../state/models');
  if (!(MODEL_FORMATS as readonly string[]).includes(ext)) throw new Error(`can't read .${ext} files here: STL, OBJ, STEP, IGES, 3MF, PLY, glTF or SketchUp`);
  const root = await parseModel(ext as (typeof MODEL_FORMATS)[number], data);
  // These files' Y points up.
  if (['obj', 'gltf', 'glb', 'fbx', 'dae', 'usdz'].includes(ext)) root.rotation.x = Math.PI / 2;
  return itemsFromRoot(root, name);
}

/** A SketchUp copy on the clipboard as items (desktop app), or null. */
export async function importSetFromSketchUp(): Promise<ImportSet | null> {
  if (!('__TAURI_INTERNALS__' in window)) return null;
  const { invoke } = await import('@tauri-apps/api/core');
  const got = await invoke<SkpRead | null>('sketchup_paste');
  return got ? itemsFromSkp(got, 'SketchUp copy') : null;
}

// ── The dialog's state ──────────────────────────────────────────────────────

export const useImport3d = create<{ pending: ImportSet | null }>(() => ({ pending: null }));
