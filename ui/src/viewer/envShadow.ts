// Shadows from the whole studio / HDRI (session 47, Guy: "each floor did not look
// like separate floors"). The pieces are lit by the environment map alone, which
// knows nothing of what stands in the way: the underside of a deck got the full
// sky although another deck hides it. This works out, for every pixel, how much
// of the environment's light really reaches it (KeyShot does it by tracing rays):
//
//  1. the studio as it lights the pieces is read into a small map of where the
//     light comes from (a sun or soft box bright, a grey sky dim);
//  2. it is split into a few hundred directions: most where the light is, some
//     spread all round (the sky's fill), each weighted as one sample of it;
//  3. from each direction a depth map of the pieces is drawn (a shadow map);
//  4. every pixel adds up the light that arrives (direction by direction, facing
//     it and not hidden) against the light that would arrive with nothing in the
//     way. The share, 0 … 1, darkens the picture: shadows, the shade between
//     floors and the light coming in from the sides, in one physical figure.
//
// Light bouncing off the pieces (a plaster floor lighting the deck above it) is
// put back with Jimenez et al.'s multi-bounce fit ("Practical real-time strategies
// for accurate indirect occlusion", 2016), so shade between floors isn't black.

import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { FormLOD } from './detail';

/** Grid the environment is read into (2.8° a cell). */
const EW = 128;
const EH = 64;
/** Shadow maps drawn at once (texture units per pass). */
const BATCH = 8;
/** Brightness of what the light bounces off (plaster, steel) for the multi-bounce fit. */
const ALBEDO = 0.5;
/** Smoothing between the directions' shadow edges: this share of the layer's width. */
const BLUR = 0.012;

export interface EnvShadowJob {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  /** The items that cast and take the shadows (only these are drawn). */
  parts: THREE.Object3D;
  /** The studio as it lights the pieces (studioScene); null = the everyday room. */
  room: THREE.Scene | null;
  /** Extra softness, degrees: the light directions are spread over this cone. */
  softDeg: number;
  /** Directions (shadow maps); more = smoother, slower. */
  samples: number;
  /** Shadow map size, px. */
  mapSize: number;
  /** Strength 0 … 1 (1 = as physics says). */
  amount: number;
  /** Layer size, px. */
  width: number;
  height: number;
}

interface Dir {
  d: THREE.Vector3;
  w: number;
}

// ── 1. Where the light comes from ───────────────────────────────────────────
const envCache = new WeakMap<THREE.Scene, Float32Array>();
let everyday: THREE.Scene | null = null;

function cellDir(x: number, y: number, out = new THREE.Vector3()): THREE.Vector3 {
  const t = (y / EH) * Math.PI;
  const p = (x / EW) * 2 * Math.PI;
  return out.set(Math.cos(p) * Math.sin(t), Math.sin(p) * Math.sin(t), Math.cos(t));
}

