import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { StudioDef } from './studio';
import { buildMaterialFrom } from './matLibrary';

/**
 * Endless environments (s73, Guy): a sky dome that goes on for ever, its
 * horizon blending into the ground, so a sculpture on a lawn sits in a park
 * or city at night without modelling the place. The HDRI still lights the
 * pieces; the dome shows a sky picture of its own (or the HDRI's sky), and
 * low down both the dome and the far ground turn into the HDRI's own
 * horizon colour, read in each direction: the orange glow of a lit city on
 * one side, the blue night on the other. Changing or turning the HDRI moves
 * the glow with the light. No real fog: one colour, matched (Guy: "the fog
 * is just faked due to the lighting").
 *
 * The sky is drawn like the HDRI background (behind everything, never
 * clipped); the ground fade is three's fog, reworked (installEndlessFog): by
 * distance from the scene's middle along the ground, towards the same
 * horizon colour, read from the lighting map every lit material already has.
 */

/** A dome: which HDRI groups it goes with, and its sky picture. */
export interface EndlessDome {
  id: string;
  name: string;
  /** The two switches that pick it (s75, Guy): Day | Night and Park | City. */
  time: 'day' | 'night';
  place: 'park' | 'city';
  /** The HDRI groups (studio.ts `group`) whose places light it. */
  groups: string[];
  /** Its own sky (an equirectangular picture, seamless left to right); null = the HDRI's sky. */
  wrap: string | null;
  /** Turn of the picture against the HDRI, degrees. */
  wrapTurn: number;
  /** The picture's colour, multiplied (linear; [1, 1, 1] = as it is). */
  wrapTint: [number, number, number];
  /** The picture raised this far, degrees (its own treeline or hills go under the horizon glow). */
  wrapLift: number;
  /** The horizon glow's brightness against the HDRI's horizon. */
  bandGain: number;
  /** The far ground's brightness against the glow (the lawn fades into this). */
  groundGain: number;
  /** Where the horizon comes from: 'hdri' = the HDRI's glow in each direction
   *  (night: lit cities); 'wrap' = the picture's own haze all round, the lawn
   *  fading into the picture's colour just under its horizon (day: an even haze). */
  horizon: 'hdri' | 'wrap';
  /** Its own ground in the middle (s73, Guy: paving for the city, grass for the rest). */
  ground: EndlessGroundDef;
  /** The picture laid onto real shapes instead of a dome at infinity (s73, City:
   *  a plaza has nothing to hide a seam behind). Its lower half goes onto the floor
   *  (z 0), exact from any camera; the buildings onto a wall (an upright cylinder
   *  round the middle) and the sky onto a flat cap above, all seen from the
   *  picture's own eye point. No fade: the ground ends on a ring the picture has. */
  project?: EndlessProjection;
  /** Other pictures for the same dome, to choose between (Picture; s73: comparing
   *  ChatGPT's city pictures in place). Each has its own measurements. */
  /** wrapLift: this picture's own lift (degrees, negative = up), else the dome's. */
  pictures?: { wrap: string; project?: EndlessProjection; wrapLift?: number }[];
}

/** Measured from the picture (Endless dome tests: the row where each thing is). */
export interface EndlessProjection {
  /** The picture's eye height above the floor, mm (asked of ChatGPT: 1.7 m). */
  eyeMm: number;
  /** The wall's radius: where the buildings stand, mm. */
  wallMm: number;
  /** The sky cap's height, mm (above the tallest roof). */
  capMm: number;
  /** The ground disc's radius, mm: it ends in an edging strip (a real line, s73 Guy). */
  ringMm: number;
  /** The edging strip's width, mm (darker stone at the disc's rim); 0: none. */
  kerbMm: number;
  /** Instead of an edge: our paving fades into the picture's own floor over this
   *  last stretch before the ring, mm (s75, picture 5: no plaza ring to stop at). */
  fadeMm?: number;
  /** The border measured all round (s73: ChatGPT's "square" came out neither
   *  square nor centred): the distance to the first upright thing, mm, at picture
   *  u = i / length (Endless dome tests/profile.py). The wall and the ground both
   *  follow it; wallMm and ringMm then only bound it. */
  profileMm?: number[];
}

/** A projection's border distance at picture u (0 to 1), mm. */
export function borderAt(p: EndlessProjection, u: number): number {
  const a = p.profileMm;
  if (!a?.length) return p.wallMm;
  const f = (((u % 1) + 1) % 1) * a.length;
  const i = Math.floor(f);
  return a[i % a.length] + (a[(i + 1) % a.length] - a[i % a.length]) * (f - i);
}

/** A dome's ground: a tiled disc out to where the fade ends, grass on it or not. */
export interface EndlessGroundDef {
  /** The maps: grass in public/materials/endless-grass/ (built as a library
   *  material), paving in public/endless/ground/paving-col / -nor / -rough .jpg. */
  maps: 'grass' | 'paving';
  /** One repeat of the maps, mm (their real size). */
  tileMm: number;
  /** Colour over the maps, sRGB hex; channels may go past 1 by `lift` (a dark scan made paler). */
  tint: string;
  lift: number;
  /** A picture-laid ground (project): its colour, read from the picture's floor, times
   *  this (linear r, g, b; default as read). s75: City at night's warmer paving. */
  floorGain?: [number, number, number];
  /** Low-poly grass clumps over it (public/endless/ground/grass.glb, instanced). */
  grass: boolean;
}

/** Every dome defined; only those with a sky picture are offered (s73, Guy:
 *  an HDRI's own sky has the wrong perspective for an endless distance; Park and
 *  City wait for pictures made for it). New skies are added beside these,
 *  never in place of one: the Night dome stays as Guy approved it. */
