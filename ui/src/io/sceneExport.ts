// Scene exports (session 45, Guy): the open scene as 3D files for other
// programs. One walk over what the 3D view holds (the Web 3D preview's own
// hook, share/capture.ts) gives every visible part where it sits, with the
// material it wears; each file type then writes those parts its own way:
//   KeyShot   .glb (metres, Y up): forms with their finish and TIG weld baked
//             into textures, library materials (photo maps on box-projected
//             UVs, as the app lays them), labels as their own parts, the saved
//             cameras; plus the environment baked into an .hdr (turn, warmth
//             and brightness already in it) and a short read-me.
//   SketchUp  .dae (mm, Z up): lighter forms, a colour or colour map per material.
//   STEP      faceted solids in mm, one per form, piece and CAD part.
//   STL       everything in one file, mm, for a printed maquette.
// Labels go only to KeyShot and SketchUp (they are pictures on a surface).

import { hasSolidTig, hasSolidTigWrapped, setSolidTig, setSolidTigWrapped, solidTigFields, wrappedTigFields } from '../viewer/tigBand';
import { weldWrapped } from '../viewer/materials';
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { shareHook } from '../share/capture';
import type { ShareMaterial } from '../share/format';
import { FormLOD } from '../viewer/detail';
import { activeScene, type SceneItem, type SceneLabel } from '../state/scenes';
import { useStudio } from '../state/studio';
import { useLibrary } from '../library/library';
import type { Snapshot } from '../library/db';
import { resolved, type ItemMaterial } from '../viewer/matLibrary';
import { labelColour } from '../viewer/labels';
import { useRender } from '../viewer/renderStore';
import { studioById, studioScene } from '../viewer/studio';
import { canvasPng, finishParams } from './bake';
import { bakeFor, bakedMaterials, safeTangents } from './keyshot';
import { reduceMesh } from './reduce';
import { buildStepBodies, type StepBody } from './step';
import { exportNormals, type ExportGeometry } from './files';
import type { Vec2 } from '../model/geometry';
import { exportOutlines } from './solidUv';

/** One visible mesh of the scene. */
interface Part {
  name: string;
  /** Its geometry in its own space, and the matrix that places it in the scene (mm, Z up). */
  geom: THREE.BufferGeometry;
  matrix: THREE.Matrix4;
  recipe: ShareMaterial | null;
  /** The material the view draws it with. */
  shown: THREE.Material;
  form?: Snapshot;
  /** The flat pattern its finish is baked on (a form; defaults to `form`'s). */
  flat?: { id: string; geom: ExportGeometry; outlines: Vec2[][] };
  label: boolean;
  /** The scene item it belongs to (the nearest one above the mesh). */
  itemId?: string;
}

export type { Part as ScenePart };

export interface SceneParts {
  name: string;
  parts: Part[];
  /** The view (null for a single form: no cameras written). */
  camera: THREE.PerspectiveCamera | null;
  target: THREE.Vector3;
  renderer: THREE.WebGLRenderer;
}

/** What the open scene shows now, or null when no scene is on screen. */
export function sceneParts(): SceneParts | null {
  const src = shareHook.source?.();
  const sc = activeScene();
  if (!src || !sc) return null;
  for (const r of src.roots) r.updateWorldMatrix(true, true);
  const items = new Map(sc.items.map((it) => [it.id, it]));
  const forms = new Map(useLibrary.getState().snapshots.map((f) => [f.id, f]));
  const parts: Part[] = [];
  const count = new Map<string, number>();
  const itemOf = (o: THREE.Object3D): SceneItem | undefined => {
    for (let p: THREE.Object3D | null = o; p; p = p.parent) {
      const id = p.userData.partId as string | undefined;
      if (id) return items.get(id);
    }
    return undefined;
  };
  const add = (mesh: THREE.Mesh, matrix = mesh.matrixWorld) => {
    const g = mesh.geometry;
    if (!g.getAttribute('position') || Array.isArray(mesh.material)) return;
    const recipe = (mesh.material.userData.share as ShareMaterial | undefined) ?? null;
    const item = itemOf(mesh);
    const form = item?.formId ? forms.get(item.formId) : undefined;
    const label = recipe?.t === 'label';
    let name = (label ? recipe.label.name : undefined) || item?.name || form?.name || mesh.name || 'Part';
    const n = (count.get(name) ?? 0) + 1;
    count.set(name, n);
    if (n > 1) name = `${name} ${n}`;
    parts.push({ name, geom: g, matrix: matrix.clone(), recipe, shown: mesh.material, form, label, itemId: item?.id });
  };
  // The Endless background (s76): its group of props and its ground only when asked for.
  const env = !!useRender.getState().endless && !!useRender.getState().exportEnv;
  // Repeated copies in a CAD model (EXT_mesh_gpu_instancing, s77): each copy is a part
  // where the view draws it (they went out as one). Not the dome's ground: its grass is
  // 10,694 copies, written once each as before.
  const at = new THREE.Matrix4();
  const walk = (o: THREE.Object3D, ground = false) => {
    if (!o.visible) return;
    if (!env && (o.userData.endlessGround || items.get(o.userData.partId as string)?.endless)) return;
    if (o instanceof FormLOD) {
      add(o.fullMesh);
      return;
    }
    const m = o as THREE.Mesh;
    const inst = o as THREE.InstancedMesh;
    if (inst.isInstancedMesh && !ground) {
      for (let i = 0; i < inst.count; i++) {
        inst.getMatrixAt(i, at);
        add(inst, inst.matrixWorld.clone().multiply(at));
      }
    } else if (m.isMesh && !(m as unknown as { isLine?: boolean }).isLine) add(m);
    for (const c of o.children) walk(c, ground || !!o.userData.endlessGround);
  };
  for (const r of src.roots) walk(r);
  // The dome's ground isn't among the roots (the web preview bakes it as a picture).
  if (env && src.endlessGround) walk(src.endlessGround, true);
  return { name: sc.name || 'Scene', parts, camera: src.camera, target: src.target.clone(), renderer: src.renderer };
}

/** A single form (Inflate, Forms) as parts for the 3MF and Rhino writers:
 *  its smooth mesh in its own mm, with the finish on screen. */
export function formParts(name: string, geom: ExportGeometry, pos: Float32Array, outlines: Vec2[][], finish: { look: string; pvdColor: string; beetleFace: string; beetleEdge: string; finishOpts: unknown; showWelds: boolean }): SceneParts {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(geom.uv, 2));
  g.setIndex(new THREE.BufferAttribute(geom.indices, 1));
  g.setAttribute('normal', new THREE.BufferAttribute(exportNormals(pos, geom), 3));
  const recipe = {
    t: 'look',
    finish: { look: finish.look, pvdColor: finish.pvdColor, beetleFace: finish.beetleFace, beetleEdge: finish.beetleEdge, finishOpts: finish.finishOpts, welds: finish.showWelds },
    material: null,
    welds: finish.showWelds,
    span: 0,
    fillet: 0,
    thick: 0,
    zRange: [0, 0],
  } as unknown as ShareMaterial;
  const part: Part = { name, geom: g, matrix: new THREE.Matrix4(), recipe, shown: new THREE.MeshStandardMaterial(), flat: { id: `form:${name}`, geom, outlines }, label: false };
  return { name, parts: [part], camera: null, target: new THREE.Vector3(), renderer: null as unknown as THREE.WebGLRenderer };
}

/** A file-safe name. */
export const slug = (s: string) => s.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'scene';

// ── Geometry ──────────────────────────────────────────────────────────────

