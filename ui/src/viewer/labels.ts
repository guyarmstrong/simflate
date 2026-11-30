// Labels on scene items (session 39, Guy; KeyShot's labels, simplified): an
// image laid onto a part. You click where it goes; how it wraps is its
// mapping, how it looks its finish.
//
// Mapping (KeyShot's, the useful ones):
//   planar    pressed on from the surface's direction at that spot
//   cylinder  wrapped round an axis of the part (X, Y or Z) through its middle
//   sphere    wrapped round the part's middle like a globe
//   sheet     on the flat sheet (forms only): drawn before it was inflated,
//             it stretches with the metal
// Finish: printed (matt), gloss, foil (the image's colours as metal), a colour
// fill, or marks in the surface: etched (frosted, a little sunk), engraved
// (deeper and darker) or embossed (raised). Marks use the image's transparent
// parts, or its dark parts for black-on-white artwork.
//
// The label is its own thin mesh over the part: the part's triangles that the
// label reaches, with the label's coordinates; outside its edge is discarded.

import * as THREE from 'three';
import type { SceneLabel } from '../state/scenes';
import { buildLibMaterial, LIBRARY, type ItemMaterial } from './matLibrary';

export type LabelMapping = 'planar' | 'cylinder' | 'sphere' | 'sheet';
export type LabelFinish = 'print' | 'gloss' | 'foil' | 'colour' | 'etched' | 'engraved' | 'embossed' | 'material';

export const LABEL_MAPPINGS: { value: LabelMapping; label: string; title: string }[] = [
  { value: 'planar', label: 'Planar', title: 'Pressed on from the surface’s direction where you clicked (stickers, flat faces)' },
  { value: 'cylinder', label: 'Cylinder', title: 'Wrapped round an axis of the part (bottles, tubes, round forms)' },
  { value: 'sphere', label: 'Sphere', title: 'Wrapped round the part’s middle like a globe (balloons, domes)' },
  { value: 'sheet', label: 'Flat sheet', title: 'On the flat sheet before inflating: it stretches with the metal (forms only)' },
];

export const LABEL_FINISHES: { value: LabelFinish; label: string; title: string; mark?: boolean; colour?: boolean }[] = [
  { value: 'print', label: 'Print', title: 'Printed ink: matt; clear parts of the image show the surface' },
  { value: 'gloss', label: 'Gloss', title: 'A glossy sticker or enamel print' },
  { value: 'foil', label: 'Foil', title: 'Foil: the image’s colours as metal (gold, silver, copper foil)' },
  { value: 'colour', label: 'Colour fill', title: 'The artwork filled with one colour (paint, screen print)', mark: true, colour: true },
  { value: 'etched', label: 'Etched', title: 'Etched into the metal: a frosted matt mark, a little sunk', mark: true, colour: true },
  { value: 'engraved', label: 'Engraved', title: 'Engraved: cut into the metal, bare metal in the cut, shaded towards its walls (pick a colour to fill it)', mark: true, colour: true },
  { value: 'embossed', label: 'Embossed', title: 'Pressed up from behind: a raised mark', mark: true, colour: true },
  { value: 'material', label: 'Material', title: 'Any material from the library in the artwork’s shape (wood inlay, gold leaf, enamel): the label is picked and the Materials panel dresses it', mark: true },
];
/** A label's material when it first becomes a material label. */
export const LABEL_MATERIAL_START: ItemMaterial = { id: LIBRARY.find((m) => m.id === 'plastic-gloss')?.id ?? LIBRARY[0].id };
const FINISH_COLOUR: Partial<Record<LabelFinish, string>> = { colour: '#1d1f22', etched: '#a9adb3', engraved: '#b4b8be', embossed: '#cfd2d6' };
export const labelColour = (l: SceneLabel) => l.color ?? FINISH_COLOUR[l.finish] ?? '#ffffff';

