// Little chrome balls showing each studio, for the studio list.
// One small offscreen renderer, one preview at a time, cached by studio.

import * as THREE from 'three';
import { dropHdri, gradientTexture, studioScene, type StudioDef } from './studio';
import { useRender } from './renderStore';

// Kept on this computer once drawn (s77): the list then shows at once in every session
// without reading every HDRI (each about 16 MB held once read). Raise to draw them all again.
const KEEP = 'v1';
let dbp: Promise<IDBDatabase | null> | null = null;
function openKept(): Promise<IDBDatabase | null> {
  dbp ??= new Promise((res) => {
    try {
      const r = indexedDB.open('simflate-studio-balls', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('balls');
      r.onsuccess = () => res(r.result);
      r.onerror = () => res(null);
    } catch {
      res(null);
    }
  });
  return dbp;
}
async function kept(key: string): Promise<string | null> {
  const db = await openKept();
  if (!db) return null;
  return new Promise((res) => {
    try {
      const r = db.transaction('balls').objectStore('balls').get(`${KEEP}|${key}`);
      r.onsuccess = () => res(typeof r.result === 'string' ? r.result : null);
      r.onerror = () => res(null);
    } catch {
      res(null);
    }
  });
}
async function keep(key: string, url: string) {
  const db = await openKept();
  try {
    db?.transaction('balls', 'readwrite').objectStore('balls').put(url, `${KEEP}|${key}`);
  } catch {
    /* storage full or blocked: drawn again next time */
  }
}

const PX = 112;
let kit: { renderer: THREE.WebGLRenderer; pmrem: THREE.PMREMGenerator; scene: THREE.Scene; camera: THREE.PerspectiveCamera } | null = null;

function setup() {
  if (kit) return kit;
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(PX, PX, false);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const scene = new THREE.Scene();
  const ball = new THREE.Mesh(
    new THREE.SphereGeometry(1, 64, 32),
    new THREE.MeshPhysicalMaterial({ color: 0xe2e4e8, metalness: 1, roughness: 0.04 }),
  );
  scene.add(ball);
  // Same direction as the viewer's starting camera: from the front, raised.
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
  camera.up.set(0, 0, 1);
  camera.position.set(0.55, -1.35, 0.95).setLength(4.2);
  camera.lookAt(0, 0, 0);
  kit = { renderer, pmrem, scene, camera };
  return kit;
}

const cache = new Map<string, Promise<string>>();
let queue: Promise<unknown> = Promise.resolve();

/** A data-URL picture of a chrome ball in this studio. `release`: let its HDRI go
 *  afterwards unless it is the lighting on screen (the background preload, s77). */
export function studioPreview(def: StudioDef, release = false): Promise<string> {
  const key = `${def.id}|${def.hdri ?? ''}`;
  let p = cache.get(key);
  if (!p) {
    // Your own HDRIs come from a file picked this session: drawn, not kept.
    const mine = !!def.hdri && /^(blob|data):/.test(def.hdri);
    // The pictures before this one (taken now: `queue` moves on to this one below).
    const before = queue;
    const job = (mine ? Promise.resolve(null) : kept(key)).then((have) => have ?? before.then(async () => {
      const k = setup();
      const room = await studioScene(def, 0, 0, 0.5);
      const rt = k.pmrem.fromScene(room, def.id === 'studio' ? 0.04 : 0, 0.1, 100, { size: 256 });
      k.scene.environment = rt.texture;
      const bg = gradientTexture(def.backdrop[0], def.backdrop[1]);
      k.scene.background = bg;
      k.renderer.toneMapping = def.id === 'studio' ? THREE.ACESFilmicToneMapping : THREE.NeutralToneMapping;
      k.renderer.toneMappingExposure = def.exposure;
      k.renderer.render(k.scene, k.camera);
      const url = k.renderer.domElement.toDataURL('image/png');
      rt.dispose();
      bg.dispose();
      if (!mine) void keep(key, url);
      if (release && def.hdri && useRender.getState().studio !== def.id) dropHdri(def.hdri);
      return url;
    }));
    // One failure (a bad file) mustn't stall the rest.
    queue = job.catch(() => undefined);
    p = job;
    cache.set(key, p);
  }
  return p;
}

// The lighting as a flat 2:1 picture, all the way round (session 49, Guy: KeyShot shows the HDRI
// as a rectangle, so more of it reads than on a ball). The middle is what's in front of the
// view's starting camera (looking along +Y), up is up (Z). One cube capture of the studio,
// unwrapped by a small shader; cached by studio, made one at a time like the balls.
const PW = 512;
const PH = 256;
let panoKit: { renderer: THREE.WebGLRenderer; cube: THREE.WebGLCubeRenderTarget; cam: THREE.CubeCamera; quad: THREE.Mesh; mat: THREE.ShaderMaterial; scene: THREE.Scene; ortho: THREE.OrthographicCamera } | null = null;

function panoSetup() {
  if (panoKit) return panoKit;
  const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
  renderer.setSize(PW, PH, false);
  const cube = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType });
  const cam = new THREE.CubeCamera(0.05, 1000, cube);
  const mat = new THREE.ShaderMaterial({
    uniforms: { env: { value: cube.texture }, flip: { value: -1 } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `
      uniform samplerCube env;
      uniform float flip;
      varying vec2 vUv;
      void main() {
        float lon = (vUv.x - 0.5) * 6.2831853;
        float lat = (vUv.y - 0.5) * 3.1415926;
        vec3 d = vec3(sin(lon) * cos(lat), cos(lon) * cos(lat), sin(lat));
        gl_FragColor = vec4(textureCube(env, vec3(flip * d.x, d.y, d.z)).rgb, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    toneMapped: true,
    depthTest: false,
    depthWrite: false,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  const scene = new THREE.Scene();
  scene.add(quad);
  const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  panoKit = { renderer, cube, cam, quad, mat, scene, ortho };
  return panoKit;
}

const panoCache = new Map<string, Promise<string>>();

/** A data-URL 2:1 picture of the whole studio round the piece. */
export function studioPano(def: StudioDef): Promise<string> {
  const key = `${def.id}|${def.hdri ?? ''}`;
  let p = panoCache.get(key);
  if (!p) {
    const job = queue.then(async () => {
      const k = panoSetup();
      const room = await studioScene(def, 0, 0, 0.5);
      room.add(k.cam);
      k.cam.update(k.renderer, room);
      room.remove(k.cam);
      k.renderer.toneMapping = def.id === 'studio' ? THREE.ACESFilmicToneMapping : THREE.NeutralToneMapping;
      k.renderer.toneMappingExposure = def.exposure;
      k.renderer.render(k.scene, k.ortho);
      return k.renderer.domElement.toDataURL('image/jpeg', 0.85);
    });
    queue = job.catch(() => undefined);
    p = job;
    panoCache.set(key, p);
  }
  return p;
}
