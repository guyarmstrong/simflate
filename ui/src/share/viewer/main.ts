// Web 3D preview: the page the client opens (session 40, Guy).
//
// A blank browser page with the scene in it: drag to turn, scroll to zoom
// towards the cursor, right-drag (or two fingers) to move, double-click a
// spot to turn round it. Bottom right: zoom in, zoom out, and "bring
// everything back into view". Built into one script (scripts/vite-viewer.
// config.mjs) that the app writes into every shared page with the scene's
// package (share/format.ts).

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { gradientTexture, studioScene, warmthTint, type StudioDef } from '../../viewer/studio';
import { groundSky, skyLod } from '../../viewer/groundSky';
import { FormLOD, detailTick, presetLevels } from '../../viewer/detail';
import { ENDLESS_DOMES, endlessFog, endlessGround, endlessGroundTurn, endlessSky, loadWrap, setEndlessAssetUrl, setEndlessGroundLook } from '../../viewer/endless';
import { setExtraMaterials, setLibTextureUrl } from '../../viewer/matLibrary';
import { fromBase64, gunzip, splitPackage, viewOf, type ShareGeom, type SharePackage } from '../format';
import { makeMaterial } from '../materials';
import { curveAtlas } from '../../viewer/tigBand';
import { unpackHdri } from '../hdri';
import { MeshoptDecoder } from 'meshoptimizer';
import { InstancedForm } from './instanced';
import { shadedMaterial, shadeSheet } from './shade';

