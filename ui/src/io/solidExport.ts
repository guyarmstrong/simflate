// The drawn solids (3D Draw) as CAD files, for designing frames and jigs
// around them (Guy, s57): STEP, STL and native SketchUp. The panels as drawn,
// flat, in mm where they stand (Z up, on z = 0); open panels included, so each
// solid is a closed shape. Nothing inflated here: Forms export the inflated piece.
import type { Body } from '../model/bodies';
import * as THREE from 'three';
import { solidGeom, type Solid } from '../model/solids';
import { buildStepBodies, type StepBody } from './step';

/** A solid's panels as triangles, mm, in place. */
export function solidMesh(s: Solid): { pos: Float32Array; indices: Uint32Array } {
  const g = solidGeom(s);
  const pos = new Float32Array(g.verts.flat());
  const idx: number[] = [];
  for (const f of g.faces) {
    if (f.length < 3) continue;
    // Lay the panel flat in its own plane, then triangulate (works for
    // L-shaped and other inward-cornered extruded caps too).
    const p = f.map((i) => new THREE.Vector3(...g.verts[i]));
    const n = new THREE.Vector3();
    for (let i = 0; i < p.length; i++) n.add(new THREE.Vector3().crossVectors(p[i], p[(i + 1) % p.length]));
    n.normalize();
    const u = new THREE.Vector3().subVectors(p[1], p[0]).normalize();
    const v = new THREE.Vector3().crossVectors(n, u);
    const flat = p.map((q) => new THREE.Vector2(q.dot(u), q.dot(v)));
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(flat, [])) {
      // Each triangle faces out, as the panel does.
      const t = new THREE.Vector3().subVectors(p[b], p[a]).cross(new THREE.Vector3().subVectors(p[c], p[a]));
      if (t.dot(n) < 0) idx.push(f[a], f[c], f[b]);
      else idx.push(f[a], f[b], f[c]);
    }
  }
  return { pos, indices: new Uint32Array(idx) };
}

/** Every solid as its own body in one STEP file. */
export function solidsStep(list: Solid[], name: string): string {
  const bodies: StepBody[] = list.map((s) => ({ name: s.name, ...solidMesh(s) }));
  return buildStepBodies(bodies, name, 'Simflate 3D drawing');
}

/** All solids in one binary STL, mm, where they stand. */
export function solidsStl(list: Solid[]): ArrayBuffer {
  const meshes = list.map(solidMesh);
  const tris = meshes.reduce((n, m) => n + m.indices.length / 3, 0);
  const buf = new ArrayBuffer(84 + tris * 50);
  const dv = new DataView(buf);
  const tag = 'Simflate 3D drawing STL (mm)';
  for (let i = 0; i < tag.length; i++) dv.setUint8(i, tag.charCodeAt(i));
  dv.setUint32(80, tris, true);
  let o = 84;
  for (const { pos, indices } of meshes) {
    for (let t = 0; t < indices.length; t += 3) {
      const a = new THREE.Vector3().fromArray(pos, indices[t] * 3);
      const b = new THREE.Vector3().fromArray(pos, indices[t + 1] * 3);
      const c = new THREE.Vector3().fromArray(pos, indices[t + 2] * 3);
      const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)).normalize();
      for (const q of [n, a, b, c]) {
        dv.setFloat32(o, q.x, true);
        dv.setFloat32(o + 4, q.y, true);
        dv.setFloat32(o + 8, q.z, true);
        o += 12;
      }
      o += 2;
    }
  }
  return buf;
}

/** Native .skp (desktop, Windows): a group per solid, plain stainless. */
/** 3D Draw's SketchUp file: each item a group of real faces (not
 *  triangles), on its kind's tag, so it comes back the same kind (s65). */
export async function solidsSkp(list: Solid[], name: string, bodies: Body[] = []): Promise<Uint8Array> {
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const { skpItems } = await import('./solidClip');
    const buf = await invoke<ArrayBuffer>('solids_skp', { solids: skpItems(list, bodies) });
    return new Uint8Array(buf);
  } catch {
    // An older desktop build: the triangle route below (steel only).
  }
  return solidsSkpTriangles(list, name);
}

async function solidsSkpTriangles(list: Solid[], name: string): Promise<Uint8Array> {
  const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
  const { skpFromGlb } = await import('./skp');
  const scene = new THREE.Scene();
  const mat = new THREE.MeshStandardMaterial({ name: 'Stainless', color: new THREE.Color(0.72, 0.73, 0.75), metalness: 1, roughness: 0.3 });
  for (const s of list) {
    const { pos, indices } = solidMesh(s);
    // glTF: metres, Y up (skpFromGlb turns it back to mm, Z up).
    const out = new Float32Array(pos.length);
    for (let i = 0; i < pos.length; i += 3) {
      out[i] = pos[i] / 1000;
      out[i + 1] = pos[i + 2] / 1000;
      out[i + 2] = -pos[i + 1] / 1000;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(out, 3));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    const m = new THREE.Mesh(geo, mat);
    m.name = s.name;
    scene.add(m);
  }
  const glb = (await new GLTFExporter().parseAsync(scene, { binary: true })) as ArrayBuffer;
  return skpFromGlb(glb, name);
}