// ── Images: the picture, and its mark (alpha, or dark-on-light) for etched etc. ──
const loader = new THREE.TextureLoader();
const textures = new Map<string, THREE.Texture>();
const pending = new Set<Promise<unknown>>();
function track<T>(p: Promise<T>): Promise<T> {
  pending.add(p);
  void p.finally(() => pending.delete(p));
  return p;
}
function texture(src: string): THREE.Texture {
  let t = textures.get(src);
  if (!t) {
    let done!: () => void;
    track(new Promise<void>((r) => (done = r)));
    t = loader.load(src, () => done(), undefined, () => done());
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    textures.set(src, t);
  }
  return t;
}
const masks = new Map<string, THREE.CanvasTexture>();
/** Box-blur one channel (r) of RGBA pixels in place, three passes (≈ a Gaussian). */
function blurRed(d: Uint8ClampedArray, w: number, h: number, r: number) {
  const a = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) a[i] = d[i * 4];
  const tmp = new Float32Array(w * h);
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < h; y++) {
      let acc = 0;
      for (let x = -r; x <= r; x++) acc += a[y * w + Math.min(w - 1, Math.max(0, x))];
      for (let x = 0; x < w; x++) {
        tmp[y * w + x] = acc / (2 * r + 1);
        acc += a[y * w + Math.min(w - 1, x + r + 1)] - a[y * w + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
      for (let y = 0; y < h; y++) {
        a[y * w + x] = acc / (2 * r + 1);
        acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
      }
    }
  }
  for (let i = 0; i < w * h; i++) d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = Math.round(a[i]);
}
/** The artwork's mark (1 inside, 0 outside); `bevel`: softened at its edges
 *  into a slope (session 41: a mark in metal needs a shoulder to catch the
 *  light; a sharp step only drew a hairline round the edge). */
function maskTexture(src: string, bevel = false): THREE.Texture {
  const key = bevel ? `bevel|${src}` : src;
  let t = masks.get(key);
  if (!t) {
    const c = document.createElement('canvas');
    c.width = c.height = 4;
    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = 8;
    masks.set(key, tex);
    t = tex;
    track(
      (async () => {
        const img = new Image();
        img.src = src;
        await img.decode();
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        const g = c.getContext('2d')!;
        g.drawImage(img, 0, 0);
        const d = g.getImageData(0, 0, c.width, c.height);
        let clear = 0;
        for (let i = 3; i < d.data.length; i += 4) if (d.data[i] < 200) clear++;
        const useAlpha = clear > d.data.length / 4 / 50;
        for (let i = 0; i < d.data.length; i += 4) {
          const lum = (0.3 * d.data[i] + 0.59 * d.data[i + 1] + 0.11 * d.data[i + 2]) / 255;
          const m = useAlpha ? d.data[i + 3] / 255 : 1 - lum;
          const v = Math.round(255 * m);
          d.data[i] = d.data[i + 1] = d.data[i + 2] = v;
          d.data[i + 3] = 255;
        }
        if (bevel) blurRed(d.data, c.width, c.height, Math.max(1, Math.round(Math.max(c.width, c.height) * 0.006)));
        g.putImageData(d, 0, 0);
        // The GPU copy was made at the placeholder's size: free it so the
        // full-size mark is uploaded afresh.
        tex.dispose();
        tex.needsUpdate = true;
      })().catch(() => undefined),
    );
  }
  return t;
}
/** Resolves once every label image asked for so far is ready (Render waits). */
export const labelTexturesReady = () => Promise.all([...pending]);

/** Nothing outside the label's edge (its coordinates run 0–1 across it). */
function clipToLabel(m: THREE.Material, key: string) {
  const prev = m.onBeforeCompile;
  const prevKey = m.customProgramCacheKey();
  m.onBeforeCompile = (sh, r) => {
    prev.call(m, sh, r);
    sh.vertexShader = 'varying vec2 vLabUv;\n' + sh.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\n  vLabUv = uv;');
    sh.fragmentShader = 'varying vec2 vLabUv;\n' + sh.fragmentShader.replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n  if (vLabUv.x < 0.0 || vLabUv.x > 1.0 || vLabUv.y < 0.0 || vLabUv.y > 1.0) discard;');
  };
  m.customProgramCacheKey = () => `label|${key}|${prevKey}`;
}