/** The environment's luminance on the EW × EH grid (row 0 = straight up). */
function readEnvironment(renderer: THREE.WebGLRenderer, room: THREE.Scene | null): Float32Array {
  const src = room ?? (everyday ??= new RoomEnvironment());
  const hit = envCache.get(src);
  if (hit) return hit;
  const cube = new THREE.WebGLCubeRenderTarget(64, { type: THREE.HalfFloatType });
  new THREE.CubeCamera(0.1, 1e7, cube).update(renderer, src);
  const rt = new THREE.WebGLRenderTarget(EW, EH, { type: THREE.FloatType, depthBuffer: false });
  const quad = new FullScreenQuad(
    new THREE.ShaderMaterial({
      uniforms: { cube: { value: cube.texture } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `uniform samplerCube cube; varying vec2 vUv;
        void main() {
          float t = (1.0 - vUv.y) * 3.14159265;
          float p = vUv.x * 6.2831853;
          vec3 d = vec3(cos(p) * sin(t), sin(p) * sin(t), cos(t));
          vec3 c = textureCube(cube, d).rgb;
          gl_FragColor = vec4(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), 1.0);
        }`,
      depthTest: false,
      depthWrite: false,
    }),
  );
  const was = renderer.getRenderTarget();
  const px = new Float32Array(EW * EH * 4);
  try {
    renderer.setRenderTarget(rt);
    quad.render(renderer);
    renderer.readRenderTargetPixels(rt, 0, 0, EW, EH, px);
  } finally {
    renderer.setRenderTarget(was);
    quad.material.dispose();
    quad.dispose();
    rt.dispose();
    cube.dispose();
  }
  // Read bottom row first: flip so row 0 is straight up.
  const lum = new Float32Array(EW * EH);
  for (let y = 0; y < EH; y++) for (let x = 0; x < EW; x++) {
    const v = px[((EH - 1 - y) * EW + x) * 4];
    lum[y * EW + x] = Number.isFinite(v) && v > 0 ? v : 0;
  }
  envCache.set(src, lum);
  return lum;
}

// ── 2. The directions ───────────────────────────────────────────────────────
/** Half the directions where the light is (by brightness), half spread evenly
 *  round the sphere; each weighted as a sample of both (a balanced mixture), so
 *  the sum over them is the light falling on a surface. */
function lightDirections(lum: Float32Array, n: number, softDeg: number, rand: () => number): Dir[] {
  const cells = EW * EH;
  const solid = new Float32Array(cells);
  const cdf = new Float64Array(cells);
  let total = 0;
  for (let y = 0; y < EH; y++) {
    const dw = ((2 * Math.PI) / EW) * (Math.PI / EH) * Math.sin(((y + 0.5) / EH) * Math.PI);
    for (let x = 0; x < EW; x++) {
      const i = y * EW + x;
      solid[i] = dw;
      total += lum[i] * dw;
      cdf[i] = total;
    }
  }
  if (!(total > 0)) return [];
  const lumAt = (d: THREE.Vector3) => {
    const t = Math.acos(Math.max(-1, Math.min(1, d.z)));
    let p = Math.atan2(d.y, d.x);
    if (p < 0) p += 2 * Math.PI;
    const x = Math.min(EW - 1, Math.floor((p / (2 * Math.PI)) * EW));
    const y = Math.min(EH - 1, Math.floor((t / Math.PI) * EH));
    return lum[y * EW + x];
  };
  const pdf = (L: number) => 0.5 * (L / total) + 0.5 / (4 * Math.PI);
  const out: Dir[] = [];
  const half = Math.max(1, Math.round(n / 2));
  const cone = (softDeg * Math.PI) / 180;
  const axisA = new THREE.Vector3();
  const axisB = new THREE.Vector3();
  // Where the light is: stratified picks along the brightness, each jittered
  // inside its cell and over the softness cone.
  for (let k = 0; k < half; k++) {
    const u = ((k + rand()) / half) * total;
    let lo = 0;
    let hi = cells - 1;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (cdf[m] < u) lo = m + 1;
      else hi = m;
    }
    const L = lum[lo];
    const d = cellDir((lo % EW) + rand(), Math.floor(lo / EW) + rand());
    if (cone > 0) {
      // A random point in the cone round d.
      axisA.set(Math.abs(d.z) < 0.9 ? 0 : 1, Math.abs(d.z) < 0.9 ? 0 : 0, Math.abs(d.z) < 0.9 ? 1 : 0).cross(d).normalize();
      axisB.crossVectors(d, axisA);
      const r = cone * Math.sqrt(rand());
      const a = 2 * Math.PI * rand();
      d.addScaledVector(axisA, Math.tan(r) * Math.cos(a)).addScaledVector(axisB, Math.tan(r) * Math.sin(a)).normalize();
    }
    out.push({ d, w: L / pdf(L) });
  }
  // Everywhere: an evenly spread spiral, turned at random each time.
  const m = n - half;
  const turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(rand() * 6.283, rand() * 6.283, rand() * 6.283));
  const ga = Math.PI * (3 - Math.sqrt(5));
  for (let k = 0; k < m; k++) {
    const z = 1 - (2 * (k + 0.5)) / m;
    const r = Math.sqrt(1 - z * z);
    const d = new THREE.Vector3(Math.cos(ga * k) * r, Math.sin(ga * k) * r, z).applyQuaternion(turn);
    const L = lumAt(d);
    out.push({ d, w: L / pdf(L) });
  }
  // Directions with next to no light cost a shadow map for nothing.
  const sum = out.reduce((a, b) => a + b.w, 0);
  return out.filter((o) => o.w > sum * 1e-4);
}

