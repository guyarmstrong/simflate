// Native SketchUp files (.skp) from forms and scenes, made with SketchUp's own
// SDK in the desktop app (src-tauri skp_write.rs). The .glb the KeyShot export
// builds (real size, parts, baked colour maps) is read back here and each
// mesh sent as a part: one binary buffer (a JSON header, then the numbers).
import * as THREE from 'three';
import { canvasPng } from './bake';
import { reduceMesh } from './reduce';

const desktop = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
const platform = typeof navigator !== 'undefined' ? navigator.platform || navigator.userAgent : '';
const isWin = /Win/i.test(platform);
const isMac = /Mac/i.test(platform);
/** Mac: asked once whether the app has SketchUp's SDK and it runs here (its
 *  Mac SDK is Apple silicon only); until the answer comes, no. */
let macReady = false;
if (desktop && isMac) void import('@tauri-apps/api/core').then(({ invoke }) => invoke<boolean>('sketchup_ready')).then((r) => (macReady = r), () => {});

/** Native .skp needs the desktop app: SketchUp's SDK is bundled there
 *  (Windows; Apple silicon Macs). */
export function canSaveSkp(): boolean {
  return desktop && (isWin || (isMac && macReady));
}

/** Opening .skp files and pasting SketchUp copies use the same SDK. */
export const canReadSkp = canSaveSkp;

interface PartOut {
  name: string;
  material: number;
  pos: Float32Array;
  uv: Float32Array | null;
  idx: Uint32Array;
}

/** A .glb (glTF: metres, Y up) as a .skp file's bytes (mm, Z up). `maxTris`:
 *  meshes with more triangles than this (and a uv map) are lightened first. */