export function labelMaterial(l: SceneLabel): THREE.Material {
  const f = l.finish;
  if (f === 'material') {
    // A library material in the artwork's shape (session 42, Guy).
    const m = buildLibMaterial(l.material ?? LABEL_MATERIAL_START) as THREE.MeshPhysicalMaterial;
    m.alphaMap = maskTexture(l.image);
    m.transparent = true;
    m.alphaTest = 0.04;
    m.depthWrite = false;
    m.polygonOffset = true;
    m.polygonOffsetFactor = -4;
    m.polygonOffsetUnits = -4;
    m.side = THREE.DoubleSide;
    clipToLabel(m, 'material');
    m.userData.share = { t: 'label', label: l };
    return m;
  }
  const mark = LABEL_FINISHES.find((x) => x.value === f)?.mark;
  const m = new THREE.MeshPhysicalMaterial({
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
    side: THREE.DoubleSide,
    clearcoatRoughness: 0.08,
  });
  if (!mark) {
    m.map = texture(l.image);
    m.alphaTest = 0.02;
    m.metalness = f === 'foil' ? 1 : 0;
    m.roughness = f === 'foil' ? 0.22 : f === 'gloss' ? 0.18 : 0.7;
    m.clearcoat = f === 'gloss' ? 0.8 : 0;
  } else {
    const mk = maskTexture(l.image);
    m.alphaMap = mk;
    m.alphaTest = 0.04;
    m.color.set(labelColour(l));
    if (f === 'colour') {
      m.roughness = 0.5;
    } else {
      // A mark in metal: raised or cut with a soft shoulder (the bevelled
      // mark) that catches the light; a cut is shaded towards its walls.
      const bev = maskTexture(l.image, true);
      m.bumpMap = bev;
      m.metalness = 1;
      m.roughness = f === 'etched' ? 0.62 : f === 'engraved' ? 0.4 : 0.22;
      m.bumpScale = f === 'embossed' ? 14 : f === 'engraved' ? -16 : -4;
      if (f !== 'embossed') {
        m.aoMap = bev;
        m.aoMapIntensity = f === 'engraved' ? 0.75 : 0.3;
      }
      m.opacity = f === 'etched' ? 0.9 : 1;
    }
  }
  clipToLabel(m, f);
  // Web 3D preview: how to make it again.
  m.userData.share = { t: 'label', label: l };
  return m;
}

const V = (a: [number, number, number]) => new THREE.Vector3(...a);
const AXES = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };

/** The label laid onto `targets` (meshes inside `outer`), as meshes in
 *  `outer`'s own space (so it moves with the part). `flatSpan`: a form's
 *  flat-sheet size (its UVs run 0–1 across it), for the sheet mapping. */
