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
import { fixZipName } from '../io/names';

export type ModelUnits = 'mm' | 'cm' | 'm' | 'in';
export type ModelUp = 'y' | 'z';
export const MM_PER: Record<ModelUnits, number> = { mm: 1, cm: 10, m: 1000, in: 25.4 };

/** Formats read here: three.js loaders, STEP / IGES / BREP through OpenCascade (occt-import-js, loaded only when needed),
 *  and SketchUp (.skp) through SketchUp's own SDK in the desktop app (src-tauri skp_model.rs). */
export const MODEL_FORMATS = ['glb', 'gltf', 'obj', 'stl', 'ply', 'fbx', '3mf', 'dae', '3ds', 'usdz', 'wrl', 'amf', 'step', 'stp', 'iges', 'igs', 'brep', 'skp'] as const;
export type ModelFormat = (typeof MODEL_FORMATS)[number];
export const MODEL_ACCEPT = MODEL_FORMATS.map((f) => `.${f}`).join(',');
const LATER = ['dwg', '3dm', 'sldprt', 'f3d', 'ipt', 'x_t'];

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
  /** Read with one part per material (and per STL solid): models brought in
   *  from s64 on. Older ones keep their parts as they were, so the items
   *  dressing part n still find it. */
  split?: boolean;
  /** Pictures (textures) its file points to, kept with it (s64): file names
   *  as the file names them, lower case, without folders. */
  pictures?: string[];
  /** s76: one of an Endless pack's models ("pack/key"): brought in with the dome, not listed as yours. */
  endless?: string;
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
  /** This project's setting (s64, Guy: on by default): a model's parts that
   *  come in wearing the same material are linked when it comes in, as KeyShot
   *  does, so changing one changes them all. */
  linkOnImport: boolean;
}

export const useModels = create<ModelsState>(() => ({ models: [], version: 0, linkOnImport: true }));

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
  if (ext === 'skp' && !(typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window)) return `${file}: SketchUp files open in the Simflate desktop app (or export it from SketchUp as DAE).`;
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
  // SketchUp: read in mm (its inches converted in the reader), Z up.
  skp: { units: 'mm', up: 'z' },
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
export function mtlMaterials(mtl: string, picture?: (name: string) => THREE.Texture | null): Map<string, THREE.MeshStandardMaterial> {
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
    else if (key === 'map_Kd' && rest.length && picture) {
      const t = picture(mtlMapFile(rest));
      if (t) {
        t.colorSpace = THREE.SRGBColorSpace;
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        cur.map = t;
      }
    } else if (key === 'Kd' && nums.length >= 3) cur.color.setRGB(nums[0], nums[1], nums[2], THREE.SRGBColorSpace);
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

/** A Collada file with an id on every <node>. Components placed inside other
 *  components (library_nodes) may have no id, which Collada allows; three's
 *  reader only fills in missing ids in the visual scene, so in the library
 *  they all shared the id "null" and every one became the first (s64: the
 *  leaf layout DAE came in as seven stems, its leaves and branches lost). */
export function daeIds(xml: string): string {
  if (!/<library_nodes[\s>]/.test(xml)) return xml;
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) return xml;
  let n = 0, changed = false;
  const taken = new Set(Array.from(doc.querySelectorAll('[id]'), (e) => e.getAttribute('id')));
  for (const el of Array.from(doc.getElementsByTagName('node'))) {
    if (el.hasAttribute('id')) continue;
    let id: string;
    do id = `simflate-node-${n++}`;
    while (taken.has(id));
    el.setAttribute('id', id);
    changed = true;
  }
  return changed ? new XMLSerializer().serializeToString(doc) : xml;
}

/** Read a model file (any format above) into three.js objects; used by solid imports too. */
export async function parseModel(format: ModelFormat, data: ArrayBuffer): Promise<THREE.Object3D> {
  return parse(format, data);
}

/** A picture's name as files point to it: no folders, lower case. */
export const pictureName = (url: string) => {
  let s = url;
  try {
    s = decodeURIComponent(url);
  } catch {
    /* as it is */
  }
  return (s.split(/[\\/]/).pop() ?? s).toLowerCase();
};