const ALL_DOMES: EndlessDome[] = [
  // Night: Poly Haven's Moonless Golf (CC0) darkened blue, as Guy's NETPark dome. s74: Guy's
  // HD version (Night_Stars.png, 6144 x 3072, saved as JPG q95; measured: same place, no
  // shift, edges join); the original kept as night-sky-v1.jpg.
  // wrapLift 9 (was 12; s74, Guy: the picture up so the glow cuts less of its treeline;
  // 6 was too much, half that move).
  { id: 'night', name: 'Night sky', time: 'night', place: 'park', groups: ['City at night'], wrap: '/endless/night-sky.jpg', wrapTurn: 0, wrapTint: [0.18, 0.23, 0.36], wrapLift: 9, bandGain: 0.12, groundGain: 0.45, horizon: 'hdri',
    ground: { maps: 'grass', tileMm: 2000, tint: '#9fd27a', lift: 1, grass: true } },
  // Park: Guy's HD render (s74, Park_360.png, 6144 x 3072, edges already join). Kept:
  // ChatGPT's second (s73) as park-sky-v2.png, the first, misty one as park-sky-v1.png.
  // wrapLift -3: the picture raised 3° (s74, Guy: Park's background should go up,
  // the opposite of Night's dome coming down to the grass; negative lift = up).
  { id: 'park', name: 'Park by day', time: 'day', place: 'park', groups: ['Outdoors'], wrap: '/endless/park-sky.png', wrapTurn: 0, wrapTint: [1, 1, 1], wrapLift: -3, bandGain: 1, groundGain: 1, horizon: 'wrap',
    // Tint matched by eye to the picture's lawn (s73).
    ground: { maps: 'grass', tileMm: 2000, tint: '#c8f070', lift: 1, grass: true } },
  // City by day (s75, Guy: "for city we only use picture number 5"; 1 to 4 removed, their
  // files in Endless dome tests/Old city pictures). History: s73 three ChatGPT plazas
  // (38, 23, 18, 13 m rings); s75 Picture 1 edited with cafés and shops (v1, v2), then
  // ChatGPT regenerated it on our 1 m grid (props at 24 m stand on row 1605: v4), then
  // its tiled re-detail (v5: same rows to the pixel, much sharper), edges blended.
  // Measured: building bases row 0.519, paving step 0.5415; no lift needed. Our paving
  // fades into the picture's own floor over the last 5 m (no kerb ring).
  { id: 'city', name: 'City by day', time: 'day', place: 'city', groups: ['City'], wrap: '/endless/city-day.jpg', wrapTurn: 0, wrapTint: [1, 1, 1], wrapLift: 0, bandGain: 1, groundGain: 1, horizon: 'wrap',
    // Poly Haven Granite Tile (CC0): big square slabs as the picture's plaza, made paler.
    ground: { maps: 'paving', tileMm: 3500, tint: '#ffe2c8', lift: 3.1, grass: false },
    project: { eyeMm: 1700, wallMm: 23000, capMm: 150000, ringMm: 22900, kerbMm: 0, fadeMm: 5000 } },
  // City at night (s75, Guy): ChatGPT relit City by day as night in the same chat (prompt:
  // Endless dome tests/ChatGPT - City night/PROMPT.txt; colours from the Night dome's sky and
  // Hansaplatz). Measured: same rows as the day picture, so the same settings. Lit by the
  // night cities, a group it shares with the Night sky (which stays their default).
  // Brightened copy linked (s75, Guy: lift it, non-destructively): gamma 0.75 then x1.12 from the
  // lossless original (scratchpad brighten.ps1); ChatGPT's own kept beside it as city-night.jpg.
  { id: 'city-night', name: 'City at night', time: 'night', place: 'city', groups: ['City at night'], wrap: '/endless/city-night-bright.jpg', wrapTurn: 0, wrapTint: [1, 1, 1], wrapLift: 0, bandGain: 1, groundGain: 1, horizon: 'wrap',
    // floorGain: warmer than the colour read from the picture (s75, Guy: our paving looked
    // grey against the brightened night picture's gold-lit floor). Measured (medians): the
    // picture's floor is (160, 129, 103) where ours is read, (166, 125, 90) at the ring; this
    // gain takes the one to the other (linear), and eases off through the fade.
    ground: { maps: 'paving', tileMm: 3500, tint: '#ffe2c8', lift: 3.1, grass: false, floorGain: [1.08, 0.93, 0.74] },
    project: { eyeMm: 1700, wallMm: 23000, capMm: 150000, ringMm: 22900, kerbMm: 0, fadeMm: 5000 } },
];
export const ENDLESS_DOMES: EndlessDome[] = ALL_DOMES.filter((d) => d.wrap);

/** Does this HDRI go with the dome (one of the HDRIs it recommends)? */
export const domeFits = (dome: EndlessDome, def: StudioDef) => dome.groups.includes(def.group as string);

/** The Endless dome on screen. s76 (Guy): the dome is a Background choice of its own and
 *  `domeId` (the environment's endlessDome) holds whatever the HDRI is (another HDRI is
 *  only a mismatch, marked in the picker). Without one (environments saved before s76):
 *  the dome the HDRI goes with, as before; null if none. */
export function endlessDomeFor(def: StudioDef, picture = 0, domeId?: string): EndlessDome | null {
  const d = ENDLESS_DOMES.find((x) => x.id === domeId) ?? ENDLESS_DOMES.find((x) => domeFits(x, def)) ?? null;
  // Picture 1 is the dome's own; 2 on are its `pictures`.
  const p = d && picture > 0 ? d.pictures?.[picture - 1] : undefined;
  return d && p ? { ...d, wrap: p.wrap, project: p.project ?? d.project, wrapLift: p.wrapLift ?? d.wrapLift } : d;
}

/** Where the ground starts fading and where it is all horizon colour (mm from the middle). */
export const ENDLESS_FADE = { near: 12000, far: 18500 };
/** How blurred the horizon colour is read (lighting map roughness: wider = smoother). */
const BAND_ROUGH = '0.55';

const vert = /* glsl */ `
varying vec3 vDir;
varying vec3 vWorld;
void main() {
  vDir = position;
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  p.z = p.w * 0.99999;
  gl_Position = p;
}`;

