// CAD models in scenes (session 36, Guy / Rev H 7, 8, 12): mounts, walls,
// stems, plinths or whole buildings brought in from other programs, placed
// beside the forms. A model is kept as the file it came in (so nothing is
// lost) and read again when the project opens; every scene item of kind
// 'model' points at one, and many items can share one model (one copy in
// memory). Simflate works in millimetres with Z up; each file says (or we
// guess) its units and which way is up.

import * as THREE from 'three';
import { create } from 'zustand';
import { useApp } from './store';

export type ModelUnits = 'mm' | 'cm' | 'm' | 'in';
export type ModelUp = 'y' | 'z';
export const MM_PER: Record<ModelUnits, number> = { mm: 1, cm: 10, m: 1000, in: 25.4 };

/** Formats read here: three.js loaders, and STEP / IGES / BREP through OpenCascade (occt-import-js, loaded only when needed). */
export const MODEL_FORMATS = ['glb', 'gltf', 'obj', 'stl', 'ply', 'fbx', '3mf', 'dae', '3ds', 'usdz', 'wrl', 'amf', 'step', 'stp', 'iges', 'igs', 'brep'] as const;
export type ModelFormat = (typeof MODEL_FORMATS)[number];
export const MODEL_ACCEPT = MODEL_FORMATS.map((f) => `.${f}`).join(',');
const LATER = ['skp', 'dwg', '3dm', 'sldprt', 'f3d', 'ipt', 'x_t'];

export interface SimModel {
  id: string;
  name: string;
  /** The file it came from (name only). */
  file: string;
  format: ModelFormat;
  bytes: number;
  units: ModelUnits;
  up: ModelUp;
  /** Size as read, mm (x, y, z after units and up). */
  size: [number, number, number];
  triangles: number;
  /** Where it came from (another project, a .simscene), kept as a note. */
  cameFrom?: string;
  added: number;
  /** How an AI made it (session 41, Guy), so a later AI can change and make it again. */
  recipe?: ModelRecipe;
  /** An OBJ's .mtl (its colours and see-through), kept with it (session 47: the
   *  Ship Atrium vine came in all grey: the .mtl beside it was never read). */
  mtl?: string;
}

/** An AI-made model's recipe: the script or parameters it was made from
 *  (e.g. the Python that drew the Full Blown strings). Saved in the project
 *  and scene files with the model; read and replaced through the AI tools
 *  (import_model recipe, model_recipe). People never need it. */
export interface ModelRecipe {
  text: string;
  /** What it makes and how to run it, in a line or two. */
  note?: string;
  /** e.g. python, javascript, json. */
  language?: string;
  /** When it was last set (ms). */
  saved: number;
}

interface ModelsState {
  models: SimModel[];
  /** Bumped when a model has been read (or re-read), so views rebuild. */
  version: number;
}

export const useModels = create<ModelsState>(() => ({ models: [], version: 0 }));

/** The files, in memory (and in IndexedDB until the project is closed). */
const files = new Map<string, Blob>();
/** Read models, ready to copy into a scene: middle at 0, mm, Z up. */
const templates = new Map<string, THREE.Object3D>();
const reading = new Map<string, Promise<THREE.Object3D | null>>();
/** Up to 20 000 of each model's points (template space), for snapping to the ground. */
const samples = new Map<string, Float32Array>();

let n = 0;
const newId = () => `model-${Date.now().toString(36)}-${(n++).toString(36)}`;
const dirty = () => {
  const p = useApp.getState().project;
  if (!p.dirty) useApp.getState().setProject({ dirty: true });
};

export const formatOf = (file: string): ModelFormat | null => {
  const ext = file.toLowerCase().split('.').pop() ?? '';
  return (MODEL_FORMATS as readonly string[]).includes(ext) ? (ext as ModelFormat) : null;
};

/** A plain-English reason a file can't come in, or null if it can. */
export function cantRead(file: string): string | null {
  const ext = file.toLowerCase().split('.').pop() ?? '';
  if (formatOf(file)) return null;
  if (LATER.includes(ext)) return `${file}: .${ext} can't be read directly. Export it from its program as GLB, OBJ, STL or FBX.`;
  return `${file}: not a 3D model Simflate can read (use ${MODEL_FORMATS.map((f) => f.toUpperCase()).join(', ')}).`;
}