/** The picture file in a .mtl map line's words (after map_Kd …): options
 *  (-s 1 1 1, -clamp on, …) dropped, a name with spaces kept whole. */
export function mtlMapFile(words: string[]): string {
  let i = 0;
  while (i < words.length && words[i].startsWith('-')) {
    i++;
    while (i < words.length - 1 && /^(-?[\d.]+|on|off|[rgbmlz])$/i.test(words[i])) i++;
  }
  return words.slice(i).join(' ');
}
const MTL_MAP = /^\s*(?:map_Kd|map_Ka|map_d|map_Bump|bump|norm)\s+(.+?)\s*$/gim;
/** Every picture file a .mtl names, as written. */
export const mtlPictures = (mtl: string) => Array.from(mtl.matchAll(MTL_MAP), (x) => mtlMapFile(x[1].split(/\s+/))).filter(Boolean);

/** The pictures (textures) a model file points to: a DAE's images, an OBJ's .mtl maps. */
export function pictureRefs(format: ModelFormat, data: string, mtl?: string): string[] {
  const out = new Set<string>();
  if (format === 'dae') for (const x of data.matchAll(/<image\b[^>]*>\s*<init_from>(?:\s*<ref>)?([^<]+)</g)) out.add(pictureName(x[1].trim()));
  if (format === 'obj' && mtl) for (const f of mtlPictures(mtl)) out.add(pictureName(f));
  return [...out];
}

const pictureUrls = new WeakMap<Blob, string>();
/** Loaders that find the pictures kept with a model (by name, any folder). */
function pictureManager(pictures?: Map<string, Blob>): THREE.LoadingManager {
  const mgr = new THREE.LoadingManager();
  mgr.setURLModifier((url) => {
    const b = pictures?.get(pictureName(url));
    if (!b) return url;
    let u = pictureUrls.get(b);
    if (!u) pictureUrls.set(b, (u = URL.createObjectURL(b)));
    return u;
  });
  return mgr;
}

async function parse(format: ModelFormat, data: ArrayBuffer, mtl?: string, pictures?: Map<string, Blob>): Promise<THREE.Object3D> {
  const mgr = pictureManager(pictures);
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
        const loader = new THREE.TextureLoader(mgr);
        const mats = mtlMaterials(mtl, (name) => (pictures?.has(pictureName(name)) ? loader.load(name) : null));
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
      // A text STL of several solids: their names, for one part each.
      if (geom.groups.length > 1) geom.userData.solids = Array.from(text().matchAll(/^\s*solid[ \t]*(.*)$/gm), (x) => x[1].trim());
      const mesh = new THREE.Mesh(geom, new THREE.MeshStandardMaterial({ color: geom.hasAttribute('color') ? 0xffffff : 0xb8bcc2, vertexColors: geom.hasAttribute('color') }));
      if (!geom.userData.solids) return mesh;
      // Held in a group, so the solids can be split apart from it.
      const all = new THREE.Group();
      all.add(mesh);
      return all;
    }
    case 'ply': {
      const { PLYLoader } = await import('three/examples/jsm/loaders/PLYLoader.js');
      const geom = new PLYLoader().parse(data);
      if (!geom.index && !geom.getAttribute('position')?.count) throw new Error('the PLY file has no faces');
      return new THREE.Mesh(geom, new THREE.MeshStandardMaterial({ color: geom.hasAttribute('color') ? 0xffffff : 0xb8bcc2, vertexColors: geom.hasAttribute('color') }));
    }
    case 'fbx': {
      const { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js');
      return new FBXLoader(mgr).parse(data, '');
    }
    case '3mf': {
      const { ThreeMFLoader } = await import('three/examples/jsm/loaders/3MFLoader.js');
      return new ThreeMFLoader().parse(data);
    }
    case 'dae': {
      const { ColladaLoader } = await import('three/examples/jsm/loaders/ColladaLoader.js');
      const c = new ColladaLoader(mgr).parse(daeIds(text()), '');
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
    case 'skp':
      return readSkp(data);
  }
}

