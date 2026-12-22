// Web 3D preview: what the 3D view holds now, packed for the viewer.
//
// The 3D view (Viewport3D) registers `shareHook.source`; capture() walks its
// scene items, packs each geometry once (copies of a form share theirs), takes
// every material's recipe (userData.share, set where the app makes it) and
// bakes the floor shadow: the app's own soft shadow, drawn once from straight
// above into a picture, so it is right from every angle without any work in
// the viewer.

import * as THREE from 'three';
import { DETAIL_TARGETS, FormLOD } from '../viewer/detail';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { BinWriter, kindOf, type Blob_, type GeomAttr, type ShareGeom, type ShareMaterial, type ShareNode, type ShareShadow } from './format';
import { bakeVertexShade } from '../viewer/envShadow';
import { curveAtlas } from '../viewer/tigBand';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export interface CaptureSource {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  target: THREE.Vector3;
  /** What to pack (a scene's items, or the one form on screen). */
  roots: THREE.Object3D[];
  /** Top-level meshes are forms (the Forms tab's piece). */
  formRoots?: boolean;
  /** The floor shadow's catcher (scenes), baked into a picture. */
  catcher: THREE.Mesh | null;
  /** Scenes: what casts the shadows and the light they come from (baked onto the points). */
  parts?: THREE.Object3D;
  room?: THREE.Scene | null;
  softDeg?: number;
  /** Endless background on (s76): the dome's ground (not in roots; exports with the environment take it). */
  endlessGround?: THREE.Object3D | null;
}

/** Baked shadows (session 49, Guy): no switch; on when the scene's Shadows is. */
export interface ShadeOptions {
  amount: number;
}
/** Light directions and shadow map size for the bake (as the app's Render). */
const SHADE_SAMPLES = 256;
const SHADE_MAP = 2048;
/** Big flat parts (decks, walls) get points at least this close, as a share of the scene's size,
 *  so their shadows have somewhere to sit; and no more triangles than this a part. */
export const SHADE_EDGE = 1 / 90;
const SHADE_MAX_TRIS = 250_000;

/** Set by the 3D view while it is up: the scene (Scenes tab) or the open form (Forms tab). */
export const shareHook: { source: (() => CaptureSource | null) | null; form: (() => CaptureSource | null) | null } = { source: null, form: null };

export interface Captured {
  geoms: ShareGeom[];
  mats: ShareMaterial[];
  nodes: ShareNode[];
  shadow: ShareShadow | null;
  camera: { position: [number, number, number]; target: [number, number, number]; fov: number };
  /** Counts for the panel. */
  pieces: number;
  /** Wrapped forms' seam curves (s70): their atlas blocks, packed from 0. */
  curves?: Blob_;
}

