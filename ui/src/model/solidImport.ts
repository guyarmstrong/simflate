// Solids from other programs (Simflate 2.0): a closed triangle mesh (STL, OBJ,
// STEP…, or a SketchUp copy) becomes a solid of flat panels. Triangles are
// welded at shared corners, then flat neighbours are merged into one panel.

import * as THREE from 'three';
import type { V3 } from './solids';
import { MAX_FACETS as MAX_FACES } from './solids';

export interface Polyhedron {
  verts: V3[];
  faces: number[][];
  /** Faces Simflate added where the model had none (a flat gap): they start as Open panels. */
  open?: number[];
}

/** The gaps' edges chained into loops. `directed`: each edge already runs
 *  the way the patch goes round (one way out of each corner). */
function gapLoops(edges: [number, number][], directed: boolean): number[][] | string {
  const adj = new Map<number, number[]>();
  for (const [a, b] of edges) {
    adj.set(a, [...(adj.get(a) ?? []), b]);
    if (!directed) adj.set(b, [...(adj.get(b) ?? []), a]);
  }
  for (const n of adj.values()) if (n.length !== (directed ? 1 : 2)) return 'A gap in the model touches another gap at a corner: close one in the model';
  const seen = new Set<number>();
  const loops: number[][] = [];
  for (const s of adj.keys()) {
    if (seen.has(s)) continue;
    const loop = [s];
    seen.add(s);
    let prev = -1;
    let cur = s;
    for (;;) {
      const n = adj.get(cur)!;
      const nx = directed ? n[0] : n[0] !== prev ? n[0] : n[1];
      if (nx === s) break;
      if (seen.has(nx)) return 'A gap in the model has a tangled edge: close it in the model';
      seen.add(nx);
      loop.push(nx);
      prev = cur;
      cur = nx;
    }
    loops.push(loop);
  }
  return loops;
}

/** Is the loop flat (all its corners on one plane, within `tol` mm)? */
function flatLoop(loop: number[], verts: V3[], tol: number): boolean {
  const n = [0, 0, 0];
  const c = [0, 0, 0];
  loop.forEach((v, i) => {
    const [p, q] = [verts[v], verts[loop[(i + 1) % loop.length]]];
    n[0] += (p[1] - q[1]) * (p[2] + q[2]);
    n[1] += (p[2] - q[2]) * (p[0] + q[0]);
    n[2] += (p[0] - q[0]) * (p[1] + q[1]);
    for (let k = 0; k < 3; k++) c[k] += p[k] / loop.length;
  });
  const l = Math.hypot(n[0], n[1], n[2]);
  if (l === 0) return false;
  return loop.every((v) => Math.abs(((verts[v][0] - c[0]) * n[0] + (verts[v][1] - c[1]) * n[1] + (verts[v][2] - c[2]) * n[2]) / l) <= tol);
}

const GAP_NOT_FLAT = (n: number) => `It isn't a closed solid: ${n > 1 ? `${n} gaps aren't` : "a gap isn't"} flat, so Simflate can't close ${n > 1 ? 'them' : 'it'} with a face. Close ${n > 1 ? 'them' : 'it'} in the model.`;

/** Every triangle of a three.js object, in its world place (mm as read). */
export function trianglesOf(root: THREE.Object3D): Float32Array {
  root.updateMatrixWorld(true);
  const out: number[] = [];
  const v = new THREE.Vector3();
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !m.geometry) return;
    const g = m.geometry as THREE.BufferGeometry;
    const pos = g.getAttribute('position');
    if (!pos) return;
    const idx = g.index;
    const n = idx ? idx.count : pos.count;
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(pos, idx ? idx.getX(i) : i).applyMatrix4(m.matrixWorld);
      out.push(v.x, v.y, v.z);
    }
  });
  return new Float32Array(out);
}