interface SkpHead {
  materials: { name: string; color: [number, number, number]; alpha: number; texture?: number }[];
  /** The pictures, PNG bytes in the numbers (len 0: not written). */
  textures?: { at: number; len: number }[];
  defs: { name: string; meshes: { mat: number; verts: number; tris: number; at: number; uv?: boolean }[]; kids: { name: string; def: number; xf: number[]; mat: number }[] }[];
  hidden: number;
  faces: number;
  tris: number;
}

/** A SketchUp file through SketchUp's SDK in the desktop app (src-tauri skp_model.rs). */
async function readSkp(data: ArrayBuffer): Promise<THREE.Object3D> {
  if (!('__TAURI_INTERNALS__' in window)) throw new Error('SketchUp files open in the Simflate desktop app');
  const { invoke } = await import('@tauri-apps/api/core');
  return skpObject(await invoke<ArrayBuffer>('sketchup_model', data));
}

/** The reader's answer as three.js objects: each component's shape is made
 *  once and every copy shares it (as in SketchUp), placed by its transform;
 *  faces with no material take their copy's, else plain grey. */
export function skpObject(buf: ArrayBuffer): THREE.Object3D {
  const n = new DataView(buf).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n))) as SkpHead;
  const base = (4 + n + 3) & ~3;
  const mat = (name: string, rgb: [number, number, number], alpha: number) => {
    const m = new THREE.MeshStandardMaterial({ name, color: new THREE.Color().setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, THREE.SRGBColorSpace), roughness: 0.55, metalness: 0.05, side: THREE.DoubleSide });
    if (alpha < 0.999) {
      m.transparent = true;
      m.opacity = Math.max(0.02, alpha);
      m.depthWrite = false;
    }
    return m;
  };
  // Pictures (s64): SketchUp's own textures, as each face shows them.
  const loader = new THREE.TextureLoader();
  const pics = (head.textures ?? []).map((t) => {
    if (!t.len) return null;
    const tex = loader.load(URL.createObjectURL(new Blob([new Uint8Array(buf, base + t.at, t.len)], { type: 'image/png' })));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    return tex;
  });
  const mats = head.materials.map((m) => {
    const out = mat(m.name, m.color, m.alpha);
    const pic = m.texture !== undefined && m.texture >= 0 ? pics[m.texture] : null;
    if (pic) out.map = pic;
    return out;
  });
  const plain = mat('Default', [184, 188, 194], 1);
  const geoms = head.defs.map((d) =>
    d.meshes.map((m) => {
      const g = new THREE.BufferGeometry();
      const at = base + m.at;
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(buf, at, m.verts * 3), 3));
      g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(buf, at + m.verts * 12, m.verts * 3), 3));
      if (m.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(buf, at + m.verts * 24, m.verts * 2), 2));
      g.setIndex(new THREE.BufferAttribute(new Uint32Array(buf, at + m.verts * (m.uv ? 32 : 24), m.tris * 3), 1));
      return g;
    }),
  );
  const build = (di: number, inherit: THREE.Material, depth: number): THREE.Group => {
    const d = head.defs[di];
    const g = new THREE.Group();
    g.name = d.name;
    d.meshes.forEach((m, k) => {
      const mesh = new THREE.Mesh(geoms[di][k], m.mat >= 0 ? mats[m.mat] : inherit);
      mesh.name = d.meshes.length > 1 && m.mat >= 0 ? `${d.name} ${head.materials[m.mat].name}`.trim() : d.name;
      g.add(mesh);
    });
    if (depth < 32)
      for (const k of d.kids) {
        const o = build(k.def, k.mat >= 0 ? mats[k.mat] : inherit, depth + 1);
        o.name = k.name;
        o.matrix.fromArray(k.xf);
        o.matrix.decompose(o.position, o.quaternion, o.scale);
        g.add(o);
      }
    return g;
  };
  if (!head.tris) throw new Error(head.hidden ? 'everything in it is hidden or on a hidden tag' : 'it has no faces');
  return build(0, plain, 0);
}

