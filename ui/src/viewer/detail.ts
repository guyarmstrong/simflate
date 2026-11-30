// Detail levels for placed forms. A smooth form is ~146k triangles; a scene of
// hundreds of copies can't draw them all at full detail on an ordinary PC.
// Each form gets coarser copies (about 25k, 6k and 1.5k triangles), made with
// meshoptimizer as extra index lists over the SAME vertex buffers (the graphics
// chip holds the points once). Each placed copy then shows the coarsest level
// that still looks the same at its size on screen. The final Render (and the
// quick PNG) force full detail.

import * as THREE from 'three';
import { MeshoptSimplifier } from 'meshoptimizer';

/** Triangle counts of the coarser levels (the full mesh is level 0). */
export const DETAIL_TARGETS = [25_000, 6_000, 1_500];

/** About this many triangles per pixel of the form's height on screen, squared: ~1 triangle per 6–7 px². */
const TRIS_PER_PX2 = 0.15;

/** Built levels per full geometry: [full, coarser…]. */
const levels = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry[]>();
const building = new WeakSet<THREE.BufferGeometry>();
let readyTick = 0;

/** Bumps each time a form's levels finish building (the view redraws). */
export function detailTick(): number {
  return readyTick;
}

/** Levels made elsewhere (the Web 3D preview packs them): used as they are, nothing built. */
export function presetLevels(g: THREE.BufferGeometry, coarser: THREE.BufferGeometry[]) {
  levels.set(g, [g, ...coarser]);
}

/** The levels of `g` when built; starts building them in the background otherwise. */
function levelsOf(g: THREE.BufferGeometry): THREE.BufferGeometry[] | null {
  const had = levels.get(g);
  if (had) return had;
  if (!building.has(g)) {
    building.add(g);
    void build(g);
  }
  return null;
}

async function build(g: THREE.BufferGeometry) {
  await MeshoptSimplifier.ready;
  const index = g.getIndex();
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const nrm = g.getAttribute('normal') as THREE.BufferAttribute | undefined;
  const uv = g.getAttribute('uv') as THREE.BufferAttribute | undefined;
  if (!index) return;
  const tris = index.count / 3;
  const out: THREE.BufferGeometry[] = [g];
  // Any form with a coarser level to gain gets them (session 47: the Ship Atrium's
  // smooth leaves, ~37k triangles, sat just under 1.5 × 25k and had none, so every
  // shadow direction drew all 3.8 M triangles).
  if (tris <= DETAIL_TARGETS[DETAIL_TARGETS.length - 1] * 1.5) {
    levels.set(g, out);
    return;
  }
  const n = pos.count;
  const position = toFloat32(pos);
  // Normal and UV weighed in, as in io/reduce.ts: the shading and the finish's pattern stay put.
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
  let src: Uint32Array = new Uint32Array(index.array as ArrayLike<number>);
  for (const target of DETAIL_TARGETS) {
    // One level per frame: the view stays smooth while a new form's levels build.
    await new Promise((r) => setTimeout(r, 0));
    if (src.length / 3 <= target * 1.3) continue;
    const [idx] = MeshoptSimplifier.simplifyWithAttributes(src, position, 3, attr, 5, [0.5, 0.5, 1, 1, 1], null, target * 3, 1, []);
    if (idx.length < 3) break;
    const lg = new THREE.BufferGeometry();
    for (const [name, a] of Object.entries(g.attributes)) lg.setAttribute(name, a);
    lg.setIndex(new THREE.BufferAttribute(idx, 1));
    lg.boundingBox = g.boundingBox;
    lg.boundingSphere = g.boundingSphere;
    out.push(lg);
    // The next level from this one: quicker, and the same shape.
    src = idx;
  }
  levels.set(g, out);
  readyTick++;
}

function toFloat32(a: THREE.BufferAttribute): Float32Array {
  if (a.array instanceof Float32Array && a.itemSize === 3) return a.array;
  const f = new Float32Array(a.count * 3);
  for (let i = 0; i < a.count; i++) f.set([a.getX(i), a.getY(i), a.getZ(i)], 3 * i);
  return f;
}

/** Ready for culling: a bounding sphere a little bigger than the mesh (the weld and thickness are drawn round it). */
export function prepareBounds(g: THREE.BufferGeometry) {
  if (!g.boundingBox) g.computeBoundingBox();
  if (g.userData.cullReady) return;
  g.computeBoundingSphere();
  const s = g.boundingSphere!;
  s.radius = s.radius * 1.02 + 5;
  g.userData.cullReady = true;
}