// ── 3 and 4. Shadow maps and the sum ────────────────────────────────────────
const gatherVert = `
  #include <common>
  #include <batching_pars_vertex>
  varying vec3 vW;
  varying float vDepth;
  void main() {
    #include <batching_vertex>
    #include <begin_vertex>
    #include <project_vertex>
    vec4 w = vec4(transformed, 1.0);
    #ifdef USE_BATCHING
      w = batchingMatrix * w;
    #endif
    #ifdef USE_INSTANCING
      w = instanceMatrix * w;
    #endif
    vW = (modelMatrix * w).xyz;
    vDepth = -mvPosition.z;
  }`;

const gatherFrag = `
  #define BATCH ${BATCH}
  uniform sampler2D sm[BATCH];
  uniform mat4 lm[BATCH];
  uniform vec3 ld[BATCH];
  uniform float lw[BATCH];
  uniform float texel;
  uniform float zBias;
  varying vec3 vW;
  float lit(sampler2D t, vec3 q) {
    if (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0 || q.z > 1.0) return 1.0;
    float o = 0.5 / ${'${SIZE}'}.0;
    float s = 0.0;
    s += step(q.z - zBias, texture2D(t, q.xy + vec2(-o, -o)).r);
    s += step(q.z - zBias, texture2D(t, q.xy + vec2(o, -o)).r);
    s += step(q.z - zBias, texture2D(t, q.xy + vec2(-o, o)).r);
    s += step(q.z - zBias, texture2D(t, q.xy + vec2(o, o)).r);
    return s * 0.25;
  }
  varying float vDepth;
  void main() {
    #ifdef PREPASS
      gl_FragColor = vec4(0.0, 0.0, vDepth, 1.0);
      return;
    #endif
    vec3 n = normalize(cross(dFdx(vW), dFdy(vW)));
    if (dot(n, cameraPosition - vW) < 0.0) n = -n;
    vec3 p = vW + n * texel * 1.5;
    float R = 0.0;
    float G = 0.0;
    #pragma unroll_loop_start
    for (int i = 0; i < ${BATCH}; i++) {
      {
        float c = max(dot(n, ld[i]), 0.0) * lw[i];
        if (c > 0.0) {
          vec4 q = lm[i] * vec4(p, 1.0);
          R += c * lit(sm[i], q.xyz * 0.5 + 0.5);
          G += c;
        }
      }
    }
    #pragma unroll_loop_end
    gl_FragColor = vec4(R, G, 0.0, 0.0);
  }`;

/** Smoothing along one axis, kept to the same surface (depth within 2 %): the
 *  directions' shadow edges blend, the pieces' own edges stay sharp. */
const blurFrag = `
  uniform sampler2D src;
  uniform vec2 stepUv;
  varying vec2 vUv;
  void main() {
    vec4 c = texture2D(src, vUv);
    if (c.b <= 0.0) { gl_FragColor = c; return; }
    vec2 rg = c.rg;
    float wsum = 1.0;
    for (int k = -8; k <= 8; k++) {
      if (k == 0) continue;
      vec4 o = texture2D(src, vUv + stepUv * float(k));
      float w = o.b > 0.0 ? exp(-abs(o.b - c.b) / (c.b * 0.02)) * exp(-float(k * k) / 32.0) : 0.0;
      rg += o.rg * w;
      wsum += w;
    }
    gl_FragColor = vec4(rg / wsum, c.b, c.a);
  }`;