type OcctMesh = { name?: string; color?: [number, number, number]; brep_faces?: { first: number; last: number; color: [number, number, number] | null }[]; attributes: { position: { array: number[] }; normal?: { array: number[] } }; index: { array: number[] } };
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
    if (!m) {
      mats.set(k, (m = new THREE.MeshStandardMaterial({ color: c ? new THREE.Color(c[0], c[1], c[2]) : 0xb8bcc2, metalness: 0.1, roughness: 0.5 })));
      // Named by colour: STEP colours have no names (parts split by them, s64).
      m.name = c ? `Colour #${(m as THREE.MeshStandardMaterial).color.getHexString()}` : 'Grey';
    }
    return m;
  };
  const meshes = r.meshes.map((m) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(m.attributes.position.array, 3));
    if (m.attributes.normal) g.setAttribute('normal', new THREE.Float32BufferAttribute(m.attributes.normal.array, 3));
    g.setIndex(m.index.array);
    if (!m.attributes.normal) g.computeVertexNormals();
    // Faces coloured apart from their body (s64): one material per colour,
    // the faces as groups of triangles (split into parts for new models).
    const faces = m.brep_faces ?? [];
    // Each triangle's face of the solid (s66): a curved face's facets become
    // one smooth sheet when brought in as steel.
    if (faces.length) {
      const brep = new Int32Array(m.index.array.length / 3).fill(-1);
      faces.forEach((f, i) => brep.fill(i, f.first, f.last + 1));
      g.userData.brep = brep;
    }
    const keys = faces.map((f) => (f.color ?? m.color ?? null)?.join(',') ?? 'grey');
    let mesh: THREE.Mesh;
    if (new Set(keys).size > 1) {
      const list: THREE.Material[] = [];
      const at = new Map<string, number>();
      faces.forEach((f, i) => {
        let k = at.get(keys[i]);
        if (k === undefined) {
          at.set(keys[i], (k = list.length));
          list.push(matOf(f.color ?? m.color));
        }
        g.addGroup(f.first * 3, (f.last - f.first + 1) * 3, k);
      });
      mesh = new THREE.Mesh(g, list);
    } else mesh = new THREE.Mesh(g, matOf(faces[0]?.color ?? m.color));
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
  // Repeated copies (EXT_mesh_gpu_instancing) are sampled where each one sits (s77: the
  // shape alone, unmoved, put the bottom too low and the model rested 100 mm up).
  const copies = (m: THREE.Mesh) => ((m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh).count : 1);
  let total = 0;
  root.traverse((c) => {
    const p = (c as THREE.Mesh).isMesh ? (c as THREE.Mesh).geometry.getAttribute('position') : null;
    if (p) total += p.count * copies(c as THREE.Mesh);
  });
  const step = Math.max(1, Math.ceil(total / 20000));
  const v = new THREE.Vector3();
  const at = new THREE.Matrix4();
  root.traverse((c) => {
    const mesh = c as THREE.Mesh;
    const p = mesh.isMesh ? mesh.geometry.getAttribute('position') : null;
    if (!p) return;
    const n = copies(mesh);
    for (let k = 0, last = -1; k < p.count * n; k += step) {
      const i = Math.floor(k / p.count);
      if (i !== last) {
        at.copy(mesh.matrixWorld);
        if (n > 1 || (mesh as THREE.InstancedMesh).isInstancedMesh) {
          const own = new THREE.Matrix4();
          (mesh as THREE.InstancedMesh).getMatrixAt(i, own);
          at.multiply(own);
        }
        last = i;
      }
      v.fromBufferAttribute(p, k % p.count).applyMatrix4(at);
      pts.push(v.x, v.y, v.z);
    }
  });
  return new Float32Array(pts);
}

/** A model file read, ready to place: parts split by material (new models),
 *  studio materials, pictures it points to but doesn't hold left out. */
export async function readModel(format: ModelFormat, data: ArrayBuffer, mtl: string | undefined, split: boolean, pictures?: Map<string, Blob>): Promise<{ raw: THREE.Object3D; tris: number; lost: number }> {
  const raw = await parse(format, data, mtl, pictures);
  if (split) splitParts(raw);
  const tris = prepare(raw);
  const lost = await dropLostMaps(raw);
  return { raw, tris, lost };
}

const lostPictures = (file: string, n: number) =>
  `${file}: ${n} material picture${n > 1 ? 's' : ''} (textures) not found: shown in plain colour. Add the pictures (or their folder) to keep them.`;