// Defaults per format: glTF, USDZ, Collada and VRML are in metres with Y up;
// FBX usually centimetres, Y up; OBJ Y up in millimetres (CAD exports);
// STL, PLY, 3MF, AMF, 3DS: millimetres, Z up.
const DEFAULTS: Record<ModelFormat, { units: ModelUnits; up: ModelUp }> = {
  glb: { units: 'm', up: 'y' },
  gltf: { units: 'm', up: 'y' },
  usdz: { units: 'm', up: 'y' },
  dae: { units: 'm', up: 'y' },
  wrl: { units: 'm', up: 'y' },
  fbx: { units: 'cm', up: 'y' },
  obj: { units: 'mm', up: 'y' },
  stl: { units: 'mm', up: 'z' },
  ply: { units: 'mm', up: 'z' },
  '3mf': { units: 'mm', up: 'z' },
  amf: { units: 'mm', up: 'z' },
  '3ds': { units: 'mm', up: 'z' },
  // CAD: OpenCascade hands back millimetres whatever the file's own unit; Z up as in most CAD.
  step: { units: 'mm', up: 'z' },
  stp: { units: 'mm', up: 'z' },
  iges: { units: 'mm', up: 'z' },
  igs: { units: 'mm', up: 'z' },
  brep: { units: 'mm', up: 'z' },
};

/** Read a file into three.js objects, as the file has it (its units, its up). */
/** An OBJ's text, tidied for reading: a `g` line straight after an `o` line is
 *  dropped, so each object keeps its own name (CAD exports write both: the
 *  vine's parts were all called "Branches_Ø22 (n)" instead of S1_branch_1_Ø22). */
export function objNames(text: string): string {
  const lines = text.split(/\r?\n/);
  let afterO = false;
  return lines
    .filter((ln) => {
      const t = ln.trimStart();
      if (t.startsWith('o ')) {
        afterO = true;
        return true;
      }
      if (afterO && t.startsWith('g ')) return false;
      if (t && !t.startsWith('#') && !t.startsWith('usemtl') && !t.startsWith('s ')) afterO = false;
      return true;
    })
    .join('\n');
}

/** A .mtl's materials as Simflate's own (lit by the HDRI: three's MTLLoader makes
 *  Phong materials, which ignore it and came out dark): colour (Kd), see-through
 *  (d / Tr), shine (Ns). */
export function mtlMaterials(mtl: string): Map<string, THREE.MeshStandardMaterial> {
  const out = new Map<string, THREE.MeshStandardMaterial>();
  let cur: THREE.MeshStandardMaterial | null = null;
  for (const raw of mtl.split(/\r?\n/)) {
    const [key, ...rest] = raw.trim().split(/\s+/);
    const nums = rest.map(Number);
    if (key === 'newmtl') {
      cur = new THREE.MeshStandardMaterial({ color: 0xb8bcc2, metalness: 0, roughness: 0.6, side: THREE.DoubleSide });
      cur.name = rest.join(' ');
      out.set(cur.name, cur);
    } else if (!cur) continue;
    else if (key === 'Kd' && nums.length >= 3) cur.color.setRGB(nums[0], nums[1], nums[2], THREE.SRGBColorSpace);
    else if ((key === 'd' || key === 'Tr') && Number.isFinite(nums[0])) {
      const a = key === 'Tr' ? 1 - nums[0] : nums[0];
      if (a < 0.999) {
        cur.transparent = true;
        cur.opacity = Math.max(0.02, a);
        cur.depthWrite = false;
      }
    } else if (key === 'Ns' && Number.isFinite(nums[0])) cur.roughness = Math.min(1, Math.max(0.05, Math.sqrt(2 / (nums[0] + 2))));
  }
  return out;
}