const frag = /* glsl */ `
#include <common>
#include <cube_uv_reflection_fragment>
uniform sampler2D envMap;
uniform mat3 envMapRotation;
uniform samplerCube tCube;
uniform sampler2D tWrap;
uniform float uUseWrap;
uniform float uWrapTurn;
uniform vec3 uWrapTint;
uniform float uWrapLift;
uniform float uLod;
uniform float uHorizon;
uniform float uBlend;
uniform float uBandGain;
uniform float uGroundGain;
// The sky's brightness (s76: the Endless group's Sky row), 1 = as signed off.
uniform float uGain;
uniform float uFromWrap;
uniform float uProj;
uniform float uEye;
uniform float uWall;
uniform float uCap;
uniform float uUseProfile;
uniform float uProfile[72];
uniform float uRim;
varying vec3 vDir;
varying vec3 vWorld;

// The measured border's distance where p is (picture u, turned with the HDRI).
float border(vec2 p) {
  float u = fract(atan(p.y, p.x) * RECIPROCAL_PI2 + 0.5 + uWrapTurn);
  float f = u * 72.0;
  int i = int(floor(f)) % 72;
  int j = (i + 1) % 72;
  return mix(uProfile[i], uProfile[j], fract(f));
}

// Projected (EndlessProjection): where the camera's ray meets the floor, the wall
// or the cap, and the picture's direction to that point from its own eye point.
vec3 projected(vec3 ro, vec3 rd) {
  // Outside the border (or above the cap) the shapes make no sense: the plain dome.
  float rb = uUseProfile > 0.5 ? border(ro.xy) : uWall;
  if (length(ro.xy) > rb || ro.z > uCap) return rd;
  float t = 1e20;
  float a = dot(rd.xy, rd.xy);
  if (uUseProfile > 0.5 && a > 1e-12) {
    // The measured border: march out to where the ray first crosses it, then halve in.
    bool in0 = length(ro.xy) < border(ro.xy);
    float tMax = (length(ro.xy) + uWall * 1.5) / sqrt(a);
    float lo = 0.0;
    float hi = -1.0;
    for (int k = 1; k <= 64; k++) {
      float tk = tMax * float(k) / 64.0;
      vec2 q = ro.xy + rd.xy * tk;
      if ((length(q) < border(q)) != in0) { hi = tk; break; }
      lo = tk;
    }
    if (hi > 0.0) {
      for (int k = 0; k < 10; k++) {
        float m = 0.5 * (lo + hi);
        vec2 q = ro.xy + rd.xy * m;
        if ((length(q) < border(q)) != in0) hi = m; else lo = m;
      }
      t = hi;
    }
  } else if (a > 1e-12) {
    float b = dot(ro.xy, rd.xy);
    float c = dot(ro.xy, ro.xy) - uWall * uWall;
    float q = b * b - a * c;
    if (q >= 0.0) {
      float tw = (-b + sqrt(q)) / a;
      if (tw > 0.0) t = tw;
    }
  }
  float tWall = t;
  if (rd.z < 0.0 && ro.z > 0.0) t = min(t, -ro.z / rd.z);
  if (rd.z > 0.0 && ro.z < uCap) t = min(t, (uCap - ro.z) / rd.z);
  if (t > 1e19) return rd;
  vec3 p = ro + rd * t;
  // The eye follows the camera (s75): the picture was painted from uEye, so from a
  // lower or higher camera its horizon sat off the camera's own. On the wall, heights
  // are remapped so the wall's foot stays on the paving (trees don't sink or float),
  // the picture's horizon lands at the camera's height (0.5 to 3 m), and the shift
  // eases out over half the wall's distance above it (tops as before).
  // OFF (s75, Guy: from a low or high camera the café tables and people at the
  // trees were squashed or stretched): the plain projection keeps what stands at
  // the wall true to size from any height; only the far horizon sits off eye level.
  const bool EYE_FOLLOW = false;
  if (EYE_FOLLOW && t == tWall) {
    float ec = clamp(ro.z, 500.0, 3000.0);
    float s = 0.5 * uWall;
    p.z = p.z < ec ? p.z * uEye / ec : p.z + (uEye - ec) * max(0.0, 1.0 - (p.z - ec) / s);
  }
  return normalize(p - vec3(0.0, 0.0, uEye));
}

vec3 band(vec3 d) {
  vec2 h = d.xy;
  if (dot(h, h) < 1e-8) h = vec2(1.0, 0.0);
  return textureCubeUV(envMap, envMapRotation * normalize(vec3(h, 0.0)), ${BAND_ROUGH}).rgb * uBandGain;
}

// The picture by direction, with no seam where its ends meet: the slope of u is
// taken from whichever of two versions of it doesn't jump there.
vec3 wrap(vec3 d) {
  float u = atan(d.y, d.x) * RECIPROCAL_PI2 + 0.5 + uWrapTurn;
  float v = clamp((asin(clamp(d.z, -1.0, 1.0)) + uWrapLift) * RECIPROCAL_PI + 0.5, 0.0, 1.0);
  float uA = fract(u);
  float uB = fract(u + 0.5) - 0.5;
  vec2 dA = vec2(dFdx(uA), dFdy(uA));
  vec2 dB = vec2(dFdx(uB), dFdy(uB));
  vec2 du = dot(dA, dA) < dot(dB, dB) ? dA : dB;
  vec2 gx = vec2(du.x, dFdx(v));
  vec2 gy = vec2(du.y, dFdy(v));
  return textureGrad(tWrap, vec2(uA, v), gx, gy).rgb * uWrapTint;
}

void main() {
  vec3 d = normalize(vDir);
  if (uProj > 0.5) d = projected(cameraPosition, normalize(vWorld - cameraPosition));
  float el = asin(clamp(d.z, -1.0, 1.0));
  // The dome lowered to the lawn's edge (s74, Guy: Night's glow should start right
  // by the grass, with no dark gap however high the camera is). One drop for the
  // whole dome, from the lawn's far edge (uRim from the middle) in the direction the
  // camera faces: how far below level that edge is seen. The picture, glow and
  // horizon all move down by it. Near level from a low camera, so little changes
  // there; worked per direction it left a seam where the view stops crossing the lawn.
  if (uRim > 0.0) {
    vec3 fwd = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
    float fl = length(fwd.xy);
    vec2 c = cameraPosition.xy;
    // Looking straight down there's no horizon in view: towards the middle then.
    vec2 u = fl > 1e-4 ? fwd.xy / fl : (dot(c, c) > 1.0 ? -normalize(c) : vec2(1.0, 0.0));
    float b = dot(c, u);
    float q = b * b - (dot(c, c) - uRim * uRim);
    float t = -b + sqrt(max(q, 0.0));
    // Facing away from the lawn (camera outside it): eased out as it turns.
    float w = smoothstep(-0.3 * uRim * uRim, 0.0, q) * smoothstep(0.0, 0.25 * uRim, t);
    float rimEl = atan(-max(cameraPosition.z, 0.0), max(t, 1.0));
    // 0.79 of the full drop (Guy, s74: the full one put the glow too low, half
    // was a little short, then 15 % more twice and 20 % more).
    float drop = 0.79 * w * clamp(uHorizon - (rimEl + 0.3 * uBlend), 0.0, 0.45);
    if (drop > 0.0) {
      // Tapered to nothing at the zenith, so the top of the sky isn't squeezed.
      float dl = length(d.xy);
      el += drop * (1.0 - clamp(el / 1.5708, 0.0, 1.0));
      d = vec3((dl > 1e-6 ? d.xy / dl : vec2(1.0, 0.0)) * cos(el), sin(el));
    }
  }
  vec3 sky = uUseWrap > 0.5 ? wrap(d) : textureLod(tCube, d, uLod).rgb;
  if (uFromWrap > 0.5) {
    // The picture's own haze all round (the lawn fades into its colour).
    gl_FragColor = vec4(sky * uGain, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    return;
  }
  vec3 b = band(d);
  // Far ground (as dark as the lawn's fade) up to the glow at the horizon, then the sky.
  vec3 col = mix(b * uGroundGain, b, smoothstep(uHorizon - 0.3 * uBlend, uHorizon, el));
  col = mix(col, sky, smoothstep(uHorizon, uHorizon + uBlend, el));
  gl_FragColor = vec4(col * uGain, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export interface EndlessSkyOptions {
  /** The horizon's height, degrees above level. */
  horizonDeg: number;
  /** How far up the glow reaches into the sky, degrees. */
  blendDeg: number;
  /** The HDRI's turn, degrees (the picture turns with it). */
  turnDeg: number;
  /** Background blur as a mip of the HDRI cube (no picture only). */
  lod: number;
  /** Brightness of the sky (s76, the Endless group's Sky row): 1 = as signed off. */
  gain?: number;
}

/** The endless sky: the scene's lighting map (`env`, a PMREM), the HDRI cube
 *  (its sky, when the dome has no picture) and the picture (or null). */
export function endlessSky(env: THREE.Texture, cube: THREE.Texture, wrap: THREE.Texture | null, dome: EndlessDome, o: EndlessSkyOptions): THREE.Mesh {
  const geo = new THREE.SphereGeometry(100000, 96, 48);
  // Sphere is Y-up; the room is Z-up.
  geo.rotateX(Math.PI / 2);
  const h = (env.image as { height: number }).height;
  const maxMip = Math.log2(h) - 2;
  const mat = new THREE.ShaderMaterial({
    defines: {
      ENVMAP_TYPE_CUBE_UV: '',
      CUBEUV_TEXEL_WIDTH: 1 / (3 * Math.max(Math.pow(2, maxMip), 7 * 16)),
      CUBEUV_TEXEL_HEIGHT: 1 / h,
      CUBEUV_MAX_MIP: `${maxMip}.0`,
    },
    uniforms: {
      envMap: { value: env },
      envMapRotation: { value: new THREE.Matrix3() },
      tCube: { value: cube },
      tWrap: { value: wrap },
      uUseWrap: { value: wrap ? 1 : 0 },
      uWrapTurn: { value: 0 },
      uWrapTint: { value: new THREE.Vector3(...dome.wrapTint) },
      uWrapLift: { value: THREE.MathUtils.degToRad(dome.wrapLift) },
      uLod: { value: o.lod },
      uHorizon: { value: 0 },
      uBlend: { value: 0.1 },
      uBandGain: { value: dome.bandGain },
      uGroundGain: { value: dome.groundGain },
      uGain: { value: 1 },
      uFromWrap: { value: dome.horizon === 'wrap' && wrap ? 1 : 0 },
      uProj: { value: dome.project && wrap ? 1 : 0 },
      uEye: { value: dome.project?.eyeMm ?? 1700 },
      uWall: { value: dome.project?.wallMm ?? 50000 },
      uCap: { value: dome.project?.capMm ?? 100000 },
      uUseProfile: { value: dome.project?.profileMm?.length ? 1 : 0 },
      uProfile: { value: Array.from({ length: 72 }, (_, i) => (dome.project ? borderAt(dome.project, i / 72) : 0)) },
      // The lawn's edge the dome is lowered to: the HDRI-glow domes only (Night);
      // Park and City keep their own pictures' horizons.
      uRim: { value: dome.horizon === 'hdri' && !dome.project ? ENDLESS_FADE.far : 0 },
    },
    vertexShader: vert,
    fragmentShader: frag,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    toneMapped: true,
    fog: false,
  });
  const m = new THREE.Mesh(geo, mat);
  m.name = 'endless-sky';
  m.frustumCulled = false;
  m.renderOrder = -1000;
  m.castShadow = m.receiveShadow = false;
  m.raycast = () => {};
  m.userData.endlessDome = dome.id;
  setEndlessSky(m, o);
  return m;
}

/** Change the horizon, blend, turn or blur of a sky made by endlessSky. */
export function setEndlessSky(sky: THREE.Mesh, o: Partial<EndlessSkyOptions>) {
  const u = (sky.material as THREE.ShaderMaterial).uniforms;
  const dome = ENDLESS_DOMES.find((d) => d.id === sky.userData.endlessDome);
  if (o.horizonDeg !== undefined) u.uHorizon.value = THREE.MathUtils.degToRad(o.horizonDeg);
  if (o.blendDeg !== undefined) u.uBlend.value = Math.max(1e-3, THREE.MathUtils.degToRad(o.blendDeg));
  if (o.turnDeg !== undefined) u.uWrapTurn.value = fogU.endlessTurn.value = -((o.turnDeg + (dome?.wrapTurn ?? 0)) / 360);
  if (o.lod !== undefined) u.uLod.value = o.lod;
  if (o.gain !== undefined) u.uGain.value = o.gain;
}

/** The Endless group's Ground row (s76): a tint and a brightness over the ground's own
 *  colours (grass, paving, the grass clumps); none = as signed off. */
export function setEndlessGroundLook(g: THREE.Object3D, look: { tint?: string; gain?: number } | undefined) {
  const k = new THREE.Color(look?.tint ?? '#ffffff').multiplyScalar(look?.gain ?? 1);
  const done = new Set<THREE.Material>();
  g.traverse((o) => {
    const mats = (o as THREE.Mesh).material;
    for (const m of (Array.isArray(mats) ? mats : mats ? [mats] : []) as THREE.Material[]) {
      if (done.has(m)) continue;
      done.add(m);
      const u = (m as THREE.ShaderMaterial).uniforms;
      if (u?.uBase) {
        const was = (m.userData.base0 ??= (u.uBase.value as THREE.Color).clone()) as THREE.Color;
        (u.uBase.value as THREE.Color).copy(was).multiply(k);
        // The picture's own floor through the fade takes it too, so there's no line where they meet.
        if (u.uPicGain) {
          const pg = (m.userData.pic0 ??= (u.uPicGain.value as THREE.Vector3).clone()) as THREE.Vector3;
          (u.uPicGain.value as THREE.Vector3).set(pg.x * k.r, pg.y * k.g, pg.z * k.b);
        }
      } else if ((m as THREE.MeshStandardMaterial).color) {
        const c = (m as THREE.MeshStandardMaterial).color;
        const was = (m.userData.col0 ??= c.clone()) as THREE.Color;
        c.copy(was).multiply(k);
      }
    }
  });
}

/** Where the dome's files are read from (s76): the app's own paths; the Web 3D preview
 *  maps them to the copies packed in the page. */
let assetUrl = (path: string) => path;
export function setEndlessAssetUrl(f: (path: string) => string) {
  assetUrl = f;
}

const wraps = new Map<string, Promise<THREE.Texture>>();
/** A dome's sky picture, loaded once. */
export function loadWrap(url: string): Promise<THREE.Texture> {
  let p = wraps.get(url);
  if (!p) {
    p = new THREE.TextureLoader().loadAsync(assetUrl(url)).then((t) => {
      t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = THREE.ClampToEdgeWrapping;
      t.generateMipmaps = true;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      t.anisotropy = 8;
      return t;
    });
    wraps.set(url, p);
  }
  return p;
}

/** The fog that fades the far ground into the horizon colour (near / far: ENDLESS_FADE). */
export function endlessFog(dome: EndlessDome, wrap: THREE.Texture | null = null): THREE.Fog | THREE.FogExp2 | null {
  installEndlessFog();
  if (wrap) {
    // The picture, shared with the fade and the projected ground (endlessGround).
    fogU.endlessWrap.value = wrap;
    fogU.endlessLift.value = THREE.MathUtils.degToRad(dome.wrapLift);
    fogU.endlessTint.value.set(...dome.wrapTint);
  }
  // Projected: no fade, the ground meets the wall at the picture's own building line.
  if (dome.project && wrap) return null;
  const g = dome.bandGain * dome.groundGain;
  // A picture's own haze: one colour, its row just under the horizon. Given as
  // three's other fog (FOG_EXP2 in the shader), so the fade uses that colour as it
  // is instead of the lighting's horizon; the distances are the same either way.
  fogU.endlessOn.value = 0;
  if (dome.horizon === 'wrap' && wrap) {
    fogU.endlessWrap.value = wrap;
    fogU.endlessOn.value = 1;
    fogU.endlessLift.value = THREE.MathUtils.degToRad(dome.wrapLift);
    fogU.endlessTint.value.set(...dome.wrapTint);
    const f = new THREE.FogExp2(hazeColour(wrap, dome), 0);
    f.name = 'endless';
    return f;
  }
  // The gain goes in its own uniform: three hands fogColor over converted to the
  // output's colour space when drawing to the screen (0.054 arrived as 0.26) and
  // unconverted into a render target, so the lawn's edge came out about 5x the
  // sky's far ground (s74, Guy: a bright rim against a dark band). fogColor stays
  // only for materials without a lighting map (plain grey).
  fogU.endlessGain.value = g;
  const f = new THREE.Fog(new THREE.Color(g, g, g), ENDLESS_FADE.near, ENDLESS_FADE.far);
  f.name = 'endless';
  return f;
}

/** The picture's average colour just under its horizon (linear, tinted). */
function hazeColour(t: THREE.Texture, dome: EndlessDome): THREE.Color {
  const img = t.image as CanvasImageSource & { width: number; height: number };
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0, 256, 128);
  const row = g.getImageData(0, 66, 256, 3).data;
  let r = 0, gr = 0, b = 0;
  for (let i = 0; i < row.length; i += 4) {
    r += row[i];
    gr += row[i + 1];
    b += row[i + 2];
  }
  const n = row.length / 4;
  const out = new THREE.Color().setRGB(r / n / 255, gr / n / 255, b / n / 255, THREE.SRGBColorSpace);
  return out.multiply(new THREE.Color(...dome.wrapTint));
}

/** The picture the far ground fades into (wrap domes), shared by every lit
 *  material: the same objects are put in each material's uniforms as three
 *  makes them (installEndlessFog), so changing them here reaches all at once. */
const fogU = {
  endlessWrap: { value: null as THREE.Texture | null },
  endlessOn: { value: 0 },
  endlessTurn: { value: 0 },
  endlessLift: { value: 0 },
  endlessTint: { value: new THREE.Vector3(1, 1, 1) },
  endlessGain: { value: 1 },
};

let installed = false;
/** Three's fog reworked (only Endless sets scene.fog): by distance from the
 *  middle along the ground, not from the camera, and towards the horizon
 *  colour in that direction read from the material's own lighting map (fogColor
 *  is its gain; materials without one fade to plain grey). Fog runs after tone
 *  mapping, so the colour is tone mapped and encoded here the same way. */
export function installEndlessFog() {
  if (installed) return;
  installed = true;
  // Three copies a built-in material's uniforms from ShaderLib when it builds
  // its shader; the copy of any with fog gets the shared picture uniforms too.
  const U = THREE.UniformsUtils as unknown as { clone: (u: Record<string, THREE.IUniform>) => Record<string, THREE.IUniform> };
  const clone = U.clone;
  U.clone = (src) => {
    const out = clone(src);
    if (src && 'fogColor' in src) Object.assign(out, fogU);
    return out;
  };
  const C = THREE.ShaderChunk as unknown as Record<string, string>;
  C.fog_pars_vertex = /* glsl */ `