function plainArray(a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): ArrayLike<number> & ArrayBufferView {
  if (!(a as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute) return (a as THREE.BufferAttribute).array as Float32Array;
  const out = new Float32Array(a.count * a.itemSize);
  for (let i = 0; i < a.count; i++) for (let k = 0; k < a.itemSize; k++) out[i * a.itemSize + k] = a.getComponent(i, k);
  return out;
}

const CTORS = { f32: Float32Array, u8: Uint8Array, u16: Uint16Array, u32: Uint32Array, i16: Int16Array, i8: Int8Array } as const;

/** One attribute, reordered, 16-bit where it was float, meshopt-encoded. */
function packAttr(name: string, a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, remap: Uint32Array | null, n: number, bin: BinWriter): GeomAttr {
  const src = plainArray(a);
  const size = a.itemSize;
  const kind = kindOf(src);
  let zero = true;
  for (let i = 0; i < src.length; i++)
    if (src[i] !== 0) {
      zero = false;
      break;
    }
  if (zero) return { name, size, kind, normalized: a.normalized || undefined, zero: true, store: kind, stride: 0, data: { at: 0, len: 0 } };
  // Vertices in the new order.
  const T = CTORS[kind];
  let arr = src as unknown as InstanceType<typeof T>;
  if (remap) {
    const re = new T(n * size);
    for (let i = 0; i < remap.length; i++) {
      const j = remap[i];
      if (j === 0xffffffff) continue;
      for (let k = 0; k < size; k++) re[j * size + k] = src[i * size + k];
    }
    arr = re;
  }
  let store: GeomAttr['kind'] = kind;
  let q: GeomAttr['q'];
  let vals: ArrayLike<number> = arr;
  if (kind === 'f32') {
    // 16-bit steps between each component's limits (0.01 mm on a metre-long piece).
    const min = new Array(size).fill(Infinity);
    const max = new Array(size).fill(-Infinity);
    for (let i = 0; i < n; i++)
      for (let k = 0; k < size; k++) {
        const v = arr[i * size + k];
        if (v < min[k]) min[k] = v;
        if (v > max[k]) max[k] = v;
      }
    const u = new Uint16Array(n * size);
    for (let i = 0; i < n; i++)
      for (let k = 0; k < size; k++) {
        const span = max[k] - min[k];
        u[i * size + k] = span > 0 ? Math.round(((arr[i * size + k] - min[k]) / span) * 65535) : 0;
      }
    q = { min, max };
    store = 'u16';
    vals = u;
  }
  // Interleave into a stream of `stride` bytes per vertex (a multiple of 4).
  const S = CTORS[store];
  const elem = S.BYTES_PER_ELEMENT;
  const stride = Math.ceil((size * elem) / 4) * 4;
  const buf = new Uint8Array(n * stride);
  const view = new S(buf.buffer);
  const per = stride / elem;
  for (let i = 0; i < n; i++) for (let k = 0; k < size; k++) view[i * per + k] = vals[i * size + k];
  // Newest, tightest form of the codec (version 1, level 3: slower to make, same speed to read).
  const enc = MeshoptEncoder.encodeVertexBufferLevel(buf, n, stride, 3, 1);
  return { name, size, kind, normalized: a.normalized || undefined, q, store, stride, data: bin.add(enc) };
}

/** A form's smooth render mesh is ~630k triangles; past this many it is
 *  simplified for the page (shape, shading and the finish's pattern weighed
 *  in, as for the app's detail levels): a fifth of the size and the GPU work,
 *  the same look. */
export const SHARE_FORM_TRIS = 120_000;
/** The page's detail levels: the app's, plus one about half way down from the
 *  full form, so close-ups need not draw it in full (session 41: 22–33 ms close
 *  up on a laptop's graphics with the jump from ~120k straight to 25k). */
const PREVIEW_TARGETS = [50_000, ...DETAIL_TARGETS];
/** Tests (performance study) can change the triangle limit; 0 = full detail. */
export const shareOptions = { formTris: SHARE_FORM_TRIS };

function simplified(g: THREE.BufferGeometry, idx: Uint32Array, tris = shareOptions.formTris, error = 0.002): Uint32Array {
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const nrm = g.getAttribute('normal') as THREE.BufferAttribute | undefined;
  const uv = g.getAttribute('uv') as THREE.BufferAttribute | undefined;
  const n = pos.count;
  const position = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) position.set([pos.getX(i), pos.getY(i), pos.getZ(i)], i * 3);
  const attr = new Float32Array(n * 5);
  for (let i = 0; i < n; i++) {
    if (uv) {
      attr[5 * i] = uv.getX(i);
      attr[5 * i + 1] = uv.getY(i);
    }
    if (nrm) {
      attr[5 * i + 2] = nrm.getX(i);
      attr[5 * i + 3] = nrm.getY(i);
      attr[5 * i + 4] = nrm.getZ(i);
    }
  }
  const [out] = MeshoptSimplifier.simplifyWithAttributes(idx, position, 3, attr, 5, [0.5, 0.5, 1, 1, 1], null, tris * 3, error, []);
  return out.length >= 3 ? out : idx;
}