/** A form's mesh as the exporters' geometry (top sheet first, flat UVs). */
function formGeometry(f: Snapshot, wrapped = false): ExportGeometry {
  // Solids (s67): their weld bead comes from 3D seams, kept against the uv array.
  if (f.mesh.seams) {
    const uv = f.render?.uv ?? f.mesh.uv;
    const pos = f.render?.positions ?? f.positions;
    if (!hasSolidTig(uv)) setSolidTig(uv, solidTigFields(pos, f.positions, f.mesh.seams));
    // Weld method Wrapped (s68): from the seams fitted into clean curves.
    if (wrapped && !hasSolidTigWrapped(uv)) setSolidTigWrapped(uv, wrappedTigFields(pos, f.positions, f.mesh.seams, f.render?.indices ?? f.mesh.indices), pos);
  }
  if (f.render) return { indices: f.render.indices, uv: f.render.uv, topTriangles: f.render.topTriangles, origin: f.render.origin, shareSeams: !!f.mesh.seams && !!f.render.fillet };
  return { indices: f.mesh.indices, uv: f.mesh.uv, topTriangles: f.mesh.topTriangles };
}

/** Position, normal and UV only (the view's own extras left behind). */
function plainGeometry(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const out = new THREE.BufferGeometry();
  for (const k of ['position', 'normal', 'uv', 'color']) {
    const a = g.getAttribute(k);
    if (a) out.setAttribute(k, a.clone() as THREE.BufferAttribute);
  }
  const idx = g.getIndex();
  if (idx) out.setIndex(idx.clone());
  if (!out.getAttribute('normal')) out.computeVertexNormals();
  return out;
}

/** UVs laid as the app lays photo materials: from the side each triangle
 *  faces most, `size` mm a repeat, turned by `deg` (each triangle its own points). */
function boxUv(g: THREE.BufferGeometry, size: number, deg: number, mm: number): THREE.BufferGeometry {
  // As the view lays it (matLibrary.ts triMake / triRot): each face takes the
  // side it faces most (x: z,y; y: x,z; z: x,y), in mm whatever the part's own
  // units (mm = mm per unit of the geometry), then turned by `deg`.
  const flat = g.index ? g.toNonIndexed() : g.clone();
  const p = flat.getAttribute('position');
  const uv = new Float32Array(p.count * 2);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3(), n = new THREE.Vector3();
  for (let t = 0; t < p.count; t += 3) {
    a.fromBufferAttribute(p, t);
    b.fromBufferAttribute(p, t + 1).sub(a);
    d.fromBufferAttribute(p, t + 2).sub(a);
    n.crossVectors(b, d);
    const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
    for (let k = 0; k < 3; k++) {
      const x = p.getX(t + k) * mm, y = p.getY(t + k) * mm, z = p.getZ(t + k) * mm;
      const [u, v] = az >= ax && az >= ay ? [x, y] : ax >= ay ? [z, y] : [x, z];
      turned(uv, (t + k) * 2, u, v, size, deg);
    }
  }
  flat.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return flat;
}

/** (u, v) in mm → photo repeats, turned as the view's triRot does. */
function turned(out: Float32Array, i: number, u: number, v: number, size: number, deg: number) {
  const c = Math.cos((deg * Math.PI) / 180);
  const s = Math.sin((deg * Math.PI) / 180);
  out[i] = (c * u + s * v) / size;
  out[i + 1] = (c * v - s * u) / size;
}

/** UV mapping: the part's own UVs (uvMm millimetres a UV square) in photo repeats. */
function ownUv(g: THREE.BufferGeometry, size: number, deg: number, uvMm: number): THREE.BufferGeometry {
  const out = plainGeometry(g);
  const src = out.getAttribute('uv');
  const uv = new Float32Array(src.count * 2);
  for (let i = 0; i < src.count; i++) turned(uv, i * 2, src.getX(i) * uvMm, src.getY(i) * uvMm, size, deg);
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return out;
}

/** A label's patch, lifted a hair off the surface (no flicker in other
 *  programs) and its UVs squeezed into the picture's clear border, so the
 *  surface round the artwork shows through as it does in the app. */
function labelGeometry(g: THREE.BufferGeometry, w: number, h: number): THREE.BufferGeometry {
  const out = plainGeometry(g);
  const p = out.getAttribute('position');
  const n = out.getAttribute('normal');
  for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) + n.getX(i) * 0.05, p.getY(i) + n.getY(i) * 0.05, p.getZ(i) + n.getZ(i) * 0.05);
  const uv = out.getAttribute('uv');
  if (uv) for (let i = 0; i < uv.count; i++) uv.setXY(i, Math.min(1, Math.max(0, (uv.getX(i) * w + 1) / (w + 2))), Math.min(1, Math.max(0, (uv.getY(i) * h + 1) / (h + 2))));
  return out;
}

// ── Materials ─────────────────────────────────────────────────────────────

type Picture = HTMLCanvasElement | HTMLImageElement | ImageBitmap;

/** A material ready for a file: the glTF one, and what COLLADA can carry. */
interface OutMaterial {
  mat: THREE.MeshPhysicalMaterial;
  /** SketchUp: the colour picture (or none: `mat.color`). */
  picture?: Picture;
  /** OBJ / Rhino: the normal and roughness pictures too. */
  extra?: { normal?: Picture; rough?: Picture };
  /** How the part's geometry must be made for it. */
  uv: 'own' | { box: number; deg: number; mapping: 'box' | 'uv' } | { label: [number, number] };
}

async function decode(src: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = src;
  await img.decode();
  return img;
}

/** A label's picture with a clear one-pixel border: the artwork itself
 *  (print, gloss, foil) or its mark in one colour (colour fill, etched,
 *  engraved, embossed, material). */
async function labelPicture(l: SceneLabel): Promise<HTMLCanvasElement> {
  const img = await decode(l.image);
  const w = img.naturalWidth, h = img.naturalHeight;
  const c = document.createElement('canvas');
  c.width = w + 2;
  c.height = h + 2;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 1, 1);
  if (l.finish === 'print' || l.finish === 'gloss' || l.finish === 'foil') return c;
  // The mark: the artwork's own see-through parts when it has them, else dark on light (as labels.ts reads it).
  const d = g.getImageData(1, 1, w, h);
  let clear = 0;
  for (let i = 3; i < d.data.length; i += 4) if (d.data[i] < 200) clear++;
  const useAlpha = clear > d.data.length / 4 / 50;
  const col = new THREE.Color(l.finish === 'material' && l.material ? (resolved(l.material)?.color ?? '#cccccc') : labelColour(l));
  const [r, gg, b] = [col.r, col.g, col.b].map((x) => Math.round(Math.pow(x, 1 / 2.2) * 255));
  for (let i = 0; i < d.data.length; i += 4) {
    const lum = (d.data[i] * 0.299 + d.data[i + 1] * 0.587 + d.data[i + 2] * 0.114) | 0;
    const a = useAlpha ? d.data[i + 3] : Math.round((255 - lum) * (d.data[i + 3] / 255));
    d.data[i] = r;
    d.data[i + 1] = gg;
    d.data[i + 2] = b;
    d.data[i + 3] = a;
  }
  g.putImageData(d, 1, 1);
  return c;
}

const imageOf = (t: THREE.Texture | null | undefined) => (t?.image && (t.image as { width?: number }).width ? (t.image as HTMLImageElement) : null);

function photoTexture(img: HTMLImageElement | HTMLCanvasElement, srgb: boolean): THREE.Texture {
  const t = new THREE.Texture(img);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
}