/** One part per material (s64, Guy: "grouping components, colours and
 *  materials"): a mesh wearing several (a SketchUp component of wood and
 *  steel in a DAE, an OBJ with usemtl, STEP face colours) becomes a group of
 *  meshes, one per material, sharing the points, so each can be dressed and
 *  picked by material; a text STL of several solids, one part per solid. */
function splitParts(root: THREE.Object3D) {
  const swaps: [THREE.Mesh, THREE.Object3D][] = [];
  const made = new Map<THREE.BufferGeometry, Map<number, THREE.BufferGeometry>>();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || (mesh as THREE.SkinnedMesh).isSkinnedMesh || (mesh as THREE.InstancedMesh).isInstancedMesh) return;
    const g = mesh.geometry;
    const mats = Array.isArray(mesh.material) ? mesh.material : null;
    const solids = g.userData.solids as string[] | undefined;
    if (!g.groups.length || (!mats && !solids)) return;
    // Ranges per part: by material, or (STL) by solid.
    const by = new Map<number, { start: number; count: number }[]>();
    g.groups.forEach((gr, i) => {
      const k = mats ? (gr.materialIndex ?? 0) : i;
      if (!by.has(k)) by.set(k, []);
      by.get(k)!.push(gr);
    });
    if (by.size === 1) {
      if (mats) mesh.material = mats[[...by.keys()][0]] ?? mats[0];
      g.clearGroups();
      return;
    }
    let cache = made.get(g);
    if (!cache) made.set(g, (cache = new Map()));
    const wrap = new THREE.Group();
    wrap.name = mesh.name;
    wrap.position.copy(mesh.position);
    wrap.quaternion.copy(mesh.quaternion);
    wrap.scale.copy(mesh.scale);
    for (const [k, ranges] of by) {
      let sub = cache.get(k);
      if (!sub) {
        sub = new THREE.BufferGeometry();
        for (const [name, attr] of Object.entries(g.attributes)) sub.setAttribute(name, attr);
        const idx: number[] = [];
        for (const r of ranges) for (let i = r.start; i < r.start + r.count; i++) idx.push(g.index ? g.index.getX(i) : i);
        sub.setIndex(idx);
        cache.set(k, sub);
      }
      const mat = mats ? mats[k] : (mesh.material as THREE.Material);
      const part = new THREE.Mesh(sub, mat);
      part.name = mats ? `${mesh.name} ${mat?.name || `material ${k + 1}`}`.trim() : solids?.[k] || `${mesh.name || 'Solid'} ${k + 1}`.trim();
      wrap.add(part);
    }
    for (const c of [...mesh.children]) wrap.add(c);
    swaps.push([mesh, wrap]);
  });
  for (const [mesh, wrap] of swaps) {
    const p = mesh.parent;
    if (!p) continue;
    const at = p.children.indexOf(mesh);
    p.children[at] = wrap;
    wrap.parent = p;
    mesh.parent = null;
  }
}

/** Pictures (textures) a file points to but doesn't hold (a SketchUp DAE's
 *  textures folder): waited for a moment, then left out, so the part shows its
 *  colour (white, the usual colour under a picture, becomes plain grey)
 *  instead of black. How many were left out. */
async function dropLostMaps(root: THREE.Object3D): Promise<number> {
  const mats = new Set<THREE.MeshStandardMaterial>();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) for (const m of [mesh.material].flat() as THREE.MeshStandardMaterial[]) if (m.map) mats.add(m);
  });
  const ready = (t: THREE.Texture) => !!(t.image && ((t.image as HTMLImageElement).complete === undefined || ((t.image as HTMLImageElement).complete && (t.image as HTMLImageElement).naturalWidth > 0)));
  const until = performance.now() + 3000;
  while ([...mats].some((m) => !ready(m.map!)) && performance.now() < until) await new Promise((r) => setTimeout(r, 100));
  const lost = new Set<THREE.Texture>();
  for (const m of mats) {
    if (ready(m.map!)) continue;
    lost.add(m.map!);
    m.map = null;
    if (m.color.getHex() === 0xffffff) m.color.set(0xb8bcc2);
    m.needsUpdate = true;
  }
  return lost.size;
}