async function packGeom(g: THREE.BufferGeometry, bin: BinWriter, form: boolean, keep?: { remap: Uint32Array | null }, curveMap?: Map<number, number>): Promise<ShareGeom> {
  await MeshoptEncoder.ready;
  await MeshoptSimplifier.ready;
  const vc = g.getAttribute('position').count;
  const index = g.getIndex();
  let idx: Uint32Array | null = index ? Uint32Array.from(index.array as ArrayLike<number>) : null;
  if (form && idx && shareOptions.formTris > 0 && idx.length / 3 > shareOptions.formTris * 1.2) idx = simplified(g, idx);
  // The lighter detail levels, made here (making them in the viewer froze
  // the first turns: session 40 measurements), as in viewer/detail.ts.
  const levelIdx: Uint32Array[] = [];
  if (form && idx && idx.length % 3 === 0 && !g.groups.length) {
    let src = idx;
    for (const target of PREVIEW_TARGETS) {
      if (src.length / 3 <= target * 1.3) continue;
      const lv = simplified(g, src, target, 1);
      if (lv.length < 3 || lv === src) break;
      levelIdx.push(lv);
      src = lv;
    }
  }
  let remap: Uint32Array | null = null;
  let n = vc;
  // Best order for compression (and the GPU); kept as is where groups pin the triangle order.
  if (idx && idx.length % 3 === 0 && !g.groups.length) [remap, n] = MeshoptEncoder.reorderMesh(idx, true, false);
  const attrs: GeomAttr[] = [];
  let tangents = false;
  for (const [name, a] of Object.entries(g.attributes)) {
    if (name === 'tangent') {
      tangents = true;
      continue;
    }
    let attr = a as THREE.BufferAttribute;
    // Wrapped (s70): the curves' place in the page's own atlas.
    if (name === 'tigEnd' && curveMap?.size && attr.itemSize === 4) {
      const arr = Float32Array.from(plainArray(attr));
      for (let i = 2; i < arr.length; i += 4) if (arr[i] > 0.5) arr[i] = curveMap.get(Math.round(arr[i])) ?? 0;
      attr = new THREE.BufferAttribute(arr, 4);
    }
    attrs.push(packAttr(name, attr, remap, n, bin));
  }
  if (keep) keep.remap = remap;
  const out: ShareGeom = { count: n, attrs, tangents: tangents || undefined, form: form || undefined };
  if (idx) {
    if (!remap) idx = Uint32Array.from(idx);
    const enc = idx.length % 3 === 0 ? MeshoptEncoder.encodeIndexBuffer(new Uint8Array(idx.buffer), idx.length, 4) : null;
    out.index = { count: idx.length, data: bin.add(enc ?? idx) };
    if (!enc) out.index.raw = true;
  }
  if (levelIdx.length) {
    out.levels = levelIdx.map((lv) => {
      const re = remap ? Uint32Array.from(lv, (v) => remap![v]) : lv;
      return { count: re.length, data: bin.add(MeshoptEncoder.encodeIndexBuffer(new Uint8Array(re.buffer), re.length, 4)) };
    });
  }
  if (g.groups.length) out.groups = g.groups.map((x) => ({ ...x }));
  return out;
}

/** A plain material (a CAD model's own) as a simple recipe. */
function stdRecipe(m: THREE.Material): ShareMaterial {
  const a = m as THREE.MeshStandardMaterial & THREE.MeshPhongMaterial;
  const rough = a.roughness ?? (a.shininess !== undefined ? Math.max(0.05, 1 - Math.sqrt(a.shininess / 100)) : 0.8);
  let map: string | undefined;
  const img = a.map?.image as CanvasImageSource & { width?: number; height?: number } | undefined;
  if (img && img.width && img.height) {
    try {
      const k = Math.min(1, 1024 / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.width * k));
      c.height = Math.max(1, Math.round(img.height * k));
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      map = c.toDataURL('image/jpeg', 0.88);
    } catch {
      map = undefined;
    }
  }
  return {
    t: 'std',
    color: '#' + (a.color?.getHexString?.() ?? 'cccccc'),
    metalness: a.metalness ?? 0,
    roughness: rough,
    opacity: m.opacity ?? 1,
    emissive: a.emissive && a.emissive.getHex() ? '#' + a.emissive.getHexString() : undefined,
    side: m.side,
    vertexColors: m.vertexColors || undefined,
    map,
  };
}