export function buildLabel(l: SceneLabel, targets: THREE.Mesh[], outer: THREE.Object3D, flatSpan?: number): THREE.Mesh[] {
  outer.updateMatrixWorld(true);
  const mode: LabelMapping = l.mapping ?? 'planar';
  const at = V(l.at);
  const N = V(l.normal).normalize();
  const w = l.size;
  const h = w * (l.aspect || 1);
  const rot = THREE.MathUtils.degToRad(l.rotation || 0);
  const cr = Math.cos(rot);
  const sr = Math.sin(rot);
  const inv = outer.matrixWorld.clone().invert();

  // The part's middle (cylinder and sphere wrap round it).
  const box = new THREE.Box3();
  const tmp = new THREE.Box3();
  for (const m of targets) {
    m.updateMatrixWorld(true);
    if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
    tmp.copy(m.geometry.boundingBox!).applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld));
    box.union(tmp);
  }
  const C = box.getCenter(new THREE.Vector3());
  // Each mode: (s, t) mm across the label from where it was put, and whether a face takes it.
  const upOf = (n: THREE.Vector3) => {
    const ref = Math.abs(n.z) > 0.95 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1);
    return ref.sub(n.clone().multiplyScalar(n.dot(ref))).normalize();
  };
  let coord: (p: THREE.Vector3, n: THREE.Vector3, uv: THREE.Vector2 | null) => [number, number, boolean];
  if (mode === 'cylinder') {
    const A = AXES[l.axis ?? 'z'];
    const q0 = at.clone().sub(C);
    const h0 = q0.dot(A);
    const r0 = q0.clone().sub(A.clone().multiplyScalar(h0));
    const R = Math.max(r0.length(), 1e-3);
    const e1 = r0.clone().divideScalar(R);
    const e2 = new THREE.Vector3().crossVectors(A, e1);
    coord = (p, n) => {
      const q = p.clone().sub(C);
      const hh = q.dot(A);
      const rq = q.sub(A.clone().multiplyScalar(hh));
      const ang = Math.atan2(rq.dot(e2), rq.dot(e1));
      return [ang * R, hh - h0, n.dot(rq.normalize()) > 0.1];
    };
  } else if (mode === 'sphere') {
    const d0 = at.clone().sub(C);
    const R = Math.max(d0.length(), 1e-3);
    d0.divideScalar(R);
    const up = upOf(d0);
    const right = new THREE.Vector3().crossVectors(up, d0);
    coord = (p, n) => {
      const d = p.clone().sub(C).normalize();
      const lon = Math.atan2(d.dot(right), d.dot(d0));
      const lat = Math.asin(THREE.MathUtils.clamp(d.dot(up), -1, 1));
      return [lon * R, lat * R, n.dot(d) > 0.05 && d.dot(d0) > -0.2];
    };
  } else if (mode === 'sheet' && flatSpan && l.uvAt) {
    const [u0, v0] = l.uvAt;
    coord = (_p, n, uv) => (uv ? [(uv.x - u0) * flatSpan, (uv.y - v0) * flatSpan, n.dot(N) > 0.0] : [1e9, 1e9, false]);
  } else {
    const up = upOf(N);
    const right = new THREE.Vector3().crossVectors(up, N);
    const depth = Math.max(w, h) * 0.6;
    coord = (p, n) => {
      const d = p.clone().sub(at);
      return [d.dot(right), d.dot(up), n.dot(N) > 0.15 && Math.abs(d.dot(N)) < depth];
    };
  }
  // Wrapped modes: a face across the back seam would smear across the label.
  const wrapped = mode === 'cylinder' || mode === 'sphere';

  const mat = labelMaterial(l);
  const out: THREE.Mesh[] = [];
  const pa = new THREE.Vector3();
  const na = new THREE.Vector3();
  const uva = new THREE.Vector2();
  const nm = new THREE.Matrix3();
  for (const m of targets) {
    const g = m.geometry;
    const pos = g.getAttribute('position');
    const nor = g.getAttribute('normal');
    const uvAttr = g.getAttribute('uv');
    if (!pos || !nor) continue;
    const toOuter = new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld);
    nm.getNormalMatrix(toOuter);
    const idx = g.getIndex();
    const nTri = (idx ? idx.count : pos.count) / 3;
    // Every vertex once: its place, direction and label coordinates.
    const P = new Float32Array(pos.count * 3);
    const Nn = new Float32Array(pos.count * 3);
    const S = new Float32Array(pos.count * 2);
    const ok = new Uint8Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      pa.fromBufferAttribute(pos, i).applyMatrix4(toOuter);
      na.fromBufferAttribute(nor, i).applyMatrix3(nm).normalize();
      const uv = uvAttr ? uva.set(uvAttr.getX(i), uvAttr.getY(i)) : null;
      const [s, t, face] = coord(pa, na, uv);
      // Turned, then 0–1 across the label (v up).
      const x = s * cr + t * sr;
      const y = -s * sr + t * cr;
      S[i * 2] = x / w + 0.5;
      S[i * 2 + 1] = y / h + 0.5;
      ok[i] = face ? 1 : 0;
      P.set([pa.x, pa.y, pa.z], i * 3);
      Nn.set([na.x, na.y, na.z], i * 3);
    }
    const keep: number[] = [];
    for (let t = 0; t < nTri; t++) {
      const a = idx ? idx.getX(t * 3) : t * 3;
      const b = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const c = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      if (!ok[a] || !ok[b] || !ok[c]) continue;
      const us = [S[a * 2], S[b * 2], S[c * 2]];
      const vs = [S[a * 2 + 1], S[b * 2 + 1], S[c * 2 + 1]];
      if (Math.max(...us) < -0.02 || Math.min(...us) > 1.02 || Math.max(...vs) < -0.02 || Math.min(...vs) > 1.02) continue;
      if (wrapped && Math.max(...us) - Math.min(...us) > 1.5) continue;
      keep.push(a, b, c);
    }
    if (!keep.length) continue;
    const og = new THREE.BufferGeometry();
    const p3 = new Float32Array(keep.length * 3);
    const n3 = new Float32Array(keep.length * 3);
    const u2 = new Float32Array(keep.length * 2);
    keep.forEach((v, j) => {
      p3.set(P.subarray(v * 3, v * 3 + 3), j * 3);
      n3.set(Nn.subarray(v * 3, v * 3 + 3), j * 3);
      u2.set(S.subarray(v * 2, v * 2 + 2), j * 2);
    });
    og.setAttribute('position', new THREE.BufferAttribute(p3, 3));
    og.setAttribute('normal', new THREE.BufferAttribute(n3, 3));
    og.setAttribute('uv', new THREE.BufferAttribute(u2, 2));
    const mesh = new THREE.Mesh(og, mat);
    mesh.renderOrder = 2;
    mesh.userData.label = l.id;
    out.push(mesh);
  }
  return out;
}