/** A library material as plain PBR (photo maps kept). */
function libMaterial(m: ItemMaterial, shown: THREE.Material, name: string): OutMaterial {
  const r = resolved(m);
  if (!r) return { mat: new THREE.MeshPhysicalMaterial({ name, color: 0xcccccc, roughness: 0.5 }), uv: 'own' };
  if (r.transmission) {
    const mat = new THREE.MeshPhysicalMaterial({ name: r.name, color: new THREE.Color(r.color), metalness: 0, roughness: r.roughness, transmission: r.transmission, ior: r.ior ?? 1.5, thickness: 2, side: THREE.DoubleSide });
    return { mat, uv: 'own' };
  }
  const mat = new THREE.MeshPhysicalMaterial({
    name: r.name,
    color: new THREE.Color(r.color),
    metalness: r.metalness,
    roughness: r.roughness,
    clearcoat: r.clearcoat ?? 0,
    clearcoatRoughness: 0.1,
    sheen: r.sheen ?? 0,
    sheenColor: new THREE.Color(r.color),
    sheenRoughness: 0.8,
    side: THREE.DoubleSide,
  });
  const s = shown as THREE.MeshPhysicalMaterial;
  const col = imageOf(s.map);
  if (!r.tex || !col) return { mat, uv: 'own' };
  mat.map = photoTexture(col, true);
  const nrm = imageOf(s.normalMap);
  if (nrm) mat.normalMap = photoTexture(nrm, false);
  const rough = imageOf(s.roughnessMap);
  if (rough) mat.roughnessMap = photoTexture(rough, false);
  const metal = imageOf(s.metalnessMap);
  if (metal) mat.metalnessMap = photoTexture(metal, false);
  // Photo colour tinted by the material's colour, for SketchUp's one colour map.
  return { mat, picture: col, extra: { normal: nrm ?? undefined, rough: rough ?? undefined }, uv: { box: r.size ?? 100, deg: m.rotation ?? 0, mapping: r.mapping === 'uv' ? 'uv' : 'box' } };
}

/** Builds each material once (copies of a form in one finish share theirs). */
class Materials {
  private made = new Map<string, Promise<OutMaterial>>();
  baked = 0;
  constructor(private bake: boolean, private onBake?: (n: number) => void) {}

  of(p: Part): Promise<OutMaterial> {
    const r = p.recipe;
    const key =
      r?.t === 'label'
        ? `label:${r.label.id}:${r.label.finish}:${r.label.color ?? ''}:${JSON.stringify(r.label.material ?? null)}`
        : r?.t === 'look'
          ? r.material
            ? `lib:${JSON.stringify(r.material)}`
            : r.finish
              ? `finish:${p.flat?.id ?? p.form?.id ?? 'model'}:${JSON.stringify(r.finish)}:${r.welds}`
              : 'stainless'
          : `own:${p.shown.uuid}`;
    let m = this.made.get(key);
    if (!m) {
      m = this.make(p);
      this.made.set(key, m);
    }
    return m;
  }

  private async make(p: Part): Promise<OutMaterial> {
    const r = p.recipe;
    if (r?.t === 'label') {
      const l = r.label;
      const pic = await labelPicture(l);
      const tex = new THREE.CanvasTexture(pic);
      tex.colorSpace = THREE.SRGBColorSpace;
      const f = l.finish;
      const metalMark = f === 'etched' || f === 'engraved' || f === 'embossed';
      const mat = new THREE.MeshPhysicalMaterial({
        name: `Label ${l.name}`,
        map: tex,
        alphaTest: 0.5,
        metalness: f === 'foil' || metalMark ? 1 : 0,
        roughness: f === 'foil' ? 0.22 : f === 'gloss' ? 0.18 : f === 'etched' ? 0.62 : f === 'engraved' ? 0.4 : metalMark ? 0.22 : f === 'colour' ? 0.5 : 0.7,
        clearcoat: f === 'gloss' ? 0.8 : 0,
        side: THREE.DoubleSide,
      });
      if (f === 'material' && l.material) {
        const lib = resolved(l.material);
        if (lib) Object.assign(mat, { metalness: lib.metalness, roughness: lib.roughness, clearcoat: lib.clearcoat ?? 0 });
      }
      return { mat, picture: pic, uv: { label: [pic.width - 2, pic.height - 2] } };
    }
    if (r?.t === 'look' && r.material) return libMaterial(r.material, p.shown, p.name);
    if (r?.t === 'look' && r.finish) {
      const f = r.finish;
      // Weld method: the item's finish, else its form's own (as the view).
      const weldMethod = f.finishOpts?.weldMethod ?? p.form?.finishOpts?.weldMethod;
      const state = { look: f.look, pvd: f.pvdColor, beetleFace: f.beetleFace, showWelds: r.welds, opts: { ...f.finishOpts, weldMethod }, fillet: p.form?.render?.fillet ? 0 : p.form?.settings.weldFilletMm };
      const fg = p.form && !p.flat ? formGeometry(p.form, weldWrapped(weldMethod)) : null;
      const flat = p.flat ?? (p.form && fg ? { id: p.form.id, geom: fg, outlines: exportOutlines({ uv: fg.uv, uvSpan: p.form.mesh.uvSpan }, p.form.outline) } : null);
      if (flat && this.bake) {
        // The finish and weld baked into the form's flat-pattern maps.
        this.onBake?.(++this.baked);
        await new Promise((res) => setTimeout(res, 30));
        const maps = bakeFor(flat.geom, flat.outlines, state);
        const mat = bakedMaterials(maps, state)(maps.finish);
        return { mat, picture: maps.colour, extra: { normal: maps.normal, rough: maps.roughness }, uv: 'own' };
      }
      // A CAD part (or textures off): the finish's own surface as plain values.
      const fp = finishParams(f.look, f.finishOpts, f.pvdColor, f.beetleFace);
      const mat = new THREE.MeshPhysicalMaterial({ name: `${f.look[0].toUpperCase()}${f.look.slice(1)} finish`, color: fp.base, metalness: fp.metal, roughness: fp.rough, clearcoat: fp.coat, clearcoatRoughness: 0.1, side: THREE.DoubleSide });
      return { mat, uv: 'own' };
    }
    if (r?.t === 'look') return { mat: new THREE.MeshPhysicalMaterial({ name: 'Stainless', color: 0xd0d2d6, metalness: 1, roughness: 0.12, side: THREE.DoubleSide }), uv: 'own' };
    // A CAD part's own material from its file.
    const s = p.shown as THREE.MeshStandardMaterial & THREE.MeshPhongMaterial;
    const rough = s.roughness ?? (s.shininess !== undefined ? Math.max(0.05, 1 - Math.sqrt(s.shininess / 100)) : 0.8);
    const mat = new THREE.MeshPhysicalMaterial({
      name: s.name || 'Material',
      color: s.color ? s.color.clone() : new THREE.Color(0xcccccc),
      metalness: s.metalness ?? 0,
      roughness: rough,
      opacity: s.opacity ?? 1,
      transparent: (s.opacity ?? 1) < 1,
      vertexColors: !!s.vertexColors,
      side: THREE.DoubleSide,
    });
    const col = imageOf(s.map);
    if (col) {
      mat.map = s.map!.clone();
      mat.map.needsUpdate = true;
    }
    return { mat, picture: col ?? undefined, uv: 'own' };
  }
}

/** Each part's geometry as its material needs it, made once per source geometry and need. */
class Geometries {
  private made = new Map<string, THREE.BufferGeometry>();
  of(p: Part, m: OutMaterial): THREE.BufferGeometry {
    // Millimetres a unit of the part's geometry (a CAD file in metres too), as the view's vTriP.
    // Rounded: turned copies read 0.9999999 or 1.0000001 and were made apart.
    const mm = Math.round((new THREE.Vector3().setFromMatrixColumn(p.matrix, 0).length() || 1) * 1e4) / 1e4;
    // UV mapping as the view: a form's flat sheet (its span a UV square), a CAD
    // model 1 m a UV square; a model without UVs is laid as box.
    const uvMm = p.form || p.flat ? (p.recipe?.t === 'look' && p.recipe.span > 0 ? p.recipe.span : 300) : 1000;
    const byUv = typeof m.uv === 'object' && 'box' in m.uv && m.uv.mapping === 'uv' && !!p.geom.getAttribute('uv');
    const key = `${p.geom.uuid}|${JSON.stringify(m.uv)}|${byUv ? uvMm : mm}`;
    let g = this.made.get(key);
    if (!g) {
      g = typeof m.uv === 'string' ? plainGeometry(p.geom) : 'box' in m.uv ? (byUv ? ownUv(p.geom, m.uv.box, m.uv.deg, uvMm) : boxUv(plainGeometry(p.geom), m.uv.box, m.uv.deg, mm)) : labelGeometry(p.geom, m.uv.label[0], m.uv.label[1]);
      if (m.mat.normalMap && g.getAttribute('uv')) safeTangents(g);
      this.made.set(key, g);
    }
    return g;
  }
}