#ifdef USE_FOG
  varying float vFogDepth;
  varying vec3 vFogWorld;
#endif`;
  C.fog_vertex = /* glsl */ `
#ifdef USE_FOG
  vFogDepth = - mvPosition.z;
  vec4 fogW = vec4(transformed, 1.0);
  #ifdef USE_BATCHING
    fogW = batchingMatrix * fogW;
  #endif
  #ifdef USE_INSTANCING
    fogW = instanceMatrix * fogW;
  #endif
  vFogWorld = (modelMatrix * fogW).xyz;
#endif`;
  C.fog_pars_fragment = /* glsl */ `
#ifdef USE_FOG
  uniform vec3 fogColor;
  varying float vFogDepth;
  varying vec3 vFogWorld;
  #ifdef FOG_EXP2
    uniform float fogDensity;
    uniform sampler2D endlessWrap;
    uniform float endlessOn;
    uniform float endlessTurn;
    uniform float endlessLift;
    uniform vec3 endlessTint;
    // The dome's picture in direction d, exactly as the sky draws it (endless.ts frag wrap()).
    vec3 endlessPic(vec3 d) {
      float u = atan(d.y, d.x) * RECIPROCAL_PI2 + 0.5 + endlessTurn;
      float v = clamp((asin(clamp(d.z, -1.0, 1.0)) + endlessLift) * RECIPROCAL_PI + 0.5, 0.0, 1.0);
      float uA = fract(u);
      float uB = fract(u + 0.5) - 0.5;
      vec2 dA = vec2(dFdx(uA), dFdy(uA));
      vec2 dB = vec2(dFdx(uB), dFdy(uB));
      vec2 du = dot(dA, dA) < dot(dB, dB) ? dA : dB;
      return textureGrad(endlessWrap, vec2(uA, v), vec2(du.x, dFdx(v)), vec2(du.y, dFdy(v))).rgb * endlessTint;
    }
  #else
    uniform float fogNear;
    uniform float fogFar;
    uniform float endlessGain;
  #endif
#endif`;
  C.fog_fragment = /* glsl */ `
#ifdef USE_FOG
  float fogFactor = smoothstep(${ENDLESS_FADE.near.toFixed(1)}, ${ENDLESS_FADE.far.toFixed(1)}, length(vFogWorld.xy));
  vec3 fogC = fogColor;
  #if !defined(FOG_EXP2) && defined(USE_ENVMAP) && defined(ENVMAP_TYPE_CUBE_UV)
    // The horizon in the direction it is seen in, as the sky behind it.
    vec2 fogH = vFogWorld.xy - cameraPosition.xy;
    if (dot(fogH, fogH) < 1.0) fogH = vec2(1.0, 0.0);
    fogC = textureCubeUV(envMap, envMapRotation * normalize(vec3(fogH, 0.0)), ${BAND_ROUGH}).rgb * endlessGain;
  #endif
  #ifdef FOG_EXP2
    // A picture dome: the far ground turns into the picture right behind it, so
    // its edge meets the sky with no line, whatever the picture shows there.
    if (endlessOn > 0.5) fogC = endlessPic(normalize(vFogWorld - cameraPosition));
  #endif
  #ifdef TONE_MAPPING
    fogC = toneMapping(fogC);
  #endif
  fogC = linearToOutputTexel(vec4(fogC, 1.0)).rgb;
  gl_FragColor.rgb = mix(gl_FragColor.rgb, fogC, fogFactor);
#endif`;
}