async function parse(format: ModelFormat, data: ArrayBuffer, mtl?: string): Promise<THREE.Object3D> {
  const text = () => new TextDecoder().decode(data);
  switch (format) {
    case 'glb':
    case 'gltf': {
      const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
      const g = await new GLTFLoader().parseAsync(data, '');
      return g.scene;
    }
    case 'obj': {
      const { OBJLoader } = await import('three/examples/jsm/loaders/OBJLoader.js');
      const root = new OBJLoader().parse(objNames(text()));
      if (mtl) {
        const mats = mtlMaterials(mtl);
        root.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          const pick = (m: THREE.Material) => mats.get(m.name)?.clone() ?? m;
          mesh.material = Array.isArray(mesh.material) ? mesh.material.map(pick) : pick(mesh.material);
        });
      }
      return root;
    }
    case 'stl': {
      const { STLLoader } = await import('three/examples/jsm/loaders/STLLoader.js');
      const geom = new STLLoader().parse(data);
      return new THREE.Mesh(geom, new THREE.MeshStandardMaterial({ color: geom.hasAttribute('color') ? 0xffffff : 0xb8bcc2, vertexColors: geom.hasAttribute('color') }));
    }
    case 'ply': {
      const { PLYLoader } = await import('three/examples/jsm/loaders/PLYLoader.js');
      const geom = new PLYLoader().parse(data);
      if (!geom.index && !geom.getAttribute('position')?.count) throw new Error('the PLY file has no faces');
      return new THREE.Mesh(geom, new THREE.MeshStandardMaterial({ color: geom.hasAttribute('color') ? 0xffffff : 0xb8bcc2, vertexColors: geom.hasAttribute('color') }));
    }
    case 'fbx': {
      const { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js');
      return new FBXLoader().parse(data, '');
    }
    case '3mf': {
      const { ThreeMFLoader } = await import('three/examples/jsm/loaders/3MFLoader.js');
      return new ThreeMFLoader().parse(data);
    }
    case 'dae': {
      const { ColladaLoader } = await import('three/examples/jsm/loaders/ColladaLoader.js');
      const c = new ColladaLoader().parse(text(), '');
      if (!c) throw new Error('the Collada file could not be read');
      return c.scene;
    }
    case '3ds': {
      const { TDSLoader } = await import('three/examples/jsm/loaders/TDSLoader.js');
      return new TDSLoader().parse(data, '');
    }
    case 'usdz': {
      const { USDLoader } = await import('three/examples/jsm/loaders/USDLoader.js');
      return new USDLoader().parse(data) as THREE.Object3D;
    }
    case 'wrl': {
      const { VRMLLoader } = await import('three/examples/jsm/loaders/VRMLLoader.js');
      return new VRMLLoader().parse(text(), '');
    }
    case 'amf': {
      const { AMFLoader } = await import('three/examples/jsm/loaders/AMFLoader.js');
      return new AMFLoader().parse(data);
    }
    case 'step':
    case 'stp':
    case 'iges':
    case 'igs':
    case 'brep':
      return readCad(format, data);
  }
}

type OcctMesh = { name?: string; color?: [number, number, number]; attributes: { position: { array: number[] }; normal?: { array: number[] } }; index: { array: number[] } };
type OcctNode = { name?: string; meshes: number[]; children: OcctNode[] };
type Occt = Record<'ReadStepFile' | 'ReadIgesFile' | 'ReadBrepFile', (b: Uint8Array, p: object | null) => { success: boolean; root: OcctNode; meshes: OcctMesh[] }>;
let occt: Promise<Occt> | null = null;

/** STEP / IGES / BREP through OpenCascade (an 11 MB reader, fetched the first time one comes in). */
async function readCad(format: 'step' | 'stp' | 'iges' | 'igs' | 'brep', data: ArrayBuffer): Promise<THREE.Object3D> {
  occt ??= (async () => {
    const [{ default: init }, { default: wasmUrl }] = await Promise.all([import('occt-import-js'), import('occt-import-js/dist/occt-import-js.wasm?url')]);
    return (await (init as (o: object) => Promise<Occt>)({ locateFile: () => wasmUrl })) as Occt;
  })();
  const o = await occt;
  const read = format === 'brep' ? o.ReadBrepFile : format === 'iges' || format === 'igs' ? o.ReadIgesFile : o.ReadStepFile;
  // Finer than the default: curved parts stay round in a close-up render.
  const r = read(new Uint8Array(data), { linearUnit: 'millimeter', linearDeflectionType: 'bounding_box_ratio', linearDeflection: 0.0005, angularDeflection: 0.25 });
  if (!r?.success || !r.meshes?.length) throw new Error(`the ${format.toUpperCase()} file could not be read (no solid or surface found)`);
  const mats = new Map<string, THREE.Material>();
  const matOf = (c?: [number, number, number]) => {
    const k = c ? c.join(',') : 'grey';
    let m = mats.get(k);
    if (!m) mats.set(k, (m = new THREE.MeshStandardMaterial({ color: c ? new THREE.Color(c[0], c[1], c[2]) : 0xb8bcc2, metalness: 0.1, roughness: 0.5 })));
    return m;
  };
  const meshes = r.meshes.map((m) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(m.attributes.position.array, 3));
    if (m.attributes.normal) g.setAttribute('normal', new THREE.Float32BufferAttribute(m.attributes.normal.array, 3));
    g.setIndex(m.index.array);
    if (!m.attributes.normal) g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, matOf(m.color));
    mesh.name = m.name ?? '';
    return mesh;
  });
  // The file's own tree of parts (a mesh used twice is copied).
  const used = new Set<number>();
  const build = (n: OcctNode): THREE.Object3D => {
    const g = new THREE.Group();
    g.name = n.name ?? '';
    for (const i of n.meshes ?? []) {
      g.add(used.has(i) ? meshes[i].clone() : meshes[i]);
      used.add(i);
    }
    for (const c of n.children ?? []) g.add(build(c));
    return g;
  };
  return build(r.root);
}