/** The scene's floor shadow, as the app draws it, seen from straight above. */
function bakeShadow(src: CaptureSource): ShareShadow | null {
  const { renderer, scene, catcher } = src;
  const rtA = catcher?.userData.shadowRT as THREE.WebGLRenderTarget | undefined;
  if (!catcher || !catcher.visible || !rtA) return null;
  const size = catcher.scale.x;
  const half = size / 2;
  const c = catcher.position;
  const box = new THREE.Box3();
  for (const r of src.roots) if (!r.userData.endless) box.expandByObject(r);
  const top = Math.max(box.max.z, 100) + 1000;
  const cam = new THREE.OrthographicCamera(-half, half, half, -half, 1, top + 1000);
  cam.up.set(0, 1, 0);
  cam.position.set(c.x, c.y, top);
  cam.lookAt(c.x, c.y, 0);
  cam.updateMatrixWorld();
  const N = 2048;
  const tmp = new THREE.WebGLRenderTarget(N, N);
  const was = renderer.getRenderTarget();
  try {
    renderer.setRenderTarget(tmp);
    renderer.render(scene, cam); // the catcher draws its shadow into rtA on the way
  } finally {
    renderer.setRenderTarget(was);
    tmp.dispose();
  }
  const w = rtA.width;
  const h = rtA.height;
  const px = new Uint8Array(w * h * 4);
  renderer.readRenderTargetPixels(rtA, 0, 0, w, h, px);
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const g = cv.getContext('2d')!;
  const img = g.createImageData(w, h);
  let any = false;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const a = px[((h - 1 - y) * w + x) * 4 + 3]; // GL rows run bottom-up
      const o = (y * w + x) * 4;
      img.data[o] = img.data[o + 1] = img.data[o + 2] = a;
      img.data[o + 3] = 255;
      if (a > 2) any = true;
    }
  }
  if (!any) return null;
  g.putImageData(img, 0, 0);
  return { png: cv.toDataURL('image/png'), x: c.x, y: c.y, size, opacity: 1 };
}