/** Closed triangle soup (3 points per triangle) → flat-faced polyhedron, or a reason it can't be. */
export function polyhedronFrom(tri: ArrayLike<number>): Polyhedron | string {
  const nT = Math.floor(tri.length / 9);
  if (!nT) return 'The file has no surfaces';
  let lo = [Infinity, Infinity, Infinity];
  let hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < nT * 3; i++)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], tri[i * 3 + k]);
      hi[k] = Math.max(hi[k], tri[i * 3 + k]);
    }
  const diag = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) || 1;
  const tol = diag * 1e-5;
  // Weld corners.
  const key = new Map<string, number>();
  const verts: V3[] = [];
  const id = (i: number) => {
    const p: V3 = [tri[i * 3], tri[i * 3 + 1], tri[i * 3 + 2]];
    const k = p.map((c) => Math.round(c / tol)).join(',');
    let j = key.get(k);
    if (j === undefined) {
      j = verts.length;
      verts.push(p);
      key.set(k, j);
    }
    return j;
  };
  const tris: [number, number, number][] = [];
  const nrm: V3[] = [];
  for (let t = 0; t < nT; t++) {
    const a = id(t * 3);
    const b = id(t * 3 + 1);
    const c = id(t * 3 + 2);
    if (a === b || b === c || a === c) continue;
    const [pa, pb, pc] = [verts[a], verts[b], verts[c]];
    const u = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]];
    const w = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]];
    const n: V3 = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const l = Math.hypot(...n);
    if (l < tol * tol) continue;
    tris.push([a, b, c]);
    nrm.push([n[0] / l, n[1] / l, n[2] / l]);
  }
  // Closed: every edge has exactly two triangles.
  const edgeTris = new Map<string, number[]>();
  const ek = (a: number, b: number) => (a < b ? `${a}_${b}` : `${b}_${a}`);
  tris.forEach((t, ti) => {
    for (let k = 0; k < 3; k++) {
      const e = ek(t[k], t[(k + 1) % 3]);
      edgeTris.set(e, [...(edgeTris.get(e) ?? []), ti]);
    }
  });
  let shared = 0;
  for (const ts of edgeTris.values()) if (ts.length > 2) shared++;
  if (shared) return `It isn't one closed solid (${shared} edges shared by more than two faces). Export it as one closed, solid body.`;
  // Gaps (no surface there): patched with a flat Open panel where flat.
  const gapEdges: [number, number][] = [];
  for (const ts of edgeTris.values())
    if (ts.length === 1) {
      const t = tris[ts[0]];
      for (let k = 0; k < 3; k++) {
        const [a, b] = [t[k], t[(k + 1) % 3]];
        if (edgeTris.get(ek(a, b)) === ts) gapEdges.push([b, a]);
      }
    }
  const patchOf: number[] = tris.map(() => -1);
  if (gapEdges.length) {
    const loops = gapLoops(gapEdges, true);
    if (typeof loops === 'string') return loops;
    const bent = loops.filter((l) => !flatLoop(l, verts, Math.max(tol * 20, 0.01))).length;
    if (bent) return GAP_NOT_FLAT(bent);
    loops.forEach((l, li) => {
      for (let i = 1; i + 1 < l.length; i++) {
        const [a, b, c] = [l[0], l[i], l[i + 1]];
        const [pa, pb, pc] = [verts[a], verts[b], verts[c]];
        const u = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]];
        const w = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]];
        const n: V3 = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
        const nl = Math.hypot(...n) || 1;
        const ti = tris.length;
        tris.push([a, b, c]);
        nrm.push([n[0] / nl, n[1] / nl, n[2] / nl]);
        patchOf.push(li);
        for (const [x, y] of [[a, b], [b, c], [c, a]]) {
          const e = ek(x, y);
          edgeTris.set(e, [...(edgeTris.get(e) ?? []), ti]);
        }
      }
    });
  }
  // Merge flat neighbours into panels (a patch stays a panel of its own).
  const face = new Int32Array(tris.length).fill(-1);
  const groups: number[][] = [];
  const planeTol = tol * 20;
  for (let s = 0; s < tris.length; s++) {
    if (face[s] >= 0) continue;
    const g = groups.length;
    const n0 = nrm[s];
    const p0 = verts[tris[s][0]];
    const d0 = n0[0] * p0[0] + n0[1] * p0[1] + n0[2] * p0[2];
    const stack = [s];
    face[s] = g;
    const list: number[] = [];
    while (stack.length) {
      const t = stack.pop()!;
      list.push(t);
      for (let k = 0; k < 3; k++) {
        for (const o of edgeTris.get(ek(tris[t][k], tris[t][(k + 1) % 3]))!) {
          if (face[o] >= 0 || patchOf[o] !== patchOf[s]) continue;
          const n = nrm[o];
          if (n[0] * n0[0] + n[1] * n0[1] + n[2] * n0[2] < 0.99995) continue;
          if (tris[o].some((v) => Math.abs(n0[0] * verts[v][0] + n0[1] * verts[v][1] + n0[2] * verts[v][2] - d0) > planeTol)) continue;
          face[o] = g;
          stack.push(o);
        }
      }
    }
    groups.push(list);
  }
  if (groups.length > MAX_FACES) return `${groups.length} flat faces: at most ${MAX_FACES}. Curved surfaces become many faces; use a simpler, flat-faced model.`;
  // Each panel's outline: its edges with no partner inside the panel, chained.
  const faces: number[][] = [];
  for (const list of groups) {
    const inside = new Set<string>();
    for (const t of list) for (let k = 0; k < 3; k++) inside.add(`${tris[t][k]}>${tris[t][(k + 1) % 3]}`);
    const next = new Map<number, number>();
    for (const t of list)
      for (let k = 0; k < 3; k++) {
        const a = tris[t][k];
        const b = tris[t][(k + 1) % 3];
        if (!inside.has(`${b}>${a}`)) {
          if (next.has(a)) return 'A face touches itself at a corner: not supported yet';
          next.set(a, b);
        }
      }
    const start = next.keys().next().value as number;
    const loop = [start];
    let cur = next.get(start)!;
    while (cur !== start && loop.length <= next.size) {
      loop.push(cur);
      cur = next.get(cur)!;
    }
    if (loop.length !== next.size) return 'A face has a hole in it: not supported yet';
    faces.push(loop);
  }
  // Outward: positive volume.
  let vol = 0;
  for (const [a, b, c] of tris) {
    const [pa, pb, pc] = [verts[a], verts[b], verts[c]];
    vol += (pa[0] * (pb[1] * pc[2] - pb[2] * pc[1]) - pa[1] * (pb[0] * pc[2] - pb[2] * pc[0]) + pa[2] * (pb[0] * pc[1] - pb[1] * pc[0])) / 6;
  }
  if (vol < 0) faces.forEach((f) => f.reverse());
  // Keep only corners the faces use.
  const used = new Map<number, number>();
  const outV: V3[] = [];
  const outF = faces.map((f) =>
    f.map((v) => {
      let j = used.get(v);
      if (j === undefined) {
        j = outV.length;
        outV.push(verts[v]);
        used.set(v, j);
      }
      return j;
    }),
  );
  const open = groups.flatMap((g, gi) => (patchOf[g[0]] >= 0 ? [gi] : []));
  return { verts: outV, faces: outF, ...(open.length ? { open } : {}) };
}