const finishFrag = `
  uniform sampler2D acc;
  uniform float amount;
  varying vec2 vUv;
  void main() {
    vec2 rg = texture2D(acc, vUv).rg;
    float v = rg.g > 0.0 ? clamp(rg.r / rg.g, 0.0, 1.0) : 1.0;
    // Light bounced off the pieces themselves (Jimenez 2016, albedo ${ALBEDO}).
    float a = 2.0404 * ${ALBEDO} - 0.3324;
    float b = -4.7951 * ${ALBEDO} + 0.6417;
    float c = 2.7552 * ${ALBEDO} + 0.6903;
    v = max(v, ((v * a + b) * v + c) * v);
    v = mix(1.0, v, amount);
    // Multiplied over a finished (sRGB) picture: as sRGB, so it darkens the light itself.
    gl_FragColor = vec4(vec3(pow(v, 1.0 / 2.2)), 1.0);
  }`;

/** A render target's pixels as a canvas (rows flipped: WebGL reads bottom up). */
export function readTarget(renderer: THREE.WebGLRenderer, rt: THREE.WebGLRenderTarget): HTMLCanvasElement {
  const w = rt.width;
  const h = rt.height;
  const px = new Uint8Array(w * h * 4);
  renderer.readRenderTargetPixels(rt, 0, 0, w, h, px);
  const img = new ImageData(w, h);
  const row = w * 4;
  for (let y = 0; y < h; y++) img.data.set(px.subarray((h - 1 - y) * row, (h - y) * row), y * row);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  c.getContext('2d')!.putImageData(img, 0, 0);
  return c;
}

const quadVert = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

/** The share of the environment's light reaching each pixel of the camera's view,
 *  as a grey layer (white = all of it) to multiply over the picture; null if
 *  there is nothing to shade, or if `step` says stop.
 *
 *  `step` (the live view, session 47, Guy: "navigation smooth, not interrupted"):
 *  called between batches of directions, with the scene as it was, so the view
 *  can draw a frame and a hand on the camera stops the work at once (resolve
 *  false). Without it (Render) the work runs straight through. */