export async function capture(src: CaptureSource, bin: BinWriter, shade?: ShadeOptions | null): Promise<Captured> {
  for (const r of src.roots) r.updateWorldMatrix(true, true);
  const geoms: ShareGeom[] = [];
  const mats: ShareMaterial[] = [];
  const nodes: ShareNode[] = [];
  const geomIds = new Map<string, number>();
  const matIds = new Map<string, number>();
  let pieces = 0;
  // Geometries are packed after the walk (async); ids are handed out now.
  const todo: [THREE.BufferGeometry, boolean][] = [];
  // With shadows baked, big flat parts are split finer first (the same split for every copy).
  const baking = !!(shade && src.parts && src.room !== undefined);
  let edge = 0;
  if (baking) {
    const box = new THREE.Box3();
    for (const r of src.roots) if (!r.userData.endless) box.expandByObject(r);
    edge = box.isEmpty() ? 0 : box.getSize(new THREE.Vector3()).length() * SHADE_EDGE;
  }
  const geomId = (g: THREE.BufferGeometry, form: boolean, scale: number) => {
    let id = geomIds.get(g.uuid);
    if (id === undefined) {
      const use = baking && !form && edge > 0 ? splitLong(g, edge / Math.max(scale, 1e-9), SHADE_MAX_TRIS) : g;
      id = todo.push([use, form]) - 1;
      geomIds.set(g.uuid, id);
    }
    return id;
  };
  const nodeMesh: { geom: number; matrix: THREE.Matrix4 }[] = [];
  const matId = (m: THREE.Material) => {
    let id = matIds.get(m.uuid);
    if (id === undefined) {
      id = mats.push((m.userData.share as ShareMaterial | undefined) ?? stdRecipe(m)) - 1;
      matIds.set(m.uuid, id);
    }
    return id;
  };
  let inBg = false;
  const add = (mesh: THREE.Mesh, form: boolean) => {
    const g = mesh.geometry;
    if (!g.getAttribute('position')) return;
    const mat = Array.isArray(mesh.material) ? mesh.material.map(matId) : matId(mesh.material);
    const first = mats[Array.isArray(mat) ? mat[0] : mat];
    const gid = geomId(g, form, mesh.matrixWorld.getMaxScaleOnAxis());
    nodes.push({ geom: gid, mat, m: mesh.matrixWorld.elements.slice(), label: first?.t === 'label' || undefined, bg: inBg || undefined });
    nodeMesh.push({ geom: gid, matrix: mesh.matrixWorld.clone() });
    if (form) pieces++;
  };
  const walk = (o: THREE.Object3D) => {
    if (!o.visible) return;
    if (o instanceof FormLOD) {
      add(o.fullMesh, true);
      return;
    }
    const m = o as THREE.Mesh;
    if (m.isMesh && !(m as unknown as { isLine?: boolean }).isLine) add(m, !!src.formRoots && src.roots.includes(m));
    for (const c of o.children) walk(c);
  };
  for (const c of src.roots) {
    inBg = !!c.userData.endless;
    walk(c);
  }
  inBg = false;
  // Wrapped forms (s70): the atlas blocks their points name, packed together
  // from the start (each block: header texel 2 = list starts, segment start,
  // segment count; 4 texels a segment).
  const curveMap = new Map<number, number>();
  const blocks: Float32Array[] = [];
  let curveLen = 0;
  for (const [g] of todo) {
    const te = g.getAttribute('tigEnd');
    if (!te || te.itemSize !== 4) continue;
    for (let i = 0; i < te.count; i++) {
      const z = Math.round(te.getZ(i));
      if (z < 1 || curveMap.has(z)) continue;
      const B = z - 1, d = curveAtlas.data;
      const len = d[4 * (B + 2) + 2] + 4 * d[4 * (B + 2) + 3];
      if (!(len > 0) || B + len > curveAtlas.used) continue;
      blocks.push(d.slice(4 * B, 4 * (B + len)));
      curveMap.set(z, curveLen + 1);
      curveLen += len;
    }
  }
  let curves: Blob_ | undefined;
  if (curveLen) {
    const all = new Float32Array(4 * curveLen);
    let at = 0;
    for (const b of blocks) { all.set(b, at); at += b.length; }
    curves = bin.add(all);
  }
  const remaps: (Uint32Array | null)[] = [];
  for (const [g, form] of todo) {
    const keep = { remap: null as Uint32Array | null };
    geoms.push(await packGeom(g, bin, form, keep, curveMap));
    remaps.push(keep.remap);
  }
  // Shadows onto every point (labels too, so they darken with what they sit on).
  if (baking && nodes.length) {
    const shades = bakeVertexShade({
      renderer: src.renderer,
      scene: src.scene,
      parts: src.parts!,
      room: src.room ?? null,
      softDeg: src.softDeg ?? 0,
      samples: SHADE_SAMPLES,
      mapSize: SHADE_MAP,
      amount: shade!.amount,
      ground: src.endlessGround?.visible ? -1 : undefined,
      meshes: nodeMesh.map((n) => ({ geometry: todo[n.geom][0], matrix: n.matrix })),
    });
    if (shades) {
      nodes.forEach((node, i) => {
        const s = shades[i];
        const remap = remaps[node.geom];
        const n = geoms[node.geom].count;
        let out = s;
        if (remap) {
          out = new Uint8Array(n).fill(255);
          for (let k = 0; k < remap.length; k++) if (remap[k] !== 0xffffffff) out[remap[k]] = s[k];
        }
        // Each point as the step from the one before: smooth shading packs far smaller.
        const d = new Uint8Array(out.length);
        for (let k = 0; k < out.length; k++) d[k] = (out[k] - (k ? out[k - 1] : 0)) & 255;
        node.shade = bin.add(d);
      });
    }
  }
  const p = src.camera.position;
  const t = src.target;
  return {
    geoms,
    mats,
    nodes,
    shadow: bakeShadow(src),
    camera: { position: [p.x, p.y, p.z], target: [t.x, t.y, t.z], fov: src.camera.fov },
    pieces,
    curves,
  };
}