/** One placed copy of a form: shows the level that suits its size on screen. */
export class FormLOD extends THREE.LOD {
  /** Render and the quick PNG: every copy at full detail. */
  static full = false;
  /** Triangles per px² of the form's height on screen (the Web 3D preview asks for fewer: session 41). */
  static density = TRIS_PER_PX2;
  /** The canvas drawn into (its pixel height sets the level). */
  static canvas: HTMLCanvasElement | null = null;
  /** Shadow maps (envShadow.ts, session 47): drawn through a flat (orthographic)
   *  camera this many px across, each copy at the level that suits its size there
   *  (they came in at full detail: 40 ms a direction on the Ship Atrium scene). */
  static mapPx: number | null = null;

  readonly geom: THREE.BufferGeometry;
  readonly fullMesh: THREE.Mesh;
  private material: THREE.Material;
  private built = false;
  private level = 0;
  private _shown = 0;

  /** The level last drawn (0 = full detail). */
  getCurrentLevel(): number {
    return this._shown;
  }

  constructor(geom: THREE.BufferGeometry, material: THREE.Material) {
    super();
    this.geom = geom;
    this.material = material;
    prepareBounds(geom);
    this.fullMesh = this.makeMesh(geom);
    this.addLevel(this.fullMesh, 0);
  }

  private makeMesh(g: THREE.BufferGeometry): THREE.Mesh {
    const m = new THREE.Mesh(g, this.material);
    m.castShadow = true;
    return m;
  }

  setMaterial(m: THREE.Material) {
    if (m === this.material) return;
    this.material = m;
    for (const l of this.levels) (l.object as THREE.Mesh).material = m;
  }

  /** Picked by the size it covers on screen, not by distance alone (lens and size count too). */
  update(camera: THREE.Camera) {
    if (!this.built) {
      const ls = levelsOf(this.geom);
      if (ls) {
        this.built = true;
        for (let i = 1; i < ls.length; i++) this.addLevel(this.makeMesh(ls[i]), i);
        // Place the new levels now: this frame's matrices were worked out before
        // they existed (drawn at the origin for a frame; the Web 3D preview,
        // which draws only on change, kept that frame).
        this.updateWorldMatrix(false, true);
        this.level = -1;
      }
    }
    const lv = this.levels;
    let want = 0;
    if (!FormLOD.full && lv.length > 1 && (camera as THREE.PerspectiveCamera).isPerspectiveCamera) {
      const cam = camera as THREE.PerspectiveCamera;
      const sphere = this.geom.boundingSphere!;
      const c = _v.copy(sphere.center).applyMatrix4(this.matrixWorld);
      const r = sphere.radius * this.matrixWorld.getMaxScaleOnAxis();
      const d = Math.max(c.distanceTo(_cam.setFromMatrixPosition(cam.matrixWorld)) - r, 1e-3);
      const px = FormLOD.canvas?.height ?? 1080;
      const heightPx = ((2 * r) / (2 * d * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2))) * px * cam.zoom;
      const tris = heightPx * heightPx * FormLOD.density;
      // The coarsest level with at least that many triangles.
      want = lv.length - 1;
      while (want > 0 && triangles(lv[want].object) < tris) want--;
    } else if (FormLOD.mapPx && lv.length > 1 && (camera as THREE.OrthographicCamera).isOrthographicCamera) {
      const cam = camera as THREE.OrthographicCamera;
      const r = this.geom.boundingSphere!.radius * this.matrixWorld.getMaxScaleOnAxis();
      const heightPx = ((2 * r) / Math.max((cam.top - cam.bottom) / cam.zoom, 1e-6)) * FormLOD.mapPx;
      const tris = heightPx * heightPx * FormLOD.density;
      want = lv.length - 1;
      while (want > 0 && triangles(lv[want].object) < tris) want--;
    }
    this._shown = want;
    if (want !== this.level) {
      lv.forEach((l, i) => (l.object.visible = i === want));
      this.level = want;
    }
  }
}

function triangles(o: THREE.Object3D): number {
  const g = (o as THREE.Mesh).geometry;
  return (g.index?.count ?? 0) / 3;
}

const _v = new THREE.Vector3();
const _cam = new THREE.Vector3();

if (import.meta.env.DEV) Object.assign(window, { __detail: FormLOD });