// ── KeyShot ───────────────────────────────────────────────────────────────

/** Scene point (mm, Z up) → glTF (m, Y up). */
const toGltf = (v: THREE.Vector3) => new THREE.Vector3(v.x / 1000, v.z / 1000, -v.y / 1000);

function exportCamera(name: string, position: THREE.Vector3, target: THREE.Vector3, fov: number, aspect: number, roll = 0): THREE.PerspectiveCamera {
  const cam = new THREE.PerspectiveCamera(fov, aspect, 0.01, 1000);
  cam.name = name;
  cam.position.copy(toGltf(position));
  cam.up.set(0, 1, 0);
  cam.lookAt(toGltf(target));
  if (roll) cam.rotateZ((roll * Math.PI) / 180);
  return cam;
}

/** The whole scene as one GLB for KeyShot. */
export async function sceneGlb(sp: SceneParts, bake: boolean, onBake?: (n: number) => void): Promise<ArrayBuffer> {
  const mats = new Materials(bake, onBake);
  const geoms = new Geometries();
  const root = new THREE.Group();
  root.name = sp.name;
  root.scale.setScalar(0.001);
  root.rotation.x = -Math.PI / 2;
  for (const p of sp.parts) {
    const m = await mats.of(p);
    const mesh = new THREE.Mesh(geoms.of(p, m), m.mat);
    mesh.name = p.name;
    mesh.matrixAutoUpdate = false;
    mesh.matrix.copy(p.matrix);
    root.add(mesh);
  }
  const scene = new THREE.Scene();
  scene.add(root);
  // The view as it is now, and every saved camera.
  const aspect = sp.camera?.aspect || 1.5;
  if (sp.camera) scene.add(exportCamera('Simflate view', sp.camera.position, sp.target, sp.camera.fov, aspect));
  for (const c of sp.camera ? useStudio.getState().cameras : []) {
    scene.add(exportCamera(c.name, new THREE.Vector3(...c.position), new THREE.Vector3(...c.target), c.fov, aspect, c.roll ?? 0));
  }
  const out = (await new GLTFExporter().parseAsync(scene, { binary: true, maxTextureSize: 4096 })) as ArrayBuffer;
  return out;
}

/** The environment as an equirectangular .hdr (Y up), with the light's turn
 *  and height, warmth and brightness of the Studio tab already in it. */
export async function environmentHdr(renderer: THREE.WebGLRenderer, width = 2048): Promise<{ hdr: Blob; name: string }> {
  const st = useRender.getState();
  const def = studioById(st.studio);
  const room = await studioScene(def, st.angle, st.height, st.softness, null, st.warmth);
  const cubeRT = new THREE.WebGLCubeRenderTarget(1024, { type: THREE.HalfFloatType, generateMipmaps: false });
  const cubeCam = new THREE.CubeCamera(0.1, 100, cubeRT);
  const w = width;
  const h = width / 2;
  const flat = new THREE.WebGLRenderTarget(w, h, { type: THREE.FloatType, depthBuffer: false });
  const quad = new FullScreenQuad(
    new THREE.ShaderMaterial({
      uniforms: { cube: { value: cubeRT.texture }, gain: { value: def.exposure * Math.pow(2, st.exposure) } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `uniform samplerCube cube; uniform float gain; varying vec2 vUv;
        void main() {
          float phi = (vUv.x - 0.5) * 6.28318530718;
          float th = (vUv.y - 0.5) * 3.14159265359;
          vec3 d = vec3(cos(th) * cos(phi), sin(th), cos(th) * sin(phi)); // Y up
          vec3 z = vec3(d.x, -d.z, d.y);                                  // the app's Z up
          gl_FragColor = vec4(textureCube(cube, z).rgb * gain, 1.0);
        }`,
      depthTest: false,
      depthWrite: false,
    }),
  );
  const was = renderer.getRenderTarget();
  const px = new Float32Array(w * h * 4);
  try {
    cubeCam.update(renderer, room);
    renderer.setRenderTarget(flat);
    quad.render(renderer);
    renderer.readRenderTargetPixels(flat, 0, 0, w, h, px);
  } finally {
    renderer.setRenderTarget(was);
    cubeRT.dispose();
    flat.dispose();
    quad.material.dispose();
    quad.dispose();
    room.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      for (const x of Array.isArray(m.material) ? m.material : m.material ? [m.material] : []) x.dispose();
    });
  }
  return { hdr: rgbe(px, w, h), name: def.name };
}

/** Float RGBA (GL rows, bottom first) → Radiance .hdr (top row first, flat scanlines). */
function rgbe(px: Float32Array, w: number, h: number): Blob {
  const head = new TextEncoder().encode(`#?RADIANCE\n# Simflate environment\nFORMAT=32-bit_rle_rgbe\n\n-Y ${h} +X ${w}\n`);
  const body = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const src = (h - 1 - y) * w * 4;
    for (let x = 0; x < w; x++) {
      const i = src + x * 4;
      const r = Math.max(0, px[i]), g = Math.max(0, px[i + 1]), b = Math.max(0, px[i + 2]);
      const m = Math.max(r, g, b);
      const o = (y * w + x) * 4;
      if (!(m > 1e-32) || !isFinite(m)) continue;
      const e = Math.ceil(Math.log2(m) + 1e-9);
      const k = 256 / Math.pow(2, e);
      body[o] = Math.min(255, Math.floor(r * k));
      body[o + 1] = Math.min(255, Math.floor(g * k));
      body[o + 2] = Math.min(255, Math.floor(b * k));
      body[o + 3] = e + 128;
    }
  }
  return new Blob([head, body], { type: 'image/vnd.radiance' });
}

/** The KeyShot read-me (plain words; no dashes as punctuation, Guy's rule). */
export function keyshotNotes(base: string, sp: SceneParts, envName: string): string {
  const cams = useStudio.getState().cameras.map((c) => c.name);
  return [
    `${sp.name}, exported from Simflate ${new Date().toISOString().slice(0, 10)}`,
    '',
    `1. In KeyShot: File, Import, ${base}.glb (real size, Y up).`,
    `2. Environment: drag ${base}.hdr into the view, or add it in the Environment library.`,
    `   It is "${envName}" as set in Simflate's Environment tab: the light's turn, warmth and brightness are already in it,`,
    '   so leave KeyShot\'s rotation at 0 and brightness at 1 to start from the same light.',
    `3. Cameras: "Simflate view" (the view when exported)${cams.length ? ` and ${cams.map((c) => `"${c}"`).join(', ')}` : ''}.`,
    '4. Materials: one per finish or library material. Simflate finishes have the finish and TIG weld',
    '   baked into textures on the flat pattern; library photo materials keep their photos. Labels are',
    '   their own parts, so any of them can take a KeyShot material instead.',
    '',
  ].join('\r\n');
}

// ── SketchUp (COLLADA) ────────────────────────────────────────────────────

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const num = (x: number) => (Math.abs(x) < 1e-9 ? '0' : x.toFixed(5).replace(/\.?0+$/, ''));

/** Forms over this many triangles go lighter for SketchUp (it makes a face and edges of each). */
export const SKETCHUP_FORM_TRIS = 30_000;