/** Studio-lit materials (the scene's lighting is image-based): older shading
 *  models become standard ones, keeping colour, texture and see-through. */
function prepare(root: THREE.Object3D): number {
  let tris = 0;
  const swap = (m: THREE.Material): THREE.Material => {
    if ((m as THREE.MeshStandardMaterial).isMeshStandardMaterial) return m;
    const o = m as THREE.MeshPhongMaterial;
    return new THREE.MeshStandardMaterial({
      color: o.color ?? new THREE.Color(0xb8bcc2),
      map: o.map ?? null,
      roughness: 0.55,
      metalness: 0.05,
      transparent: o.transparent,
      opacity: o.opacity,
      side: o.side,
      vertexColors: o.vertexColors,
      name: o.name,
    });
  };
  const drop: THREE.Object3D[] = [];
  root.traverse((c) => {
    const mesh = c as THREE.Mesh;
    if (mesh.isMesh) {
      const g = mesh.geometry;
      if (!g.getAttribute('normal')) g.computeVertexNormals();
      const pos = g.getAttribute('position');
      tris += g.index ? g.index.count / 3 : (pos?.count ?? 0) / 3;
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(swap) : swap(mesh.material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      // Skinned / morphing files: shown as they stand.
      mesh.frustumCulled = false;
    } else if ((c as THREE.Light).isLight || (c as THREE.Camera).isCamera) drop.push(c);
  });
  // The file's own lights and cameras would fight the studio's.
  for (const c of drop) c.removeFromParent();
  return Math.round(tris);
}

/** The model in Simflate's terms: mm, Z up, middle at 0. */
function normalise(raw: THREE.Object3D, units: ModelUnits, up: ModelUp): THREE.Object3D {
  const turn = new THREE.Group();
  turn.add(raw);
  if (up === 'y') turn.rotation.x = Math.PI / 2;
  turn.scale.setScalar(MM_PER[units]);
  const mid = new THREE.Group();
  mid.add(turn);
  mid.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(mid, true);
  if (!box.isEmpty()) turn.position.copy(box.getCenter(new THREE.Vector3()).negate());
  const root = new THREE.Group();
  root.add(mid);
  root.updateMatrixWorld(true);
  return root;
}

/** Parts without UVs get them, laid on from the side each point faces, in real
 *  size (1 UV square = 1 m, as other CAD models), so brushed and the finish's grain
 *  show (s52: a hand-written OBJ plate rendered "brushed" as flat grey). */
function boxUvs(root: THREE.Object3D) {
  root.updateMatrixWorld(true);
  const done = new Set<THREE.BufferGeometry>();
  const p = new THREE.Vector3(), n = new THREE.Vector3(), nm = new THREE.Matrix3();
  root.traverse((c) => {
    const mesh = c as THREE.Mesh;
    const g = mesh.isMesh ? mesh.geometry : null;
    if (!g || done.has(g) || g.getAttribute('uv')) return;
    done.add(g);
    const pos = g.getAttribute('position'), nor = g.getAttribute('normal');
    if (!pos || !nor) return;
    nm.getNormalMatrix(mesh.matrixWorld);
    const uv = new Float32Array(pos.count * 2);
    for (let i = 0; i < pos.count; i++) {
      p.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      n.fromBufferAttribute(nor, i).applyMatrix3(nm);
      const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
      const [a, b] = az >= ax && az >= ay ? [p.x, p.y] : ax >= ay ? [p.y, p.z] : [p.x, p.z];
      uv[2 * i] = a / 1000;
      uv[2 * i + 1] = b / 1000;
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  });
}

function sample(root: THREE.Object3D): Float32Array {
  const pts: number[] = [];
  let total = 0;
  root.traverse((c) => {
    const p = (c as THREE.Mesh).isMesh ? (c as THREE.Mesh).geometry.getAttribute('position') : null;
    if (p) total += p.count;
  });
  const step = Math.max(1, Math.ceil(total / 20000));
  const v = new THREE.Vector3();
  root.traverse((c) => {
    const mesh = c as THREE.Mesh;
    const p = mesh.isMesh ? mesh.geometry.getAttribute('position') : null;
    if (!p) return;
    for (let i = 0; i < p.count; i += step) {
      v.fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld);
      pts.push(v.x, v.y, v.z);
    }
  });
  return new Float32Array(pts);
}

async function build(m: SimModel): Promise<THREE.Object3D | null> {
  const blob = files.get(m.id);
  if (!blob) return null;
  const raw = await parse(m.format, await blob.arrayBuffer(), m.mtl);
  prepare(raw);
  const root = normalise(raw, m.units, m.up);
  boxUvs(root);
  root.userData.modelId = m.id;
  templates.set(m.id, root);
  samples.set(m.id, sample(root));
  return root;
}

/** The read model (null until read; reading starts on first ask). */
export function modelTemplate(id: string): THREE.Object3D | null {
  const t = templates.get(id);
  if (t) return t;
  if (!reading.has(id)) {
    const m = useModels.getState().models.find((x) => x.id === id);
    if (m && files.has(id)) {
      const job = build(m)
        .catch((e) => {
          useApp.getState().showToast(`Could not read the model “${m.name}”: ${String((e as Error)?.message ?? e)}`);
          return null;
        })
        .then((r) => {
          reading.delete(id);
          useModels.setState((s) => ({ version: s.version + 1 }));
          return r;
        });
      reading.set(id, job);
    }
  }
  return null;
}

/** A model's parts (session 42, Guy: per-part materials in CAD assemblies):
 *  its meshes in file order, each named from the file (the mesh, else the
 *  nearest named group above it), else "Part n". Empty until read. Part i is
 *  a scene item's piece i (its own material, linking, the AI tools). */
const partNames = new Map<THREE.Object3D, string[]>();
export function modelParts(id: string): string[] {
  const t = templates.get(id);
  if (!t) return [];
  let names = partNames.get(t);
  if (!names) {
    names = [];
    const seen = new Map<string, number>();
    t.traverse((o) => {
      if (!(o as THREE.Mesh).isMesh) return;
      let n = o.name.trim();
      for (let p = o.parent; !n && p && p !== t; p = p.parent) n = p.name.trim();
      n = n || `Part ${names!.length + 1}`;
      const k = (seen.get(n) ?? 0) + 1;
      seen.set(n, k);
      names!.push(k > 1 ? `${n} (${k})` : n);
    });
    partNames.set(t, names);
  }
  return names;
}

/** A CAD file's structure for the scene (session 42, Guy: an assembly comes
 *  in as groups, like a SketchUp group of components): groups and parts, each
 *  placed relative to the group above it (mm, degrees XYZ, even scale), the
 *  top level relative to the whole model's own place. `part` = the mesh's
 *  number in file order (as modelParts). Null until read. */
export interface AssemblyNode {
  name: string;
  part?: number;
  place: { x: number; y: number; z: number; rx: number; ry: number; rz: number; scale: number };
  children: AssemblyNode[];
}
export function modelAssembly(id: string): AssemblyNode[] | null {
  const t = templates.get(id);
  const m = useModels.getState().models.find((x) => x.id === id);
  if (!t || !m) return null;
  t.updateMatrixWorld(true);
  const names = modelParts(id);
  const index = new Map<THREE.Object3D, number>();
  t.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) index.set(o, index.size);
  });
  // Where a node sits, without the file's unit scale (that goes on the part's mesh).
  const unit = new THREE.Matrix4().makeScale(1 / MM_PER[m.units], 1 / MM_PER[m.units], 1 / MM_PER[m.units]);
  const at = (o: THREE.Object3D) => o.matrixWorld.clone().multiply(unit);
  const hasMesh = (o: THREE.Object3D): boolean => (o as THREE.Mesh).isMesh || o.children.some(hasMesh);
  const placeOf = (parent: THREE.Matrix4, own: THREE.Matrix4) => {
    const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    parent.clone().invert().multiply(own).decompose(p, q, s);
    const e = new THREE.Euler().setFromQuaternion(q, 'XYZ');
    const r = (v: number) => Math.round(v * 1000) / 1000;
    const deg = (v: number) => r(THREE.MathUtils.radToDeg(v));
    return { x: r(p.x), y: r(p.y), z: r(p.z), rx: deg(e.x), ry: deg(e.y), rz: deg(e.z), scale: r((s.x + s.y + s.z) / 3) || 1 };
  };
  const node = (o: THREE.Object3D, parent: THREE.Matrix4): AssemblyNode => {
    // A group holding just one thing is that thing (named from the group when it has no name).
    let name = o.name.trim();
    while (!(o as THREE.Mesh).isMesh && o.children.filter(hasMesh).length === 1) {
      o = o.children.filter(hasMesh)[0];
      name = name || o.name.trim();
    }
    const own = at(o);
    if ((o as THREE.Mesh).isMesh && !o.children.some(hasMesh)) {
      const i = index.get(o)!;
      return { name: names[i] ?? name, part: i, place: placeOf(parent, own), children: [] };
    }
    const kids = o.children.filter(hasMesh).map((c) => node(c, own));
    // A mesh with parts hanging from it: itself as the group's first part.
    if ((o as THREE.Mesh).isMesh) {
      const i = index.get(o)!;
      kids.unshift({ name: names[i] ?? name, part: i, place: { x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0, scale: 1 }, children: [] });
    }
    return { name: name || 'Group', place: placeOf(parent, own), children: kids };
  };
  // Down through Simflate's own wrappers (and single-child groups) to the file's top level.
  let top: THREE.Object3D = t;
  while (!(top as THREE.Mesh).isMesh && top.children.filter(hasMesh).length === 1) top = top.children.filter(hasMesh)[0];
  if ((top as THREE.Mesh).isMesh) return [];
  return top.children.filter(hasMesh).map((c) => node(c, new THREE.Matrix4()));
}