/** The label's outline on the part, as a loop of points in `outer`'s space
 *  (session 42, Guy: the frame follows the mapping): flat for planar and
 *  flat sheet, wrapped round the axis for cylinder, round the middle for sphere. */
export function labelOutline(l: SceneLabel, targets: THREE.Mesh[], outer: THREE.Object3D): THREE.Vector3[] {
  outer.updateMatrixWorld(true);
  const mode: LabelMapping = l.mapping ?? 'planar';
  const at = V(l.at);
  const N = V(l.normal).normalize();
  const w = l.size;
  const h = w * (l.aspect || 1);
  const rot = THREE.MathUtils.degToRad(l.rotation || 0);
  const cr = Math.cos(rot);
  const sr = Math.sin(rot);
  const inv = outer.matrixWorld.clone().invert();
  const box = new THREE.Box3();
  const tmp = new THREE.Box3();
  for (const m of targets) {
    m.updateMatrixWorld(true);
    if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
    tmp.copy(m.geometry.boundingBox!).applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld));
    box.union(tmp);
  }
  const C = box.getCenter(new THREE.Vector3());
  const upOf = (n: THREE.Vector3) => {
    const ref = Math.abs(n.z) > 0.95 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1);
    return ref.sub(n.clone().multiplyScalar(n.dot(ref))).normalize();
  };
  // (s, t) mm across the label from its spot → a point just off the surface.
  let place: (s: number, t: number) => THREE.Vector3;
  const lift = 1.004;
  if (mode === 'cylinder') {
    const A = AXES[l.axis ?? 'z'];
    const q0 = at.clone().sub(C);
    const h0 = q0.dot(A);
    const r0 = q0.clone().sub(A.clone().multiplyScalar(h0));
    const R = Math.max(r0.length(), 1e-3);
    const e1 = r0.clone().divideScalar(R);
    const e2 = new THREE.Vector3().crossVectors(A, e1);
    place = (s, t) => {
      const a = s / R;
      return C.clone().addScaledVector(A, h0 + t).addScaledVector(e1, Math.cos(a) * R * lift).addScaledVector(e2, Math.sin(a) * R * lift);
    };
  } else if (mode === 'sphere') {
    const d0 = at.clone().sub(C);
    const R = Math.max(d0.length(), 1e-3);
    d0.divideScalar(R);
    const up = upOf(d0);
    const right = new THREE.Vector3().crossVectors(up, d0);
    place = (s, t) => {
      const lon = s / R;
      const lat = THREE.MathUtils.clamp(t / R, -Math.PI / 2, Math.PI / 2);
      const d = d0.clone().multiplyScalar(Math.cos(lat) * Math.cos(lon)).addScaledVector(right, Math.cos(lat) * Math.sin(lon)).addScaledVector(up, Math.sin(lat));
      return C.clone().addScaledVector(d, R * lift);
    };
  } else {
    const up = upOf(N);
    const right = new THREE.Vector3().crossVectors(up, N);
    const off = 0.004 * Math.max(w, h);
    place = (s, t) => at.clone().addScaledVector(right, s).addScaledVector(up, t).addScaledVector(N, off);
  }
  // Round the label's edge (in its own, turned, coordinates), 24 steps a side.
  const pts: THREE.Vector3[] = [];
  const corners: [number, number][] = [
    [-0.5, -0.5],
    [0.5, -0.5],
    [0.5, 0.5],
    [-0.5, 0.5],
  ];
  for (let c = 0; c < 4; c++) {
    const [x0, y0] = corners[c];
    const [x1, y1] = corners[(c + 1) % 4];
    for (let k = 0; k < 24; k++) {
      const x = (x0 + ((x1 - x0) * k) / 24) * w;
      const y = (y0 + ((y1 - y0) * k) / 24) * h;
      // Undo the turn: x = s·cr + t·sr, y = −s·sr + t·cr.
      pts.push(place(x * cr - y * sr, x * sr + y * cr));
    }
  }
  return pts;
}