const grounds = new Map<string, Promise<THREE.Group>>();
let grassModel: Promise<THREE.Object3D> | null = null;

/** A dome's ground (made once per dome, kept): the tiled disc, and the grass if
 *  it has some. Flagged userData.endlessGround (left out of the scene's size and
 *  of the shadow framing; it still takes the shadows and the contact darkening);
 *  the grass is also a backdrop (no shadows: 0.9 M triangles, Guy s73). Not
 *  pickable. Z up, mm, top at 0. */
export function endlessGround(dome: EndlessDome): Promise<THREE.Group> {
  const key = `${dome.id}|${dome.wrap}`;
  let p = grounds.get(key);
  if (!p) {
    p = makeGround(dome);
    grounds.set(key, p);
  }
  return p;
}

/** A band between two distances that follow the picture's border (u: picture
 *  u at no turn; the ground is turned with the HDRI, endlessGroundTurn). UVs
 *  0 to 1 across 2R, as a disc of radius R would have. */
function rimGeometry(inner: (u: number) => number, outer: (u: number) => number, R: number): THREE.BufferGeometry {
  const n = 288;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let k = 0; k <= n; k++) {
    const u = k / n;
    // Picture u = azimuth / 2pi + 0.5 (endless.ts wrap()).
    const a = (u - 0.5) * Math.PI * 2;
    for (const r of [inner(u), outer(u)]) {
      const x = Math.cos(a) * r, y = Math.sin(a) * r;
      pos.push(x, y, 0);
      uv.push(0.5 + x / (2 * R), 0.5 + y / (2 * R));
    }
    if (k < n) {
      const b = 2 * k;
      idx.push(b, b + 1, b + 3, b, b + 3, b + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 2 ? 1 : 0)), 3));
  g.setIndex(idx);
  return g;
}