async function build(m: SimModel): Promise<THREE.Object3D | null> {
  const blob = files.get(m.id);
  if (!blob) return null;
  const { raw } = await readModel(m.format, await blob.arrayBuffer(), m.mtl, !!m.split, pics.get(m.id));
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

/** The materials a model (or one part of it) came with, as text to compare:
 *  name, colour, see-through, texture. Empty until read. */
export function modelFileLook(id: string, part?: number): string {
  const t = templates.get(id);
  if (!t) return '';
  const keys = new Set<string>();
  let i = 0;
  t.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (part === undefined || i === part)
      for (const m of [mesh.material].flat() as THREE.MeshStandardMaterial[]) keys.add(`${m.name}|${m.color?.getHexString() ?? ''}|${m.opacity}|${m.map?.uuid ?? ''}`);
    i++;
  });
  return [...keys].sort().join(';');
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
  // Repeated copies (a GLB with EXT_mesh_gpu_instancing): every copy stays, as in the
  // file (s77: a plain mesh kept only one, at the part's middle). They share the file's matrices.
  const inst = src as THREE.InstancedMesh;
  let mesh: THREE.Mesh;
  if (inst.isInstancedMesh) {
    // Made empty, then given the file's own list: no second list of copy places.
    const im = new THREE.InstancedMesh(inst.geometry, inst.material, 0);
    im.instanceMatrix = inst.instanceMatrix;
    im.instanceColor = inst.instanceColor;
    im.count = inst.count;
    mesh = im;
  } else mesh = new THREE.Mesh(src.geometry, src.material);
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
  async add(file: string, data: Blob, opts: { units?: ModelUnits; up?: ModelUp; name?: string; cameFrom?: string; recipe?: ModelRecipe; mtl?: string; pictures?: Map<string, Blob> } = {}): Promise<SimModel> {
    const why = cantRead(file);
    if (why) throw new Error(why);
    const format = formatOf(file)!;
    const { raw, tris, lost } = await readModel(format, await data.arrayBuffer(), opts.mtl, true, opts.pictures).catch((e) => {
      throw new Error(`${file} could not be read: ${String((e as Error)?.message ?? e)}`);
    });
    if (lost) useApp.getState().showToast(lostPictures(file, lost));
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
      name: opts.name || fixZipName(file.replace(/\.[^.]+$/, '')),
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
      split: true,
      ...(opts.pictures?.size ? { pictures: [...opts.pictures.keys()] } : {}),
    };
    if (opts.pictures?.size) keepPictures(id, opts.pictures);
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
    const { tris, lost } = await readModel(format, await data.arrayBuffer(), mtl, !!m.split, pics.get(id)).catch((e) => {
      throw new Error(`${file} could not be read: ${String((e as Error)?.message ?? e)}`);
    });
    if (lost) useApp.getState().showToast(lostPictures(file, lost));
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
    for (const name of pics.get(id)?.keys() ?? []) void unstore(picKey(id, name));
    pics.delete(id);
    dirty();
  },

  /** Models (with their files, base64) for a project or scene file. */
  async pack(ids?: string[]): Promise<PackedModel[]> {
    const list = useModels.getState().models.filter((m) => !ids || ids.includes(m.id));
    const out: PackedModel[] = [];
    for (const m of list) {
      // An Endless prop goes by reference (s77, Guy: the dome's CAD isn't kept in files);
      // opening reads it from the app's own copy (public/endless/props).
      if (m.endless) {
        out.push({ ...m });
        continue;
      }
      const blob = files.get(m.id);
      if (!blob) continue;
      const held = pics.get(m.id);
      const pictureData = held?.size ? await Promise.all([...held].map(async ([name, b]) => ({ name, data: await toBase64(b) }))) : undefined;
      out.push({ ...m, data: await toBase64(blob), ...(pictureData ? { pictureData } : {}) });
    }
    return out;
  },

  /** A project opened: its models replace the open one's. */
  async load(list: PackedModel[] | undefined) {
    files.clear();
    templates.clear();
    samples.clear();
    await clearStore();
    pics.clear();
    const ok = await withPackFiles(list);
    for (const p of ok) {
      const blob = p.blob ?? fromBase64(p.data!);
      files.set(p.id, blob);
      void store(p.id, blob);
      unpackPictures(p);
    }
    useModels.setState((s) => ({ models: ok.map(({ data: _d, pictureData: _p, blob: _b, ...m }) => m), version: s.version + 1 }));
  },

  /** Models from a .simscene join the open project (ones already here kept). */
  async merge(list: PackedModel[] | undefined, cameFrom?: string) {
    const have = new Set(useModels.getState().models.map((m) => m.id));
    const add = (await withPackFiles((Array.isArray(list) ? list : []).filter((p) => p && p.id && !have.has(p.id)))).filter((p) => !have.has(p.id));
    if (!add.length) return;
    for (const p of add) {
      const blob = p.blob ?? fromBase64(p.data!);
      files.set(p.id, blob);
      void store(p.id, blob);
      unpackPictures(p);
    }
    useModels.setState((s) => ({ models: [...s.models, ...add.map(({ data: _d, pictureData: _p, blob: _b, ...m }) => ({ ...m, cameFrom: m.cameFrom ?? cameFrom }))], version: s.version + 1 }));
    dirty();
  },

  /** Pictures found later (s64: "Pick the pictures folder"): kept with the
   *  model and it is read again, every item showing it changes. How many it used. */
  async addPictures(id: string, found: Map<string, Blob>): Promise<number> {
    const m = useModels.getState().models.find((x) => x.id === id);
    if (!m || !found.size) return 0;
    keepPictures(id, found);
    const names = [...(pics.get(id)?.keys() ?? [])];
    templates.delete(id);
    samples.delete(id);
    const next = { ...m, pictures: names };
    await build(next);
    useModels.setState((s) => ({ models: s.models.map((x) => (x.id === id ? next : x)), version: s.version + 1 }));
    dirty();
    return found.size;
  },
};