export async function sceneDae(sp: SceneParts, bake: boolean, base: string, onBake?: (n: number) => void): Promise<{ dae: string; images: { name: string; data: Blob; type: string }[] }> {
  const mats = new Materials(bake, onBake);
  const geoms = new Geometries();
  const lighter = new Map<THREE.BufferGeometry, Promise<THREE.BufferGeometry>>();
  const light = (g: THREE.BufferGeometry, form: boolean): Promise<THREE.BufferGeometry> => {
    const idx = g.getIndex();
    if (!form || !idx || idx.count / 3 <= SKETCHUP_FORM_TRIS || !g.getAttribute('uv')) return Promise.resolve(g);
    let p = lighter.get(g);
    if (!p) {
      p = reduceMesh({ indices: new Uint32Array(idx.array), uv: new Float32Array(g.getAttribute('uv').array), topTriangles: 0 }, new Float32Array(g.getAttribute('position').array), SKETCHUP_FORM_TRIS).then(({ geom, pos }) => {
        const out = new THREE.BufferGeometry();
        out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        out.setAttribute('uv', new THREE.BufferAttribute(geom.uv, 2));
        out.setIndex(new THREE.BufferAttribute(geom.indices, 1));
        out.computeVertexNormals();
        return out;
      });
      lighter.set(g, p);
    }
    return p;
  };

  const matIds = new Map<OutMaterial, string>();
  const geomIds = new Map<THREE.BufferGeometry, string>();
  const images: { name: string; data: Blob; type: string }[] = [];
  const effects: string[] = [];
  const materials: string[] = [];
  const geometries: string[] = [];
  const nodes: string[] = [];
  const imageLib: string[] = [];

  for (const p of sp.parts) {
    const m = await mats.of(p);
    let mid = matIds.get(m);
    if (!mid) {
      mid = `m${matIds.size}`;
      matIds.set(m, mid);
      let diffuse = `<color>${num(m.mat.color.r)} ${num(m.mat.color.g)} ${num(m.mat.color.b)} 1</color>`;
      let params = '';
      if (m.picture) {
        const file = `${base}-${mid}.png`;
        const c = document.createElement('canvas');
        c.width = m.picture.width;
        c.height = m.picture.height;
        c.getContext('2d')!.drawImage(m.picture, 0, 0);
        images.push({ name: file, data: await canvasPng(c), type: 'image/png' });
        imageLib.push(`    <image id="${mid}-img"><init_from>${esc(file)}</init_from></image>`);
        params = `<newparam sid="${mid}-surf"><surface type="2D"><init_from>${mid}-img</init_from></surface></newparam><newparam sid="${mid}-samp"><sampler2D><source>${mid}-surf</source></sampler2D></newparam>`;
        diffuse = `<texture texture="${mid}-samp" texcoord="UVSET0"/>`;
      }
      const shine = Math.round(Math.max(2, (1 - m.mat.roughness) * 100));
      const alpha = m.mat.transmission > 0 ? `<transparency><float>${num(1 - m.mat.transmission * 0.7)}</float></transparency>` : '';
      effects.push(`    <effect id="${mid}-fx"><profile_COMMON>${params}<technique sid="common"><phong><diffuse>${diffuse}</diffuse><specular><color>0.5 0.5 0.5 1</color></specular><shininess><float>${shine}</float></shininess>${alpha}</phong></technique></profile_COMMON></effect>`);
      materials.push(`    <material id="${mid}" name="${esc(m.mat.name || mid)}"><instance_effect url="#${mid}-fx"/></material>`);
    }
    const g = await light(geoms.of(p, m), !!(p.form || p.flat) && p.recipe?.t !== 'label');
    let gid = geomIds.get(g);
    if (!gid) {
      gid = `g${geomIds.size}`;
      geomIds.set(g, gid);
      geometries.push(daeGeometry(g, gid, p.name));
    }
    const e = p.matrix.clone().transpose().elements; // COLLADA matrices are row by row
    nodes.push(
      `      <node id="n${nodes.length}" name="${esc(p.name)}"><matrix>${Array.from(e, num).join(' ')}</matrix><instance_geometry url="#${gid}"><bind_material><technique_common><instance_material symbol="mat" target="#${mid}"><bind_vertex_input semantic="UVSET0" input_semantic="TEXCOORD" input_set="0"/></instance_material></technique_common></bind_material></instance_geometry></node>`,
    );
  }
  const now = new Date().toISOString();
  const dae = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">',
    `  <asset><contributor><authoring_tool>Simflate</authoring_tool></contributor><created>${now}</created><modified>${now}</modified><unit name="millimeter" meter="0.001"/><up_axis>Z_UP</up_axis></asset>`,
    ...(imageLib.length ? ['  <library_images>', ...imageLib, '  </library_images>'] : []),
    '  <library_effects>',
    ...effects,
    '  </library_effects>',
    '  <library_materials>',
    ...materials,
    '  </library_materials>',
    '  <library_geometries>',
    ...geometries,
    '  </library_geometries>',
    '  <library_visual_scenes>',
    `    <visual_scene id="scene" name="${esc(sp.name)}">`,
    ...nodes,
    '    </visual_scene>',
    '  </library_visual_scenes>',
    '  <scene><instance_visual_scene url="#scene"/></scene>',
    '</COLLADA>',
    '',
  ].join('\n');
  return { dae, images };
}

function daeGeometry(g: THREE.BufferGeometry, id: string, name: string): string {
  const p = g.getAttribute('position');
  const n = g.getAttribute('normal');
  const uv = g.getAttribute('uv');
  const P: string[] = [];
  const N: string[] = [];
  const T: string[] = [];
  for (let i = 0; i < p.count; i++) {
    P.push(`${num(p.getX(i))} ${num(p.getY(i))} ${num(p.getZ(i))}`);
    N.push(`${num(n.getX(i))} ${num(n.getY(i))} ${num(n.getZ(i))}`);
    T.push(uv ? `${num(uv.getX(i))} ${num(uv.getY(i))}` : '0 0');
  }
  const idx = g.getIndex();
  const tri: string[] = [];
  const count = idx ? idx.count : p.count;
  for (let k = 0; k < count; k++) {
    const v = idx ? idx.getX(k) : k;
    tri.push(`${v} ${v} ${v}`);
  }
  const src = (sid: string, list: string[], stride: number, names: string) =>
    `<source id="${id}-${sid}"><float_array id="${id}-${sid}-a" count="${list.length * stride}">${list.join(' ')}</float_array><technique_common><accessor source="#${id}-${sid}-a" count="${list.length}" stride="${stride}">${names
      .split('')
      .map((c) => `<param name="${c}" type="float"/>`)
      .join('')}</accessor></technique_common></source>`;
  return `    <geometry id="${id}" name="${esc(name)}"><mesh>${src('p', P, 3, 'XYZ')}${src('n', N, 3, 'XYZ')}${src('t', T, 2, 'ST')}<vertices id="${id}-v"><input semantic="POSITION" source="#${id}-p"/></vertices><triangles material="mat" count="${count / 3}"><input semantic="VERTEX" source="#${id}-v" offset="0"/><input semantic="NORMAL" source="#${id}-n" offset="1"/><input semantic="TEXCOORD" source="#${id}-t" offset="2" set="0"/><p>${tri.join(' ')}</p></triangles></mesh></geometry>`;
}

// ── STEP and STL ──────────────────────────────────────────────────────────

/** Forms go to STEP at about this many triangles (a faceted face per triangle). */
export const STEP_FORM_TRIS = 25_000;