/** Face outlines (mm) from a SketchUp copy → polyhedron: corners welded,
 *  faces turned to agree with each other and to face outward. */
export function polyhedronFromLoops(loops: [number, number, number][][]): Polyhedron | string {
  if (!loops.length) return 'The SketchUp model has no faces';
  if (loops.length > MAX_FACES) return `${loops.length} faces: at most ${MAX_FACES}. Curved surfaces become many faces; use a simpler, flat-faced model.`;
  const all = loops.flat();
  let lo = [Infinity, Infinity, Infinity];
  let hi = [-Infinity, -Infinity, -Infinity];
  for (const p of all)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], p[k]);
      hi[k] = Math.max(hi[k], p[k]);
    }
  const tol = (Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) || 1) * 1e-5;
  const key = new Map<string, number>();
  const verts: V3[] = [];
  const id = (p: V3) => {
    const k = p.map((c) => Math.round(c / tol)).join(',');
    let j = key.get(k);
    if (j === undefined) {
      j = verts.length;
      verts.push([p[0], p[1], p[2]]);
      key.set(k, j);
    }
    return j;
  };
  const faces = loops
    .map((l) => l.map((p) => id(p as V3)).filter((v, i, a) => v !== a[(i + 1) % a.length]))
    .filter((f) => f.length >= 3);
  // Closed: each edge on exactly two faces.
  const ek = (a: number, b: number) => (a < b ? `${a}_${b}` : `${b}_${a}`);
  const edgeFaces = new Map<string, number[]>();
  faces.forEach((f, fi) => f.forEach((a, i) => {
    const k = ek(a, f[(i + 1) % f.length]);
    edgeFaces.set(k, [...(edgeFaces.get(k) ?? []), fi]);
  }));
  let shared = 0;
  for (const fs of edgeFaces.values()) if (fs.length > 2) shared++;
  if (shared) return `It isn't one closed solid (${shared} edges shared by more than two faces). In SketchUp, Entity Info should say "Solid Group".`;
  // Gaps (no face there): patched with a flat Open panel where flat.
  const gapEdges: [number, number][] = [];
  for (const [k, fs] of edgeFaces) if (fs.length === 1) gapEdges.push(k.split('_').map(Number) as [number, number]);
  const openFaces: number[] = [];
  if (gapEdges.length) {
    const loops = gapLoops(gapEdges, false);
    if (typeof loops === 'string') return loops;
    const bent = loops.filter((l) => !flatLoop(l, verts, Math.max(tol * 20, 0.01))).length;
    if (bent) return GAP_NOT_FLAT(bent);
    if (faces.length + loops.length > MAX_FACES) return `${faces.length + loops.length} faces with the gaps closed: at most ${MAX_FACES}.`;
    for (const l of loops) {
      const fi = faces.length;
      faces.push(l);
      openFaces.push(fi);
      l.forEach((a, i) => {
        const e = ek(a, l[(i + 1) % l.length]);
        edgeFaces.set(e, [...(edgeFaces.get(e) ?? []), fi]);
      });
    }
  }
  // Make neighbours agree: a shared edge runs opposite ways on its two faces.
  const dirOf = (f: number[], a: number, b: number) => f.some((v, i) => v === a && f[(i + 1) % f.length] === b);
  const done = new Array(faces.length).fill(false);
  for (let s = 0; s < faces.length; s++) {
    if (done[s]) continue;
    done[s] = true;
    const stack = [s];
    while (stack.length) {
      const fi = stack.pop()!;
      const f = faces[fi];
      f.forEach((a, i) => {
        const b = f[(i + 1) % f.length];
        for (const o of edgeFaces.get(ek(a, b))!) {
          if (o === fi || done[o]) continue;
          if (dirOf(faces[o], a, b)) faces[o].reverse();
          done[o] = true;
          stack.push(o);
        }
      });
    }
  }
  // Outward: positive volume (fan of each face from its first corner).
  let vol = 0;
  for (const f of faces)
    for (let i = 1; i + 1 < f.length; i++) {
      const [pa, pb, pc] = [verts[f[0]], verts[f[i]], verts[f[i + 1]]];
      vol += pa[0] * (pb[1] * pc[2] - pb[2] * pc[1]) - pa[1] * (pb[0] * pc[2] - pb[2] * pc[0]) + pa[2] * (pb[0] * pc[1] - pb[1] * pc[0]);
    }
  if (vol < 0) faces.forEach((f) => f.reverse());
  return { verts, faces, ...(openFaces.length ? { open: openFaces } : {}) };
}