export async function envShadowLayer(job: EnvShadowJob, step?: () => Promise<boolean>): Promise<HTMLCanvasElement | null> {
  const { renderer, scene, camera, parts } = job;
  const box = shadedBox(parts);
  if (box.isEmpty()) return null;
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  const R = Math.max(sphere.radius, 1);
  let showBackdrops = () => {};
  let seed = 1;
  const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const dirs = lightDirections(readEnvironment(renderer, job.room), job.samples, job.softDeg, rand);
  if (!dirs.length) return null;

  const size = job.mapSize;
  const maps = Array.from({ length: BATCH }, () => {
    const rt = new THREE.WebGLRenderTarget(size, size, { depthBuffer: true });
    rt.depthTexture = new THREE.DepthTexture(size, size, THREE.FloatType);
    return rt;
  });
  const acc = new THREE.WebGLRenderTarget(job.width, job.height, { type: THREE.FloatType, depthBuffer: true });
  const depthMat = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide });
  const uniforms = {
    sm: { value: maps.map((m) => m.depthTexture) },
    lm: { value: Array.from({ length: BATCH }, () => new THREE.Matrix4()) },
    ld: { value: Array.from({ length: BATCH }, () => new THREE.Vector3()) },
    lw: { value: new Array<number>(BATCH).fill(0) },
    texel: { value: (2 * R) / size },
    zBias: { value: 1 / size },
  };
  const gather = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: gatherVert,
    fragmentShader: gatherFrag.replace('${SIZE}', String(size)),
    side: THREE.DoubleSide,
    // Plain sums (three's Additive scales by alpha, and alpha is 0 here).
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
    blendEquation: THREE.AddEquation,
    depthWrite: false,
    depthFunc: THREE.LessEqualDepth,
  });
  const prepass = gather.clone();
  prepass.defines = { PREPASS: '' };
  prepass.depthWrite = true;
  prepass.blending = THREE.NoBlending;
  prepass.depthFunc = THREE.LessEqualDepth;
  const tmp = new THREE.WebGLRenderTarget(job.width, job.height, { type: THREE.FloatType, depthBuffer: false });
  const blur = new FullScreenQuad(
    new THREE.ShaderMaterial({
      uniforms: { src: { value: null }, stepUv: { value: new THREE.Vector2() } },
      vertexShader: quadVert,
      fragmentShader: blurFrag,
      depthTest: false,
      depthWrite: false,
    }),
  );
  const finish = new FullScreenQuad(
    new THREE.ShaderMaterial({
      uniforms: { acc: { value: acc.texture }, amount: { value: job.amount } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: finishFrag,
      depthTest: false,
      depthWrite: false,
    }),
  );
  const lightCam = new THREE.OrthographicCamera(-R, R, R, -R, R * 0.5, R * 3.5);
  const shown = scene.children.map((o) => o.visible);
  const bg = scene.background;
  const was = { target: renderer.getRenderTarget(), autoClear: renderer.autoClear, clear: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha(), shadow: renderer.shadowMap.autoUpdate, pr: renderer.getPixelRatio() };
  // Only the items, drawn by our materials: set for each stretch of work, put back
  // between (the view may draw a frame while we wait).
  const enter = () => {
    scene.children.forEach((o) => (o.visible = o === parts));
    showBackdrops = hideBackdrops(parts);
    scene.background = null;
    renderer.shadowMap.autoUpdate = false;
    renderer.autoClear = false;
    renderer.setClearColor(0x000000, 0);
  };
  const leave = () => {
    showBackdrops();
    showBackdrops = () => {};
    FormLOD.mapPx = null;
    scene.overrideMaterial = null;
    scene.children.forEach((o, i) => (o.visible = shown[i]));
    scene.background = bg;
    renderer.shadowMap.autoUpdate = was.shadow;
    renderer.autoClear = was.autoClear;
    renderer.setClearColor(was.clear, was.alpha);
    renderer.setRenderTarget(was.target);
  };
  try {
    enter();
    // The camera's view: depth first, then the light added up batch by batch.
    renderer.setRenderTarget(acc);
    renderer.clear(true, true, true);
    scene.overrideMaterial = prepass;
    renderer.render(scene, camera);
    for (let b = 0; b < dirs.length; b += BATCH) {
      scene.overrideMaterial = depthMat;
      // The shadow maps: each form at the detail its size in the map needs.
      FormLOD.mapPx = size;
      for (let i = 0; i < BATCH; i++) {
        const dir = dirs[b + i];
        uniforms.lw.value[i] = dir ? dir.w : 0;
        if (!dir) continue;
        lightCam.position.copy(sphere.center).addScaledVector(dir.d, R * 2);
        lightCam.up.set(Math.abs(dir.d.z) > 0.95 ? 1 : 0, 0, Math.abs(dir.d.z) > 0.95 ? 0 : 1);
        lightCam.lookAt(sphere.center);
        lightCam.updateMatrixWorld();
        lightCam.updateProjectionMatrix();
        uniforms.lm.value[i].multiplyMatrices(lightCam.projectionMatrix, lightCam.matrixWorldInverse);
        uniforms.ld.value[i].copy(dir.d);
        renderer.setRenderTarget(maps[i]);
        renderer.clear(true, true, true);
        renderer.render(scene, lightCam);
      }
      FormLOD.mapPx = null;
      renderer.setRenderTarget(acc);
      scene.overrideMaterial = gather;
      renderer.render(scene, camera);
      if (step && b + BATCH < dirs.length) {
        leave();
        if (!(await step())) return null;
        enter();
      }
    }
    scene.overrideMaterial = null;
    // Smoothing: across, then down (back into acc).
    const bu = (blur.material as THREE.ShaderMaterial).uniforms;
    const px = Math.max(1, (BLUR * job.width) / 8);
    bu.src.value = acc.texture;
    bu.stepUv.value.set(px / job.width, 0);
    renderer.setRenderTarget(tmp);
    blur.render(renderer);
    bu.src.value = tmp.texture;
    bu.stepUv.value.set(0, px / job.height);
    renderer.setRenderTarget(acc);
    blur.render(renderer);
    // The share of light, as grey, read back from its own target (resizing the
    // view's canvas to read it cost ~0.2 s on a big view).
    const out = new THREE.WebGLRenderTarget(job.width, job.height, { depthBuffer: false });
    let layer: HTMLCanvasElement;
    try {
      renderer.setRenderTarget(out);
      finish.render(renderer);
      layer = readTarget(renderer, out);
    } finally {
      out.dispose();
    }
    if (import.meta.env.DEV) Object.assign(window, { __envShadow: { dirs: dirs.length, R, size, layer } });
    return layer;
  } finally {
    leave();
    renderer.setPixelRatio(was.pr);
    for (const m of maps) {
      m.depthTexture?.dispose();
      m.dispose();
    }
    acc.dispose();
    tmp.dispose();
    (blur.material as THREE.Material).dispose();
    blur.dispose();
    depthMat.dispose();
    gather.dispose();
    prepass.dispose();
    (finish.material as THREE.Material).dispose();
    finish.dispose();
  }
}