/** Turn the ground with the HDRI (the picture turns with it). */
export function endlessGroundTurn(g: THREE.Object3D, turnDeg: number) {
  g.rotation.z = THREE.MathUtils.degToRad(turnDeg);
}

async function makeGround(dome: EndlessDome): Promise<THREE.Group> {
  const g = dome.ground;
  const R = dome.project?.ringMm ?? ENDLESS_FADE.far + 500;
  const loader = new THREE.TextureLoader();
  const tex = (kind: string, srgb: boolean) =>
    loader.loadAsync(assetUrl(`/endless/ground/${g.maps}-${kind}.jpg`)).then((t) => {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.setScalar((2 * R) / g.tileMm);
      t.anisotropy = 8;
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      return t;
    });
  let mat: THREE.Material;
  let kerb: THREE.Mesh | null = null;
  if (dome.project && dome.wrap) {
    const [detail, pic] = await Promise.all([tex('col', true), loadWrap(dome.wrap)]);
    const base = floorColour(pic, dome.project, dome.wrapLift);
    if (g.floorGain) base.multiply(new THREE.Color(...g.floorGain));
    mat = projectedGroundMaterial(detail, base, 0.75, dome.project, g.floorGain);
    // The edging: a strip of darker stone round the rim, the line where our floor
    // meets the picture's (s73, Guy: "a good transition line so it doesn't blur").
    const pr = dome.project;
    if (pr.kerbMm > 0) {
      const rim = (u: number) => Math.min(borderAt(pr, u), pr.ringMm) - 50;
      kerb = new THREE.Mesh(rimGeometry((u) => rim(u) - pr.kerbMm, rim, R), projectedGroundMaterial(detail, base.clone().multiplyScalar(0.62), 0.35));
      kerb.position.z = -1;
    }
  } else {
    // As the lawn item Guy approved (AI material "Lawn - leafy grass"): the library's
    // own build, whose anti-repeat hex tiling and broad light / dark patches hide the
    // 2 m repeat (s74, Guy: a plain three material striped where the light is low).
    mat = buildMaterialFrom({
      id: `endless-${g.maps}`, name: 'Endless ground', cat: 'arch',
      color: '#' + new THREE.Color(g.tint).multiplyScalar(g.lift).getHexString(),
      metalness: 0, roughness: 0.95, sheen: 0.3, bump: 1.2,
      tex: `endless-${g.maps}`, size: g.tileMm,
    });
  }
  // With an edging strip the paving stops where it starts (no overlap to flicker).
  const pr = dome.project;
  const discGeo = kerb && pr
    ? rimGeometry(() => 0, (u) => Math.min(borderAt(pr, u), pr.ringMm) - 50 - pr.kerbMm, R)
    : new THREE.CircleGeometry(R, 192);
  const disc = new THREE.Mesh(discGeo, mat);
  disc.name = 'endless-ground';
  disc.receiveShadow = true;
  disc.castShadow = false;
  disc.raycast = () => {};
  disc.userData.endlessGround = true;
  // Just under 0: no fighting with a floor or an item resting at 0.
  disc.position.z = -1;
  const out = new THREE.Group();
  out.name = `endless-ground-${dome.id}`;
  out.userData.endlessGround = true;
  out.add(disc);
  if (kerb) {
    kerb.name = 'endless-kerb';
    kerb.receiveShadow = true;
    kerb.castShadow = false;
    kerb.raycast = () => {};
    kerb.userData.endlessGround = true;
    out.add(kerb);
  }
  if (g.grass) {
    const grass = (await loadGrass()).clone();
    out.add(grass);
  }
  return out;
}