/** Words as a label SVG: sized to the text (lines split on \n), transparent
 *  background, the given font, weight and colour. */
export function textLabelSvg(text: string, opts: { font?: string; bold?: boolean; colour?: string } = {}): string {
  const font = (opts.font || 'Arial').replace(/["<>&]/g, '');
  const weight = opts.bold ? 'bold' : 'normal';
  const fill = /^#[0-9a-f]{3,8}$/i.test(opts.colour ?? '') ? opts.colour! : '#222222';
  const px = 200;
  const lines = text.split(/\r?\n/);
  const ctx = document.createElement('canvas').getContext('2d')!;
  ctx.font = `${weight} ${px}px "${font}"`;
  const m = lines.map((l) => ctx.measureText(l || ' '));
  const asc = Math.max(...m.map((x) => x.actualBoundingBoxAscent || px * 0.75));
  const desc = Math.max(...m.map((x) => x.actualBoundingBoxDescent || px * 0.2));
  const lineH = px * 1.2;
  const pad = px * 0.08;
  const w = Math.ceil(Math.max(...m.map((x) => x.width)) + pad * 2);
  const h = Math.ceil(asc + desc + lineH * (lines.length - 1) + pad * 2);
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const rows = lines.map((l, i) => `<text x="${w / 2}" y="${(pad + asc + i * lineH).toFixed(1)}">${esc(l)}</text>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><g font-family="${font}" font-size="${px}" font-weight="${weight}" fill="${fill}" text-anchor="middle" xml:space="preserve">${rows}</g></svg>`;
}

/** An image file as a label image: at most 1024 px, PNG (keeps transparency;
 *  SVGs drawn at that size). Returns its data URL and height / width. */
export async function labelImageFromFile(file: File): Promise<{ image: string; aspect: number }> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const w0 = img.naturalWidth || 1024;
    const h0 = img.naturalHeight || 1024;
    const k = Math.min(1, 1024 / Math.max(w0, h0));
    const svg = file.type.includes('svg');
    const w = Math.round(svg ? (w0 >= h0 ? 1024 : (1024 * w0) / h0) : w0 * k);
    const h = Math.round(svg ? (h0 >= w0 ? 1024 : (1024 * h0) / w0) : h0 * k);
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    c.getContext('2d')!.drawImage(img, 0, 0, w, h);
    return { image: c.toDataURL('image/png'), aspect: h / w };
  } finally {
    URL.revokeObjectURL(url);
  }
}