/** Every solid part (labels left out) placed in the scene, in mm. */
async function placedSolids(sp: SceneParts, formTris: number | null): Promise<StepBody[]> {
  const out: StepBody[] = [];
  const reduced = new Map<THREE.BufferGeometry, Promise<{ pos: Float32Array; indices: Uint32Array }>>();
  for (const p of sp.parts) {
    if (p.label) continue;
    const g = p.geom;
    const posA = g.getAttribute('position');
    const idxA = g.getIndex();
    let local: Promise<{ pos: Float32Array; indices: Uint32Array }>;
    const tris = idxA ? idxA.count / 3 : posA.count / 3;
    if (formTris && (p.form || p.flat) && idxA && tris > formTris && g.getAttribute('uv')) {
      let r = reduced.get(g);
      if (!r) {
        r = reduceMesh({ indices: new Uint32Array(idxA.array), uv: new Float32Array(g.getAttribute('uv').array), topTriangles: 0 }, new Float32Array(posA.array), formTris).then(({ geom, pos }) => ({ pos, indices: geom.indices }));
        reduced.set(g, r);
      }
      local = r;
    } else {
      const pos = new Float32Array(posA.count * 3);
      for (let i = 0; i < posA.count; i++) pos.set([posA.getX(i), posA.getY(i), posA.getZ(i)], i * 3);
      const indices = idxA ? new Uint32Array(idxA.array) : Uint32Array.from({ length: posA.count }, (_, i) => i);
      local = Promise.resolve({ pos, indices });
    }
    const { pos, indices } = await local;
    const placed = new Float32Array(pos.length);
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.length; i += 3) {
      v.set(pos[i], pos[i + 1], pos[i + 2]).applyMatrix4(p.matrix);
      placed[i] = v.x;
      placed[i + 1] = v.y;
      placed[i + 2] = v.z;
    }
    // A mirrored placement turns the faces inside out: turn them back.
    if (p.matrix.determinant() < 0) for (let t = 0; t < indices.length; t += 3) [indices[t + 1], indices[t + 2]] = [indices[t + 2], indices[t + 1]];
    out.push({ name: p.name, pos: placed, indices });
  }
  return out;
}

export async function sceneStep(sp: SceneParts): Promise<string> {
  flatSizeCheck(sp, 'STEP', STEP_FORM_TRIS ?? undefined);
  return buildStepBodies(await placedSolids(sp, STEP_FORM_TRIS), sp.name);
}

export async function sceneStl(sp: SceneParts): Promise<ArrayBuffer> {
  flatSizeCheck(sp, 'STL');
  const bodies = await placedSolids(sp, null);
  const tris = bodies.reduce((s, b) => s + b.indices.length / 3, 0);
  const buf = new ArrayBuffer(84 + tris * 50);
  const dv = new DataView(buf);
  const tag = `Simflate STL (mm) ${sp.name}`.slice(0, 80);
  for (let i = 0; i < tag.length; i++) dv.setUint8(i, tag.charCodeAt(i) & 0x7f);
  dv.setUint32(80, tris, true);
  let o = 84;
  for (const { pos, indices } of bodies) {
    for (let t = 0; t < indices.length; t += 3) {
      const v = [indices[t] * 3, indices[t + 1] * 3, indices[t + 2] * 3];
      const ux = pos[v[1]] - pos[v[0]], uy = pos[v[1] + 1] - pos[v[0] + 1], uz = pos[v[1] + 2] - pos[v[0] + 2];
      const wx = pos[v[2]] - pos[v[0]], wy = pos[v[2] + 1] - pos[v[0] + 1], wz = pos[v[2] + 2] - pos[v[0] + 2];
      let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l;
      ny /= l;
      nz /= l;
      for (const x of [nx, ny, nz]) {
        dv.setFloat32(o, x, true);
        o += 4;
      }
      for (const vi of v)
        for (let k = 0; k < 3; k++) {
          dv.setFloat32(o, pos[vi + k], true);
          o += 4;
        }
      o += 2;
    }
  }
  return buf;
}

// ── OBJ, 3MF and Rhino ────────────────────────────────────────────────────

/** One part in scene space (mm, Z up), with its material. */
interface Placed {
  name: string;
  /** The scene item's name (Rhino layer). */
  group: string;
  out: OutMaterial;
  pos: Float32Array;
  nrm: Float32Array;
  uv: Float32Array | null;
  indices: Uint32Array;
  label: boolean;
}

/** Formats that write every placed copy in full stop before they run out of memory
 *  (s51: a ring of 288 placed panels, ~10 million triangles, crashed the window). */
const FLAT_TRI_LIMIT = 3_000_000;
function flatSizeCheck(sp: SceneParts, format: string, perForm?: number) {
  let tris = 0;
  for (const p of sp.parts) {
    const n = (p.geom.index ? p.geom.index.count : p.geom.getAttribute('position').count) / 3;
    tris += perForm && p.form ? Math.min(n, perForm) : n;
  }
  if (tris > FLAT_TRI_LIMIT)
    throw new Error(`This scene is ${(tris / 1e6).toFixed(1)} million triangles as one ${format} (every placed copy is written in full), more than the ${FLAT_TRI_LIMIT / 1e6} million that fit. Use Rhino (.3dm: repeated forms go in once, as blocks) or KeyShot (.glb), or export a smaller scene.`);
}

async function placedParts(sp: SceneParts, bake: boolean, withLabels: boolean, onBake?: (n: number) => void): Promise<Placed[]> {
  const mats = new Materials(bake, onBake);
  const geoms = new Geometries();
  const out: Placed[] = [];
  for (const p of sp.parts) {
    if (p.label && !withLabels) continue;
    const m = await mats.of(p);
    out.push(bakePart(p, m, geoms.of(p, m)));
  }
  return out;
}

/** One part's geometry in scene space (matrix applied), or in its own space (matrix null: a block's). */
function bakePart(p: Part, m: OutMaterial, g: THREE.BufferGeometry, matrix: THREE.Matrix4 | null = p.matrix): Placed {
  const nm = new THREE.Matrix3();
  const v = new THREE.Vector3();
  {
    const pa = g.getAttribute('position');
    const na = g.getAttribute('normal');
    const ua = g.getAttribute('uv');
    const pos = new Float32Array(pa.count * 3);
    const nrm = new Float32Array(pa.count * 3);
    if (matrix) nm.getNormalMatrix(matrix);
    for (let i = 0; i < pa.count; i++) {
      v.fromBufferAttribute(pa, i);
      if (matrix) v.applyMatrix4(matrix);
      pos[i * 3] = v.x;
      pos[i * 3 + 1] = v.y;
      pos[i * 3 + 2] = v.z;
      v.fromBufferAttribute(na, i);
      if (matrix) v.applyMatrix3(nm).normalize();
      nrm[i * 3] = v.x;
      nrm[i * 3 + 1] = v.y;
      nrm[i * 3 + 2] = v.z;
    }
    let uv: Float32Array | null = null;
    if (ua) {
      uv = new Float32Array(ua.count * 2);
      for (let i = 0; i < ua.count; i++) {
        uv[i * 2] = ua.getX(i);
        uv[i * 2 + 1] = ua.getY(i);
      }
    }
    const idx = g.getIndex();
    const indices = new Uint32Array(idx ? idx.count : pa.count);
    for (let k = 0; k < indices.length; k++) indices[k] = idx ? idx.getX(k) : k;
    if (matrix && matrix.determinant() < 0) for (let t = 0; t < indices.length; t += 3) [indices[t + 1], indices[t + 2]] = [indices[t + 2], indices[t + 1]];
    return { name: p.name, group: p.name.replace(/ \d+$/, ''), out: m, pos, nrm, uv, indices, label: p.label };
  }
}

/** The pictures the materials use, each saved once: its file name. */
class Pictures {
  private names = new Map<Picture, string>();
  files: { name: string; data: Blob; type: string }[] = [];
  constructor(private base: string) {}
  async of(pic: Picture | undefined, kind: string): Promise<string | null> {
    if (!pic) return null;
    let n = this.names.get(pic);
    if (!n) {
      n = `${this.base}-${this.names.size + 1}-${kind}.png`;
      this.names.set(pic, n);
      const c = document.createElement('canvas');
      c.width = pic.width;
      c.height = pic.height;
      c.getContext('2d')!.drawImage(pic, 0, 0);
      this.files.push({ name: n, data: await canvasPng(c), type: 'image/png' });
    }
    return n;
  }
}