export const ENDLESS_GRASS = '/endless/ground/grass.glb';
/** The files a dome reads (the Web 3D preview packs them): its picture, the projected
 *  ground's paving, or the grass clumps; the lawn's maps are library pictures (endless-<maps>). */
export function endlessFiles(dome: EndlessDome): { pictures: string[]; models: string[]; libTex: string | null } {
  const g = dome.ground;
  const projected = !!(dome.project && dome.wrap);
  return {
    pictures: [...(dome.wrap ? [dome.wrap] : []), ...(projected ? [`/endless/ground/${g.maps}-col.jpg`] : [])],
    models: g.grass ? [ENDLESS_GRASS] : [],
    libTex: projected ? null : `endless-${g.maps}`,
  };
}

function loadGrass(): Promise<THREE.Object3D> {
  grassModel ??= new GLTFLoader().loadAsync(assetUrl(ENDLESS_GRASS)).then((gl) => {
    const root = gl.scene;
    // Made Y up in metres (Endless dome tests/endless_build.py, FLAT=1).
    root.rotation.x = Math.PI / 2;
    root.scale.setScalar(1000);
    root.name = 'endless-grass';
    root.userData.endlessGround = true;
    root.userData.backdrop = true;
    root.traverse((o) => {
      o.castShadow = o.receiveShadow = false;
      (o as THREE.Mesh).raycast = () => {};
      o.frustumCulled = false;
    });
    return root;
  });
  return grassModel;
}


/** The projected ground (s73): our own paving, one even colour read from the
 *  picture's floor (so it sits in the picture's light whatever the HDRI or
 *  brightness), the paving maps adding the slabs' joints and grain over it
 *  (`detail`: their brightness against their average). Unlit, toned as the sky;
 *  the scene's shadows and contact darkening are laid over it like any item's.
 *  (First tried: the picture's floor colour spot by spot. Guy: it brought the
 *  picture's blur and its paving ring in with it.) */