/** A part with long triangles (a deck, a wall) split along its longest edges until
 *  none is longer than `maxEdge` (its own units) or it reaches `maxTris`, so baked
 *  shadows have points to sit on. Every attribute is carried over (normals renormalised).
 *  Parts in several materials (groups) and parts already fine enough come back as they are. */
export function splitLong(g: THREE.BufferGeometry, maxEdge: number, maxTris: number): THREE.BufferGeometry {
  if (g.groups.length || !g.getAttribute('position')) return g;
  const src = g.getIndex() ? g : mergeVertices(g);
  const index = src.getIndex();
  if (!index) return g;
  const pos = src.getAttribute('position') as THREE.BufferAttribute;
  const lim2 = maxEdge * maxEdge;
  const idx = Array.from(index.array as ArrayLike<number>);
  const d2 = (a: number, b: number) => {
    const x = pos.getX(a) - pos.getX(b);
    const y = pos.getY(a) - pos.getY(b);
    const z = pos.getZ(a) - pos.getZ(b);
    return x * x + y * y + z * z;
  };
  let long = false;
  for (let t = 0; t < idx.length && !long; t += 3) long = d2(idx[t], idx[t + 1]) > lim2 || d2(idx[t + 1], idx[t + 2]) > lim2 || d2(idx[t + 2], idx[t]) > lim2;
  if (!long) return g;
  const names = Object.keys(src.attributes).filter((n) => n !== 'tangent');
  const data = names.map((n) => {
    const a = src.getAttribute(n) as THREE.BufferAttribute;
    const out: number[] = [];
    for (let i = 0; i < a.count; i++) for (let k = 0; k < a.itemSize; k++) out.push(a.getComponent(i, k));
    return { name: n, size: a.itemSize, normalized: a.normalized, out };
  });
  const P = data.find((d) => d.name === 'position')!.out;
  let count = pos.count;
  const mids = new Map<string, number>();
  const mid = (a: number, b: number) => {
    const key = a < b ? `${a}_${b}` : `${b}_${a}`;
    let m = mids.get(key);
    if (m !== undefined) return m;
    m = count++;
    for (const d of data) {
      for (let k = 0; k < d.size; k++) d.out.push((d.out[a * d.size + k] + d.out[b * d.size + k]) / 2);
      if (d.name === 'normal') {
        const o = m * 3;
        const l = Math.hypot(d.out[o], d.out[o + 1], d.out[o + 2]) || 1;
        d.out[o] /= l;
        d.out[o + 1] /= l;
        d.out[o + 2] /= l;
      }
    }
    mids.set(key, m);
    return m;
  };
  const e2 = (a: number, b: number) => {
    const x = P[a * 3] - P[b * 3];
    const y = P[a * 3 + 1] - P[b * 3 + 1];
    const z = P[a * 3 + 2] - P[b * 3 + 2];
    return x * x + y * y + z * z;
  };
  const tris: number[] = [];
  const stack: number[] = idx.slice();
  let made = idx.length / 3;
  while (stack.length) {
    const c = stack.pop()!;
    const b = stack.pop()!;
    const a = stack.pop()!;
    const ab = e2(a, b);
    const bc = e2(b, c);
    const ca = e2(c, a);
    const top = Math.max(ab, bc, ca);
    if (top <= lim2 || made >= maxTris) {
      tris.push(a, b, c);
      continue;
    }
    made++;
    // Split the longest edge (a shared edge is split the same way from both sides).
    if (top === ab) {
      const m = mid(a, b);
      stack.push(a, m, c, m, b, c);
    } else if (top === bc) {
      const m = mid(b, c);
      stack.push(a, b, m, a, m, c);
    } else {
      const m = mid(c, a);
      stack.push(a, b, m, m, b, c);
    }
  }
  const out = new THREE.BufferGeometry();
  for (const d of data) out.setAttribute(d.name, new THREE.Float32BufferAttribute(d.out, d.size, d.normalized));
  out.setIndex(count > 65535 ? new THREE.Uint32BufferAttribute(tris, 1) : new THREE.Uint16BufferAttribute(tris, 1));
  return out;
}