/** One part of a model to show on its own (its item carries the place): the
 *  mesh at the file's unit scale, sharing the read file's geometry. */
export function modelPartBody(id: string, part: number): THREE.Object3D | null {
  const t = templates.get(id);
  const m = useModels.getState().models.find((x) => x.id === id);
  if (!t || !m) return null;
  let found: THREE.Mesh | null = null;
  let i = 0;
  t.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      if (i === part) found = o as THREE.Mesh;
      i++;
    }
  });
  if (!found) return null;
  const src = found as THREE.Mesh;
  const mesh = new THREE.Mesh(src.geometry, src.material);
  mesh.name = src.name;
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.scale.setScalar(MM_PER[m.units]);
  const g = new THREE.Group();
  g.add(mesh);
  return g;
}

/** Points of a model for the floor (template space) and its size, mm. */
export function modelPoints(id: string): { pts: Float32Array; size: THREE.Vector3 } | null {
  const pts = samples.get(id);
  const m = useModels.getState().models.find((x) => x.id === id);
  if (!pts || !m) return null;
  return { pts, size: new THREE.Vector3(...m.size) };
}

export const models = {
  /** Bring a model file into the project. Throws a plain-English message. */
  async add(file: string, data: Blob, opts: { units?: ModelUnits; up?: ModelUp; name?: string; cameFrom?: string; recipe?: ModelRecipe; mtl?: string } = {}): Promise<SimModel> {
    const why = cantRead(file);
    if (why) throw new Error(why);
    const format = formatOf(file)!;
    const raw = await parse(format, await data.arrayBuffer(), opts.mtl).catch((e) => {
      throw new Error(`${file} could not be read: ${String((e as Error)?.message ?? e)}`);
    });
    const tris = prepare(raw);
    if (!tris) throw new Error(`${file} has no surfaces to show (only lines or points).`);
    let units = opts.units ?? DEFAULTS[format].units;
    const up = opts.up ?? DEFAULTS[format].up;
    const probe = new THREE.Box3().setFromObject(normalise(raw.clone(), units, up), true).getSize(new THREE.Vector3());
    // A guess that's clearly off (a "2 mm" building, a "40 km" mount): try the likely unit.
    // STEP / IGES carry their real unit (OpenCascade converts to mm): no guessing from size.
    if (!opts.units && !['step', 'stp', 'iges', 'igs', 'brep'].includes(format)) {
      const big = Math.max(probe.x, probe.y, probe.z);
      if (units === 'mm' && big < 20) units = 'm';
      else if (units === 'm' && big > 200000) units = 'mm';
    }
    const id = newId();
    files.set(id, data);
    const root = normalise(raw, units, up);
    boxUvs(root);
    root.userData.modelId = id;
    templates.set(id, root);
    samples.set(id, sample(root));
    const size = new THREE.Box3().setFromObject(root, true).getSize(new THREE.Vector3());
    const m: SimModel = {
      id,
      name: opts.name || file.replace(/\.[^.]+$/, ''),
      file,
      format,
      bytes: data.size,
      units,
      up,
      size: [Math.round(size.x), Math.round(size.y), Math.round(size.z)],
      triangles: tris,
      cameFrom: opts.cameFrom,
      added: Date.now(),
      ...(opts.recipe ? { recipe: opts.recipe } : {}),
      ...(opts.mtl && format === 'obj' ? { mtl: opts.mtl } : {}),
    };
    useModels.setState((s) => ({ models: [...s.models, m], version: s.version + 1 }));
    void store(id, data);
    dirty();
    return m;
  },

  /** Read it again in other units or with the other axis up. */
  async reread(id: string, patch: { units?: ModelUnits; up?: ModelUp }) {
    const m = useModels.getState().models.find((x) => x.id === id);
    if (!m) return;
    const next = { ...m, ...patch };
    templates.delete(id);
    const root = await build(next);
    const size = root ? new THREE.Box3().setFromObject(root, true).getSize(new THREE.Vector3()) : new THREE.Vector3(...m.size);
    next.size = [Math.round(size.x), Math.round(size.y), Math.round(size.z)];
    useModels.setState((s) => ({ models: s.models.map((x) => (x.id === id ? next : x)), version: s.version + 1 }));
    dirty();
  },

  /** The model's file as it came in (null if it isn't loaded). */
  fileOf(id: string): Blob | null {
    return files.get(id) ?? null;
  },

  /** Put a new file in the model's place (session 41: an AI remade it from its
   *  recipe): every item showing it changes, their places stay. Units / up
   *  stay unless given; a recipe given replaces the old one. */
  async replaceFile(id: string, file: string, data: Blob, opts: { units?: ModelUnits; up?: ModelUp; recipe?: ModelRecipe; mtl?: string } = {}): Promise<SimModel> {
    const m = useModels.getState().models.find((x) => x.id === id);
    if (!m) throw new Error(`No model ${id}.`);
    const why = cantRead(file);
    if (why) throw new Error(why);
    const format = formatOf(file)!;
    // A new .mtl replaces the old; none given keeps it (an OBJ remade in place).
    const mtl = format === 'obj' ? (opts.mtl ?? m.mtl) : undefined;
    const raw = await parse(format, await data.arrayBuffer(), mtl).catch((e) => {
      throw new Error(`${file} could not be read: ${String((e as Error)?.message ?? e)}`);
    });
    const tris = prepare(raw);
    if (!tris) throw new Error(`${file} has no surfaces to show (only lines or points).`);
    const { mtl: _oldMtl, ...base } = m;
    const next: SimModel = { ...base, file, format, bytes: data.size, triangles: tris, ...(opts.units ? { units: opts.units } : {}), ...(opts.up ? { up: opts.up } : {}), ...(opts.recipe ? { recipe: opts.recipe } : {}), ...(mtl ? { mtl } : {}) };
    files.set(id, data);
    templates.delete(id);
    samples.delete(id);
    const root = await build(next);
    const size = root ? new THREE.Box3().setFromObject(root, true).getSize(new THREE.Vector3()) : new THREE.Vector3(...m.size);
    next.size = [Math.round(size.x), Math.round(size.y), Math.round(size.z)];
    useModels.setState((s) => ({ models: s.models.map((x) => (x.id === id ? next : x)), version: s.version + 1 }));
    void store(id, data);
    dirty();
    return next;
  },

  /** Keep (or, with null, drop) how an AI made the model (session 41). */
  setRecipe(id: string, recipe: ModelRecipe | null) {
    useModels.setState((s) => ({
      models: s.models.map((x) => {
        if (x.id !== id) return x;
        const { recipe: _old, ...rest } = x;
        return recipe ? { ...rest, recipe } : rest;
      }),
    }));
    dirty();
  },

  rename(id: string, name: string) {
    useModels.setState((s) => ({ models: s.models.map((x) => (x.id === id ? { ...x, name } : x)) }));
    dirty();
  },

  /** Take a model out of the project (the scenes' items using it go too: see scenes.dropModel). */
  remove(id: string) {
    useModels.setState((s) => ({ models: s.models.filter((x) => x.id !== id), version: s.version + 1 }));
    files.delete(id);
    templates.delete(id);
    samples.delete(id);
    void unstore(id);
    dirty();
  },

  /** Models (with their files, base64) for a project or scene file. */
  async pack(ids?: string[]): Promise<PackedModel[]> {
    const list = useModels.getState().models.filter((m) => !ids || ids.includes(m.id));
    const out: PackedModel[] = [];
    for (const m of list) {
      const blob = files.get(m.id);
      if (blob) out.push({ ...m, data: await toBase64(blob) });
    }
    return out;
  },

  /** A project opened: its models replace the open one's. */
  async load(list: PackedModel[] | undefined) {
    files.clear();
    templates.clear();
    samples.clear();
    await clearStore();
    const ok = (Array.isArray(list) ? list : []).filter((p) => p && p.id && typeof p.data === 'string' && formatOf(p.file ?? ''));
    for (const p of ok) {
      const blob = fromBase64(p.data);
      files.set(p.id, blob);
      void store(p.id, blob);
    }
    useModels.setState((s) => ({ models: ok.map(({ data: _d, ...m }) => m), version: s.version + 1 }));
  },

  /** Models from a .simscene join the open project (ones already here kept). */
  merge(list: PackedModel[] | undefined, cameFrom?: string) {
    const have = new Set(useModels.getState().models.map((m) => m.id));
    const add = (Array.isArray(list) ? list : []).filter((p) => p && p.id && !have.has(p.id) && typeof p.data === 'string' && formatOf(p.file ?? ''));
    if (!add.length) return;
    for (const p of add) {
      const blob = fromBase64(p.data);
      files.set(p.id, blob);
      void store(p.id, blob);
    }
    useModels.setState((s) => ({ models: [...s.models, ...add.map(({ data: _d, ...m }) => ({ ...m, cameFrom: m.cameFrom ?? cameFrom }))], version: s.version + 1 }));
    dirty();
  },
};