// ── Baked onto the points (session 49, Guy: Web 3D preview shadows) ─────────
// The same light share as above, worked out once per point instead of per
// pixel: every point of every mesh is drawn as one pixel of a long sheet, looks
// itself up in each direction's shadow map and adds up the light that reaches
// it. Stored with the export, the viewer only multiplies it in (no cost there).

export interface ShadeBakeJob {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  /** The items that cast the shadows (only these are drawn into the maps). */
  parts: THREE.Object3D;
  room: THREE.Scene | null;
  softDeg: number;
  samples: number;
  mapSize: number;
  amount: number;
  /** What takes the shadows: each mesh's points, where it stands. */
  meshes: { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4 }[];
  /** The Endless ground's height, mm, when there is one (it stops the light from below). */
  ground?: number;
}

const SHEET_W = 4096;

const shadeVert = `
  #define BATCH ${BATCH}
  uniform sampler2D sm[BATCH];
  uniform mat4 lm[BATCH];
  uniform vec3 ld[BATCH];
  uniform float lw[BATCH];
  uniform float ground;
  uniform float texel;
  uniform float zBias;
  uniform float base;
  uniform vec2 sheet;
  varying vec2 vRG;
  float lit(sampler2D t, vec3 q) {
    if (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0 || q.z > 1.0) return 1.0;
    float o = 0.5 / MAPSIZE;
    float s = 0.0;
    s += step(q.z - zBias, texture2D(t, q.xy + vec2(-o, -o)).r);
    s += step(q.z - zBias, texture2D(t, q.xy + vec2(o, -o)).r);
    s += step(q.z - zBias, texture2D(t, q.xy + vec2(-o, o)).r);
    s += step(q.z - zBias, texture2D(t, q.xy + vec2(o, o)).r);
    return s * 0.25;
  }
  void main() {
    vec3 w = (modelMatrix * vec4(position, 1.0)).xyz;
    vec3 n = normalize(transpose(inverse(mat3(modelMatrix))) * normal);
    vec3 p = w + n * texel * 1.5;
    // On the Endless ground (s76): a foot's points stepped out under it, where all the light
    // from below reaches, and a ball's base came out bright in its own dark ring.
    p.z = max(p.z, ground + texel * 4.0);
    float R = 0.0;
    float G = 0.0;
    #pragma unroll_loop_start
    for (int i = 0; i < ${BATCH}; i++) {
      {
        float c = max(dot(n, ld[i]), 0.0) * lw[i];
        if (c > 0.0) {
          vec4 q = lm[i] * vec4(p, 1.0);
          R += c * lit(sm[i], q.xyz * 0.5 + 0.5);
          G += c;
        }
      }
    }
    #pragma unroll_loop_end
    vRG = vec2(R, G);
    float id = base + float(gl_VertexID);
    float x = mod(id, sheet.x);
    float y = floor(id / sheet.x);
    gl_Position = vec4((x + 0.5) / sheet.x * 2.0 - 1.0, (y + 0.5) / sheet.y * 2.0 - 1.0, 0.0, 1.0);
    gl_PointSize = 1.0;
  }`;

const shadeFrag = `
  varying vec2 vRG;
  void main() { gl_FragColor = vec4(vRG, 0.0, 0.0); }`;