export async function skpFromGlb(glb: ArrayBuffer, name: string, maxTris?: number): Promise<Uint8Array> {
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
  const gltf = await new GLTFLoader().parseAsync(glb, '');
  const root = gltf.scene;
  root.updateMatrixWorld(true);
  // glTF metres, Y up -> SketchUp mm, Z up.
  const toSkp = new THREE.Matrix4().makeRotationX(Math.PI / 2).premultiply(new THREE.Matrix4().makeScale(1000, 1000, 1000));

  const mats: { name: string; rgba: number[]; png: Blob | null }[] = [];
  const matIndex = new Map<THREE.Material, number>();
  const materialOf = async (m: THREE.Material): Promise<number> => {
    let i = matIndex.get(m);
    if (i !== undefined) return i;
    const std = m as THREE.MeshStandardMaterial;
    const c = std.color ? std.color.clone().convertLinearToSRGB() : new THREE.Color(0.8, 0.8, 0.82);
    const alpha = std.transparent ? Math.round(255 * (std.opacity ?? 1)) : 255;
    let png: Blob | null = null;
    const img = std.map?.image as CanvasImageSource & { width: number; height: number } | undefined;
    if (img && img.width && img.height) {
      const cv = document.createElement('canvas');
      cv.width = img.width;
      cv.height = img.height;
      cv.getContext('2d')!.drawImage(img, 0, 0);
      png = await canvasPng(cv);
    }
    i = mats.length;
    mats.push({ name: m.name || `Material ${i + 1}`, rgba: [Math.round(c.r * 255), Math.round(c.g * 255), Math.round(c.b * 255), alpha], png });
    matIndex.set(m, i);
    return i;
  };

  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
  });
  const parts: PartOut[] = [];
  const names = new Map<string, number>();
  for (const mesh of meshes) {
    const g = mesh.geometry as THREE.BufferGeometry;
    const pa = g.getAttribute('position');
    if (!pa) continue;
    const ua = g.getAttribute('uv');
    const ia = g.getIndex();
    let idx: Uint32Array = ia ? new Uint32Array(ia.array) : Uint32Array.from({ length: pa.count }, (_, k) => k);
    let local: Float32Array = new Float32Array(pa.count * 3);
    for (let k = 0; k < pa.count; k++) {
      local[k * 3] = pa.getX(k);
      local[k * 3 + 1] = pa.getY(k);
      local[k * 3 + 2] = pa.getZ(k);
    }
    let uv: Float32Array | null = ua ? new Float32Array(Array.from({ length: ua.count * 2 }, (_, k) => (k % 2 ? ua.getY(k >> 1) : ua.getX(k >> 1)))) : null;
    // Big forms: lightened (SketchUp makes a face and edges of every triangle).
    if (maxTris && uv && idx.length / 3 > maxTris) {
      const r = await reduceMesh({ indices: idx, uv, topTriangles: 0 }, local, maxTris);
      idx = r.geom.indices;
      uv = r.geom.uv;
      local = r.pos;
    }
    const m = new THREE.Matrix4().multiplyMatrices(toSkp, mesh.matrixWorld);
    const v = new THREE.Vector3();
    const pos = new Float32Array(local.length);
    for (let k = 0; k < local.length / 3; k++) {
      v.set(local[k * 3], local[k * 3 + 1], local[k * 3 + 2]).applyMatrix4(m);
      pos[k * 3] = v.x;
      pos[k * 3 + 1] = v.y;
      pos[k * 3 + 2] = v.z;
    }
    // A turned-over (mirrored) placement flips the winding.
    if (m.determinant() < 0) for (let k = 0; k < idx.length; k += 3) [idx[k + 1], idx[k + 2]] = [idx[k + 2], idx[k + 1]];
    const matList = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const groups = Array.isArray(mesh.material) && g.groups.length ? g.groups : [{ start: 0, count: idx.length, materialIndex: 0 }];
    const base = mesh.name || mesh.parent?.name || 'Part';
    for (const gr of groups) {
      const material = await materialOf(matList[gr.materialIndex ?? 0] ?? matList[0]);
      const n = (names.get(base) ?? 0) + 1;
      names.set(base, n);
      parts.push({ name: n > 1 ? `${base} ${n}` : base, material, pos, uv, idx: groups.length > 1 ? idx.slice(gr.start, gr.start + gr.count) : idx });
    }
  }
  if (!parts.length) throw new Error('Nothing to save: no surfaces');

  // Pack: the numbers into one blob (4-byte aligned), offsets in the header.
  const chunks: Uint8Array[] = [];
  let size = 0;
  const add = (bytes: Uint8Array): number => {
    const at = size;
    chunks.push(bytes);
    size += bytes.length;
    const pad = (4 - (size % 4)) % 4;
    if (pad) {
      chunks.push(new Uint8Array(pad));
      size += pad;
    }
    return at;
  };
  const shared = new Map<ArrayBufferLike, [number, number]>();
  const once = (a: Float32Array | Uint32Array): [number, number] => {
    const hit = shared.get(a.buffer);
    if (hit && a.byteOffset === 0) return hit;
    const r: [number, number] = [add(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)), a.length];
    if (a.byteOffset === 0) shared.set(a.buffer, r);
    return r;
  };
  const header = {
    name,
    materials: await Promise.all(
      mats.map(async (m) => ({ name: m.name, rgba: m.rgba, png: m.png ? ([add(new Uint8Array(await m.png.arrayBuffer())), m.png.size] as [number, number]) : null })),
    ),
    parts: parts.map((p) => ({ name: p.name, material: p.material, pos: once(p.pos), uv: p.uv ? once(p.uv) : null, idx: once(p.idx) })),
  };
  const json = new TextEncoder().encode(JSON.stringify(header));
  const headLen = 4 + json.length;
  const headPad = (4 - (headLen % 4)) % 4;
  const buf = new Uint8Array(headLen + headPad + size);
  new DataView(buf.buffer).setUint32(0, json.length, true);
  buf.set(json, 4);
  let at = headLen + headPad;
  for (const c of chunks) {
    buf.set(c, at);
    at += c.length;
  }
  const { invoke } = await import('@tauri-apps/api/core');
  const out = await invoke<ArrayBuffer>('sketchup_build', buf);
  return new Uint8Array(out);
}