const matName = (m: OutMaterial, i: number) => `${(m.mat.name || 'Material').replace(/[^\w.-]+/g, '_')}_${i + 1}`;
const objName = (s: string) => s.replace(/\s+/g, '_');

/** OBJ + MTL in mm (Z up, as Rhino and KeyShot read it), maps beside them. */
export async function sceneObj(sp: SceneParts, bake: boolean, base: string, onBake?: (n: number) => void): Promise<{ obj: string; mtl: string; images: { name: string; data: Blob; type: string }[] }> {
  flatSizeCheck(sp, 'OBJ');
  const parts = await placedParts(sp, bake, true, onBake);
  const pics = new Pictures(base);
  const ids = new Map<OutMaterial, string>();
  const mtl: string[] = ['# Simflate scene materials (PBR values as Pr and Pm)'];
  for (const p of parts) {
    if (ids.has(p.out)) continue;
    const id = matName(p.out, ids.size);
    ids.set(p.out, id);
    const m = p.out.mat;
    const c = m.color;
    mtl.push('', `newmtl ${id}`, `Kd ${num(c.r)} ${num(c.g)} ${num(c.b)}`, 'Ka 0 0 0', `Ks ${m.metalness > 0.5 ? '0.9 0.9 0.9' : '0.04 0.04 0.04'}`, `Ns ${Math.round((1 - m.roughness) * 900 + 10)}`, `Pr ${num(m.roughness)}`, `Pm ${num(m.metalness)}`);
    if (m.transmission > 0) mtl.push(`d ${num(1 - m.transmission * 0.8)}`, `Ni ${num(m.ior)}`);
    const col = await pics.of(p.out.picture, 'colour');
    if (col) mtl.push(`map_Kd ${col}`);
    if (col && m.alphaTest > 0) mtl.push(`map_d -imfchan m ${col}`);
    const rough = await pics.of(p.out.extra?.rough, 'roughness');
    if (rough) mtl.push(`map_Pr ${rough}`);
    const nrm = await pics.of(p.out.extra?.normal, 'normal');
    if (nrm) mtl.push(`norm ${nrm}`, `map_Bump ${nrm}`);
  }
  const L: string[] = [`# Simflate scene "${sp.name}", millimetres, Z up`, `mtllib ${base}.mtl`];
  let off = 1;
  for (const p of parts) {
    L.push(`o ${objName(p.name)}`, `g ${objName(p.name)}`, `usemtl ${ids.get(p.out)}`);
    const n = p.pos.length / 3;
    for (let i = 0; i < n; i++) L.push(`v ${num(p.pos[i * 3])} ${num(p.pos[i * 3 + 1])} ${num(p.pos[i * 3 + 2])}`);
    for (let i = 0; i < n; i++) L.push(`vn ${num(p.nrm[i * 3])} ${num(p.nrm[i * 3 + 1])} ${num(p.nrm[i * 3 + 2])}`);
    if (p.uv) for (let i = 0; i < n; i++) L.push(`vt ${num(p.uv[i * 2])} ${num(p.uv[i * 2 + 1])}`);
    for (let t = 0; t < p.indices.length; t += 3) {
      const [a, b, c] = [p.indices[t] + off, p.indices[t + 1] + off, p.indices[t + 2] + off];
      L.push(p.uv ? `f ${a}/${a}/${a} ${b}/${b}/${b} ${c}/${c}/${c}` : `f ${a}//${a} ${b}//${b} ${c}//${c}`);
    }
    off += n;
  }
  return { obj: L.join('\n') + '\n', mtl: mtl.join('\n') + '\n', images: pics.files };
}

/** A material's colour as seen: its picture's average (a baked finish) times its colour. */
function meanColour(m: OutMaterial): THREE.Color {
  const pic = m.picture;
  if (!pic) return m.mat.color.clone();
  const c = document.createElement('canvas');
  c.width = c.height = 16;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(pic, 0, 0, 16, 16);
  const d = g.getImageData(0, 0, 16, 16).data;
  let r = 0, gg = 0, b = 0, n = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 128) continue;
    r += d[i];
    gg += d[i + 1];
    b += d[i + 2];
    n++;
  }
  if (!n) return m.mat.color.clone();
  return new THREE.Color().setRGB(r / n / 255, gg / n / 255, b / n / 255, THREE.SRGBColorSpace).multiply(m.mat.color);
}

/** Points at the same spot joined (a printer wants closed solids, not UV seams). */
function welded(p: Placed): { pos: number[]; tri: number[] } {
  const key = new Map<string, number>();
  const pos: number[] = [];
  const map = new Int32Array(p.pos.length / 3);
  for (let i = 0; i < map.length; i++) {
    const k = `${Math.round(p.pos[i * 3] * 1e3)},${Math.round(p.pos[i * 3 + 1] * 1e3)},${Math.round(p.pos[i * 3 + 2] * 1e3)}`;
    let j = key.get(k);
    if (j === undefined) {
      j = pos.length / 3;
      key.set(k, j);
      pos.push(p.pos[i * 3], p.pos[i * 3 + 1], p.pos[i * 3 + 2]);
    }
    map[i] = j;
  }
  const tri: number[] = [];
  for (let t = 0; t < p.indices.length; t += 3) {
    const a = map[p.indices[t]], b = map[p.indices[t + 1]], c = map[p.indices[t + 2]];
    if (a !== b && b !== c && a !== c) tri.push(a, b, c);
  }
  return { pos, tri };
}

/** 3MF for printing: one object per part, mm, each with its colour (labels left out). */
export async function scene3mf(sp: SceneParts, bake: boolean, onBake?: (n: number) => void): Promise<Uint8Array> {
  flatSizeCheck(sp, '3MF');
  const { zipSync, strToU8 } = await import('three/examples/jsm/libs/fflate.module.js');
  const parts = await placedParts(sp, bake, false, onBake);
  const colours = new Map<OutMaterial, number>();
  const bases: string[] = [];
  for (const p of parts) {
    if (colours.has(p.out)) continue;
    colours.set(p.out, bases.length);
    bases.push(`      <base name="${esc(p.out.mat.name || 'Material')}" displaycolor="#${meanColour(p.out).getHexString().toUpperCase()}" />`);
  }
  const objects: string[] = [];
  const items: string[] = [];
  parts.forEach((p, k) => {
    const id = k + 2;
    const { pos, tri } = welded(p);
    const V: string[] = [];
    for (let i = 0; i < pos.length; i += 3) V.push(`<vertex x="${num(pos[i])}" y="${num(pos[i + 1])}" z="${num(pos[i + 2])}"/>`);
    const T: string[] = [];
    for (let i = 0; i < tri.length; i += 3) T.push(`<triangle v1="${tri[i]}" v2="${tri[i + 1]}" v3="${tri[i + 2]}"/>`);
    objects.push(`    <object id="${id}" name="${esc(p.name)}" type="model" pid="1" pindex="${colours.get(p.out)}"><mesh><vertices>${V.join('')}</vertices><triangles>${T.join('')}</triangles></mesh></object>`);
    items.push(`    <item objectid="${id}"/>`);
  });
  const model = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<model unit="millimeter" xml:lang="en-GB" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">',
    `  <metadata name="Title">${esc(sp.name)}</metadata>`,
    '  <metadata name="Application">Simflate</metadata>',
    '  <resources>',
    '    <basematerials id="1">',
    ...bases,
    '    </basematerials>',
    ...objects,
    '  </resources>',
    '  <build>',
    ...items,
    '  </build>',
    '</model>',
    '',
  ].join('\n');
  const types =
    '<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>\n';
  const rels =
    '<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>\n';
  return zipSync({ '[Content_Types].xml': strToU8(types), '_rels/.rels': strToU8(rels), '3D/3dmodel.model': strToU8(model) }, { level: 6 });
}