/** Each mesh's light share per point, 0 … 255 (255 = all the light reaches it), or null with no light. */
export function bakeVertexShade(job: ShadeBakeJob): Uint8Array[] | null {
  const { renderer, scene, parts } = job;
  const box = shadedBox(parts);
  if (box.isEmpty() || !job.meshes.length) return null;
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  const R = Math.max(sphere.radius, 1);
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const dirs = lightDirections(readEnvironment(renderer, job.room), job.samples, job.softDeg, rand);
  if (!dirs.length) return null;

  const size = job.mapSize;
  const maps = Array.from({ length: BATCH }, () => {
    const rt = new THREE.WebGLRenderTarget(size, size, { depthBuffer: true });
    rt.depthTexture = new THREE.DepthTexture(size, size, THREE.FloatType);
    return rt;
  });
  const total = job.meshes.reduce((a, m) => a + m.geometry.getAttribute('position').count, 0);
  const H = Math.max(1, Math.ceil(total / SHEET_W));
  const sheet = new THREE.WebGLRenderTarget(SHEET_W, H, { type: THREE.FloatType, depthBuffer: false });
  const depthMat = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide });
  const uniforms = {
    sm: { value: maps.map((m) => m.depthTexture) },
    lm: { value: Array.from({ length: BATCH }, () => new THREE.Matrix4()) },
    ld: { value: Array.from({ length: BATCH }, () => new THREE.Vector3()) },
    lw: { value: new Array<number>(BATCH).fill(0) },
    texel: { value: (2 * R) / size },
    zBias: { value: 1 / size },
    base: { value: 0 },
    ground: { value: job.ground ?? -1e9 },
    sheet: { value: new THREE.Vector2(SHEET_W, H) },
  };
  const pointMat = new THREE.ShaderMaterial({
    uniforms,
    defines: { MAPSIZE: `${size}.0` },
    vertexShader: shadeVert,
    fragmentShader: shadeFrag,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
    blendEquation: THREE.AddEquation,
    depthTest: false,
    depthWrite: false,
  });
  // One cloud of points per mesh, sharing the mesh's own points (normals made where missing).
  const cloud = new THREE.Scene();
  const made: THREE.BufferGeometry[] = [];
  let at = 0;
  const bases: number[] = [];
  for (const m of job.meshes) {
    const g = new THREE.BufferGeometry();
    made.push(g);
    g.setAttribute('position', m.geometry.getAttribute('position'));
    let nrm = m.geometry.getAttribute('normal');
    if (!nrm) {
      const c = m.geometry.clone();
      c.computeVertexNormals();
      nrm = c.getAttribute('normal');
      made.push(c);
    }
    g.setAttribute('normal', nrm);
    const pts = new THREE.Points(g, pointMat);
    pts.frustumCulled = false;
    pts.matrixAutoUpdate = false;
    pts.matrix.copy(m.matrix);
    pts.matrixWorld.copy(m.matrix);
    pts.matrixWorldAutoUpdate = false;
    const b = at;
    pts.onBeforeRender = () => {
      uniforms.base.value = b;
      pointMat.uniformsNeedUpdate = true;
    };
    cloud.add(pts);
    bases.push(at);
    at += g.getAttribute('position').count;
  }
  let showBake = () => {};
  const lightCam = new THREE.OrthographicCamera(-R, R, R, -R, R * 0.5, R * 3.5);
  const flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const shown = scene.children.map((o) => o.visible);
  const bg = scene.background;
  const was = { target: renderer.getRenderTarget(), autoClear: renderer.autoClear, clear: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha(), shadow: renderer.shadowMap.autoUpdate };
  try {
    showBake = hideBackdrops(parts);
    scene.children.forEach((o) => (o.visible = o === parts));
    scene.background = null;
    renderer.shadowMap.autoUpdate = false;
    renderer.autoClear = false;
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(sheet);
    renderer.clear(true, true, true);
    for (let b = 0; b < dirs.length; b += BATCH) {
      scene.overrideMaterial = depthMat;
      FormLOD.mapPx = size;
      for (let i = 0; i < BATCH; i++) {
        const dir = dirs[b + i];
        uniforms.lw.value[i] = dir ? dir.w : 0;
        if (!dir) continue;
        lightCam.position.copy(sphere.center).addScaledVector(dir.d, R * 2);
        lightCam.up.set(Math.abs(dir.d.z) > 0.95 ? 1 : 0, 0, Math.abs(dir.d.z) > 0.95 ? 0 : 1);
        lightCam.lookAt(sphere.center);
        lightCam.updateMatrixWorld();
        lightCam.updateProjectionMatrix();
        uniforms.lm.value[i].multiplyMatrices(lightCam.projectionMatrix, lightCam.matrixWorldInverse);
        uniforms.ld.value[i].copy(dir.d);
        renderer.setRenderTarget(maps[i]);
        renderer.clear(true, true, true);
        renderer.render(scene, lightCam);
      }
      FormLOD.mapPx = null;
      scene.overrideMaterial = null;
      pointMat.uniformsNeedUpdate = true;
      renderer.setRenderTarget(sheet);
      renderer.render(cloud, flat);
    }
    const px = new Float32Array(SHEET_W * H * 4);
    renderer.readRenderTargetPixels(sheet, 0, 0, SHEET_W, H, px);
    const a = 2.0404 * ALBEDO - 0.3324;
    const bb = -4.7951 * ALBEDO + 0.6417;
    const c = 2.7552 * ALBEDO + 0.6903;
    return job.meshes.map((m, k) => {
      const n = m.geometry.getAttribute('position').count;
      const out = new Uint8Array(n);
      for (let i = 0; i < n; i++) {
        const o = (bases[k] + i) * 4;
        const r = px[o];
        const g = px[o + 1];
        let v = g > 0 ? Math.min(1, Math.max(0, r / g)) : 1;
        v = Math.max(v, ((v * a + bb) * v + c) * v);
        v = 1 + (v - 1) * job.amount;
        out[i] = Math.round(Math.min(1, v) * 255);
      }
      return out;
    });
  } finally {
    showBake();
    FormLOD.mapPx = null;
    scene.overrideMaterial = null;
    scene.children.forEach((o, i) => (o.visible = shown[i]));
    scene.background = bg;
    renderer.shadowMap.autoUpdate = was.shadow;
    renderer.autoClear = was.autoClear;
    renderer.setClearColor(was.clear, was.alpha);
    renderer.setRenderTarget(was.target);
    for (const m of maps) {
      m.depthTexture?.dispose();
      m.dispose();
    }
    sheet.dispose();
    depthMat.dispose();
    pointMat.dispose();
    for (const g of made) g.dispose();
  }
}