function projectedGroundMaterial(detail: THREE.Texture, base: THREE.Color, amount: number, pr?: EndlessProjection, gain?: [number, number, number]): THREE.ShaderMaterial {
  // The fade into the picture's floor (pr.fadeMm): the picture as the sky draws it
  // (the shared picture uniforms, so it turns and lifts with the sky).
  const fade = pr?.fadeMm ?? 0;
  const ring = pr ? Math.min(pr.ringMm, ...(pr.profileMm ?? [])) : 0;
  return new THREE.ShaderMaterial({
    uniforms: {
      endlessWrap: fogU.endlessWrap,
      endlessTurn: fogU.endlessTurn,
      endlessLift: fogU.endlessLift,
      endlessTint: fogU.endlessTint,
      uFade0: { value: ring - fade },
      uFade1: { value: ring - 100 },
      uFadeOn: { value: fade > 0 ? 1 : 0 },
      uEye: { value: pr?.eyeMm ?? 1700 },
      // The ground's floorGain, put on the picture's floor too through the fade and eased
      // off to none at the ring (s75, Guy: City at night went warm, grey, warm again).
      uPicGain: { value: new THREE.Vector3(...(gain ?? [1, 1, 1])) },
      tDetail: { value: detail },
      uDetailMean: { value: meanLuminance(detail) },
      uDetail: { value: amount },
      uBase: { value: base },
      uvTransform: { value: new THREE.Matrix3().setUvTransform(0, 0, detail.repeat.x, detail.repeat.y, 0, 0, 0) },
    },
    vertexShader: /* glsl */ `
      uniform mat3 uvTransform;
      varying vec2 vUv;
      varying vec3 vWorld;
      void main() {
        vUv = (uvTransform * vec3(uv, 1.0)).xy;
        vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      #include <common>
      uniform sampler2D tDetail;
      uniform float uDetailMean;
      uniform float uDetail;
      uniform vec3 uBase;
      uniform sampler2D endlessWrap;
      uniform float endlessTurn;
      uniform float endlessLift;
      uniform vec3 endlessTint;
      uniform float uFade0;
      uniform float uFade1;
      uniform float uFadeOn;
      uniform float uEye;
      uniform vec3 uPicGain;
      varying vec2 vUv;
      varying vec3 vWorld;
      // The picture's floor at this spot, seen from its eye (as the sky's projected()).
      vec3 picFloor(vec3 d) {
        float u = atan(d.y, d.x) * RECIPROCAL_PI2 + 0.5 + endlessTurn;
        float v = clamp((asin(clamp(d.z, -1.0, 1.0)) + endlessLift) * RECIPROCAL_PI + 0.5, 0.0, 1.0);
        float uA = fract(u);
        float uB = fract(u + 0.5) - 0.5;
        vec2 dA = vec2(dFdx(uA), dFdy(uA));
        vec2 dB = vec2(dFdx(uB), dFdy(uB));
        vec2 du = dot(dA, dA) < dot(dB, dB) ? dA : dB;
        return textureGrad(endlessWrap, vec2(uA, v), vec2(du.x, dFdx(v)), vec2(du.y, dFdy(v))).rgb * endlessTint;
      }
      void main() {
        float l = dot(texture2D(tDetail, vUv).rgb, vec3(0.2126, 0.7152, 0.0722));
        vec3 col = uBase * mix(1.0, l / uDetailMean, uDetail);
        if (uFadeOn > 0.5) {
          float f = smoothstep(uFade0, uFade1, length(vWorld.xy));
          if (f > 0.0) col = mix(col, picFloor(normalize(vec3(vWorld.xy, -uEye))) * mix(uPicGain, vec3(1.0), f), f);
        }
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

/** The picture's floor colour (linear): its median over the paving near the camera. */
function floorColour(t: THREE.Texture, p: EndlessProjection, liftDeg = 0): THREE.Color {
  const img = t.image as CanvasImageSource & { width: number; height: number };
  // A fading picture is read where it meets our paving: a thin band, so full size.
  const fade = p.fadeMm ?? 0;
  const W = fade ? 2048 : 512, H = fade ? 1024 : 256;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0, W, H);
  const lift = THREE.MathUtils.degToRad(liftDeg);
  const row = (r: number) => Math.round((0.5 + (Math.atan2(p.eyeMm, r) - lift) / Math.PI) * H);
  const near = p.profileMm?.length ? Math.min(...p.profileMm) : p.ringMm;
  // The clean paving near the camera (a tenth to a third of the way out): the
  // far paving can carry the picture's people and furniture. With a fade (s75,
  // picture 5: its paving near the camera is a darker blur, so ours stood out
  // against the light paving at the trees): the band our paving fades over.
  const y0 = fade ? row(near - 0.2 * fade) : row(near * 0.33);
  const y1 = Math.max(y0 + 1, fade ? row(near - fade) : row(near * 0.1));
  const d = g.getImageData(0, y0, W, y1 - y0).data;
  const lin = (v: number) => Math.pow(v / 255, 2.2);
  // The median, not the average: people, planters and bins on the paving left out
  // (s73: picture 6's average came out brown from its clutter).
  const ch = [0, 1, 2].map((k) => {
    const v: number[] = [];
    for (let i = k; i < d.length; i += 4) v.push(d[i]);
    v.sort((x, y) => x - y);
    return lin(v[v.length >> 1]);
  });
  return new THREE.Color(ch[0], ch[1], ch[2]);
}

/** A picture's average brightness (linear), read small. */
function meanLuminance(t: THREE.Texture): number {
  const img = t.image as CanvasImageSource;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0, 64, 64);
  const d = g.getImageData(0, 0, 64, 64).data;
  const lin = (v: number) => Math.pow(v / 255, 2.2);
  let s = 0;
  for (let i = 0; i < d.length; i += 4) s += 0.2126 * lin(d[i]) + 0.7152 * lin(d[i + 1]) + 0.0722 * lin(d[i + 2]);
  return Math.max(1e-3, s / (d.length / 4));
}