/** Rhino .3dm: a mesh per part on a layer per scene item, PBR materials
 *  (maps as files beside it; Rhino finds them in the model's folder), the
 *  cameras as named views. */
export async function scene3dm(sp: SceneParts, bake: boolean, base: string, onBake?: (n: number) => void): Promise<{ file: Uint8Array; images: { name: string; data: Blob; type: string }[] }> {
  const [{ default: rhino3dm }, { default: wasmUrl }] = await Promise.all([import('rhino3dm/rhino3dm.module.js'), import('rhino3dm/rhino3dm.wasm?url')]);
  const rh = await rhino3dm({ locateFile: () => wasmUrl });
  // A form or model placed more than once goes in once, as a block, and each copy is a
  // block instance (s51: 288 ring panels written in full ran the window out of memory).
  const mats = new Materials(bake, onBake);
  const geoms = new Geometries();
  const src: { p: Part; m: OutMaterial; g: THREE.BufferGeometry }[] = [];
  for (const p of sp.parts) {
    const m = await mats.of(p);
    src.push({ p, m, g: geoms.of(p, m) });
  }
  const matNo = new Map<OutMaterial, number>();
  const keyOf = (x: (typeof src)[number]) => {
    if (!matNo.has(x.m)) matNo.set(x.m, matNo.size);
    // A form by its id (copies of one form can hold separate, identical meshes: 3 forms
    // came out as 9 blocks), anything else by its geometry.
    const what = x.p.form && !x.p.label ? `form:${x.p.form.id}:${x.g.getAttribute('position').count}` : x.g.uuid;
    return `${what}|${matNo.get(x.m)}`;
  };
  const uses = new Map<string, number>();
  for (const x of src) uses.set(keyOf(x), (uses.get(keyOf(x)) ?? 0) + 1);
  const pics = new Pictures(base);
  const doc = new rh.File3dm();
  doc.applicationName = 'Simflate';
  doc.settings().modelUnitSystem = rh.UnitSystem.Millimeters;
  const layerOf = new Map<string, number>();
  const matOf = new Map<OutMaterial, number>();
  const to255 = (c: THREE.Color) => {
    const s = c.clone().convertLinearToSRGB();
    return { r: Math.round(s.r * 255), g: Math.round(s.g * 255), b: Math.round(s.b * 255), a: 255 };
  };
  const idefs = new Map<string, string>();
  const meshOf = (p: Placed) => {
    const mesh = new rh.Mesh();
    const vs = mesh.vertices();
    const ns = mesh.normals();
    const ts = mesh.textureCoordinates();
    const n = p.pos.length / 3;
    for (let i = 0; i < n; i++) {
      vs.add(p.pos[i * 3], p.pos[i * 3 + 1], p.pos[i * 3 + 2]);
      ns.add(p.nrm[i * 3], p.nrm[i * 3 + 1], p.nrm[i * 3 + 2]);
      if (p.uv) ts.add(p.uv[i * 2], p.uv[i * 2 + 1]);
    }
    const fs = mesh.faces();
    for (let t = 0; t < p.indices.length; t += 3) fs.addTriFace(p.indices[t], p.indices[t + 1], p.indices[t + 2]);
    return mesh;
  };
  for (const x of src) {
    const key = keyOf(x);
    const block = (uses.get(key) ?? 0) > 1;
    // Placed in the scene (used once), or in its own space for the block (made once).
    const p: Placed = block && idefs.has(key) ? { name: x.p.name, group: x.p.name.replace(/ \d+$/, ''), out: x.m, pos: new Float32Array(0), nrm: new Float32Array(0), uv: null, indices: new Uint32Array(0), label: x.p.label } : bakePart(x.p, x.m, x.g, block ? null : x.p.matrix);
    let li = layerOf.get(p.group);
    if (li === undefined) {
      const layer = new rh.Layer();
      layer.name = p.group.replace(/[^\w .()-]+/g, '_');
      doc.layers().add(layer);
      li = layerOf.size;
      layerOf.set(p.group, li);
    }
    let mi = matOf.get(p.out);
    if (mi === undefined) {
      const m = p.out.mat;
      const mat = new rh.Material();
      mat.name = m.name || 'Material';
      mat.diffuseColor = to255(meanColour(p.out)) as unknown as number[];
      const col = await pics.of(p.out.picture, 'colour');
      if (col) mat.setBitmapTextureFilename(col);
      const nrm = await pics.of(p.out.extra?.normal, 'normal');
      if (nrm) mat.setBumpTextureFilename(nrm);
      if (m.alphaTest > 0 && col) mat.setTransparencyTextureFilename(col);
      mat.toPhysicallyBased();
      const pb = mat.physicallyBased();
      pb.baseColor = { r: m.color.r, g: m.color.g, b: m.color.b, a: 1 };
      pb.metallic = m.metalness;
      pb.roughness = m.roughness;
      pb.clearcoat = m.clearcoat;
      pb.clearcoatRoughness = m.clearcoatRoughness;
      if (m.transmission > 0) pb.opacity = 1 - m.transmission;
      doc.materials().add(mat);
      mi = matOf.size;
      matOf.set(p.out, mi);
    }
    const a = new rh.ObjectAttributes();
    a.name = p.name;
    a.layerIndex = li;
    a.materialSource = rh.ObjectMaterialSource.MaterialFromObject;
    a.materialIndex = mi;
    if (!block) {
      doc.objects().add(meshOf(p), a);
      continue;
    }
    let idef = idefs.get(key);
    if (!idef) {
      const ma = new rh.ObjectAttributes();
      ma.layerIndex = li;
      ma.materialSource = rh.ObjectMaterialSource.MaterialFromObject;
      ma.materialIndex = mi;
      const i = doc.instanceDefinitions().add(`${p.group} ${idefs.size + 1}`.replace(/[^\w .()-]+/g, '_'), '', '', '', [0, 0, 0], [meshOf(p)], [ma]);
      idef = doc.instanceDefinitions().get(i).id as string;
      idefs.set(key, idef);
    }
    // Rhino's transform, row and column, from three's column-major matrix.
    const xf = new rh.Transform(1.0) as unknown as Record<string, number>;
    const e = x.p.matrix.elements;
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) xf[`m${r}${c}`] = e[c * 4 + r];
    const Ref = (rh as unknown as { InstanceReference: new (id: string, xform: unknown) => unknown }).InstanceReference;
    doc.objects().addInstanceObject(new Ref(idef, xf) as never, a);
  }
  // Cameras as named views (the lens as on a 35 mm camera, from the view's height).
  const view = (name: string, at: THREE.Vector3, target: THREE.Vector3, fov: number) => {
    const vp = new rh.ViewportInfo();
    vp.changeToPerspectiveProjection(at.distanceTo(target), true, 50);
    vp.setCameraLocation([at.x, at.y, at.z]);
    vp.setCameraDirection([target.x - at.x, target.y - at.y, target.z - at.z]);
    vp.setCameraUp([0, 0, 1]);
    vp.camera35mmLensLength = 12 / Math.tan((fov * Math.PI) / 360);
    const vi = new rh.ViewInfo();
    vi.name = name;
    // Its types list no argument, but it takes the viewport (checked: the view reads back).
    (vi as unknown as { setViewport(v: unknown): void }).setViewport(vp);
    doc.namedViews().add(vi);
  };
  if (sp.camera) view('Simflate view', sp.camera.position, sp.target, sp.camera.fov);
  for (const c of sp.camera ? useStudio.getState().cameras : []) view(c.name, new THREE.Vector3(...c.position), new THREE.Vector3(...c.target), c.fov);
  const file = doc.toByteArray();
  return { file, images: pics.files };
}