/** Pictures kept with models, by model and picture name (and in IndexedDB). */
const pics = new Map<string, Map<string, Blob>>();
const picKey = (id: string, name: string) => `${id}|picture|${name}`;
function keepPictures(id: string, found: Map<string, Blob>) {
  let held = pics.get(id);
  if (!held) pics.set(id, (held = new Map()));
  for (const [name, b] of found) {
    held.set(pictureName(name), b);
    void store(picKey(id, pictureName(name)), b);
  }
}
function unpackPictures(p: PackedModel) {
  if (!Array.isArray(p.pictureData)) return;
  keepPictures(p.id, new Map(p.pictureData.filter((x) => x && typeof x.data === 'string').map((x) => [x.name, fromBase64(x.data)])));
}

export interface PackedModel extends SimModel {
  /** The file, base64. Left out for an Endless prop (s77, Guy): the app holds its file. */
  data?: string;
  /** The pictures kept with it (s64), base64. */
  pictureData?: { name: string; data: string }[];
}

/** Packed models that can be read: their own data, or (an Endless prop, s77) the app's
 *  copy of its file. A prop the app no longer has is left out; the dome puts it back. */
async function withPackFiles(list: PackedModel[] | undefined): Promise<(PackedModel & { blob?: Blob })[]> {
  const ok = (Array.isArray(list) ? list : []).filter((p) => p && p.id && formatOf(p.file ?? '') && (typeof p.data === 'string' || p.endless));
  const out = await Promise.all(
    ok.map(async (p) => {
      if (typeof p.data === 'string') return p;
      try {
        const r = await fetch(`/endless/props/${encodeURIComponent(p.file)}`);
        return r.ok ? { ...p, blob: await r.blob() } : null;
      } catch {
        return null;
      }
    }),
  );
  return out.filter((p): p is PackedModel & { blob?: Blob } => !!p);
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
      for (const name of m.pictures ?? []) {
        const pb = await tx<Blob | undefined>('readonly', (s) => s.get(picKey(m.id, name)) as IDBRequest<Blob | undefined>);
        if (pb) {
          if (!pics.has(m.id)) pics.set(m.id, new Map());
          pics.get(m.id)!.set(name, pb);
        }
      }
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