const ICON = {
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  minus: '<path d="M5 12h14"/>',
  fit: '<path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><circle cx="12" cy="12" r="3"/>',
};
const svg = (d: string) => `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;

function floorColour(css: string): THREE.Color {
  const seen = new THREE.Color(css).convertLinearToSRGB();
  const lum = 0.2126 * seen.r + 0.7152 * seen.g + 0.0722 * seen.b;
  if (lum < 0.25) seen.lerp(new THREE.Color(1, 1, 1), 0.06);
  return seen.convertSRGBToLinear();
}

function floorFade(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  gr.addColorStop(0, '#fff');
  gr.addColorStop(0.7, '#fff');
  gr.addColorStop(1, '#000');
  g.fillStyle = gr;
  g.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(c);
}

/** Each form geometry's detail levels, full first. */
const levelsOf = new Map<THREE.BufferGeometry, THREE.BufferGeometry[]>();

const CTORS = { f32: Float32Array, u8: Uint8Array, u16: Uint16Array, u32: Uint32Array, i16: Int16Array, i8: Int8Array } as const;

/** A packed geometry back as three.js geometry (share/capture.ts packs it). */
function geometryOf(sg: ShareGeom, bin: Uint8Array): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const n = sg.count;
  const run = (b: { at: number; len: number }) => bin.subarray(b.at, b.at + b.len);
  for (const a of sg.attrs) {
    const T = CTORS[a.kind];
    const out = new T(n * a.size);
    if (!a.zero) {
      const S = CTORS[a.store];
      const raw = new Uint8Array(n * a.stride);
      MeshoptDecoder.decodeVertexBuffer(raw, n, a.stride, run(a.data));
      const view = new S(raw.buffer);
      const per = a.stride / S.BYTES_PER_ELEMENT;
      if (a.q) {
        const { min, max } = a.q;
        for (let i = 0; i < n; i++) for (let k = 0; k < a.size; k++) out[i * a.size + k] = min[k] + (view[i * per + k] / 65535) * (max[k] - min[k]);
      } else for (let i = 0; i < n; i++) for (let k = 0; k < a.size; k++) out[i * a.size + k] = view[i * per + k];
    }
    g.setAttribute(a.name, new THREE.BufferAttribute(out, a.size, !!a.normalized));
  }
  if (sg.index) {
    let idx: Uint32Array;
    if (sg.index.raw) idx = viewOf(bin, 'u32', sg.index.data) as Uint32Array;
    else {
      idx = new Uint32Array(sg.index.count);
      MeshoptDecoder.decodeIndexBuffer(new Uint8Array(idx.buffer), sg.index.count, 4, run(sg.index.data));
    }
    g.setIndex(new THREE.BufferAttribute(n < 65536 ? new Uint16Array(idx) : idx, 1));
  }
  for (const gr of sg.groups ?? []) g.addGroup(gr.start, gr.count, gr.materialIndex);
  if (sg.tangents && g.getAttribute('normal') && g.getAttribute('uv') && g.index) g.computeTangents();
  g.computeBoundingBox();
  g.computeBoundingSphere();
  // Lighter levels packed with it: the viewer builds none while turning.
  if (sg.levels?.length) {
    const lgs = sg.levels.map((l) => {
        const idx = new Uint32Array(l.count);
        MeshoptDecoder.decodeIndexBuffer(new Uint8Array(idx.buffer), l.count, 4, run(l.data));
        const lg = new THREE.BufferGeometry();
        for (const [name, a] of Object.entries(g.attributes)) lg.setAttribute(name, a);
        lg.setIndex(new THREE.BufferAttribute(n < 65536 ? new Uint16Array(idx) : idx, 1));
        lg.boundingBox = g.boundingBox;
        lg.boundingSphere = g.boundingSphere;
        return lg;
      });
    presetLevels(g, lgs);
    levelsOf.set(g, [g, ...lgs]);
  }
  return g;
}

async function readPackage(): Promise<{ pkg: SharePackage; bin: Uint8Array }> {
  const el = document.getElementById('simflate-data');
  if (!el?.textContent) throw new Error('This page has no scene in it.');
  return splitPackage(await gunzip(fromBase64(el.textContent.trim())));
}

/** Triangles per px² of a form's height on screen in the preview (the app: 0.15). */
const PREVIEW_DENSITY = 0.035;

/** Opening-time marks (session 41): console.info lines 'Simflate preview: <stage> <ms>'. */
const T0 = performance.now();
const mark = (stage: string) => console.info(`Simflate preview: ${stage} ${Math.round(performance.now() - T0)} ms`);
/** The loading screen's bar (pages saved before session 41 have none) and a
 *  breath so it can be drawn before the next heavy step. */
async function progress(f: number, label: string) {
  const bar = document.getElementById('load-bar');
  if (bar) bar.style.width = `${Math.round(Math.min(1, f) * 100)}%`;
  const what = document.getElementById('load-what');
  if (what) what.textContent = label;
  await new Promise((r) => setTimeout(r, 0));
}

async function start() {
  const host = document.getElementById('app')!;
  const note = document.getElementById('loading');
  await progress(0.02, 'Unpacking…');
  const { pkg, bin } = await readPackage();
  mark('unpacked');
  await progress(0.08, 'Lighting…');
  const env = pkg.env;

  // Library pictures and the HDRI come out of the page itself.
  setLibTextureUrl((tex, kind) => pkg.libTex[`${tex}/${kind}`] ?? '');
  // AI-made materials: their settings came in the page.
  if (pkg.libExtra?.length) setExtraMaterials(pkg.libExtra.map((lib) => ({ lib, maps: {} })));
  const def: StudioDef = { ...env.def };
  if (env.hdriPacked) {
    def.hdri = URL.createObjectURL(await unpackHdri(env.hdriPacked, bin));
    def.hdriKind = 'hdr';
  } else if (env.hdri) {
    def.hdri = URL.createObjectURL(new Blob([bin.slice(env.hdri.at, env.hdri.at + env.hdri.len)]));
    def.hdriKind = env.hdriKind;
  }

  mark('hdri');
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.toneMapping = def.id !== 'studio' ? THREE.NeutralToneMapping : THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = def.exposure * Math.pow(2, env.exposure);
  host.appendChild(renderer.domElement);
  FormLOD.canvas = renderer.domElement;
  // Fewer triangles close up than the app (session 41: a 7-form scene drew 460k
  // and ran choppy on a laptop's graphics). Read from the page for tests: ?density=.
  FormLOD.density = Number(new URLSearchParams(location.search).get('density')) || PREVIEW_DENSITY;

  // Set by wake(): texture callbacks can arrive while opening is still going on.
  let need = true;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(pkg.camera.fov, 1, 1, 1e6);
  camera.up.set(0, 0, 1);

  // ── The pieces.
  await MeshoptDecoder.ready;
  // Wrapped forms' seam curves (s70), where the weld shader reads them.
  if (pkg.curves) {
    const c = viewOf(bin, 'f32', pkg.curves) as Float32Array;
    curveAtlas.data.set(c.subarray(0, Math.min(c.length, curveAtlas.data.length)));
    curveAtlas.used = c.length / 4;
    curveAtlas.onChange?.();
  }
  const geoms = pkg.geoms.map((g) => geometryOf(g, bin));
  const mats = pkg.mats.map(makeMaterial);
  // Shadows baked at export (session 49): each piece's material darkens by its own points.
  // ?shade=0 shows it without them (for comparing).
  const sheet = new URLSearchParams(location.search).get('shade') === '0' ? null : shadeSheet(pkg, bin);
  const items = new THREE.Group();
  scene.add(items);
  for (const [ni, n] of pkg.nodes.entries()) {
    const sg = pkg.geoms[n.geom];
    const g = geoms[n.geom];
    const base = sheet ? sheet.bases[ni] : -1;
    const own = (m: THREE.Material) => (sheet && base >= 0 ? shadedMaterial(m, sheet, base) : m);
    const mat = Array.isArray(n.mat) ? n.mat.map((i) => own(mats[i])) : own(mats[n.mat]);
    const o: THREE.Object3D = sg.form && !Array.isArray(mat) ? new FormLOD(g, mat) : new THREE.Mesh(g, mat);
    if (n.label) o.renderOrder = 2;
    o.matrixAutoUpdate = false;
    o.matrix.fromArray(n.m);
    items.add(o);
  }
  items.updateMatrixWorld(true);
  mark('pieces');
  await progress(0.15, 'Lighting…');
  // Pieces reflect each other (below) from 256 cube views: the room's own
  // lighting map is made the same size then, so every material is compiled
  // once, not twice (session 41: the second set cost ~4 s on opening).
  // The Endless background's props (s76) are neither pieces to reflect nor part of the scene's size.
  const pieces = items.children.filter((_, i) => !pkg.nodes[i].label && !pkg.nodes[i].bg);
  const reflect = pieces.length >= 2 && pieces.length <= 30;
  const box = new THREE.Box3();
  for (const [i, c] of items.children.entries()) {
    if (pkg.nodes[i]?.bg) continue;
    const m = (c as FormLOD).fullMesh ?? (c as THREE.Mesh);
    if (!m.geometry?.boundingBox) continue;
    box.union(m.geometry.boundingBox.clone().applyMatrix4(c.matrixWorld));
  }
  if (box.isEmpty()) box.set(new THREE.Vector3(-500, -500, 0), new THREE.Vector3(500, 500, 500));
  const centre = box.getCenter(new THREE.Vector3());
  const radius = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 100);

  // ── Lighting: the same studio the app built, turned and tinted the same way.
  const b = env.backdrop === 'black' || env.backdrop === 'white' ? 'colour' : env.backdrop;
  const groundCss = b === 'studio' || b === 'hdri' ? def.backdrop[0] : env.backdrop === 'black' ? '#000000' : env.backdrop === 'white' ? '#ffffff' : env.colour;
  const plainFloor = (b === 'colour' || b === 'transparent') && env.floor;
  const floorLight = plainFloor ? floorColour(groundCss).multiplyScalar(0.8 / (def.exposure * Math.pow(2, env.exposure))) : null;
  const room = await studioScene(def, env.angle, env.height, env.softness, floorLight, env.warmth);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const sigma = (def.id === 'studio' ? 0.04 : 0) + Math.max(0, env.softness - 0.5) * 0.12;
  scene.environment = pmrem.fromScene(room, sigma, 0.1, 100, { size: reflect ? 256 : 1024 }).texture;
  if (def.id === 'studio') {
    const key = new THREE.DirectionalLight(warmthTint(env.warmth), 1.2);
    key.position.set(-1, -2, 3);
    scene.add(key);
  }
  scene.add(new THREE.AmbientLight(0xffffff, 0.15));

  mark('lighting');
  // Background.
  const endless = env.endless;
  if (endless) {
    // Endless (s76, Guy): the dome as in Scenes, by the app's own code, from the files packed in.
    const urls: Record<string, string> = {};
    for (const [p, f] of Object.entries(endless.files)) urls[p] = URL.createObjectURL(new Blob([bin.slice(f.at, f.at + f.len)]));
    setEndlessAssetUrl((p) => urls[p] ?? p);
    const dome = ENDLESS_DOMES.find((d) => d.id === endless.dome);
    if (dome) {
      const wrap = dome.wrap ? await loadWrap(dome.wrap).catch(() => null) : null;
      scene.fog = endlessFog(dome, wrap);
      const cube = new THREE.WebGLCubeRenderTarget(512, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
      new THREE.CubeCamera(0.1, 500, cube).update(renderer, room);
      const sky = endlessSky(scene.environment!, cube.texture, wrap, dome, { horizonDeg: endless.horizonDeg, blendDeg: endless.blendDeg, turnDeg: env.angle, lod: skyLod(env.bgBlur), gain: endless.gain ?? 1 });
      sky.position.set(centre.x, centre.y, 0);
      scene.add(sky);
      if (!endless.groundHidden) {
        const g = await endlessGround(dome).catch((e) => (console.error('Endless ground', e), null));
        if (g) {
          setEndlessGroundLook(g, endless.groundLook);
          endlessGroundTurn(g, env.angle);
          // Before the baked shadow, which goes before the pieces. The surfaces only: a group's
          // order outranks everything, so the ground would go before the sky and be covered by it.
          g.traverse((o) => {
            if ((o as THREE.Mesh).isMesh) o.renderOrder = -2;
          });
          scene.add(g);
        }
      }
    }
  } else if (b === 'hdri') {
    const cube = new THREE.WebGLCubeRenderTarget(512, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    new THREE.CubeCamera(0.1, 500, cube).update(renderer, room);
    const sky = groundSky(cube.texture, env.camHeight, undefined, env.bgRoom ?? 0);
    (sky.material as THREE.ShaderMaterial).uniforms.uLod.value = skyLod(env.bgBlur);
    sky.position.set(centre.x, centre.y, 0);
    scene.add(sky);
  } else if (b === 'studio') {
    scene.background = gradientTexture(def.backdrop[0], def.backdrop[1]);
  } else {
    scene.background = new THREE.Color(b === 'transparent' ? '#ffffff' : groundCss);
  }
  // The floor (plain and studio backgrounds; an HDRI has its own).
  if (env.floor && b !== 'hdri' && !endless) {
    const floor = new THREE.Mesh(new THREE.CircleGeometry(1, 96), new THREE.MeshBasicMaterial({ color: floorColour(b === 'transparent' ? '#ffffff' : groundCss), alphaMap: floorFade(), transparent: true, depthWrite: false, toneMapped: false }));
    floor.scale.setScalar(Math.max(radius * 2, 1) * 1.6);
    floor.position.set(centre.x, centre.y, -0.5);
    floor.renderOrder = -2;
    scene.add(floor);
  }
  // The baked floor shadow.
  if (pkg.shadow && (env.floor || endless)) {
    const t = new THREE.TextureLoader().load(pkg.shadow.png, () => wake());
    const sh = new THREE.Mesh(
      new THREE.PlaneGeometry(pkg.shadow.size, pkg.shadow.size),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(env.shadowColour), alphaMap: t, transparent: true, depthWrite: false, toneMapped: false, opacity: pkg.shadow.opacity,
        // Endless (s76, Guy: the shadow striped over the grass): the ground and the grass's
        // flat patches lie within a millimetre of it, too close to tell apart from metres
        // away; nudged towards the eye in depth, it always lies on top. Drawn straight after
        // the ground and before the pieces (its own blending puts it in the solid things'
        // queue), or the nudge lays it over the pieces' feet too.
        ...(endless
          ? {
              polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -16,
              transparent: false, blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
            }
          : {}),
      }),
    );
    sh.position.set(pkg.shadow.x, pkg.shadow.y, 0.2);
    sh.renderOrder = -1;
    scene.add(sh);
  }

  mark('background');
  // Materials compiled side by side where the browser can (the slow part of
  // opening on a cold browser), the bar moving meanwhile.
  await progress(0.25, 'Preparing materials…');
  camera.position.fromArray(pkg.camera.position);
  camera.lookAt(new THREE.Vector3().fromArray(pkg.camera.target));
  const cubeRt = reflect ? new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType }) : null;
  const jobs: Promise<unknown>[] = [];
  if (cubeRt) {
    // The reflection views draw into a target (no tone curve): their own versions.
    renderer.setRenderTarget(cubeRt, 0);
    jobs.push(renderer.compileAsync(scene, camera));
    renderer.setRenderTarget(null);
  }
  jobs.push(renderer.compileAsync(scene, camera));
  await Promise.all(jobs);
  mark('compiled');
  // ── Pieces reflect each other (as the app's Render, up to 30 pieces): each
  // gets its own surroundings seen from its middle, itself hidden: the studio,
  // the floor and the other pieces. Worked out once here; right from every angle.
  if (reflect && scene.environment) {
    const rt = cubeRt!;
    const cube = new THREE.CubeCamera(1, radius * 60, rt);
    const bg = scene.background;
    scene.background = scene.environment;
    const pb = new THREE.Box3();
    const size = new THREE.Vector3();
    const made: { o: THREE.Object3D; mat: THREE.Material | THREE.Material[] }[] = [];
    for (const [k, o] of pieces.entries()) {
      await progress(0.6 + (0.35 * k) / pieces.length, 'Reflections…');
      const m = (o as FormLOD).fullMesh ?? (o as THREE.Mesh);
      if (!m.geometry?.boundingBox) continue;
      pb.copy(m.geometry.boundingBox).applyMatrix4(o.matrixWorld);
      pb.getCenter(cube.position);
      const near = Math.max(pb.getSize(size).length() * 0.02, 0.5);
      for (const c of cube.children as THREE.PerspectiveCamera[]) {
        c.near = near;
        c.updateProjectionMatrix();
      }
      cube.updateMatrixWorld(true);
      o.visible = false;
      cube.update(renderer, scene);
      o.visible = true;
      renderer.getContext().finish();
      mark('  cube');
      const env = pmrem.fromCubemap(rt.texture).texture;
      renderer.getContext().finish();
      mark('  pmrem');
      const copy = (x: THREE.Material) => {
        const c = x.clone() as THREE.MeshStandardMaterial;
        c.defines = { ...x.defines }; // copy() resets a physical material's defines (s53)
        c.onBeforeCompile = x.onBeforeCompile;
        c.customProgramCacheKey = x.customProgramCacheKey;
        if ('envMap' in c) c.envMap = env;
        return c;
      };
      const mat = m.material;
      made.push({ o, mat: Array.isArray(mat) ? mat.map(copy) : copy(mat) });
    }
    // Put on after all are worked out (each sees the others as they were).
    for (const { o, mat } of made) {
      if (o instanceof FormLOD && !Array.isArray(mat)) o.setMaterial(mat);
      else (o as THREE.Mesh).material = mat;
    }
    scene.background = bg;
    rt.dispose();
  }

  mark('reflections');
  // (Session 41 swapped in a plain finish while moving on slow machines;
  // removed in session 42, Guy: PVD, iridescent and patterned finishes
  // flashed gold while spinning. Only the sharpness steps down now.)
  // ── Copies of one form in one finish drawn together (when the pieces don't
  // each have their own reflections): one draw per detail level.
  const instanced: InstancedForm[] = [];
  if (pieces.length > 30) {
    const groups = new Map<string, { objs: THREE.Object3D[]; bases: number[]; geom: THREE.BufferGeometry; mat: THREE.Material }>();
    items.children.forEach((o, i) => {
      const n = pkg.nodes[i];
      if (n.label || Array.isArray(n.mat) || !pkg.geoms[n.geom].form) return;
      const key = `${n.geom}|${n.mat}`;
      let gr = groups.get(key);
      if (!gr) groups.set(key, (gr = { objs: [], bases: [], geom: geoms[n.geom], mat: mats[n.mat] as THREE.Material }));
      gr.objs.push(o);
      gr.bases.push(sheet ? sheet.bases[i] : -1);
    });
    for (const gr of groups.values()) {
      if (gr.objs.length < 2) continue;
      // Baked shadows: every copy reads its own (all copies have them, or none do).
      const shaded = sheet && gr.bases.every((b) => b >= 0);
      const f = new InstancedForm(levelsOf.get(gr.geom) ?? [gr.geom], shaded ? shadedMaterial(gr.mat, sheet, 0) : gr.mat, gr.objs.map((o) => o.matrixWorld.clone()), shaded ? gr.bases : undefined);
      for (const o of gr.objs) items.remove(o);
      items.add(f);
      instanced.push(f);
    }
  }
  const frustum = new THREE.Frustum();
  const viewProj = new THREE.Matrix4();

  // ── Camera and moving round.
  camera.position.fromArray(pkg.camera.position);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.fromArray(pkg.camera.target);
  controls.enableDamping = true;
  controls.dampingFactor = 0.12;
  controls.enableZoom = false; // our own: towards the cursor
  controls.screenSpacePanning = false; // moving slides over the floor
  controls.minPolarAngle = THREE.MathUtils.degToRad(10);
  // Under a hanging piece, looking up, is allowed (session 47, Guy: the Ship
  // Atrium sculpture hangs from a ceiling). What stops the camera is the floor
  // itself (see floorGuard), not an angle: 86° kept it above the turning point.
  controls.maxPolarAngle = THREE.MathUtils.degToRad(175);
  /** The camera stays this far above the floor (z 0), however it got there. */
  // Endless only (s76, Guy): down to his Camera 7 (5 cm off the ground, looking up), no
  // lower; previews without Endless keep the rule above.
  const floorGap = env.endless ? 50 : Math.max(20, radius * 0.01);
  const floorGuard = () => {
    if (camera.position.z >= floorGap) return false;
    camera.position.z = floorGap;
    return true;
  };
  // Endless only (s76, Guy): the camera stays by the circle of ground, whatever the scene's
  // size: at most this far from the middle, out or up. City: to the edge of its floor (22.9 m).
  // Park: a little past where the lawn has faded out (18.5 m), not all the way. Past it: back
  // in along the line to the turning point, so what's looked at stays in the middle.
  const ringMm = ENDLESS_DOMES.find((d) => d.id === env.endless?.dome)?.project?.ringMm;
  const RING = ringMm ? ringMm - 400 : 20000;
  const ringGuard = () => {
    const p = camera.position;
    if (!env.endless || p.length() <= RING + 0.5) return false;
    const t = controls.target;
    if (t.length() < RING - controls.minDistance) {
      const d = p.clone().sub(t);
      const a = d.lengthSq();
      const h = t.dot(d);
      p.copy(t).addScaledVector(d, (-h + Math.sqrt(h * h - a * (t.lengthSq() - RING * RING))) / a);
    } else p.setLength(RING);
    return true;
  };
  controls.minDistance = Math.max(20, radius * 0.02);
  // Endless: the place says how far, not the piece's size (a small piece stopped short of the edge).
  controls.maxDistance = env.endless ? RING * 2 : radius * 8;
  // The sky dome draws at the far plane whatever its size, so far only needs to hold the scene.
  // Endless (s76): a nearer limit of 1 mm left too little depth detail on some screens, and
  // the shadow striped over the grass; the camera keeps 50 mm off the ground, so up to 20 mm
  // (and at most half the closest zoom) cuts nothing off.
  camera.near = env.endless ? Math.max(1, radius * 0.001, Math.min(20, controls.minDistance * 0.5)) : Math.max(1, radius * 0.001);
  camera.far = env.endless ? Math.max(radius * 60, RING * 5) : radius * 60;

  let glide: { p0: THREE.Vector3; t0: THREE.Vector3; p: THREE.Vector3; t: THREE.Vector3; s: number } | null = null;
  const glideTo = (p: THREE.Vector3, t: THREE.Vector3) => {
    glide = { p0: camera.position.clone(), t0: controls.target.clone(), p, t, s: performance.now() };
    moved = true;
    wake();
  };
  /** Everything back in the middle of the frame, seen from the same side. */
  const fitAll = () => {
    const dir = camera.position.clone().sub(controls.target).normalize();
    if (dir.z < 0.2) dir.setZ(0.35).normalize();
    const fov = THREE.MathUtils.degToRad(camera.fov);
    const fit = radius / Math.sin(Math.min(fov, fov * camera.aspect) / 2);
    glideTo(centre.clone().addScaledVector(dir, fit * 1.05), centre.clone());
  };
  const zoomBy = (k: number) => {
    const d = camera.position.distanceTo(controls.target);
    const nd = THREE.MathUtils.clamp(d * k, controls.minDistance, controls.maxDistance);
    glideTo(camera.position.clone().sub(controls.target).multiplyScalar(nd / d).add(controls.target), controls.target.clone());
  };

  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const floorPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  const pointUnder = (e: MouseEvent, pieces: boolean): THREE.Vector3 | null => {
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    if (pieces) {
      const hit = ray.intersectObject(items, true)[0];
      if (hit) return hit.point;
    }
    const p = new THREE.Vector3();
    if (ray.ray.intersectPlane(floorPlane, p) && p.distanceTo(camera.position) < controls.maxDistance * 2) return p;
    return null;
  };
  /** A piece under the cursor (not the floor), or null. */
  const piecesUnder = (e: MouseEvent): THREE.Vector3 | null => {
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    return ray.intersectObject(items, true)[0]?.point ?? null;
  };
  // Scroll: towards what's under the cursor (pieces looked up once per scroll).
  let wheelAt: THREE.Vector3 | null = null;
  let wheelTime = 0;
  renderer.domElement.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      glide = null;
      const now = performance.now();
      moved = true;
      // Towards the piece under the cursor only, and only zooming in (session 47,
      // Guy: zooming out over a spot dragged the turning point off sideways, and
      // over empty background it caught the floor far away; spinning then swung
      // round empty space). Otherwise straight in or out at the turning point.
      if (now - wheelTime > 250) wheelAt = e.deltaY < 0 ? piecesUnder(e) : null;
      wheelTime = now;
      const k = Math.pow(0.9985, -e.deltaY * (e.deltaMode === 1 ? 30 : 1));
      const d = camera.position.distanceTo(controls.target);
      // Wheel down (towards you) zooms out, as in Simflate's own view (it was the
      // other way round here, so "out" dived into the middle of the piece).
      const nd = THREE.MathUtils.clamp(d * k, controls.minDistance, controls.maxDistance);
      const f = 1 - nd / d;
      if (wheelAt && f > 0) {
        camera.position.lerp(wheelAt, f);
        controls.target.lerp(wheelAt, f);
      } else camera.position.sub(controls.target).multiplyScalar(nd / d).add(controls.target);
      wake();
    },
    { passive: false },
  );
  renderer.domElement.addEventListener('dblclick', (e) => {
    const p = pointUnder(e, true);
    if (!p) return;
    const dir = camera.position.clone().sub(controls.target).normalize();
    const d = Math.min(camera.position.distanceTo(controls.target), radius * 0.8);
    glideTo(p.clone().addScaledVector(dir, d), p.clone());
  });

  // Bottom right: zoom in, zoom out, everything back into view.
  const navs = document.createElement('div');
  navs.className = 'navs';
  for (const [icon, title, run] of [
    [ICON.plus, 'Zoom in', () => zoomBy(0.6)],
    [ICON.minus, 'Zoom out', () => zoomBy(1 / 0.6)],
    [ICON.fit, 'Bring everything back into view', fitAll],
  ] as const) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.title = title;
    btn.setAttribute('aria-label', title);
    btn.innerHTML = svg(icon);
    btn.onclick = run;
    navs.appendChild(btn);
  }
  document.body.appendChild(navs);
  // Dark backgrounds: dark buttons.
  const bgLum = (() => {
    const c = new THREE.Color(b === 'studio' ? def.backdrop[0] : b === 'hdri' ? '#808080' : groundCss).convertLinearToSRGB();
    return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  })();
  if (bgLum < 0.35 || (b === 'hdri' && def.group === 'City at night')) document.body.classList.add('dark');

  // ── Drawing: only when something changed. Sharpness (session 41, Guy:
  // slightly lower only while moving, as crisp as possible): full (screen,
  // at most 1.5×) when still; while it moves and frames run slow, one step
  // down at a time (1.5 → 1.25 → 1.0, never below 1×, so never blurred);
  // full again with one sharp frame the moment it stops. At most a couple of
  // changes a drag (changing it every frame resized the canvas and stuttered).
  let tick = detailTick();
  const fullRatio = Math.min(window.devicePixelRatio || 1, 1.5);
  let ratio = fullRatio;
  renderer.setPixelRatio(ratio);
  const setRatio = (r: number) => {
    if (r === ratio) return;
    ratio = r;
    renderer.setPixelRatio(r);
    renderer.setSize(host.clientWidth, host.clientHeight, false);
  };
  let lastDraw = 0; // when the last frame was drawn
  let drewLast = false; // the frame before drew too (moving)
  let slowRun = 0; // drawn frames in a row that were slow
  let quietSince = 0; // when it stopped
  let dragging = false; // a finger / button down on the view
  const lastPos = new THREE.Vector3();
  const lastTarget = new THREE.Vector3();
  function wake() {
    need = true;
  }
  // A phone held upright sees less across than the screen the view was saved
  // on: until it's first moved, pull back along the same line so the same
  // width of the scene shows (the saved shot as framed, not cut off at the sides).
  const savedAspect = (pkg.camera as { aspect?: number }).aspect ?? 1.5;
  const savedPos = camera.position.clone();
  let moved = false;
  const frameForScreen = () => {
    if (moved || camera.aspect >= savedAspect) {
      if (!moved) camera.position.copy(savedPos);
      return;
    }
    const half = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
    const k = Math.min((half * savedAspect) / (half * camera.aspect), controls.maxDistance / Math.max(savedPos.distanceTo(controls.target), 1e-6));
    camera.position.copy(savedPos).sub(controls.target).multiplyScalar(Math.max(k, 1)).add(controls.target);
  };
  const resize = () => {
    const w = host.clientWidth;
    const h = host.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / Math.max(h, 1);
    camera.updateProjectionMatrix();
    frameForScreen();
    need = true;
  };
  controls.addEventListener('start', () => {
    glide = null;
    moved = true;
    dragging = true;
  });
  controls.addEventListener('end', () => {
    dragging = false;
  });
  controls.addEventListener('change', () => (need = true));
  window.addEventListener('resize', resize);
  resize();
  const loop = (now: number) => {
    requestAnimationFrame(loop);
    if (glide) {
      const t = Math.min(1, (now - glide.s) / 700);
      const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      camera.position.lerpVectors(glide.p0, glide.p, e);
      controls.target.lerpVectors(glide.t0, glide.t, e);
      need = true;
      if (t >= 1) glide = null;
    }
    // Endless (s76): turning down stops where the camera meets the ground. Only held above it,
    // it slid along the ground to right under the piece, or inside it.
    if (env.endless) {
      const d = Math.max(camera.position.distanceTo(controls.target), 1e-6);
      controls.maxPolarAngle = Math.min(THREE.MathUtils.degToRad(175), Math.acos(THREE.MathUtils.clamp((floorGap - controls.target.z) / d, -1, 1)));
    }
    if (controls.update()) need = true;
    const ringed = ringGuard();
    if (floorGuard() || ringed) {
      camera.lookAt(controls.target);
      need = true;
    }
    // The turning point stays with the pieces: panning or zooming can't leave it
    // out in empty space (the camera moves with it, so nothing jumps).
    const off = controls.target.distanceTo(centre);
    if (off > radius * 1.1) {
      const pull = controls.target.clone().sub(centre).multiplyScalar(1 - (radius * 1.1) / off);
      controls.target.sub(pull);
      camera.position.sub(pull);
      ringGuard();
      need = true;
    }
    // A form's lighter levels finished building: draw again with them.
    if (detailTick() !== tick) {
      tick = detailTick();
      need = true;
    }
    if (need) {
      if (instanced.length) {
        camera.updateMatrixWorld();
        frustum.setFromProjectionMatrix(viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
        for (const f of instanced) f.update(camera, frustum, renderer.domElement.height);
      }
      // How far it moved since the last frame (share of the viewing distance):
      // after letting go, the easing goes on nudging by invisible amounts for
      // seconds on a slow machine; under a hair a frame counts as stopped.
      const dist = Math.max(camera.position.distanceTo(controls.target), 1e-6);
      const step = (camera.position.distanceTo(lastPos) + controls.target.distanceTo(lastTarget)) / dist;
      lastPos.copy(camera.position);
      lastTarget.copy(controls.target);
      const moving = dragging || !!glide || step > 0.002;
      // Moving (drawn last frame too): slow frames step the sharpness down.
      if (moving && drewLast) {
        slowRun = now - lastDraw > 22 ? slowRun + 1 : 0;
        if (slowRun >= 4 && ratio > 1) {
          setRatio(Math.max(1, ratio - 0.25));
          slowRun = -4; // let it settle before judging again
        }
      } else slowRun = 0;
      if (!moving && ratio !== fullRatio) setRatio(fullRatio); // stopped: this frame sharp
      renderer.render(scene, camera);
      lastDraw = now;
      drewLast = true;
      quietSince = 0;
      need = false;
    } else {
      drewLast = false;
      if (ratio !== fullRatio) {
        // Stopped: full sharpness, one sharp frame.
        if (!quietSince) quietSince = now;
        else if (now - quietSince > 80) {
          setRatio(fullRatio);
          need = true;
        }
      }
    }
  };
  requestAnimationFrame(loop);
  // Library pictures and labels arrive a moment later: draw again then.
  THREE.DefaultLoadingManager.onLoad = () => wake();
  setTimeout(wake, 500);
  setTimeout(wake, 2000);
  mark('ready');
  await progress(1, '');
  requestAnimationFrame(() => requestAnimationFrame(() => mark('first frame')));
  // Speed check (s76): page opened with ?bench turns once round the scene, 90 frames
  // each drawn and waited for, and prints 'Simflate preview: bench <avg> ms avg <max> max'.
  if (/[?&]bench/.test(location.search)) {
    setTimeout(() => {
      const gl = renderer.getContext();
      const px = new Uint8Array(4);
      const off = camera.position.clone().sub(controls.target);
      const home = camera.position.clone();
      const run = (label: string) => {
        const times: number[] = [];
        let tris = 0;
        for (let i = 0; i < 90; i++) {
          camera.position.copy(controls.target).add(off.clone().applyAxisAngle(new THREE.Vector3(0, 0, 1), (i / 90) * Math.PI * 2));
          camera.lookAt(controls.target);
          camera.updateMatrixWorld();
          const t0 = performance.now();
          renderer.render(scene, camera);
          gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
          times.push(performance.now() - t0);
          tris += renderer.info.render.triangles;
        }
        times.splice(0, 5); // first frames still settling
        const avg = times.reduce((a, b) => a + b, 0) / times.length;
        console.info(`Simflate preview: bench ${label} ${avg.toFixed(1)} ms avg ${Math.max(...times).toFixed(1)} max ${Math.round(tris / 90 / 1000)}k triangles`);
      };
      // What each part costs: the whole view, then without each Endless part in turn.
      const named = (n: string) => { const o: THREE.Object3D[] = []; scene.traverse((x) => { if (x.name.startsWith(n)) o.push(x); }); return o; };
      run('all');
      for (const [label, objs] of [['no-grass', named('endless-grass')], ['no-ground', named('endless-ground')], ['no-sky', named('endless-sky')]] as const) {
        if (!objs.length) continue;
        objs.forEach((o) => (o.visible = false));
        run(label);
        objs.forEach((o) => (o.visible = true));
      }
      camera.position.copy(home);
      camera.lookAt(controls.target);
      wake();
    }, 4000);
  }
  note?.remove();
  // For checking a page by hand (browser console): the scene, camera and pieces.
  Object.assign(window, { __simflate: { scene, camera, items, controls, renderer } });
}

start().catch((e) => {
  const note = document.getElementById('loading');
  if (note) note.textContent = `This preview could not open: ${String((e as Error)?.message ?? e)}`;
  console.error(e);
});