/** Hide the backdrop items under root (SceneItem.backdrop: the Endless dome,
 *  s73) for a shadow or darkening pass; returns the call that shows them again. */
export function hideBackdrops(root: THREE.Object3D): () => void {
  const off: THREE.Object3D[] = [];
  root.traverse((o) => {
    if (o.userData.backdrop && o.visible) {
      o.visible = false;
      off.push(o);
    }
  });
  return () => off.forEach((o) => (o.visible = true));
}

/** The box round what takes part in the shadows (backdrops and the Endless
 *  ground left out: a 100 m dome would spread the shadow maps over the whole sky). */
function shadedBox(parts: THREE.Object3D): THREE.Box3 {
  const box = new THREE.Box3();
  parts.updateWorldMatrix(true, true);
  const show = hideBackdrops(parts);
  try {
    parts.traverseVisible((o) => {
      const m = o as THREE.Mesh;
      // The Endless ground takes shadows but doesn't set their framing (a 37 m disc).
      if (m.isMesh && m.geometry && !m.userData.endlessGround) {
        m.geometry.boundingBox ?? m.geometry.computeBoundingBox();
        box.union(new THREE.Box3().copy(m.geometry.boundingBox!).applyMatrix4(m.matrixWorld));
      }
    });
  } finally {
    show();
  }
  return box;
}