export interface PackedModel extends SimModel {
  data: string;
}

async function toBase64(b: Blob): Promise<string> {
  const url = await new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(b);
  });
  return url.slice(url.indexOf(',') + 1);
}

function fromBase64(s: string): Blob {
  const bin = atob(s);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes]);
}

// ── Kept between sessions (the open project's models), as the scenes are. ──
const DB = 'simflate-models';
const STORE = 'files';
const LIST = 'simflate.models.v1';

function openDb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
}
async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  return new Promise((res, rej) => {
    const req = run(db.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
}
async function store(id: string, b: Blob) {
  try {
    await tx('readwrite', (s) => s.put(b, id));
  } catch {
    /* storage blocked: kept until the app closes */
  }
}
async function unstore(id: string) {
  try {
    await tx('readwrite', (s) => s.delete(id));
  } catch {
    /* ignore */
  }
}
async function clearStore() {
  try {
    await tx('readwrite', (s) => s.clear());
  } catch {
    /* ignore */
  }
}

// Restore the open project's models from last time.
void (async () => {
  try {
    const raw = localStorage.getItem(LIST);
    if (!raw) return;
    const list = JSON.parse(raw) as SimModel[];
    if (!Array.isArray(list) || !list.length) return;
    for (const m of list) {
      const b = await tx<Blob | undefined>('readonly', (s) => s.get(m.id) as IDBRequest<Blob | undefined>);
      if (b) files.set(m.id, b);
    }
    useModels.setState((s) => ({ models: list.filter((m) => files.has(m.id)), version: s.version + 1 }));
  } catch {
    /* nothing kept */
  }
})();
useModels.subscribe((s, prev) => {
  if (s.models === prev.models) return;
  try {
    localStorage.setItem(LIST, JSON.stringify(s.models));
  } catch {
    /* full */
  }
});
