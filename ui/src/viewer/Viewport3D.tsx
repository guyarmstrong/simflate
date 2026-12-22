// The 3D viewport: shows one frame (live inflation or a saved snapshot), the
// plates and the drawn outline, in the chosen look.

import { viewBridge, type ViewLink } from './viewBridge';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { makeInfiniteGrid, type InfiniteGrid } from './infiniteGrid';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import type { Snapshot } from '../library/db';
import type { PartPlace, PieceLook, SceneItem, SceneSpace } from '../state/scenes';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { envShadowLayer, hideBackdrops, readTarget } from './envShadow';
import { SSRPass } from 'three/examples/jsm/postprocessing/SSRPass.js';
import { buildLibMaterial, libTexturesReady, matStamp, type ItemMaterial } from './matLibrary';
import { useAiMaterials } from '../state/aiMaterials';
import { modelPartBody } from '../state/models';
import { buildLabel, labelOutline, labelTexturesReady } from './labels';
import { useLabelPlace } from '../state/labelPlace';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { lensOfFov, STANDARD_FOV, useStudio, type CameraDof } from '../state/studio';
import { useApp, type WorkbenchFinish } from '../state/store';
import { useSolids } from '../state/solids';
import { useSim, type RenderMeshData, type SimMesh } from '../sim/simStore';
import { applyLook, createMaterials, weldWrapped } from './materials';
import { FormLOD, detailTick } from './detail';
import { isTigWrapped, setTigWrapped, setTigWrappedFor, registerTigPiece, registerTigTwin, TIG_ATTRS, registerTigSets, updateTigSets, setSolidTig, setSolidTigWrapped, solidTigFields, tigBisect, tigDistances, tigEndsAttr, tigJointAttrs, tigSet, wrappedTigFields } from './tigBand';
import { gradientTexture, hdriLight, keyLight, skyRoom, studioById, studioScene, warmthTint } from './studio';
import { ASPECTS, renderHook, useRender } from './renderStore';
import { groundSky, skyLod } from './groundSky';
import { endlessDomeFor, endlessFog, endlessGround, endlessGroundTurn, endlessSky, loadWrap, setEndlessGroundLook, setEndlessSky } from './endless';
import { shareHook } from '../share/capture';
import type { Vec2 } from '../model/geometry';
import { buildDrawInLines, buildDrawing, buildPlates, buildSolidsDrawing, type DrawInLines, type PlateView } from './drawing3d';
import { solidGeom, type Solid } from '../model/solids';
import type { Piece } from '../model/pieces';
import { splitField, splitIndex, worstSpots, type SplitSpot } from '../sim/splitRisk';
import { SelectionOutline } from './selectionOutline';
import { shareSolidSeams } from '../io/files';
import { formPieceCount, trianglePiecesOf } from '../model/formPieces';

interface Props {
  /** Weld outlines (mm) to draw at the weld plane. */
  outlines: Vec2[][];
  /** Draw-in correction mode: the drawing (target) and corrected outline, over every piece. */
  drawInLines?: DrawInLines | null;
  /** Plates to draw (z of bottom and top plate, mm; clamp shapes), or null. */
  plates: PlateView | null;
  /** The live drawing's pieces: drawn as in Draft until inflating starts. */
  /** 3D drawings: the solids, drawn as on the board until inflating starts. */
  solids?: Solid[] | null;
  pieces?: Piece[] | null;
  mesh: SimMesh | null;
  /** Changes when a new piece is shown (re-frames the camera). */
  meshVersion: number;
  frame?: Float32Array;
  /** The run's first frame (solids: the shape as drawn, for Bulge, Seam strain and Split risk). */
  first?: Float32Array;
  crease?: Float32Array;
  contact?: Float32Array;
  current: number;
  render: RenderMeshData | null;
  /** Snapshots view: can show the render studio (Render panel open). */
  stage?: boolean;
  /** On screen (s77): the Scenes view stays built while another tab is shown; hidden it
   *  draws nothing, ignores keys and the mouse, and leaves the app-wide hooks to the view on screen. */
  active?: boolean;
  /** Scenes mode: the open scene's items (forms, groups), each with the form it shows. */
  parts?: PartView[];
  /** Changes when another scene is opened (re-frames the camera). */
  sceneKey?: string;
  /** Scenes mode: show the floor and shadows. */
  sceneFloor?: boolean;
  selectedPart?: string | null;
  /** Everything picked (Ctrl-click, Select all with same material): all get the orange outline. */
  pickedParts?: string[];
  /** One piece of the picked form: the handles move it inside the form. */
  selectedPiece?: number | null;
  /** Handles along the world's axes or the picked item's own. */
  space?: SceneSpace;
  onSelectPart?: (id: string | null, add?: boolean) => void;
  onMovePart?: (id: string, place: PartPlace) => void;
  /** A piece moved inside its form: its place from where it was inflated. */
  onMovePiece?: (id: string, piece: number, place: PartPlace) => void;
  onDeletePart?: (id: string) => void;
}

/** One item of a scene, with the form or the read CAD model it shows. */
export interface PartView {
  part: SceneItem;
  form?: Snapshot;
  /** A model's read file (shared; each item shows a copy that shares its meshes). */
  model?: THREE.Object3D;
}

interface PartObject {
  outer: THREE.Group;
  /** A form's full-detail mesh (picking), inside `lod`, which shows the level that suits its size on screen. */
  mesh: THREE.Mesh | null;
  lod?: FormLOD;
  mats: ReturnType<typeof createMaterials> | null;
  geom: THREE.BufferGeometry | null;
  /** A model's copy, the read file it copies, its meshes (for picking) and their own materials. */
  body?: THREE.Object3D;
  src?: THREE.Object3D;
  pick?: THREE.Mesh[];
  own?: Map<THREE.Mesh, THREE.Material | THREE.Material[]>;
  /** A form of several pieces: one detail-levelled mesh per piece, each in its
   *  own holder that moves and turns it about its middle (the whole `lod` hidden, kept for labels). */
  pieceGroup?: THREE.Group;
  pieceKey?: string;
  /** Each piece's holder (userData.rest: its middle as inflated, in the form's space). */
  pieceWraps?: (THREE.Group | null)[];
  /** The pieces' full-detail meshes, for picking where they are now. */
  pieceMeshes?: THREE.Mesh[];
  /** Each triangle's piece (forms with several pieces). */
  triPiece?: Int16Array;
  /** Its labels' meshes (in `outer`), rebuilt when a label or the shape changes. */
  labels?: Map<string, { key: string; meshes: THREE.Mesh[] }>;
}

interface Scene {
  /** The picked label's frame (session 42). */
  labelFrame?: THREE.LineLoop;
  /** The picked label's handle holder: X along the label, Y up it, Z out of
   *  the surface; the arrows slide it over the part, the ring turns it. */
  labelProxy?: THREE.Object3D;
  labelProxyFor?: { partId: string; labelId: string; right: THREE.Vector3; up: THREE.Vector3; n: THREE.Vector3 };
  labelHandleBusy?: boolean;
  placeLabelProxy?: () => void;
  /** The handles' holder for a picked CAD part or group (session 43, Guy: a
   *  STEP nut's handles sat at the assembly's corner): at the middle of what
   *  it holds, as KeyShot; the item follows it. */
  pivot?: THREE.Object3D;
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  mesh: THREE.Mesh;
  geometry: THREE.BufferGeometry;
  smoothMesh: THREE.Mesh;
  wire: THREE.Mesh;
  smoothWire: THREE.Mesh;
  weld: THREE.Group;
  plates: THREE.Group;
  /** The piece and everything on it (welds, plates, wireframes): spun,
   *  tilted and set on the floor by the geometry position. */
  piece: THREE.Group;
  grid: InfiniteGrid;
  /** Resting on the floor: dark where it touches, soft under its footprint. */
  shadow: THREE.Mesh;
  /** The piece's real shadow from the studio's main light, on the floor
   *  (Guy: the blob ignored the light and the shape). */
  sun: THREE.DirectionalLight;
  catcher: THREE.Mesh;
  /** Direction to the studio's main light (unit, from the piece). */
  keyDir: THREE.Vector3;
  /** The shadow light's angular radius (degrees, from Shadow softness) and
   *  the catcher's uniform for it. */
  keyRadius: number;
  /** HDRI lighting: the photo's own light size (degrees) and share of the light (session 42). */
  hdriKey: { radius: number; share: number } | null;
  softUniform: { value: number };
  /** Show ground: a soft floor disc under the piece, in the background's own
   *  colour (a touch lighter when dark) so the shadow has somewhere to fall. */
  floor: THREE.Mesh;
  /** No floor disc (a see-through or HDRI background): shadows only. */
  floorHidden: boolean;
  /** HDRI background: the place itself, sharp (the lighting map is too blurred to show). */
  bgCube: THREE.WebGLCubeRenderTarget | null;
  /** The HDRI background as a dome whose floor lies under the pieces (shadows sit on it). */
  sky: THREE.Mesh | null;
  /** Endless (s73): the dome's own ground, in partsGroup (userData.endlessGround). */
  endlessGround?: THREE.Group | null;
  /** The piece's size (mm) and where its middle is now (world). */
  size: number;
  centre: THREE.Vector3;
  /** Inflate: what Fit frames (drawing mm, z = up), so it fills the view. */
  fitPts?: THREE.Vector3[] | null;
  /** The framing key kept while draw-in lines show, so passes don't refit. */
  drawInFramed?: string;
  /** The piece has been placed once (the camera follows it from then on). */
  placed: boolean;
  /** Render studio on (drawing aids hidden). */
  staging: boolean;
  /** Render mode was on at the last swap (null before the first). */
  wasStaging: boolean | null;
  /** The piece now shown (its outline's extent), for the cameras below. */
  pieceKey: string;
  /** Each mode keeps its own camera (Guy: render's position and camera
   *  don't touch the rest of the program, and are still there when you come
   *  back): saved on leaving, put back on returning to the same piece. */
  cams: Partial<Record<'view' | 'render', { p: THREE.Vector3; t: THREE.Vector3; key: string }>>;
  materials: ReturnType<typeof createMaterials>;
  pmrem: THREE.PMREMGenerator;
  /** The everyday environment and background (outside render mode). */
  baseEnv: THREE.Texture;
  bg: THREE.Color;
  key: THREE.DirectionalLight;
  stageEnv: THREE.WebGLRenderTarget | null;
  /** The studio scene the lighting map was made from (Shadows read where its light comes from). */
  envRoom?: THREE.Scene | null;
  /** Where the camera was when the still frame was drawn (camKey). */
  heldCam?: string;
  /** The scene whose camera was placed by hand or by the AI (set_camera): it
   *  isn't framed again as its forms finish loading (session 47). */
  camSetFor?: string;
  /** The still frame is being made: the view doesn't draw meanwhile (it would
   *  queue full-quality frames on the graphics chip; session 47). */
  refining?: boolean;
  /** The view's ambient-occlusion pass, kept between still frames. */
  aoPass?: GTAOPass;
  stageBg: THREE.Texture | null;
  /** Rebuilds the current studio's lighting at this size (Render uses full size). */
  buildEnv: ((size: number) => Promise<void>) | null;
  /** Gradient backdrop colours, when the backdrop is the studio's own. */
  stageGrad: [string, string] | null;
  /** True while Render has the canvas. */
  paused: boolean;
  /** Something on screen changed: draw on the next animation frame. */
  dirty: boolean;
  /** Idle: a full-quality frame is on screen and held (nothing redrawn) until you touch something. */
  hold: boolean;
  /** Lighting resolution currently built. */
  envSize: number;
  /** What the camera was last framed on (kept with the scene: a rebuilt
   *  scene must frame itself again). */
  framedFor: string;
  /** Render mode: the scene's parts, their move / turn handles, their extent. */
  partsGroup: THREE.Group;
  partObjs: Map<string, PartObject>;
  /** KeyShot-style: move arrows, turn rings and size boxes on the picked item at once. */
  tcs: TransformControls[];
  /** A picture is being made: the handles stay hidden even if they attach meanwhile (attach shows them). */
  picturing?: boolean;
  /** The picked item's orange outline (KeyShot style, session 51). */
  outline: SelectionOutline;
  /** G / R / S (Blender keys) in progress. */
  modal: boolean;
  sceneFloor: boolean;
  partsBox: THREE.Box3 | null;
  sceneFramed: string;
}

/** Lighting resolution per cube face: quick for the preview, full for Render. */
const PREVIEW_ENV = 256;
const RENDER_ENV = 1024;
/** HDRI background cube face: a 2K HDRI holds about 512 px per 90°. */
const BG_CUBE = 512;

/** Remove the HDRI background dome and its cube. */
function dropSky(s: { scene: THREE.Scene; bgCube: THREE.WebGLCubeRenderTarget | null; sky: THREE.Mesh | null }) {
  if (s.sky) {
    s.scene.remove(s.sky);
    s.sky.geometry.dispose();
    (s.sky.material as THREE.Material).dispose();
  }
  s.bgCube?.dispose();
  s.sky = null;
  s.bgCube = null;
}

/** The dome's floor under the floor disc's place; blur as a softer mip. */
/** The dome on screen now (null: Endless off): exports take only its items, never ones
 *  still leaving from the dome before (s76: a quick switch left City's lamp posts in Park). */
function endlessNow(): string | null {
  const r = useRender.getState();
  return r.endless ? (endlessDomeFor(studioById(r.studio), r.endlessPicture ?? 0, r.endlessDome)?.id ?? null) : null;
}
function placeSky(s: { sky: THREE.Mesh | null; floor: THREE.Mesh; staging: boolean; dirty: boolean }, blur?: number) {
  if (!s.sky) return;
  s.sky.position.set(s.floor.position.x, s.floor.position.y, 0.3 * s.floor.position.z);
  if (blur !== undefined) ((s.sky.material as THREE.ShaderMaterial).uniforms.uLod.value = skyLod(blur));
  s.dirty = true;
}
const RENDER_SUPERSAMPLE = 3;
/** Floor shadow darkness under a studio light (an HDRI's sets its own). */
const SHADOW_OPACITY = 0.62;
/** How bright the floor is in the pieces' reflections, against its colour on screen. */
const FLOOR_IN_REFLECTION = 0.8;
/** Samples for the soft floor shadow: the live view, and Render (smooth, no speckle). */
const VIEW_SHADOW_TAPS = 48;
// 64 at most: 192 lost the shadow altogether on the RTX 3070 Ti (session 38).
const RENDER_SHADOW_TAPS = 64;
const shadowTaps = { value: VIEW_SHADOW_TAPS };
const shadowWhite = { value: 1 };
/** Development only: switch single Render effects off to find what causes an
 *  artefact (window.__renderDebug = { ao: false, ssr: false, mirror: false }). */
const renderDebug = (): Record<string, boolean> => (import.meta.env.DEV ? ((window as unknown as { __renderDebug?: Record<string, boolean> }).__renderDebug ?? {}) : {});

/** Contact darkening in Render (session 38 test). */
const RENDER_AO = true;
const AO_REACH = 0.35;
/** Light directions (shadow maps) for Shadows: the still view, and Render. */
const ENV_SHADOW_VIEW = 96;
const ENV_SHADOW_RENDER = 384;

/** Pieces reflecting each other, in Render, for scenes of up to this many pieces
 *  (each costs six small views of the scene). */
const NEIGHBOUR_MAX = 30;
const NEIGHBOUR_CUBE = 256;

/** Each piece gets its own surroundings to reflect: the studio, the floor with its
 *  shadows and the other pieces, seen from its middle (itself hidden). Its
 *  materials are swapped for copies that reflect that, until the returned undo. */
/** Pieces shown in the scene (every parent visible) with a mesh. */
function shownPieces(s: Scene): PartObject[] {
  const shown = (o: THREE.Object3D) => {
    for (let p: THREE.Object3D | null = o; p; p = p.parent) if (!p.visible) return false;
    return true;
  };
  return [...s.partObjs.values()].filter((o) => (o.mesh || o.body) && shown(o.outer));
}

/** Big scenes (over NEIGHBOUR_MAX pieces) at Render (session 39, Guy): pieces
 *  reflect what's in the picture (screen-space reflections), worked out once for
 *  the whole picture as a layer (no seams between tiles) and laid over each tile.
 *  What's outside the shot or hidden isn't reflected; reflections fade with distance. */
const SSR_LAYER_MAX = 3072;
const ssrOut = new FullScreenQuad(
  new THREE.ShaderMaterial({
    uniforms: { t: { value: null } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `uniform sampler2D t; varying vec2 vUv;
      void main() {
        vec4 c = texture2D(t, vUv);
        gl_FragColor = vec4(c.rgb, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor = vec4(gl_FragColor.rgb * c.a, c.a);
      }`,
    toneMapped: true,
    blending: THREE.NoBlending,
    depthTest: false,
    depthWrite: false,
  }),
);

function sceneReflectionLayer(s: Scene, W: number, H: number): HTMLCanvasElement | null {
  if (!useRender.getState().pieceReflect) return null;
  const items = shownPieces(s);
  if (items.length <= NEIGHBOUR_MAX) return null;
  const { renderer, scene, camera } = s;
  const selects: THREE.Mesh[] = [];
  const box = new THREE.Box3();
  const one = new THREE.Box3();
  const sizes: number[] = [];
  const v = new THREE.Vector3();
  for (const o of items) {
    o.outer.traverse((m) => (m as THREE.Mesh).isMesh && selects.push(m as THREE.Mesh));
    one.setFromObject(o.outer);
    if (one.isEmpty()) continue;
    box.union(one);
    sizes.push(one.getSize(v).length());
  }
  if (box.isEmpty()) return null;
  sizes.sort((a, b) => a - b);
  const piece = sizes[sizes.length >> 1] || 300;
  // A tight depth range around the scene: the pass's depth buffer is coarse.
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  const d = camera.position.distanceTo(sphere.center);
  const old = { near: camera.near, far: camera.far };
  camera.near = Math.max(1, box.distanceToPoint(camera.position) * 0.9);
  camera.far = d + sphere.radius * 3;
  camera.clearViewOffset();
  camera.updateProjectionMatrix();
  const k = Math.min(1, SSR_LAYER_MAX / Math.max(W, H));
  const lw = Math.max(1, Math.round(W * k));
  const lh = Math.max(1, Math.round(H * k));
  renderer.setSize(lw, lh, false);
  const pass = new SSRPass({ renderer, scene, camera, width: lw, height: lh, selects, groundReflector: null });
  try {
    pass.opacity = 1;
    pass.maxDistance = piece * 3;
    pass.thickness = piece * 0.08;
    pass.fresnel = false;
    pass.distanceAttenuation = true;
    pass.blur = true;
    pass.output = -1; // nothing to the screen: the reflections are read below
    pass.render(renderer, null as never, null as never, 0, false);
    (ssrOut.material as THREE.ShaderMaterial).uniforms.t.value = pass.blurRenderTarget2.texture;
    renderer.setRenderTarget(null);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    ssrOut.render(renderer);
    const layer = document.createElement('canvas');
    layer.width = lw;
    layer.height = lh;
    layer.getContext('2d')!.drawImage(renderer.domElement, 0, 0, lw, lh, 0, 0, lw, lh);
    if (import.meta.env.DEV) Object.assign(window, { __ssrLayer: layer, __ssrPass: { maxDistance: pass.maxDistance, thickness: pass.thickness, near: camera.near, far: camera.far, selects: selects.length, lw, lh } });
    return layer;
  } finally {
    pass.dispose();
    camera.near = old.near;
    camera.far = old.far;
    camera.updateProjectionMatrix();
  }
}

/** Contact darkening for the whole picture at once (up to SSR_LAYER_MAX on its
 *  long side), read back as a canvas to multiply over each tile (session 39). */
function contactLayer(s: Scene, ao: GTAOPass, W: number, H: number): HTMLCanvasElement {
  const { renderer, camera, scene } = s;
  camera.clearViewOffset();
  camera.updateProjectionMatrix();
  const k = Math.min(1, SSR_LAYER_MAX / Math.max(W, H));
  const lw = Math.max(1, Math.round(W * k));
  const lh = Math.max(1, Math.round(H * k));
  // Only the items (session 47, Guy: a band across the HDRI's ground behind the
  // room came from the darkening worked out on the background dome too). Drawn
  // into its own target and read from there (resizing the view's canvas was slow).
  const shown = scene.children.map((o) => o.visible);
  const rt = new THREE.WebGLRenderTarget(lw, lh, { depthBuffer: false });
  const was = { toScreen: ao.renderToScreen, target: renderer.getRenderTarget() };
  let showBackdrops = () => {};
  try {
    scene.children.forEach((o) => (o.visible = o === s.partsGroup));
    showBackdrops = hideBackdrops(s.partsGroup);
    ao.setSize(lw, lh);
    ao.renderToScreen = false;
    ao.render(renderer, rt, null as never, 0, false);
    return readTarget(renderer, rt);
  } finally {
    showBackdrops();
    scene.children.forEach((o, i) => (o.visible = shown[i]));
    ao.renderToScreen = was.toScreen;
    renderer.setRenderTarget(was.target);
    rt.dispose();
  }
}

/** Shadows (Lighting; session 47 rework, Guy: "shadows are what they are in the
 *  real world, you dial in how much"): the layers multiplied over a picture W × H,
 *  each with its strength. The whole studio's shadows on every item (envShadow.ts)
 *  and the fine contact darkening (ambient occlusion) on the items only. */
async function depthLayers(s: Scene, W: number, H: number, render = false, step?: () => Promise<boolean>, mark: (n: string) => void = () => {}): Promise<{ c: HTMLCanvasElement; a: number }[] | null> {
  // The view's still frame: the smooth layers at half size (multiplied back up).
  const half = render ? 1 : 0.5;
  // Forms at the detail the layer needs (they came in at the 2× view's: full detail).
  const lodWas = FormLOD.canvas;
  if (!render) FormLOD.canvas = { height: Math.round(H * half) } as HTMLCanvasElement;
  try {
    return await depthLayersAt(s, W, H, render, half, step, mark);
  } finally {
    FormLOD.canvas = lodWas;
  }
}

async function depthLayersAt(s: Scene, W: number, H: number, render: boolean, half: number, step: (() => Promise<boolean>) | undefined, mark: (n: string) => void): Promise<{ c: HTMLCanvasElement; a: number }[] | null> {
  const r = useRender.getState();
  const dbg = renderDebug();
  const out: { c: HTMLCanvasElement; a: number }[] = [];
  const k = Math.min(1, SSR_LAYER_MAX / Math.max(W, H));
  if (r.shadows && (r.shadowAmount ?? 1) > 0 && s.partObjs.size && dbg.shadows !== false) {
    s.camera.clearViewOffset();
    s.camera.updateProjectionMatrix();
    try {
      const c = await envShadowLayer({
        renderer: s.renderer,
        scene: s.scene,
        camera: s.camera,
        parts: s.partsGroup,
        room: s.envRoom ?? null,
        // Shadow softness (Ground) softens these too, as it does the floor's.
        softDeg: Math.max(0, s.keyRadius - 2),
        samples: render ? ENV_SHADOW_RENDER : ENV_SHADOW_VIEW,
        mapSize: render ? 4096 : 2048,
        amount: r.shadowAmount ?? 1,
        width: Math.max(1, Math.round(W * k * half)),
        height: Math.max(1, Math.round(H * k * half)),
      }, step);
      mark('shadows');
      if (step && !(await step())) return null;
      if (c) out.push({ c, a: 1 });
    } catch (e) {
      console.error('Shadows failed', e);
    }
  }
  if (RENDER_AO && dbg.ao !== false && (r.aoAmount ?? 0) > 0) {
    // The view keeps one pass (made afresh each still frame it cost ~0.3 s), lighter.
    const ao = render ? contactShade(s) : (s.aoPass = contactShade(s, undefined, s.aoPass, true));
    // Read back pixel for pixel (at 2× the read took one corner).
    const pr = s.renderer.getPixelRatio();
    s.renderer.setPixelRatio(1);
    try {
      out.push({ c: contactLayer(s, ao, W * half, H * half), a: r.aoAmount });
    } finally {
      s.renderer.setPixelRatio(pr);
      if (render) ao.dispose();
    }
    mark('ao');
  }
  return out;
}

/** Multiply the layers over part (or all) of a 2D picture: ox, oy, ow, oh in the picture W × H. */
function multiplyLayers(g: CanvasRenderingContext2D, layers: { c: HTMLCanvasElement; a: number }[], W: number, H: number, ox = 0, oy = 0, ow = W, oh = H) {
  g.save();
  g.globalCompositeOperation = 'multiply';
  for (const { c, a } of layers) {
    g.globalAlpha = Math.max(0, Math.min(1, a));
    const kx = c.width / W;
    const ky = c.height / H;
    g.drawImage(c, ox * kx, oy * ky, ow * kx, oh * ky, ox, oy, ow, oh);
  }
  g.restore();
}

/** The pieces that get their own reflection view at Render (none: switched off, one piece, or too many). */
function neighbourItems(s: Scene): PartObject[] {
  if (!useRender.getState().pieceReflect || !s.scene.environment) return [];
  const items = shownPieces(s);
  return items.length < 2 || items.length > NEIGHBOUR_MAX ? [] : items;
}

async function neighbourReflections(s: Scene, each: (i: number) => Promise<void>, cancelled: () => boolean): Promise<(() => void) | null> {
  const { renderer, scene, camera } = s;
  const env = scene.environment;
  const outers = new Set([...s.partObjs.values()].map((o) => o.outer));
  const items = neighbourItems(s);
  if (!env || !items.length) return null;
  // The floor shadow first, with every piece in it.
  if (renderer.shadowMap.needsUpdate) renderer.render(scene, camera);
  const rt = new THREE.WebGLCubeRenderTarget(NEIGHBOUR_CUBE, { type: THREE.HalfFloatType });
  const cube = new THREE.CubeCamera(1, 1e6, rt);
  const bg = scene.background;
  scene.background = env;
  const undo: (() => void)[] = [];
  const box = new THREE.Box3();
  const size = new THREE.Vector3();
  try {
    for (const [i, o] of items.entries()) {
      await each(i);
      if (cancelled()) break;
      box.setFromObject(o.outer);
      if (box.isEmpty()) continue;
      box.getCenter(cube.position);
      const near = Math.max(box.getSize(size).length() * 0.02, 0.5);
      for (const c of cube.children as THREE.PerspectiveCamera[]) {
        c.near = near;
        c.updateProjectionMatrix();
      }
      cube.updateMatrixWorld(true);
      o.outer.visible = false;
      cube.update(renderer, scene);
      o.outer.visible = true;
      const pm = s.pmrem.fromCubemap(rt.texture);
      undo.push(() => pm.dispose());
      const copy = (m: THREE.Material) => {
        const c = m.clone() as THREE.MeshStandardMaterial;
        // MeshPhysicalMaterial.copy resets defines to STANDARD / PHYSICAL only, dropping
        // the library's TRI_TEX etc. (s53: photo materials on CAD vanished in pictures).
        c.defines = { ...m.defines };
        c.onBeforeCompile = m.onBeforeCompile;
        c.customProgramCacheKey = m.customProgramCacheKey;
        if ('envMap' in c) c.envMap = pm.texture;
        undo.push(() => c.dispose());
        return c;
      };
      const walk = (obj: THREE.Object3D) => {
        for (const ch of obj.children) {
          if (outers.has(ch as THREE.Group)) continue;
          const mesh = ch as THREE.Mesh;
          if (mesh.isMesh) {
            const orig = mesh.material;
            mesh.material = Array.isArray(orig) ? orig.map(copy) : copy(orig);
            undo.push(() => (mesh.material = orig));
          }
          walk(ch);
        }
      };
      walk(o.outer);
    }
  } finally {
    scene.background = bg;
    rt.dispose();
  }
  return () => {
    for (const u of undo.reverse()) u();
  };
}

/** The soft floor shadow, smooth (session 38: Guy saw grain at high softness).
 *  Before the floor's shadow layer is drawn, its shadow is worked out on its own
 *  at half size (the area-light filter, with its sampling noise), blurred, and
 *  the layer then shows that in the shadow colour. The same in the view, in each
 *  Render tile and in the reflection views. */
const SHADOW_LAYER = 7;
const shadowColour = { value: new THREE.Color(0, 0, 0) };

function softShadow(catcher: THREE.Mesh, areaMat: THREE.Material, sun: THREE.DirectionalLight) {
  const pre = new THREE.Mesh(catcher.geometry, areaMat);
  pre.receiveShadow = true;
  pre.layers.set(SHADOW_LAYER);
  catcher.add(pre);
  catcher.receiveShadow = false;
  sun.layers.enable(SHADOW_LAYER);
  const opts = { depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
  const rtA = new THREE.WebGLRenderTarget(4, 4, opts);
  const rtB = new THREE.WebGLRenderTarget(4, 4, opts);
  const blur = new THREE.ShaderMaterial({
    uniforms: { tIn: { value: null }, uDir: { value: new THREE.Vector2() } },
    vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }`,
    fragmentShader: `
      uniform sampler2D tIn;
      uniform vec2 uDir;
      varying vec2 vUv;
      void main() {
        float a = texture2D( tIn, vUv ).a * 0.2270270;
        a += ( texture2D( tIn, vUv + uDir * 1.3846154 ).a + texture2D( tIn, vUv - uDir * 1.3846154 ).a ) * 0.3162162;
        a += ( texture2D( tIn, vUv + uDir * 3.2307692 ).a + texture2D( tIn, vUv - uDir * 3.2307692 ).a ) * 0.0702703;
        gl_FragColor = vec4( 0.0, 0.0, 0.0, a );
      }`,
    depthTest: false,
    depthWrite: false,
    blending: THREE.NoBlending,
  });
  const quad = new FullScreenQuad(blur);
  const res = new THREE.Vector2();
  const show = new THREE.ShaderMaterial({
    uniforms: { tShadow: { value: rtA.texture }, uRes: { value: res }, uColour: shadowColour },
    vertexShader: `void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }`,
    fragmentShader: `
      uniform sampler2D tShadow;
      uniform vec2 uRes;
      uniform vec3 uColour;
      void main() {
        gl_FragColor = vec4( uColour, texture2D( tShadow, gl_FragCoord.xy / uRes ).a );
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
  });
  // The shadow as drawn: behind anything lying on the floor (the Ship Atrium's
  // bottom deck striped where it met it). Its height stays (the shadow's own sums).
  behindItems(show);
  catcher.material = show;
  // Web 3D preview reads the shadow from here (share/capture.ts).
  catcher.userData.shadowRT = rtA;
  const size = new THREE.Vector2();
  const clear = new THREE.Color();
  let busy = false;
  catcher.onBeforeRender = (renderer, scene, camera) => {
    if (busy || (scene as THREE.Scene).overrideMaterial) return;
    busy = true;
    const sc = scene as THREE.Scene;
    const target = renderer.getRenderTarget();
    const face = renderer.getActiveCubeFace();
    const mip = renderer.getActiveMipmapLevel();
    if (target) size.set(target.width, target.height);
    else renderer.getDrawingBufferSize(size);
    res.copy(size);
    const hw = Math.max(1, Math.ceil(size.x / 2));
    const hh = Math.max(1, Math.ceil(size.y / 2));
    rtA.setSize(hw, hh);
    rtB.setSize(hw, hh);
    const mask = camera.layers.mask;
    const bg = sc.background;
    const env = sc.environment;
    renderer.getClearColor(clear);
    const clearA = renderer.getClearAlpha();
    const autoClear = renderer.autoClear;
    const keepShadow = renderer.shadowMap.needsUpdate;
    try {
      camera.layers.set(SHADOW_LAYER);
      sc.background = null;
      renderer.autoClear = true;
      renderer.shadowMap.needsUpdate = false;
      renderer.setClearColor(0x000000, 0);
      renderer.setRenderTarget(rtA);
      renderer.render(sc, camera);
      // Twice across and down: the soft edges, where few samples land, smooth too.
      for (const k of [1, 2]) {
        blur.uniforms.tIn.value = rtA.texture;
        blur.uniforms.uDir.value.set(k / hw, 0);
        renderer.setRenderTarget(rtB);
        quad.render(renderer);
        blur.uniforms.tIn.value = rtB.texture;
        blur.uniforms.uDir.value.set(0, k / hh);
        renderer.setRenderTarget(rtA);
        quad.render(renderer);
      }
    } finally {
      camera.layers.mask = mask;
      sc.background = bg;
      sc.environment = env;
      renderer.shadowMap.needsUpdate = keepShadow;
      renderer.setClearColor(clear, clearA);
      renderer.autoClear = autoClear;
      renderer.setRenderTarget(target, face, mip);
      busy = false;
    }
  };
}

/** Floor reflections for Render. The pieces are drawn mirrored below the floor
 *  (same camera, same tile) into a picture of their own; a layer on the floor
 *  then shows it blurred, stronger at low angles as on a glossy floor, and
 *  fading out with the floor's edge. Works tile by tile on any graphics chip. */
interface FloorMirror {
  rt: THREE.WebGLRenderTarget;
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  dispose: () => void;
}
const REFLECT_STRENGTH = 0.55;
const REFLECT_BLUR = 3; // mip level at the 3x drawing size

function floorMirror(s: Scene): FloorMirror {
  const rt = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
  const fm = s.floor.material as THREE.MeshBasicMaterial;
  const mat = new THREE.ShaderMaterial({
    uniforms: { tRefl: { value: rt.texture }, uRes: { value: new THREE.Vector2(16, 16) }, uStrength: { value: REFLECT_STRENGTH * 2 * (useRender.getState().reflectAmount ?? 0.5) }, uLod: { value: REFLECT_BLUR }, uEdge: { value: fm.alphaMap } },
    vertexShader: `
      varying vec3 vW;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 w = modelMatrix * vec4( position, 1.0 );
        vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: `
      uniform sampler2D tRefl;
      uniform sampler2D uEdge;
      uniform vec2 uRes;
      uniform float uStrength;
      uniform float uLod;
      varying vec3 vW;
      varying vec2 vUv;
      void main() {
        vec4 c = textureLod( tRefl, gl_FragCoord.xy / uRes, uLod );
        float ct = clamp( normalize( cameraPosition - vW ).z, 0.0, 1.0 );
        float f = 0.04 + 0.96 * pow( 1.0 - ct, 5.0 );
        float a = c.a * uStrength * mix( 0.35, 1.0, f ) * texture2D( uEdge, vUv ).g;
        gl_FragColor = vec4( c.rgb / max( c.a, 1e-4 ), a );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    toneMapped: true,
  });
  behindItems(mat);
  const mesh = new THREE.Mesh(s.floor.geometry, mat);
  mesh.position.copy(s.floor.position).setZ(-0.6 * floorGap(s));
  mesh.scale.copy(s.floor.scale);
  mesh.quaternion.copy(s.floor.quaternion);
  mesh.renderOrder = -1.5;
  mesh.visible = false;
  s.scene.add(mesh);
  return {
    rt,
    mesh,
    mat,
    dispose: () => {
      s.scene.remove(mesh);
      mat.dispose();
      rt.dispose();
    },
  };
}

/** Draw the pieces mirrored in the floor into the mirror's picture, for this tile. */
function mirrorPass(s: Scene, m: FloorMirror, w: number, h: number) {
  const { renderer, scene, camera, partsGroup } = s;
  m.rt.setSize(w, h);
  m.mat.uniforms.uRes.value.set(w, h);
  const shown = scene.children.map((o) => o.visible);
  for (const o of scene.children) o.visible = o === partsGroup;
  const bg = scene.background;
  scene.background = null;
  const keepShadow = renderer.shadowMap.needsUpdate;
  renderer.shadowMap.needsUpdate = false;
  const sz = partsGroup.scale.z;
  partsGroup.scale.z = -sz;
  partsGroup.updateMatrixWorld(true);
  const clear = renderer.getClearAlpha();
  renderer.setRenderTarget(m.rt);
  renderer.setClearColor(0x000000, 0);
  renderer.clear();
  renderer.render(scene, camera);
  renderer.setRenderTarget(null);
  renderer.setClearColor(0x000000, clear);
  partsGroup.scale.z = sz;
  partsGroup.updateMatrixWorld(true);
  renderer.shadowMap.needsUpdate = keepShadow;
  scene.background = bg;
  scene.children.forEach((o, i) => (o.visible = shown[i]));
  m.mesh.visible = true;
}

/** The ambient-occlusion pass for Render: it draws only the darkening (white = none),
 *  which is multiplied over each tile. Reach: about a seventh of a typical piece. */
function contactShade(s: Scene, reach?: number, keep?: GTAOPass, light = false): GTAOPass {
  let r = reach ?? 0;
  if (!(r > 0)) {
    const sizes: number[] = [];
    const box = new THREE.Box3();
    const v = new THREE.Vector3();
    for (const o of s.partObjs.values()) {
      if (!o.outer.visible) continue;
      box.setFromObject(o.outer);
      if (!box.isEmpty()) sizes.push(box.getSize(v).length());
    }
    sizes.sort((a, b) => a - b);
    const typical = sizes.length ? sizes[sizes.length >> 1] : s.size;
    r = Math.max(typical * AO_REACH, 1);
  }
  const pass = keep ?? new GTAOPass(s.scene, s.camera, 512, 512);
  const done = pass as unknown as { simflateKey?: string };
  const key = `${r}|${light}`;
  if (done.simflateKey === key) return pass;
  done.simflateKey = key;
  // Light (the view's still frame): fewer samples; Render: the full set.
  pass.updateGtaoMaterial({ radius: r, thickness: r, distanceExponent: 1.5, scale: 1, samples: light ? 16 : 24, distanceFallOff: 1 });
  pass.updatePdMaterial({ radius: light ? 8 : 12, rings: 2, samples: light ? 8 : 16, lumaPhi: 10, depthPhi: 2, normalPhi: 3 });
  pass.output = GTAOPass.OUTPUT.Denoise;
  pass.renderToScreen = true;
  return pass;
}
/** Where the camera is and looks (and its lens), to notice a move. */
function camKey(s: Scene): string {
  const c = s.camera;
  return [...c.position.toArray(), ...s.controls.target.toArray(), c.fov, c.zoom].map((v) => v.toFixed(2)).join(',');
}

/** The studio's floor, its shadow and its mirror drawn a hair behind anything
 *  lying on them (session 47, Guy: stripes where the bottom deck meets the floor:
 *  0.2 mm apart, too close for the depth buffer 25 m away; KeyShot users move
 *  the geometry apart a hair, this does it in depth, the models stay put). */
/** How far under z 0 the studio's floor disc sits (its drawn shadow: behindItems): a
 *  hair, by the scene's size (session 47, Guy: "move the geometry apart a tiny
 *  amount"; at 0.2 mm the Ship Atrium's bottom deck striped from 25 m away).
 *  0.5 mm for a piece; ~10 mm for a 25 m scene. */
function floorGap(s: Scene): number {
  return Math.max(0.5, s.size * 4e-4);
}

export function behindItems(m: THREE.Material) {
  m.polygonOffset = true;
  m.polygonOffsetFactor = 2;
  m.polygonOffsetUnits = 8;
}

/** Untouched this long (ms) in render mode → show a full-quality frame. */
const IDLE_MS = 1200;

// ── Depth of field (session 42, Guy) ────────────────────────────────────────
// Drawn as a real lens does it: the picture is drawn many times from points
// spread over the lens opening, each aimed so the focus plane stays put, and
// averaged. In focus stays sharp; nearer and further blur by how far off they are.
/** Most lens samples: the full-quality view, and Render (more blur needs more,
 *  or the copies show as steps). */
const DOF_VIEW_MAX = 128;
const DOF_RENDER_MAX = 1200;
/** Where the lens is sharp (mm along the view), its opening's radius (mm) and
 *  how many samples a picture `rows` px high needs (from the biggest blur in it:
 *  the nearest part of the scene, or the background far away). */
function dofLens(s: Scene, dof: CameraDof, rows: number, most: number): { focus: number; radius: number; n: number } {
  const cam = s.camera;
  const dir = cam.getWorldDirection(new THREE.Vector3());
  const focus = dof.focus ?? Math.max(1, s.controls.target.clone().sub(cam.position).dot(dir));
  // Focal length on a full-frame camera / f-stop = the opening's width.
  const radius = lensOfFov(cam.fov) / dof.fstop / 2;
  let near = Infinity;
  const b = s.partsBox;
  if (b && !b.isEmpty())
    for (let k = 0; k < 8; k++) {
      const c = new THREE.Vector3(k & 1 ? b.max.x : b.min.x, k & 2 ? b.max.y : b.min.y, k & 4 ? b.max.z : b.min.z);
      near = Math.min(near, Math.max(cam.near * 4, c.sub(cam.position).dot(dir)));
    }
  const k = cam.projectionMatrix.elements[5] * radius * (rows / 2);
  const blurPx = k * Math.max(1 / focus, Number.isFinite(near) ? Math.abs(1 / focus - 1 / near) : 0);
  return { focus, radius, n: Math.round(Math.min(most, Math.max(16, 0.8 * blurPx * blurPx))) };
}
/** The lens samples averaged on the GPU in full precision, before the light
 *  is turned into screen colours (as one exposure through a real lens): each
 *  sample drawn into `sample`, blended into the running average (ping-pong),
 *  and the average shown with the usual tone mapping. */
class DofAccum {
  private a: THREE.WebGLRenderTarget;
  private b: THREE.WebGLRenderTarget;
  private sample: THREE.WebGLRenderTarget;
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private quad: THREE.Mesh;
  private mix: THREE.ShaderMaterial;
  private show: THREE.MeshBasicMaterial;
  constructor(w: number, h: number) {
    const opts = { type: THREE.HalfFloatType, depthBuffer: false } as const;
    this.a = new THREE.WebGLRenderTarget(w, h, opts);
    this.b = new THREE.WebGLRenderTarget(w, h, opts);
    this.sample = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType });
    this.mix = new THREE.ShaderMaterial({
      uniforms: { prev: { value: null }, cur: { value: null }, w: { value: 1 } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: 'uniform sampler2D prev; uniform sampler2D cur; uniform float w; varying vec2 vUv; void main() { gl_FragColor = mix(texture2D(prev, vUv), texture2D(cur, vUv), w); }',
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    });
    this.show = new THREE.MeshBasicMaterial({ depthTest: false, depthWrite: false, blending: THREE.NoBlending, transparent: true });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mix);
    this.quad.frustumCulled = false;
  }
  /** Sample k (from 0) of the scene through `camera`. */
  add(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, k: number) {
    renderer.setRenderTarget(this.sample);
    renderer.clear();
    renderer.render(scene, camera);
    this.mix.uniforms.prev.value = this.a.texture;
    this.mix.uniforms.cur.value = this.sample.texture;
    this.mix.uniforms.w.value = 1 / (k + 1);
    this.quad.material = this.mix;
    renderer.setRenderTarget(this.b);
    renderer.render(this.quad, this.cam);
    [this.a, this.b] = [this.b, this.a];
    renderer.setRenderTarget(null);
  }
  /** The average, drawn to the canvas. */
  present(renderer: THREE.WebGLRenderer) {
    this.show.map = this.a.texture;
    this.quad.material = this.show;
    renderer.setRenderTarget(null);
    renderer.clear();
    renderer.render(this.quad, this.cam);
  }
  dispose() {
    this.a.dispose();
    this.b.dispose();
    this.sample.dispose();
    this.mix.dispose();
    this.show.dispose();
    this.quad.geometry.dispose();
  }
}

/** A sub-pixel nudge for sample k (Halton 2, 3), in -0.5…0.5. */
function halton(k: number, b: number): number {
  let f = 1;
  let r = 0;
  for (let i = k + 1; i > 0; i = Math.floor(i / b)) {
    f /= b;
    r += f * (i % b);
  }
  return r - 0.5;
}
/** The order to take n lens samples in (s72): a stride through them near
 *  the golden ratio, so any first few cover the whole lens, not its middle. */
function lensOrder(n: number): number[] {
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  let p = Math.max(1, Math.round(n * 0.618));
  while (n > 1 && gcd(p, n) !== 1) p++;
  return Array.from({ length: n }, (_, k) => (k * p) % n);
}
/** Sample k of n over the lens (a sunflower spiral: even cover of the disc), in -1…1. */
function lensPoint(k: number, n: number): [number, number] {
  const r = Math.sqrt((k + 0.5) / n);
  const a = k * 2.399963229728653;
  return [r * Math.cos(a), r * Math.sin(a)];
}
/** Move the camera to a point on its lens, still sharp at `focus` (and nudged
 *  by jx, jy of the picture's width / height, smoothing edges); returns the undo. */
function lensShift(cam: THREE.PerspectiveCamera, focus: number, dx: number, dy: number, jx = 0, jy = 0): () => void {
  const pos = cam.position.clone();
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
  cam.position.addScaledVector(right, dx).addScaledVector(up, dy);
  cam.updateMatrixWorld(true);
  // Aim back at the same focus plane (an off-centre lens shift).
  const e = cam.projectionMatrix.elements;
  const e8 = e[8];
  const e9 = e[9];
  e[8] = e8 - (e[0] * dx) / focus - 2 * jx;
  e[9] = e9 - (e[5] * dy) / focus - 2 * jy;
  cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
  return () => {
    cam.position.copy(pos);
    cam.updateMatrixWorld(true);
    e[8] = e8;
    e[9] = e9;
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
  };
}

const NO_PICKS: string[] = [];

const NO_BODIES: never[] = [];
export function Viewport3D({ outlines, drawInLines = null, plates, pieces = null, solids = null, mesh, meshVersion, frame, first, crease, contact, current, render, stage = false, active = true, parts, sceneKey, sceneFloor = true, selectedPart = null, pickedParts = NO_PICKS, selectedPiece = null, space = 'world', onSelectPart, onMovePart, onMovePiece, onDeletePart }: Props) {
  // Clamps drawn with the solids (3D Draw's Rigid items not part of the steel).
  const allBodies = useSolids((q) => q.bodies);
  const bodies = solids?.length ? allBodies : NO_BODIES;
  const onSelectRef = useRef(onSelectPart);
  onSelectRef.current = onSelectPart;
  const activeRef = useRef(active);
  activeRef.current = active;
  /** The app-wide hooks this view sets up, run again whenever it comes back on screen. */
  const claimRef = useRef<(() => void) | null>(null);
  const onMoveRef = useRef(onMovePart);
  onMoveRef.current = onMovePart;
  const onMovePieceRef = useRef(onMovePiece);
  onMovePieceRef.current = onMovePiece;
  const onDeleteRef = useRef(onDeletePart);
  onDeleteRef.current = onDeletePart;
  const selectedRef = useRef(selectedPart);
  selectedRef.current = selectedPart;
  const activeLabel = useLabelPlace((s) => s.active);
  const host = useRef<HTMLDivElement>(null);
  const S = useRef<Scene | null>(null);
  // s76: the Endless Sky / Ground rows' settings, for the effects that build the sky and ground.
  const skyGainRef = useRef(1);
  const groundLookRef = useRef('{}');
  const look = useApp((s) => s.look);
  const pvdColor = useApp((s) => s.pvdColor);
  const beetleFace = useApp((s) => s.beetleFace);
  const beetleEdge = useApp((s) => s.beetleEdge);
  const showPlates = useApp((s) => s.showPlates);
  const smooth = useApp((s) => s.smooth);
  const showWelds = useApp((s) => s.showWelds);
  const finishOpts = useApp((s) => s.finishOpts);
  const filletMm = useApp((s) => s.settings.weldFilletMm);
  const thickMm = useApp((s) => s.settings.thicknessMm);
  const position = useApp((s) => s.position);
  const positionFrame = useApp((s) => s.positionFrame);
  const lookRef = useRef(look);
  lookRef.current = look;
  const studio = useRender();
  // An AI material made or changed: items wearing it are dressed again.
  const aiMatVersion = useAiMaterials((s) => s.version);
  const staging = stage && studio.open;
  const positionRef = useRef(position);
  // The geometry position is for Render only: everywhere else the piece lies flat.
  positionRef.current = staging ? position : FLAT_VIEW;
  const [viewSize, setViewSize] = useState<[number, number]>([1, 1]);
  const [frozen, setFrozen] = useState<string | null>(null);
  // The full-quality view with depth of field (drawn over the lens, shown over
  // the view; set directly, as the badge is, so showing it changes nothing else).
  const dofImg = useRef<HTMLDivElement>(null);
  /** The still frame over the view: a picture, or (shadows, session 47) the
   *  finished canvas itself, shown as it is (no encoding and decoding: ~0.3 s). */
  const setDofShot = (src: string | HTMLCanvasElement | null) => {
    const d = dofImg.current;
    if (!d) return;
    const img = d.firstElementChild as HTMLImageElement;
    for (const c of [...d.querySelectorAll('canvas')]) if (c !== src) c.remove();
    if (typeof src === 'string') {
      img.src = src;
      img.style.display = '';
    } else if (src) {
      img.style.display = 'none';
      src.style.width = '100%';
      src.style.height = '100%';
      src.style.display = 'block';
      if (src.parentElement !== d) d.appendChild(src);
    }
    d.style.display = src ? '' : 'none';
  };
  /** Back to the quick preview (and restart the idle countdown). */
  const wakeRef = useRef<(() => void) | null>(null);
  const sceneKeyRef = useRef(sceneKey);
  sceneKeyRef.current = sceneKey;
  const badge = useRef<HTMLSpanElement>(null);
  // The flat piece's longer side (mm): UVs run 0–1 across it.
  const spanMm = useMemo(() => {
    // Solids: each panel its own patch of the texture, uvSpan mm across.
    if (mesh?.uvSpan) return mesh.uvSpan;
    const pts = outlines.flat();
    if (!pts.length) return 300;
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    return Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), 1);
  }, [outlines, mesh?.uvSpan]);
  const outlinesRef = useRef(outlines);
  outlinesRef.current = outlines;

  // Set up three.js once.
  useEffect(() => {
    const el = host.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    // Cast shadows: only the render floor's catcher receives them, and it
    // reads the plain depth map with its own soft area-light filter.
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.BasicShadowMap;
    // The floor shadow is drawn again only when something in the scene changes,
    // not while the camera orbits (the sun is fixed to the scene): with hundreds
    // of items the shadow pass was about half of every frame.
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const bg = new THREE.Color(0x07080a);
    scene.background = bg;
    const pmrem = new THREE.PMREMGenerator(renderer);
    const baseEnv = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = baseEnv;

    // Scenes: the standard 50 mm lens; Inflate and Forms keep their own view.
    const camera = new THREE.PerspectiveCamera(stage ? STANDARD_FOV : 35, 1, 1, 100000);
    camera.up.set(0, 0, 1);
    camera.position.set(0, -600, 400);
    const controls = new OrbitControls(camera, renderer.domElement);
    let handMoving = false;
    controls.addEventListener('start', () => {
      handMoving = true;
      if (S.current) S.current.camSetFor = sceneKeyRef.current;
    });
    controls.addEventListener('end', () => (handMoving = false));
    controls.addEventListener('change', () => handMoving && viewBridge.userMoved());
    controls.enableDamping = true;
    controls.dampingFactor = 0.12;
    // Scroll zooms towards what's under the cursor and the turning point goes
    // with it, as in the Web 3D preview (session 47, Guy: the view was locked
    // to the middle, so a far corner of a big scene could never be reached).
    controls.zoomToCursor = true;

    const key = new THREE.DirectionalLight(0xffffff, 1.2);
    key.position.set(-1, -2, 3);
    scene.add(key, new THREE.AmbientLight(0xffffff, 0.15));

    const materials = createMaterials();
    const geometry = new THREE.BufferGeometry();
    const m = new THREE.Mesh(geometry, materials.metal);
    m.frustumCulled = false;
    m.castShadow = true;
    const smoothMesh = new THREE.Mesh(new THREE.BufferGeometry(), materials.metal);
    smoothMesh.frustumCulled = false;
    withWrappedBead(smoothMesh);
    withWrappedBead(m);
    smoothMesh.castShadow = true;
    smoothMesh.visible = false;
    // Wireframe overlays share the meshes' geometry (Mesh look).
    const wire = new THREE.Mesh(geometry, materials.wire);
    const smoothWire = new THREE.Mesh(smoothMesh.geometry, materials.wire);
    for (const w of [wire, smoothWire]) {
      w.frustumCulled = false;
      w.visible = false;
      w.renderOrder = 1;
    }

    const weld = new THREE.Group();
    const platesGroup = new THREE.Group();
    const piece = new THREE.Group();
    piece.add(m, smoothMesh, wire, smoothWire, weld, platesGroup);
    // One endless floor grid for every 3D view (s57).
    const grid = makeInfiniteGrid(50);
    // Soft contact shadow for Standing (a blurred dark ellipse on the floor).
    const shadowMesh = (opacity: number) => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(1, 1),
        new THREE.MeshBasicMaterial({ color: 0x000000, alphaMap: shadowTexture(), transparent: true, opacity, depthWrite: false }),
      );
      m.visible = false;
      m.renderOrder = -1;
      return m;
    };
    const shadow = shadowMesh(0.7);
    // Only casts: at no brightness it doesn't light the steel, which keeps
    // lighting by reflection of the studio.
    const sun = new THREE.DirectionalLight(0xffffff, 0);
    sun.castShadow = false;
    sun.shadow.mapSize.set(4096, 4096);
    sun.shadow.bias = -0.0005;
    const softUniform = { value: 0.01 };
    const catcherMat = new THREE.ShadowMaterial({ opacity: SHADOW_OPACITY, depthWrite: false });
    catcherMat.onBeforeCompile = (shader) => {
      shader.uniforms.uSoft = softUniform;
      shader.uniforms.uTaps = shadowTaps;
      shader.uniforms.uWhite = shadowWhite;
      shader.fragmentShader = shader.fragmentShader.replace('#include <shadowmap_pars_fragment>', areaShadowChunk());
    };
    catcherMat.customProgramCacheKey = () => 'area-shadow';
    const catcher = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), catcherMat);
    softShadow(catcher, catcherMat, sun);
    catcher.visible = false;
    catcher.renderOrder = -1;
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(1, 96),
      new THREE.MeshBasicMaterial({ color: FLOOR_DARK, alphaMap: floorTexture(), transparent: true, depthWrite: false, toneMapped: false }),
    );
    behindItems(floor.material as THREE.Material);
    floor.visible = false;
    floor.renderOrder = -2;
    scene.add(piece, grid, floor, catcher, shadow, sun, sun.target);

    // Scenes mode: the scene's items, and KeyShot-style handles on the picked
    // one: move arrows, turn rings and size boxes all at once (size boxes win
    // where they overlap an arrow, then arrows, then rings).
    const partsGroup = new THREE.Group();
    scene.add(partsGroup);
    const report = (o: THREE.Object3D) => {
      // A piece's holder: its place inside the form, from where it was inflated.
      const pf = o.userData.pieceOf as { partId: string; piece: number } | undefined;
      if (pf) {
        const p = placeOf(o);
        const rest = o.userData.rest as THREE.Vector3;
        const round = (v: number) => Math.round(v * 100) / 100;
        onMovePieceRef.current?.(pf.partId, pf.piece, { ...p, x: round(p.x - rest.x), y: round(p.y - rest.y), z: round(p.z - rest.z) });
        return;
      }
      const id = o.userData.partId as string | undefined;
      if (id) onMoveRef.current?.(id, placeOf(o));
    };
    // Size is only typed in the panel (it is even, so a handle adds little; Guy).
    const tcs = (['translate', 'rotate'] as const).map((mode) => {
      const t = new TransformControls(camera, renderer.domElement);
      t.setMode(mode);
      // A quarter smaller than three.js's own (Guy, session 50).
      t.setSize(mode === 'rotate' ? 0.68 : 0.75);
      // Plainer handles: three arrows and three rings. Drop the centre box,
      // the plane squares, the outer view ring and the free-turn ball.
      const giz = t.getHelper().children.find((c) => (c as unknown as { isTransformControlsGizmo?: boolean }).isTransformControlsGizmo) as unknown as
        | { gizmo: Record<string, THREE.Object3D>; picker: Record<string, THREE.Object3D> }
        | undefined;
      const drop = mode === 'rotate' ? ['E', 'XYZE'] : ['XYZ', 'XY', 'YZ', 'XZ'];
      for (const g of giz ? [giz.gizmo[mode], giz.picker[mode]] : []) for (const c of [...g.children]) if (drop.includes(c.name)) g.remove(c);
      scene.add(t.getHelper());
      return t;
    });
    // The picked label's handles (session 42, Guy: "or using the arrows like normal").
    const labelProxy = new THREE.Object3D();
    scene.add(labelProxy);
    const pivot = new THREE.Object3D();
    scene.add(pivot);
    // The item follows the pivot: its world place keeps the offset it had when the handles were put on.
    const followPivot = () => {
      const tgt = pivot.userData.target as THREE.Object3D | undefined;
      const rel = pivot.userData.rel as THREE.Matrix4 | undefined;
      if (!tgt?.parent || !rel) return;
      pivot.updateMatrixWorld(true);
      tgt.parent.updateMatrixWorld(true);
      const local = tgt.parent.matrixWorld.clone().invert().multiply(pivot.matrixWorld.clone().multiply(rel));
      local.decompose(tgt.position, tgt.quaternion, tgt.scale);
      tgt.scale.setScalar((tgt.scale.x + tgt.scale.y + tgt.scale.z) / 3);
    };
    const itemOf = (o: THREE.Object3D) => (o === pivot ? ((pivot.userData.target as THREE.Object3D | undefined) ?? o) : o);
    let proxyRaf = 0;
    const labelHandleMoved = () => {
      if (proxyRaf) return;
      proxyRaf = requestAnimationFrame(() => {
        proxyRaf = 0;
        const s = S.current;
        const f = s?.labelProxyFor;
        const po = f ? s?.partObjs.get(f.partId) : undefined;
        if (!s || !f || !po) return;
        po.outer.updateMatrixWorld(true);
        const inv = po.outer.matrixWorld.clone().invert();
        if (tcs[1].object === labelProxy && tcs[1].dragging) {
          // Turned: the label's X in its own right / up.
          const x = new THREE.Vector3(1, 0, 0).applyQuaternion(labelProxy.getWorldQuaternion(new THREE.Quaternion())).transformDirection(inv);
          const rot = THREE.MathUtils.radToDeg(Math.atan2(x.dot(f.up), x.dot(f.right)));
          scenesMod?.scenes.updateLabel(f.partId, f.labelId, { rotation: Math.round(rot * 10) / 10 });
          return;
        }
        // Slid: onto the surface under it, along its direction out.
        const p = labelProxy.getWorldPosition(new THREE.Vector3());
        const nW = f.n.clone().transformDirection(po.outer.matrixWorld);
        const reach = Math.max(s.size, 100);
        const ray = new THREE.Raycaster(p.clone().addScaledVector(nW, reach), nW.clone().negate(), 0, reach * 2);
        const h = ray.intersectObjects(po.pick ?? (po.mesh ? [po.mesh] : []), false)[0];
        if (!h) return;
        const at = h.point.clone().applyMatrix4(inv);
        const n = (h.face?.normal ?? nW).clone().transformDirection(h.object.matrixWorld);
        if (n.dot(nW) < 0) n.negate();
        const nl = n.transformDirection(inv);
        scenesMod?.scenes.updateLabel(f.partId, f.labelId, { at: [at.x, at.y, at.z], normal: [nl.x, nl.y, nl.z], ...(h.uv ? { uvAt: [h.uv.x, h.uv.y] as [number, number] } : {}) });
      });
    };
    for (const t of tcs) {
      t.addEventListener('objectChange', () => {
        if (t.object === labelProxy) labelHandleMoved();
        if (t.object === pivot) followPivot();
      });
      t.addEventListener('dragging-changed', (e) => {
        const on = (e as unknown as { value: boolean }).value;
        if (t.object === labelProxy && S.current) {
          S.current.labelHandleBusy = on;
          if (!on) requestAnimationFrame(() => requestAnimationFrame(() => S.current?.placeLabelProxy?.()));
        }
        controls.enabled = !on;
        for (const o of tcs) if (o !== t) o.enabled = !on;
      });
      t.addEventListener('objectChange', () => {
        if (S.current) S.current.dirty = true;
      });
      t.addEventListener('mouseUp', () => t.object && report(itemOf(t.object)));
    }
    // Shift held: turn in 15° steps (as KeyShot), on the rings and with R.
    const STEP = THREE.MathUtils.degToRad(15);
    let shift = false;
    const onShift = (e: KeyboardEvent) => {
      if (!activeRef.current) return;
      if (e.key !== 'Shift' || shift === (e.type === 'keydown')) return;
      shift = e.type === 'keydown';
      tcs[1].setRotationSnap(shift ? STEP : null);
      if (modal) modalMove();
    };
    window.addEventListener('keydown', onShift);
    window.addEventListener('keyup', onShift);
    window.addEventListener('blur', () => {
      shift = false;
      tcs[1].setRotationSnap(null);
    });
    // A click (not a drag) on an item picks it; on empty space, nothing.
    let down: [number, number] | null = null;
    const onDown = (e: PointerEvent) => {
      down = [e.clientX, e.clientY];
    };
    const onUp = (e: PointerEvent) => {
      const s = S.current;
      if (!s || !down || !s.partObjs.size || s.modal || tcs.some((t) => t.dragging || t.axis)) return;
      const moved = Math.hypot(e.clientX - down[0], e.clientY - down[1]);
      down = null;
      if (moved > 4) return;
      const r = renderer.domElement.getBoundingClientRect();
      const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      const ray = new THREE.Raycaster();
      ray.setFromCamera(ndc, camera);
      // Depth of field: the click says where it's sharp (distance along the view).
      if (useStudio.getState().focusPick) {
        const meshes = clickable(s);
        const h = ray.intersectObjects(meshes, false)[0];
        if (h) {
          const along = h.point.clone().sub(camera.position).dot(camera.getWorldDirection(new THREE.Vector3()));
          const st = useStudio.getState();
          void import('../state/studio').then((m) => m.studio.setDof({ fstop: st.dof?.fstop ?? 2.8, focus: Math.round(along) }));
        }
        useStudio.setState({ focusPick: false });
        return;
      }
      // Putting a label on: the click says where, on that part only.
      const placing = useLabelPlace.getState().placing;
      if (placing) {
        const po = s.partObjs.get(placing.partId);
        const targets = po ? (po.pick ?? (po.mesh ? [po.mesh] : [])) : [];
        const h = ray.intersectObjects(targets, false)[0];
        if (h && po) {
          po.outer.updateMatrixWorld(true);
          const inv = po.outer.matrixWorld.clone().invert();
          const at = h.point.clone().applyMatrix4(inv);
          // The face's direction, towards the camera (either winding).
          const n = (h.face?.normal ?? new THREE.Vector3(0, 0, 1)).clone().transformDirection(h.object.matrixWorld);
          if (n.dot(ray.ray.direction) > 0) n.negate();
          const nl = n.transformDirection(inv);
          useLabelPlace.setState({ placing: null });
          placing.done([at.x, at.y, at.z], [nl.x, nl.y, nl.z], h.uv ? [h.uv.x, h.uv.y] : undefined);
        }
        return;
      }
      const meshes = clickable(s);
      const hit = ray.intersectObjects(meshes, false)[0];
      let o: THREE.Object3D | null = hit?.object ?? null;
      while (o && !o.userData.partId) o = o.parent;
      const id = (o?.userData.partId as string | undefined) ?? null;
      const add = e.ctrlKey || e.shiftKey || e.metaKey;
      // Ctrl / Shift-click adds to what's picked; on empty space it keeps it.
      if (add && !id) return;
      onSelectRef.current?.(id, add);
    };

    // Double-click on a form of several pieces: pick the piece under the mouse
    // (its material and weld line are then its own); KeyShot-like.
    const onDbl = (e: MouseEvent) => {
      const s = S.current;
      if (!s || !s.partObjs.size || s.modal) return;
      const r = renderer.domElement.getBoundingClientRect();
      const ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
      const meshes = clickable(s);
      // A label is a part inside its item (session 42, Guy): double-click picks it.
      const labelMeshes = [...s.partObjs.values()].filter((o) => inView(o, s)).flatMap((o) => [...(o.labels?.values() ?? [])].flatMap((v) => v.meshes));
      const hit = ray.intersectObjects([...meshes, ...labelMeshes], false)[0];
      if (!hit) return;
      let o: THREE.Object3D | null = hit.object;
      while (o && !o.userData.partId) o = o.parent;
      const id = o?.userData.partId as string | undefined;
      const lab = hit.object.userData.label as string | undefined;
      if (id && lab) {
        void import('../state/scenes').then((m) => m.scenes.selectLabel(id, lab));
        return;
      }
      const po = id ? s.partObjs.get(id) : undefined;
      // A piece's own mesh knows its number; the whole form's mesh, by triangle.
      const own = hit.object.userData.piece as number | undefined;
      if (!id) return;
      const piece = own ?? (po?.triPiece && hit.faceIndex != null ? po.triPiece[hit.faceIndex] : -1);
      void import('../state/scenes').then((m) => m.scenes.enterFromView(id, piece >= 0 ? piece : null));
    };
    renderer.domElement.addEventListener('dblclick', onDbl);

    // The picked label: drag it to slide it over its part (session 42, Guy).
    // Where the pointer meets the part becomes its spot (and the surface's
    // direction there, and the flat sheet's place), so every mapping follows.
    let labelDrag: { partId: string; labelId: string; raf: number; at: [number, number] | null } | null = null;
    let scenesMod: typeof import('../state/scenes') | null = null;
    void import('../state/scenes').then((m) => (scenesMod = m));
    const surfaceAt = (po: PartObject, cx: number, cy: number) => {
      const r = renderer.domElement.getBoundingClientRect();
      const ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1), camera);
      const h = ray.intersectObjects(po.pick ?? (po.mesh ? [po.mesh] : []), false)[0];
      if (!h) return null;
      po.outer.updateMatrixWorld(true);
      const inv = po.outer.matrixWorld.clone().invert();
      const at = h.point.clone().applyMatrix4(inv);
      const n = (h.face?.normal ?? new THREE.Vector3(0, 0, 1)).clone().transformDirection(h.object.matrixWorld);
      if (n.dot(ray.ray.direction) > 0) n.negate();
      const nl = n.transformDirection(inv);
      return { at: [at.x, at.y, at.z] as [number, number, number], normal: [nl.x, nl.y, nl.z] as [number, number, number], uvAt: h.uv ? ([h.uv.x, h.uv.y] as [number, number]) : undefined };
    };
    const onLabelDown = (e: PointerEvent) => {
      const s = S.current;
      const act = useLabelPlace.getState().active;
      if (!s || !act || e.button !== 0 || s.modal || useLabelPlace.getState().placing) return;
      const po = s.partObjs.get(act.partId);
      const meshes = po?.labels?.get(act.labelId)?.meshes ?? [];
      if (!po || !meshes.length || !inView(po, s)) return;
      const r = renderer.domElement.getBoundingClientRect();
      const ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
      if (!ray.intersectObjects(meshes, false).length) return;
      labelDrag = { partId: act.partId, labelId: act.labelId, raf: 0, at: null };
      controls.enabled = false;
      for (const t of tcs) t.enabled = false;
    };
    const onLabelMove = (e: PointerEvent) => {
      if (!labelDrag) return;
      labelDrag.at = [e.clientX, e.clientY];
      if (labelDrag.raf) return;
      labelDrag.raf = requestAnimationFrame(() => {
        const d = labelDrag;
        if (!d) return;
        d.raf = 0;
        const po = S.current?.partObjs.get(d.partId);
        const hit = po && d.at ? surfaceAt(po, d.at[0], d.at[1]) : null;
        if (hit) scenesMod?.scenes.updateLabel(d.partId, d.labelId, hit);
      });
    };
    const onLabelUp = () => {
      if (!labelDrag) return;
      cancelAnimationFrame(labelDrag.raf);
      labelDrag = null;
      controls.enabled = true;
      for (const t of tcs) t.enabled = true;
    };
    renderer.domElement.addEventListener('pointerdown', onLabelDown, true);
    window.addEventListener('pointermove', onLabelMove);
    window.addEventListener('pointerup', onLabelUp);

    // Right-click a part (not a right-drag, which pans): the material menu
    // (Copy / Paste linked / Paste unique / Make unique). A piece when that
    // form is in piece mode, else the whole item.
    let rightAt: [number, number] | null = null;
    const onRightDown = (e: PointerEvent) => {
      if (e.button === 2) rightAt = [e.clientX, e.clientY];
    };
    const onContext = (e: MouseEvent) => {
      e.preventDefault();
      const s = S.current;
      const was = rightAt;
      rightAt = null;
      if (!s || !s.partObjs.size || s.modal || !was || Math.hypot(e.clientX - was[0], e.clientY - was[1]) > 4) return;
      const r = renderer.domElement.getBoundingClientRect();
      const ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
      const meshes = clickable(s);
      const hit = ray.intersectObjects(meshes, false)[0];
      if (!hit) return;
      let o: THREE.Object3D | null = hit.object;
      while (o && !o.userData.partId) o = o.parent;
      const id = o?.userData.partId as string | undefined;
      if (!id) return;
      const po = s.partObjs.get(id);
      const own = hit.object.userData.piece as number | undefined;
      const hitPiece = own ?? (po?.triPiece && hit.faceIndex != null ? po.triPiece[hit.faceIndex] : -1);
      const at = { x: e.clientX, y: e.clientY };
      void Promise.all([import('../state/scenes'), import('../ui/MaterialMenu')]).then(([m, mm]) => {
        const st = m.useScenes.getState();
        const piece = st.selected === id && st.piece !== null && hitPiece >= 0 ? hitPiece : null;
        // The part at the level being worked in (a whole group from outside it).
        mm.openMaterialMenu(at.x, at.y, { itemId: piece !== null ? id : m.scenes.atLevel(id), piece });
      });
    };
    renderer.domElement.addEventListener('pointerdown', onRightDown, true);
    renderer.domElement.addEventListener('contextmenu', onContext);

    // Blender keys on the picked item: G move, R turn, S size; then X / Y / Z
    // to keep to one axis; click or Enter to keep, Esc or right-click to undo.
    let mouse: [number, number] = [0, 0];
    const onMouse = (e: PointerEvent) => {
      if (!activeRef.current) return;
      mouse = [e.clientX, e.clientY];
      if (modal) modalMove();
    };
    let modal: { kind: 'g' | 'r' | 's'; axis: 'x' | 'y' | 'z' | null; at: [number, number]; obj: THREE.Object3D; pos: THREE.Vector3; quat: THREE.Quaternion; scale: number } | null = null;
    const rayAt = (x: number, y: number) => {
      const r = renderer.domElement.getBoundingClientRect();
      const ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1), camera);
      return ray.ray;
    };
    const screenOf = (v: THREE.Vector3) => {
      const r = renderer.domElement.getBoundingClientRect();
      const p = v.clone().project(camera);
      return [r.left + ((p.x + 1) / 2) * r.width, r.top + ((1 - p.y) / 2) * r.height];
    };
    const modalMove = () => {
      if (!modal) return;
      const { obj, axis } = modal;
      const parent = obj.parent!;
      parent.updateMatrixWorld();
      const startWorld = parent.localToWorld(modal.pos.clone());
      if (modal.kind === 'g') {
        // Along the floor (or straight up for Z), following the pointer.
        const plane =
          axis === 'z'
            ? new THREE.Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()).setZ(0).normalize(), startWorld)
            : new THREE.Plane(new THREE.Vector3(0, 0, 1), -startWorld.z);
        const a = rayAt(...modal.at).intersectPlane(plane, new THREE.Vector3());
        const b = rayAt(...mouse).intersectPlane(plane, new THREE.Vector3());
        if (!a || !b) return;
        const d = b.sub(a);
        if (axis === 'x') d.set(d.x, 0, 0);
        if (axis === 'y') d.set(0, d.y, 0);
        if (axis === 'z') d.set(0, 0, d.z);
        obj.position.copy(parent.worldToLocal(startWorld.add(d)));
        if (obj === pivot) followPivot();
      } else {
        const c = screenOf(startWorld);
        if (modal.kind === 'r') {
          const raw = Math.atan2(mouse[1] - c[1], mouse[0] - c[0]) - Math.atan2(modal.at[1] - c[1], modal.at[0] - c[0]);
          const ang = shift ? Math.round(raw / STEP) * STEP : raw;
          const ax = new THREE.Vector3(axis === 'x' ? 1 : 0, axis === 'y' ? 1 : 0, axis === 'x' || axis === 'y' ? 0 : 1);
          const pq = parent.getWorldQuaternion(new THREE.Quaternion());
          const world = pq.clone().multiply(modal.quat);
          const turned = new THREE.Quaternion().setFromAxisAngle(ax, -ang).multiply(world);
          obj.quaternion.copy(pq.invert().multiply(turned));
          if (obj === pivot) followPivot();
        } else {
          const d0 = Math.max(Math.hypot(modal.at[0] - c[0], modal.at[1] - c[1]), 4);
          const d1 = Math.hypot(mouse[0] - c[0], mouse[1] - c[1]);
          obj.scale.setScalar(Math.max(0.01, modal.scale * (d1 / d0)));
          if (obj === pivot) followPivot();
        }
      }
      if (S.current) S.current.dirty = true;
    };
    const endModal = (keep: boolean) => {
      if (!modal) return;
      const { obj } = modal;
      if (!keep) {
        obj.position.copy(modal.pos);
        obj.quaternion.copy(modal.quat);
        obj.scale.setScalar(modal.scale);
        if (obj === pivot) followPivot();
      } else report(itemOf(obj));
      modal = null;
      if (S.current) {
        S.current.modal = false;
        S.current.dirty = true;
      }
      controls.enabled = true;
      for (const t of tcs) t.getHelper().visible = true;
    };
    const onKey = (e: KeyboardEvent) => {
      if (!activeRef.current) return;
      const s = S.current;
      const tgt = e.target as HTMLElement;
      if (!s || !s.partObjs.size || !s.staging || tgt instanceof HTMLInputElement || tgt instanceof HTMLTextAreaElement || tgt instanceof HTMLSelectElement) return;
      if (document.querySelector('.dialog-backdrop')) return;
      const k = e.key.toLowerCase();
      if (modal) {
        if (k === 'x' || k === 'y' || k === 'z') modal.axis = modal.axis === k ? null : k;
        else if (k === 'enter') endModal(true);
        else if (k === 'escape') endModal(false);
        else return;
        e.preventDefault();
        e.stopPropagation();
        modalMove();
        return;
      }
      const id = selectedRef.current;
      const o = id ? s.partObjs.get(id) : undefined;
      if (!o || e.ctrlKey || e.metaKey || e.altKey) return;
      if (k === 'g' || k === 'r' || k === 's') {
        // What the handles are on: the item, or the piece picked inside it.
        const obj = tcs[0].object ?? o.outer;
        modal = { kind: k, axis: null, at: [...mouse], obj, pos: obj.position.clone(), quat: obj.quaternion.clone(), scale: obj.scale.x };
        s.modal = true;
        controls.enabled = false;
        for (const t of tcs) t.getHelper().visible = false;
        e.preventDefault();
        e.stopPropagation();
      } else if (k === 'delete' || k === 'backspace') {
        onDeleteRef.current?.(id!);
        e.preventDefault();
      }
    };
    const onModalClick = (e: PointerEvent) => {
      if (!modal) return;
      e.preventDefault();
      e.stopPropagation();
      endModal(e.button === 0);
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointermove', onMouse, true);
    renderer.domElement.addEventListener('pointerdown', onModalClick, true);
    renderer.domElement.addEventListener('pointerdown', onDown);
    renderer.domElement.addEventListener('pointerup', onUp);

    S.current = { renderer, scene, camera, controls, mesh: m, geometry, smoothMesh, wire, smoothWire, weld, plates: platesGroup, piece, grid, shadow, sun, catcher, keyDir: new THREE.Vector3(0.3, 0.6, 0.75).normalize(), keyRadius: 20, hdriKey: null, softUniform, floor, floorHidden: false, bgCube: null, sky: null, size: 300, centre: new THREE.Vector3(), placed: false, staging: false, wasStaging: null, pieceKey: '', cams: {}, materials, pmrem, baseEnv, bg, key, stageEnv: null, stageBg: null, buildEnv: null, stageGrad: null, paused: false, hold: false, envSize: 0, dirty: true, framedFor: '', partsGroup, partObjs: new Map(), tcs, modal: false, sceneFloor: true, partsBox: null, sceneFramed: '', labelProxy, pivot, outline: new SelectionOutline() };
    const claimMain = () => {
    // Dev builds only: lets test scripts frame close-ups (camera, controls, dirty).
    if (import.meta.env.DEV) (window as unknown as { __view3d?: unknown }).__view3d = S.current;
    // The AI connection's view_stats: real frame times on this computer.
    viewStats.measure = (frames, orbitDeg, shadowEach) => measureView(S.current!, frames, orbitDeg, shadowEach);
    sceneOps.dropGap = (id) => (S.current ? dropGap(S.current, id) : null);
    viewStats.snapshot = () => viewSnapshot(S.current!);
    viewStats.where = (req) => whereIs(S.current!, req);
    viewStats.fit = (ids) => {
      try {
        const ok = S.current ? fitTo(S.current, ids) : false;
        wakeRef.current?.();
        return ok;
      } catch (e) {
        console.error('Center and fit failed', e);
        return false;
      }
    };

    // The scene the view has framed itself on (set_camera waits for it, s70).
    viewStats.sceneFramed = () => S.current?.sceneFramed.split(' ')[0] ?? '';

    viewStats.fitPiece = () => {
      const s = S.current;
      if (!s || s.partObjs.size) return;
      frameCamera(s, positionRef.current.tilt, s.fitPts ?? null);
      s.dirty = true;
      wakeRef.current?.();
    };
    FormLOD.canvas = renderer.domElement;
    viewBridge.register(bridge);
    // The free camera's standard start (Camera tab, Free camera with nothing kept to go back to).
    if (stage) viewBridge.setHome(() => {
      const s = S.current;
      if (!s) return;
      if (!s.partsBox) {
        s.centre.set(0, 0, 0);
        s.size = 300;
      }
      // The standard lens, the standard direction, then fitted to what's in the scene.
      s.camera.fov = STANDARD_FOV;
      s.camera.updateProjectionMatrix();
      useStudio.setState({ fov: STANDARD_FOV });
      frameCamera(s, 20);
      if (s.partsBox) fitTo(s, null);
      s.dirty = true;
    });
    };

    const resize = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      // Out of the window (the Scenes view kept while another tab is shown): keep its size.
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      camera.aspect = w / Math.max(h, 1);
      camera.updateProjectionMatrix();
      setViewSize([w, h]);
      if (S.current) S.current.dirty = true;
      wakeRef.current?.();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();

    // Draw only when the view moves or something shown changed (plus a slow
    // tick for anything loading in the background). Drawing every screen
    // refresh kept the graphics chip ~65 % busy while nothing moved.
    let raf = 0;
    let last = 0;
    let lastTick = detailTick();
    let camRoll = 0;
    const loop = (now: number) => {
      const s = S.current;
      // The camera moved without a hand on the view (the AI's set_camera, a saved
      // camera picked): drop the still frame, it shows the old view (session 47).
      if (s && s.hold && s.heldCam !== undefined && camKey(s) !== s.heldCam) wakeRef.current?.();
      if (s && activeRef.current && !s.paused && !s.hold && !s.refining) {
        // A locked camera: the view can't be moved by hand.
        const lk = viewBridge.isLocked();
        controls.enableRotate = controls.enablePan = controls.enableZoom = !lk;
        const moved = controls.update();
        // Twist: the horizon tilted about the view direction (after the orbit's own look-at).
        if (camRoll) {
          camera.lookAt(controls.target);
          camera.rotateZ(THREE.MathUtils.degToRad(camRoll));
        }
        const tick = detailTick();
        if (moved || s.dirty || now - last > 250 || tick !== lastTick) {
          if (s.dirty || tick !== lastTick) renderer.shadowMap.needsUpdate = true;
          lastTick = tick;
          renderer.render(scene, camera);
          if (s.staging) s.outline.draw(renderer, scene, camera);
          s.dirty = false;
          last = now;
        }
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    const bridge: ViewLink = {
      get: () => ({ position: camera.position.toArray() as [number, number, number], target: controls.target.toArray() as [number, number, number], fov: camera.fov, roll: camRoll }),
      set: (c) => {
        camera.position.fromArray(c.position);
        controls.target.fromArray(c.target);
        camera.fov = c.fov;
        camRoll = c.roll ?? 0;
        camera.updateProjectionMatrix();
        controls.update();
        if (S.current) {
          S.current.dirty = true;
          S.current.camSetFor = sceneKeyRef.current;
        }
      },
    };
    claimRef.current = claimMain;
    if (activeRef.current) claimMain();
    return () => {
      viewBridge.unregister(bridge);
      cancelAnimationFrame(raf);
      ro.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onDown);
      renderer.domElement.removeEventListener('pointerup', onUp);
      renderer.domElement.removeEventListener('dblclick', onDbl);
      renderer.domElement.removeEventListener('pointerdown', onLabelDown, true);
      window.removeEventListener('pointermove', onLabelMove);
      window.removeEventListener('pointerup', onLabelUp);
      renderer.domElement.removeEventListener('pointerdown', onModalClick, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointermove', onMouse, true);
      window.removeEventListener('keydown', onShift);
      window.removeEventListener('keyup', onShift);
      for (const t of tcs) {
        t.detach();
        t.dispose();
      }
      controls.dispose();
      S.current?.stageEnv?.dispose();
      pmrem.dispose();
      S.current?.outline.dispose();
      renderer.dispose();
      el.removeChild(renderer.domElement);
      S.current = null;
    };
  }, []);

  // Back on screen (s77): the hooks are this view's again and it draws.
  useEffect(() => {
    if (!active) return;
    claimRef.current?.();
    if (S.current) S.current.dirty = true;
    wakeRef.current?.();
  }, [active]);

  // New mesh topology.
  useEffect(() => {
    const s = S.current;
    if (!s || !mesh) return;
    const g = new THREE.BufferGeometry();
    const n = mesh.vertexCount;
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('uv', new THREE.BufferAttribute(mesh.uv, 2));
    g.setAttribute('crease', new THREE.BufferAttribute(new Float32Array(n), 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('contact', new THREE.BufferAttribute(new Float32Array(n), 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('risk', new THREE.BufferAttribute(new Float32Array(n), 1).setUsage(THREE.DynamicDrawUsage));
    const rest = first ?? useSim.getState().frames[0];
    setTig(g, mesh.uv, outlinesRef.current, mesh.seams && rest ? { pos: rest, seamPos: rest, seams: mesh.seams, tris: mesh.indices, live: true, index: mesh.indices } : undefined);
    g.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
    s.mesh.geometry.dispose();
    s.mesh.geometry = g;
    s.wire.geometry = g;
    s.geometry = g;
  }, [mesh, meshVersion]);

  // Frame camera on a new mesh (based on the outline) — only when the
  // outline's extent changed: a re-run of the same piece keeps your view
  // (Guy: every changed figure reset the camera).
  useEffect(() => {
    const s = S.current;
    // 3D drawings key on the solids even during and after a run: a Re-run keeps your view (Guy, s70).
    const solidPts = !outlines.length && solids?.length ? solids.flatMap((x) => solidGeom(x).verts) : null;
    if (!s || (!outlines.length && !frame && !solidPts)) return;
    const box = new THREE.Box3();
    // No outline (some saved forms): the piece's own extent, once per piece.
    let extent: string;
    if (outlines.length) {
      outlines.flat().forEach((p) => box.expandByPoint(new THREE.Vector3(p[0], p[1], 0)));
      extent = [box.min.x, box.min.y, box.max.x, box.max.y].map((v) => v.toFixed(1)).join(',');
    } else if (solidPts) {
      // 3D drawing (Guy, s59): framed on the solids themselves.
      solidPts.forEach((p) => box.expandByPoint(new THREE.Vector3(p[0], p[1], 0)));
      extent = `solids ${[box.min.x, box.min.y, box.max.x, box.max.y].map((v) => v.toFixed(1)).join(',')}`;
    } else {
      for (let i = 0; i < frame!.length; i += 3) box.expandByPoint(new THREE.Vector3(frame![i], frame![i + 1], 0));
      extent = `piece ${meshVersion}`;
    }
    s.pieceKey = extent;
    // Draw-in correction (Guy): the corrected copy and its lines are in view
    // too, even before (or without) a run of them. Rounded, so each pass's
    // small change doesn't move the camera.
    if (drawInLines) {
      const before = box.clone();
      for (const l of [...drawInLines.target, ...drawInLines.corrected]) for (const p of l) box.expandByPoint(new THREE.Vector3(p[0], p[1], 0));
      if (!box.equals(before)) extent += ` drawin ${[box.min.x, box.min.y, box.max.x, box.max.y].map((v) => Math.round(v / 50)).join(',')}`;
      // Guy: frame once, when the correction starts (the copy appears); its
      // later passes change the copy a little and must not move the camera.
      if (s.drawInFramed) extent = s.drawInFramed;
      else s.drawInFramed = extent;
    } else s.drawInFramed = undefined;
    if (`${extent} ${positionFrame}` === s.framedFor) return;
    s.framedFor = `${extent} ${positionFrame}`;
    const size = box.getSize(new THREE.Vector3());
    const r = Math.max(size.x, size.y, 1);
    s.size = r;
    s.placed = false;
    placePiece(s, positionRef.current, box);
    // With draw-in lines beyond the piece, look at the middle of all of it.
    if (extent.includes(' drawin ')) {
      const m = box.getCenter(new THREE.Vector3());
      s.centre.x = m.x;
      s.centre.y = m.y;
    }
    // What Fit frames: the outline (and draw-in lines) with room for the form's height.
    const top = Math.max(s.centre.z * 2, r * 0.04);
    const flat: Vec2[] = outlines.length ? outlines.flat() : [];
    if (!flat.length && frame) for (let i = 0; i < frame.length; i += 3) flat.push([frame[i], frame[i + 1]]);
    if (drawInLines) for (const l of [...drawInLines.target, ...drawInLines.corrected]) flat.push(...l);
    const every = Math.max(1, Math.floor(flat.length / 600));
    s.fitPts = [];
    for (let i = 0; i < flat.length; i += every) s.fitPts.push(new THREE.Vector3(flat[i][0], flat[i][1], 0), new THREE.Vector3(flat[i][0], flat[i][1], top));
    if (solidPts) for (const p of solidPts) s.fitPts.push(new THREE.Vector3(p[0], p[1], p[2]));
    frameCamera(s, positionRef.current.tilt, s.fitPts);
    s.camera.near = r / 200;
    s.camera.far = r * 200;
    s.camera.updateProjectionMatrix();
    const step = niceStep(r / 8);
    // Fine lines sized to the piece; the grid itself never ends.
    s.grid.setCell(step);
    s.grid.visible = !s.staging;
    s.dirty = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meshVersion, outlines.length, positionFrame, !!frame, drawInLines, solids]);

  // Tilt / Spin / floor moved: place the piece again and let the camera
  // follow it (same view, not re-framed).
  useEffect(() => {
    const s = S.current;
    if (!s || !s.staging) return;
    if (s.partObjs.size) {
      // Scenes: only the shadow's softness applies (each item has its own place).
      s.keyRadius = 2 + 43 * Math.min(1, Math.max(0, position.softness));
      placeScene(s);
    } else placePiece(s, position, null);
    s.dirty = true;
  }, [position.tilt, position.spin, position.floor, position.softness]);

  // Current frame.
  useEffect(() => {
    const s = S.current;
    if (!s || !frame || !mesh) return;
    const g = s.geometry;
    const pos = g.getAttribute('position') as THREE.BufferAttribute;
    if (pos.count * 3 !== frame.length) return;
    (pos.array as Float32Array).set(frame);
    pos.needsUpdate = true;
    {
      // Crease field from the solver when we have it; otherwise (snapshots
      // saved before it was stored) how sharply the shape itself folds.
      const field = crease && crease.length === pos.count ? crease : foldSharpness(frame, mesh.indices, mesh.weld);
      const a = g.getAttribute('crease') as THREE.BufferAttribute;
      (a.array as Float32Array).set(field);
      a.needsUpdate = true;
      const [lo, hi] = creaseRange(field);
      s.materials.overlay.uniforms.creaseMin.value = lo;
      s.materials.overlay.uniforms.creaseMax.value = hi;
    }
    if (contact && contact.length === pos.count) {
      const a = g.getAttribute('contact') as THREE.BufferAttribute;
      (a.array as Float32Array).set(contact);
      a.needsUpdate = true;
    }
    g.computeVertexNormals();
    softenInnerWelds(g, mesh);
    updateTigBisect(g);
    // Brushed needs smooth tangents (grain direction) — else it shows the triangles.
    if (lookRef.current === 'brushed') g.computeTangents();
    g.computeBoundingBox();
    const bb = g.boundingBox!;
    s.materials.overlay.uniforms.zRange.value.set(bb.min.z, bb.max.z);
    // On the floor at its lowest point as it is now (or hanging free).
    placePiece(s, positionRef.current, null);
    // meshVersion too: opening the same form again (a double-click) builds a
    // fresh, empty geometry with the same frame — left empty, Render found no
    // lowest point and the piece sank halfway into the floor (session 18).
  }, [frame, crease, contact, mesh, meshVersion]);

  // Split risk: colour per point, and the worst places ringed and numbered.
  const rings = useRef<THREE.Group | null>(null);
  useEffect(() => {
    const s = S.current;
    if (!s) return;
    rings.current ??= new THREE.Group();
    // The scene can be rebuilt (React's dev double-mount): join the current one.
    if (rings.current.parent !== s.piece) s.piece.add(rings.current);
    const group = rings.current;
    group.traverse((o) => ((o as THREE.Sprite).material as THREE.SpriteMaterial | undefined)?.map?.dispose());
    clearGroup(group);
    s.dirty = true;
    if (look !== 'split' || !frame || !mesh || frame.length !== mesh.vertexCount * 3) return;
    const a = s.geometry.getAttribute('risk') as THREE.BufferAttribute | undefined;
    const normals = s.geometry.getAttribute('normal') as THREE.BufferAttribute | undefined;
    const r = Math.max(6, spanMm * 0.025);
    // Solids: measured against the run's first frame (the solid as drawn).
    const rest = first ?? useSim.getState().frames[0];
    const ix = splitIndex(mesh, spanMm, rest);
    const field = splitField(ix, frame);
    if (a && a.count === mesh.vertexCount) {
      (a.array as Float32Array).set(field.risk);
      a.needsUpdate = true;
    }
    worstSpots(field, ix, frame, Math.max(20, spanMm * 0.08)).forEach((spot, i) => group.add(ringMarker(spot, i + 1, frame, normals, r)));
  }, [look, frame, first, mesh, meshVersion, spanMm]);

  // Bulge (solids): each point's move along its panel's normal since the
  // run's first frame, as a share of the largest (out +, in -).
  useEffect(() => {
    const s = S.current;
    if (!s || look !== 'bulge' || !frame || !mesh || frame.length !== mesh.vertexCount * 3) return;
    const f0 = first ?? useSim.getState().frames[0];
    const a = s.geometry.getAttribute('risk') as THREE.BufferAttribute | undefined;
    if (!f0 || f0.length !== frame.length || !a || a.count !== mesh.vertexCount) return;
    const n = mesh.vertexCount;
    const nrm = new Float32Array(n * 3);
    const ix = mesh.indices;
    for (let t = 0; t < ix.length; t += 3) {
      const [i, j, k] = [ix[t] * 3, ix[t + 1] * 3, ix[t + 2] * 3];
      const ux = f0[j] - f0[i], uy = f0[j + 1] - f0[i + 1], uz = f0[j + 2] - f0[i + 2];
      const vx = f0[k] - f0[i], vy = f0[k + 1] - f0[i + 1], vz = f0[k + 2] - f0[i + 2];
      const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
      for (const p of [i, j, k]) {
        nrm[p] += cx;
        nrm[p + 1] += cy;
        nrm[p + 2] += cz;
      }
    }
    const out = a.array as Float32Array;
    let most = 1e-6;
    for (let p = 0; p < n; p++) {
      const q = p * 3;
      const l = Math.hypot(nrm[q], nrm[q + 1], nrm[q + 2]) || 1;
      out[p] = ((frame[q] - f0[q]) * nrm[q] + (frame[q + 1] - f0[q + 1]) * nrm[q + 1] + (frame[q + 2] - f0[q + 2]) * nrm[q + 2]) / l;
      most = Math.max(most, Math.abs(out[p]));
    }
    for (let p = 0; p < n; p++) out[p] /= most;
    a.needsUpdate = true;
    s.dirty = true;
  }, [look, frame, first, mesh, meshVersion]);

  // Smooth render mesh from the finisher.
  useEffect(() => {
    const s = S.current;
    if (!s || !render) return;
    const g = new THREE.BufferGeometry();
    const n = render.positions.length / 3;
    g.setAttribute('position', new THREE.BufferAttribute(render.positions, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(render.uv, 2));
    g.setAttribute('crease', new THREE.BufferAttribute(new Float32Array(n), 1));
    g.setAttribute('contact', new THREE.BufferAttribute(new Float32Array(n), 1));
    g.setAttribute('risk', new THREE.BufferAttribute(new Float32Array(n), 1));
    const at = frame;
    setTig(g, render.uv, outlinesRef.current, mesh?.seams && at ? { pos: render.positions, seamPos: at, seams: mesh.seams, tris: mesh.indices, index: render.indices } : undefined);
    g.setIndex(new THREE.BufferAttribute(render.indices, 1));
    g.computeVertexNormals();
    // With a real fillet the seam is round: both sheets share one normal there.
    if (render.fillet) shareSeamNormals(g, render.origin, !!mesh?.seams);
    updateTigBisect(g);
    // Smooth per-point tangents for the brushed grain: without them three.js
    // works the direction out per triangle and the brushing speckles.
    g.computeTangents();
    s.smoothMesh.geometry.dispose();
    s.smoothMesh.geometry = g;
    s.smoothWire.geometry = g;
  }, [render]);

  // Look + which mesh to show (the smooth one when it matches the frame on screen).
  useEffect(() => {
    const s = S.current;
    if (!s) return;
    const { material, wire } = applyLook(s.materials, look, { pvd: pvdColor, beetleFace, beetleEdge }, showWelds, finishOpts, spanMm);
    // Weld method of the Inflate view (scene items keep their form's own).
    setTigWrapped(weldWrapped(finishOpts?.weldMethod));
    if (look === 'brushed' && !s.geometry.getAttribute('tangent') && s.geometry.getAttribute('normal') && s.geometry.index) s.geometry.computeTangents();
    // The Mesh look sits on pure black so the linework reads clearly.
    s.bg.set(look === 'mesh' ? 0x000000 : 0x07080a);
    s.mesh.material = material;
    s.smoothMesh.material = material;
    const showSmooth = smooth && !!render && render.frame === current && look !== 'crease' && look !== 'contact' && look !== 'split' && look !== 'bulge';
    // The smooth mesh has the fillet as real geometry; the raw mesh (and older
    // snapshots) only shade it.
    s.materials.tig.tigFillet.value = showSmooth && render?.fillet ? 0 : (filletMm ?? 1.5);
    s.materials.tig.tigThick.value = showSmooth && render?.thick ? thickMm : 0;
    s.smoothMesh.visible = showSmooth;
    s.mesh.visible = !showSmooth && !!mesh;
    // Web 3D preview from the Forms tab: this look as a recipe (share/materials.ts).
    tagLook(material, s.materials, { look, pvdColor, beetleFace, beetleEdge, finishOpts, welds: showWelds }, null, showWelds, spanMm);
    s.smoothWire.visible = wire && showSmooth;
    s.wire.visible = wire && !showSmooth && !!mesh;
  }, [look, pvdColor, beetleFace, beetleEdge, showWelds, finishOpts, filletMm, thickMm, spanMm, smooth, render, current, frame, mesh]);

  // Outlines can arrive after the mesh (snapshots): refresh the weld distances.
  useEffect(() => {
    const s = S.current;
    if (!s) return;
    for (const g of [s.geometry, s.smoothMesh.geometry]) {
      const uv = g.getAttribute('uv') as THREE.BufferAttribute | undefined;
      if (uv) setTig(g, uv.array as Float32Array, outlines);
    }
  }, [outlines]);

  // Weld lines.
  useEffect(() => {
    const s = S.current;
    if (!s) return;
    clearGroup(s.weld);
    // Before inflating: the drawing as in Draft. Once started: the starting
    // outline, faded, so you can see how far the weld has drawn inward.
    buildDrawing(s.weld, pieces, outlines, !!frame, spanMm);
    if (drawInLines) buildDrawInLines(s.weld, drawInLines, spanMm);
    if (solids?.length) buildSolidsDrawing(s.weld, solids.filter((q) => !q.hidden), !!frame, bodies);
  }, [outlines, pieces, spanMm, !!frame, drawInLines, solids, bodies]);

  // Plates.
  useEffect(() => {
    const s = S.current;
    if (!s) return;
    clearGroup(s.plates);
    if (!plates || !showPlates || !outlines.length) return;
    buildPlates(s.plates, plates, outlines);
  }, [plates, showPlates, outlines]);

  // The shadow's colour (Studio → environment settings).
  const shadowCss = useStudio((st) => st.shadowColour);
  // Depth of field changed: the full-quality view is drawn again.
  useStudio((st) => st.dof);
  useEffect(() => {
    shadowColour.value.set(shadowCss);
    if (S.current) S.current.dirty = true;
  }, [shadowCss]);

  // Render studio: environment (rebuilt when the studio or light moves).
  useEffect(() => {
    const s = S.current;
    if (!s) return;
    if (!staging) {
      s.scene.environment = s.baseEnv;
      s.key.intensity = 1.2;
      return;
    }
    const def = studioById(studio.studio);
    let stale = false;
    // The shadow comes from the main light: a studio's biggest panel, an HDRI's
    // own sun or window (found in the photo, once per HDRI).
    const aimKey = () => {
      const k = keyLight(def, studio.angle, studio.height);
      s.keyDir.copy(k.dir);
      s.hdriKey = k.share !== undefined ? { radius: k.radius, share: k.share } : null;
      placeSun(s);
      s.dirty = true;
    };
    aimKey();
    if (def.hdri) void hdriLight(def).then(() => !stale && aimKey());
    // The floor (when shown) in the pieces' reflections, at about the light it
    // shows on screen: its colour undone through the brightness setting.
    // Endless (s76): the dome is the background, whatever the choice under it.
    const b = studio.endless ? 'hdri' : studio.backdrop;
    // Only on a plain background (White, Black, Colour): with Studio the HDRI's own
    // ground stays in the reflections (an outdoor HDRI's sunlit ground, not the
    // backdrop's dark colour, which made outdoor scenes dull).
    const floorOn = (b === 'white' || b === 'black' || b === 'colour') && (stage ? sceneFloor : positionRef.current.floor);
    let floorLight: THREE.Color | null = null;
    if (floorOn) {
      const ground = b === 'black' ? '#000000' : b === 'white' ? '#ffffff' : studio.colour;
      floorLight = floorColour(ground).multiplyScalar(FLOOR_IN_REFLECTION / (def.exposure * Math.pow(2, studio.exposure)));
    }
    const build = (size: number) =>
      studioScene(def, studio.angle, studio.height, studio.softness, floorLight, studio.warmth).then(async (room) => {
        if (stale || S.current !== s) return;
        // Crisp side: panel edges sharpen. Soft side: the whole studio blurs too
        // (so it also works on strips and photographed rooms).
        const sigma = (def.id === 'studio' ? 0.04 : 0) + Math.max(0, studio.softness - 0.5) * 0.12;
        const rt = s.pmrem.fromScene(room, sigma, 0.1, 100, { size });
        s.stageEnv?.dispose();
        s.stageEnv = rt;
        s.envRoom = room;
        s.envSize = size;
        s.scene.environment = rt.texture;
        // Background: the HDRI itself, drawn sharp from its own cube (the
        // lighting map above is pre-blurred and greys a place out), softened
        // only as far as Background blur asks.
        dropSky(s);
        // Endless (s73): the dome its HDRI goes with, the far ground fading into it.
        const dome = studio.endless ? endlessDomeFor(def, studio.endlessPicture ?? 0, studio.endlessDome) : null;
        s.scene.fog = null;
        if (studio.backdrop === 'hdri' || dome) {
          const cube = new THREE.WebGLCubeRenderTarget(BG_CUBE, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
          new THREE.CubeCamera(0.1, 500, cube).update(s.renderer, room);
          s.bgCube = cube;
          if (dome) {
            const st = useRender.getState();
            const wrap = dome.wrap ? await loadWrap(dome.wrap).catch(() => null) : null;
            if (stale || S.current !== s || s.bgCube !== cube) return;
            s.scene.fog = endlessFog(dome, wrap);
            s.sky = endlessSky(rt.texture, cube.texture, wrap, dome, { horizonDeg: st.endlessHorizon ?? 0, blendDeg: st.endlessBlend ?? 8, turnDeg: st.angle, lod: skyLod(st.bgBlur ?? 0.3), gain: skyGainRef.current });
          } else s.sky = groundSky(cube.texture, def.camHeight, undefined, skyRoom(def, useRender.getState().bgRoom));
          s.scene.add(s.sky);
          placeSky(s, studio.bgBlur);
          s.scene.background = null;
          s.dirty = true;
        }
      });
    // Preview: a quick 256 map so sliders stay responsive. Render rebuilds it
    // at full size (a mirror shows the map almost 1:1, so 256 blurs edges).
    void build(PREVIEW_ENV);
    s.buildEnv = build;
    // Only the everyday studio has a direct key light; the others light by reflection.
    s.key.intensity = def.id === 'studio' ? 1.2 : 0;
    s.key.color.copy(warmthTint(studio.warmth));
    return () => {
      stale = true;
      if (s.buildEnv === build) s.buildEnv = null;
    };
  }, [staging, studio.studio, studio.angle, studio.height, studio.softness, studio.hdris, studio.backdrop, studio.colour, studio.exposure, studio.warmth, studio.bgBlur, studio.endless, studio.endlessPicture, studio.endlessDome, sceneFloor, stage]);

  // Endless horizon and glow: the sky's own settings, no relighting.
  useEffect(() => {
    const s = S.current;
    if (!s?.sky || s.sky.name !== 'endless-sky') return;
    setEndlessSky(s.sky, { horizonDeg: studio.endlessHorizon ?? 0, blendDeg: studio.endlessBlend ?? 8 });
    s.dirty = true;
  }, [studio.endlessHorizon, studio.endlessBlend]);

  // Endless ground (s73, Guy): the dome's own ground in the middle, in with the
  // items so it takes their shadows and darkening; swapped with the dome (paving
  // for City, grass for the others), off with Ground.
  // s76: the Endless group's Ground row (its eye, tint, brightness) and Sky row (brightness).
  const groundRow = staging && studio.endless ? parts?.find((p) => p.part.endlessPart === 'ground')?.part : undefined;
  const skyRow = staging && studio.endless ? parts?.find((p) => p.part.endlessPart === 'sky')?.part : undefined;
  const skyGain = skyRow?.endlessLook?.gain ?? 1;
  skyGainRef.current = skyGain;
  const groundLook = JSON.stringify(groundRow?.endlessLook ?? {});
  const groundOf = staging && studio.endless && !groundRow?.hidden ? endlessDomeFor(studioById(studio.studio), studio.endlessPicture ?? 0, studio.endlessDome) : null;
  const groundDome = groundOf ? `${groundOf.id}|${groundOf.wrap}` : null;
  useEffect(() => {
    const s = S.current;
    if (!s) return;
    let stale = false;
    if (s.endlessGround && s.endlessGround.userData.dome !== groundDome) {
      s.partsGroup.remove(s.endlessGround);
      s.endlessGround = null;
      s.dirty = true;
    }
    const dome = groundOf;
    if (dome && !s.endlessGround)
      void endlessGround(dome).then((g) => {
        if (stale || S.current !== s) return;
        g.userData.dome = groundDome;
        setEndlessGroundLook(g, JSON.parse(groundLookRef.current));
        endlessGroundTurn(g, useRender.getState().angle);
        s.partsGroup.add(g);
        s.endlessGround = g;
        s.dirty = true;
      }).catch((e) => console.error('Endless ground failed', e));
    return () => {
      stale = true;
    };
  }, [groundDome]);
  groundLookRef.current = groundLook;
  useEffect(() => {
    const s = S.current;
    if (!s) return;
    if (s.endlessGround) setEndlessGroundLook(s.endlessGround, JSON.parse(groundLook));
    if (s.sky?.name === 'endless-sky') setEndlessSky(s.sky, { gain: skyGain });
    s.dirty = true;
  }, [groundLook, skyGain, groundDome]);
  // The ground turns with the HDRI, as the picture does (a measured border isn't round).
  useEffect(() => {
    const s = S.current;
    if (!s?.endlessGround) return;
    endlessGroundTurn(s.endlessGround, studio.angle);
    s.dirty = true;
  }, [studio.angle, groundDome]);

  // Room size alone: reshape the dome over the same sharp cube (no relighting).
  const roomRef = useRef<string>('');
  useEffect(() => {
    const s = S.current;
    const was = roomRef.current;
    roomRef.current = `${studio.studio}|${studio.bgRoom}`;
    if (!s || !s.sky || !s.bgCube || s.sky.name === 'endless-sky' || was.split('|')[0] !== studio.studio) return;
    const def = studioById(studio.studio);
    const old = s.sky;
    const sky = groundSky(s.bgCube.texture, def.camHeight, undefined, skyRoom(def, studio.bgRoom));
    (sky.material as THREE.ShaderMaterial).uniforms.uLod.value = (old.material as THREE.ShaderMaterial).uniforms.uLod.value;
    sky.visible = old.visible;
    s.scene.remove(old);
    old.geometry.dispose();
    (old.material as THREE.Material).dispose();
    s.sky = sky;
    s.scene.add(sky);
    placeSky(s);
  }, [studio.studio, studio.bgRoom]);

  // Render studio: background, brightness, and hide the drawing aids.
  useEffect(() => {
    const s = S.current;
    if (!s) return;
    const def = studioById(studio.studio);
    s.renderer.toneMappingExposure = staging ? def.exposure * Math.pow(2, studio.exposure) : 1;
    // Product-shot tone curve in the studios: keeps gold gold instead of greying the highlights.
    s.renderer.toneMapping = staging && def.id !== 'studio' ? THREE.NeutralToneMapping : THREE.ACESFilmicToneMapping;
    s.staging = staging;
    s.grid.visible = !staging;
    s.weld.visible = !staging;
    s.plates.visible = !staging;
    s.stageBg?.dispose();
    s.stageBg = null;
    // Endless (s76): the dome is the background, whatever the choice under it.
    const b = studio.endless ? 'hdri' : studio.backdrop;
    s.stageGrad = staging && b === 'studio' ? def.backdrop : null;
    // The ground takes the background's colour (where it meets the piece).
    // HDRI background: the place's own ground shows, the floor only catches shadows.
    s.floorHidden = staging && (b === 'transparent' || b === 'hdri');
    const ground = !staging ? '#07080a' : b === 'studio' || b === 'hdri' ? def.backdrop[0] : b === 'black' ? '#000000' : b === 'white' ? '#ffffff' : studio.colour;
    (s.floor.material as THREE.MeshBasicMaterial).color.copy(floorColour(ground));
    s.floor.visible = staging && positionRef.current.floor && !s.floorHidden && s.placed;
    if (s.sky) s.sky.visible = staging && b === 'hdri';
    if (!staging) {
      s.scene.background = s.bg;
      return;
    }
    s.scene.backgroundBlurriness = 0;
    if (b === 'transparent') s.scene.background = null;
    else if (b === 'hdri') {
      // The HDRI itself on a dome with a floor (made when the map is rebuilt).
      s.scene.background = s.sky ? null : s.scene.environment;
      s.scene.backgroundBlurriness = s.sky ? 0 : 0.2;
      placeSky(s, studio.bgBlur);
    } else if (b === 'studio') s.scene.background = s.stageBg = gradientTexture(def.backdrop[0], def.backdrop[1]);
    else s.scene.background = new THREE.Color(b === 'black' ? 0x000000 : b === 'white' ? 0xffffff : studio.colour);
  }, [staging, studio.studio, studio.backdrop, studio.endless, studio.colour, studio.exposure, studio.hdris, studio.bgBlur, outlines]);

  // Into or out of Render: the piece takes Render's position (or lies flat
  // again) and each mode gets its own camera back.
  useEffect(() => {
    const s = S.current;
    if (!s) return;
    if (s.wasStaging === null || s.wasStaging === staging) {
      s.wasStaging = staging;
      return;
    }
    s.wasStaging = staging;
    if (!s.pieceKey) return;
    s.cams[staging ? 'view' : 'render'] = { p: s.camera.position.clone(), t: s.controls.target.clone(), key: s.pieceKey };
    s.placed = false;
    placePiece(s, positionRef.current, null);
    const back = s.cams[staging ? 'render' : 'view'];
    if (back && back.key === s.pieceKey) {
      s.camera.position.copy(back.p);
      s.controls.target.copy(back.t);
    } else frameCamera(s, positionRef.current.tilt, staging ? null : s.fitPts ?? null);
    s.dirty = true;
  }, [staging]);

  // Scenes mode: build / update the scene's items (forms with their own
  // material, groups), each hung under its parent.
  useEffect(() => {
    const s = S.current;
    if (!s) return;
    const list = parts ?? [];
    const keep = new Set(list.map((v) => v.part.id));
    for (const [id, o] of s.partObjs) {
      if (keep.has(id)) continue;
      for (const t of s.tcs) if (t.object === o.outer) t.detach();
      o.outer.removeFromParent();
      s.partObjs.delete(id);
    }
    for (const { part, form, model } of list) {
      let o = s.partObjs.get(part.id);
      if (!o) {
        const outer = new THREE.Group();
        outer.userData.partId = part.id;
        o = { outer, mesh: null, mats: null, geom: null };
        s.partObjs.set(part.id, o);
      }
      if (form) {
        const wrappedWeld = weldWrapped(part.finish?.finishOpts?.weldMethod ?? form.finishOpts?.weldMethod);
        const whole = geometryFor(partGeometry(form), wrappedWeld);
        // One piece of a split form (s72): just that piece's mesh.
        const onePiece = part.formPiece !== undefined ? pieceGeometries(whole, trianglePieces(form, whole), formPieceCount(form))[part.formPiece] : undefined;
        if (onePiece) {
          setTigWrappedFor(onePiece, wrappedWeld);
          if (!onePiece.boundingBox) onePiece.computeBoundingBox();
        }
        const geom = onePiece ?? whole;
        // Placed copies of the same form in the same finish share one set of
        // materials (hundreds of items, a handful of shaders to build).
        const key = `${form.id}|${part.formPiece ?? ''}|${JSON.stringify(part.finish ?? null)}|${JSON.stringify(part.material ?? null)}|${matStamp(part.material)}`;
        let shared = sharedMats.get(key);
        // Built (finish applied, weld and height uniforms set) once per form +
        // finish + mesh, not on every change: re-applying marks the shaders as
        // changed, and rebuilding them for hundreds of items took seconds.
        if (!shared || shared.geom !== geom) {
          const mats = shared?.mats ?? createMaterials();
          const f = part.finish;
          // A library material (no weld line), a Simflate finish, or bare stainless.
          // Welds: each item's own (session 39, Guy), not the Forms switch.
          const material = lookMaterial({ finish: f, material: part.material }, mats, form, geom);
          shared = { mats, material, geom };
          sharedMats.set(key, shared);
        }
        o.mats = shared.mats;
        // Detail levels (viewer/detail.ts): far or small copies draw far fewer triangles.
        if (!o.lod || o.geom !== geom) {
          o.lod?.removeFromParent();
          o.lod = new FormLOD(geom, shared.material);
          o.mesh = o.lod.fullMesh;
          withWrappedBead(o.lod.fullMesh);
          o.geom = geom;
          o.outer.add(o.lod);
        }
        o.lod.setMaterial(shared.material);
        const bb = geom.boundingBox!;
        // Turned and sized about its own middle.
        o.lod.position.copy(bb.getCenter(new THREE.Vector3())).negate();
        // A form of several pieces: each piece its own mesh, material and
        // holder, so it can wear its own look and be moved inside the form
        // (session 41, Guy: like a group in a CAD program).
        const many = !onePiece && formPieceCount(form) > 1;
        // For the mesh shown now (the smooth one replaces the first, coarse one).
        o.triPiece = many ? trianglePieces(form, geom) : undefined;
        const own = part.pieces ?? {};
        // Rebuilt when a look changes, not when a piece only moves.
        const looks = Object.fromEntries(Object.entries(own).map(([k, v]) => [k, { finish: v.finish, material: v.material }]));
        const pk = many ? `${key}|${JSON.stringify(looks)}|${Object.values(own).map((v) => matStamp(v.material)).join(',')}|${geom.uuid}` : '';
        if (pk !== (o.pieceKey ?? '')) {
          o.pieceGroup?.removeFromParent();
          o.pieceGroup = undefined;
          o.pieceWraps = undefined;
          o.pieceMeshes = undefined;
          o.pieceKey = pk;
          if (many) {
            const grp = new THREE.Group();
            const wraps: (THREE.Group | null)[] = [];
            const meshes: THREE.Mesh[] = [];
            const geoms = pieceGeometries(geom, o.triPiece!, formPieceCount(form));
            geoms.forEach((g, i) => {
              wraps[i] = null;
              if (!g) return;
              const look: PieceLook = own[i]?.material ? { material: own[i].material } : own[i]?.finish ? { finish: own[i].finish } : { finish: part.finish, material: part.material };
              const lk = `${form.id}|${JSON.stringify(look)}|${matStamp(look.material)}|p`;
              let sh = sharedMats.get(lk);
              if (!sh || sh.geom !== geom) {
                const mats = createMaterials();
                sh = { mats, material: lookMaterial(look, mats, form, geom), geom };
                sharedMats.set(lk, sh);
              }
              setTigWrappedFor(g, weldWrapped(look.finish?.finishOpts?.weldMethod ?? form.finishOpts?.weldMethod));
              const lod = new FormLOD(g, sh.material);
              lod.fullMesh.userData.piece = i;
              // Its holder sits at the piece's middle, so it turns and sizes about that.
              if (!g.boundingBox) g.computeBoundingBox();
              const rest = g.boundingBox!.getCenter(new THREE.Vector3());
              const wrap = new THREE.Group();
              wrap.userData.pieceOf = { partId: part.id, piece: i };
              wrap.userData.rest = rest;
              lod.position.copy(rest).negate();
              wrap.add(lod);
              grp.add(wrap);
              wraps[i] = wrap;
              meshes.push(lod.fullMesh);
            });
            grp.position.copy(o.lod.position);
            o.outer.add(grp);
            o.pieceGroup = grp;
            o.pieceWraps = wraps;
            o.pieceMeshes = meshes;
          }
        }
        // The whole form stays for labels, hidden under its pieces.
        o.lod.visible = !o.pieceGroup;
        if (o.pieceGroup) o.pieceGroup.position.copy(o.lod.position);
        // Each piece where it was moved to inside the form.
        const d = THREE.MathUtils.degToRad;
        o.pieceWraps?.forEach((w, i) => {
          if (!w) return;
          const pl = own[i]?.place;
          const rest = w.userData.rest as THREE.Vector3;
          w.position.set(rest.x + (pl?.x ?? 0), rest.y + (pl?.y ?? 0), rest.z + (pl?.z ?? 0));
          w.rotation.set(d(pl?.rx ?? 0), d(pl?.ry ?? 0), d(pl?.rz ?? 0), 'XYZ');
          w.scale.setScalar(pl?.scale || 1);
        });
      }
      if (model && o.src !== model) {
        // A CAD model: a copy sharing the read file's meshes (hundreds of copies stay light).
        o.body?.removeFromParent();
        // One part of a split assembly shows only its own mesh.
        const body = (part.modelPart !== undefined && part.modelId ? modelPartBody(part.modelId, part.modelPart) : null) ?? model.clone(true);
        const pick: THREE.Mesh[] = [];
        const own = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
        body.traverse((c) => {
          const m = c as THREE.Mesh;
          if (!m.isMesh) return;
          pick.push(m);
          own.set(m, m.material);
        });
        // Part numbers (file order) for a whole, unsplit model of several parts.
        if (pick.length > 1) pick.forEach((m, i) => (m.userData.piece = i));
        o.outer.add(body);
        Object.assign(o, { body, src: model, pick, own });
      }
      if (model && o.pick) {
        // Its own materials, or a Simflate finish / library material put on it
        // here (e.g. a mount in brushed steel); each part (body) can wear its
        // own (session 42, Guy: per-part materials in CAD assemblies).
        const lookMat = (f: WorkbenchFinish | undefined, lib: ItemMaterial | undefined) => {
          if (lib) {
            // UV mapping on a model without UVs: box instead.
            if (lib.mapping === 'uv' && !o.pick!.every((m) => m.geometry.getAttribute('uv'))) lib = { ...lib, mapping: 'box' };
            const key = `model-lib:${JSON.stringify(lib)}|${matStamp(lib)}`;
            let shared = sharedMats.get(key);
            if (!shared) {
              shared = { mats: createMaterials(), material: buildLibMaterial(lib), geom: null };
              tagLook(shared.material, shared.mats, null, lib, false, 1000); // 1 m a UV square, as buildLibMaterial here
              sharedMats.set(key, shared);
            }
            return shared;
          }
          if (!f) return null;
          const key = `model:${part.modelId}|${JSON.stringify(f)}`;
          let shared = sharedMats.get(key);
          if (!shared) {
            const mats = createMaterials();
            const span = Math.max(...new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3()).toArray(), 1);
            shared = { mats, material: applyLook(mats, f.look, { pvd: f.pvdColor, beetleFace: f.beetleFace, beetleEdge: f.beetleEdge }, false, f.finishOpts, span).material, geom: null };
            tagLook(shared.material, mats, f, null, false, span);
            sharedMats.set(key, shared);
          }
          return shared;
        };
        const whole = lookMat(part.finish, part.material);
        o.mats = whole?.mats ?? null;
        o.pick.forEach((m, i) => {
          const pc = part.pieces?.[i];
          const sh = pc?.material || pc?.finish ? lookMat(pc.finish, pc.material) : whole;
          const want = sh ? sh.material : o.own!.get(m)!;
          if (m.material !== want) m.material = want;
          if (sh && !o.mats) o.mats = sh.mats;
        });
      }
      const d = THREE.MathUtils.degToRad;
      o.outer.position.set(part.x, part.y, part.z);
      o.outer.rotation.set(d(part.rx), d(part.ry), d(part.rz), 'XYZ');
      o.outer.scale.setScalar(part.scale || 1);
      o.outer.visible = !part.hidden;
      // Backdrop (s73): no shadow cast or taken; the passes skip it (hideBackdrops).
      // Checked each time while on: a model's meshes may arrive after the flag.
      // The Endless group (s76): left out of the scene's size in the web preview too.
      o.outer.userData.endless = part.endless || undefined; // the dome's id
      if (part.backdrop || o.outer.userData.backdrop) {
        o.outer.userData.backdrop = !!part.backdrop;
        o.outer.traverse((m) => {
          if ((m as THREE.Mesh).isMesh) {
            if (part.backdrop) {
              m.userData.shadowWas ??= [m.castShadow, m.receiveShadow];
              m.castShadow = m.receiveShadow = false;
            } else if (m.userData.shadowWas) {
              [m.castShadow, m.receiveShadow] = m.userData.shadowWas;
              delete m.userData.shadowWas;
            }
          }
        });
      }
    }
    // Hang each under its parent (the scene for top-level items).
    for (const { part } of list) {
      const o = s.partObjs.get(part.id)!;
      const parent = (part.parentId && s.partObjs.get(part.parentId)?.outer) || s.partsGroup;
      if (o.outer.parent !== parent) parent.add(o.outer);
    }
    s.partsGroup.updateMatrixWorld(true);
    // The scene's size: the items only, not the Endless ground nor (s76) its group of props.
    const eg = s.endlessGround?.parent === s.partsGroup ? s.endlessGround : null;
    const env = list.filter((v) => v.part.endless && !v.part.parentId).map((v) => s.partObjs.get(v.part.id)!.outer);
    if (eg) s.partsGroup.remove(eg);
    for (const o of env) s.partsGroup.remove(o);
    s.partsBox = list.some((v) => (v.form || v.model) && !v.part.endless) ? new THREE.Box3().setFromObject(s.partsGroup) : null;
    if (eg) s.partsGroup.add(eg);
    for (const o of env) s.partsGroup.add(o);
    // Labels: pressed onto the part's own meshes, rebuilt only when one changes.
    for (const { part, form } of list) {
      const o = s.partObjs.get(part.id)!;
      const targets = o.pick ?? (o.mesh ? [o.mesh] : []);
      const want = new Map((part.labels ?? []).filter((l) => !l.hidden && targets.length).map((l) => [l.id, l]));
      o.labels ??= new Map();
      for (const [id, v] of o.labels)
        if (!want.has(id)) {
          for (const m of v.meshes) {
            m.removeFromParent();
            m.geometry.dispose();
          }
          o.labels.delete(id);
        }
      for (const [id, l] of want) {
        const key = `${JSON.stringify({ ...l, image: l.image.length })}|${matStamp(l.material)}|${l.image.slice(-64)}|${targets.map((t) => t.geometry.uuid).join()}|${o.outer.scale.x}`;
        const had = o.labels.get(id);
        if (had?.key === key) continue;
        for (const m of had?.meshes ?? []) {
          m.removeFromParent();
          m.geometry.dispose();
        }
        const meshes = buildLabel(l, targets, o.outer, form ? formSpan(form) : undefined);
        for (const m of meshes) o.outer.add(m);
        o.labels.set(id, { key, meshes });
      }
    }
    s.sceneFloor = sceneFloor;
    placeScene(s);
    s.dirty = true;
  }, [parts, staging, sceneFloor, studio.backdrop, studio.angle, studio.height, studio.softness, studio.studio, aiMatVersion]);

  // Scenes mode: frame the camera on a newly opened scene, and when a form is added.
  useEffect(() => {
    const s = S.current;
    if (!s || !sceneKey) return;
    const opened = s.sceneFramed.split(' ')[0] !== sceneKey;
    // A brand-new scene starts in the free camera even if a saved one was in use.
    if (opened && !(parts ?? []).length && viewBridge.holdsView()) useStudio.setState({ cameraId: null, camChanged: false, freeView: null });
    // A scene just opened while looking through a saved camera (s77, Guy): the view is that
    // camera, as saved (a project opens through the camera it was saved with).
    const held = opened && !useStudio.getState().camChanged ? viewBridge.heldCamera() : null;
    if (held && s.camSetFor !== sceneKey) viewBridge.set({ roll: 0, ...held });
    if (!s.partsBox) {
      // An empty scene (a new one): the free camera at the standard start (s77, Guy: always
      // starts in a standard place, as KeyShot's does), not where the last scene left it.
      if (opened && !viewBridge.holdsView() && s.camSetFor !== sceneKey) {
        s.sceneFramed = `${sceneKey} 0`;
        s.camera.near = 1.5;
        s.camera.far = 60000;
        viewBridge.home();
      }
      return;
    }
    const forms = (parts ?? []).filter((v) => v.form || v.model).length;
    const key = `${sceneKey} ${forms}`;
    const [was, wasCount] = s.sceneFramed.split(' ');
    s.sceneFramed = key;
    if (was === sceneKey && Number(wasCount) >= forms) return;
    // Forms still loading into a scene whose camera was already placed (by hand or
    // set_camera): keep it (session 47: the AI's camera was undone a few seconds later).
    const placed = s.camSetFor === sceneKey;
    const r = s.size;
    s.camera.near = r / 200;
    s.camera.far = r * 200;
    s.camera.updateProjectionMatrix();
    // Looking through a saved camera: keep it (any scene can use any camera).
    if (!placed && !viewBridge.holdsView()) {
      frameCamera(s, 20);
      // Then fitted to what's there, with a small margin (s77: the old framing cropped wide scenes).
      fitTo(s, null);
    }
    s.dirty = true;
  }, [sceneKey, parts]);

  // Scenes mode: the handles on the picked item, along world or its own axes.
  useEffect(() => {
    const s = S.current;
    if (!s) return;
    const o = selectedPart ? s.partObjs.get(selectedPart) : undefined;
    // A label picked: the handles go on it (and its frame), not on the part.
    s.labelFrame?.removeFromParent();
    s.labelFrame?.geometry.dispose();
    s.labelFrame = undefined;
    // The label's handles: on its spot, X along it, Y up it, Z out of the surface.
    const proxy = s.labelProxy!;
    const lbl = activeLabel && o ? parts?.find((v) => v.part.id === activeLabel.partId)?.part.labels?.find((l) => l.id === activeLabel.labelId) : undefined;
    s.placeLabelProxy = () => {
      if (!o || !lbl || !activeLabel) return;
      const now = parts?.find((v) => v.part.id === activeLabel.partId)?.part.labels?.find((l) => l.id === activeLabel.labelId) ?? lbl;
      const n = new THREE.Vector3(...now.normal).normalize();
      const ref = Math.abs(n.z) > 0.95 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1);
      const up = ref.sub(n.clone().multiplyScalar(n.dot(ref))).normalize();
      const right = new THREE.Vector3().crossVectors(up, n);
      s.labelProxyFor = { partId: activeLabel.partId, labelId: activeLabel.labelId, right, up, n };
      o.outer.updateMatrixWorld(true);
      const rot = THREE.MathUtils.degToRad(now.rotation || 0);
      const x = right.clone().multiplyScalar(Math.cos(rot)).addScaledVector(up, Math.sin(rot));
      const y = new THREE.Vector3().crossVectors(n, x);
      const basis = new THREE.Matrix4().makeBasis(x.transformDirection(o.outer.matrixWorld), y.transformDirection(o.outer.matrixWorld), n.clone().transformDirection(o.outer.matrixWorld));
      proxy.position.copy(o.outer.localToWorld(new THREE.Vector3(...now.at)));
      proxy.quaternion.setFromRotationMatrix(basis);
      proxy.updateMatrixWorld(true);
      s.dirty = true;
    };
    if (lbl && !s.labelHandleBusy) s.placeLabelProxy();
    // Its frame: the label's edge as its mapping lays it (flat, round the
    // axis, round the middle), redrawn as it moves.
    if (lbl && o) {
      const pts = labelOutline(lbl, o.pick ?? (o.mesh ? [o.mesh] : []), o.outer);
      s.labelFrame = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: '#f5b83d', depthTest: false, transparent: true }));
      s.labelFrame.renderOrder = 10;
      o.outer.add(s.labelFrame);
    }
    // A piece picked: the handles move it inside its form.
    let target: THREE.Object3D | undefined = lbl ? proxy : o ? ((selectedPiece !== null && o.pieceWraps?.[selectedPiece]) || o.outer) : undefined;
    // A CAD part or a group: the handles at the middle of what it holds (a
    // STEP part's own origin is often the assembly's corner), turned as it is.
    const pv = s.pivot!;
    const kind = o ? parts?.find((v) => v.part.id === selectedPart) : undefined;
    if (o && target === o.outer && kind && (kind.model || kind.part.kind === 'group') && !s.tcs.some((t) => t.dragging) && !s.modal) {
      o.outer.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(o.outer);
      if (!box.isEmpty()) {
        pv.position.copy(box.getCenter(new THREE.Vector3()));
        pv.quaternion.copy(o.outer.getWorldQuaternion(new THREE.Quaternion()));
        pv.scale.setScalar(1);
        pv.updateMatrixWorld(true);
        pv.userData.target = o.outer;
        pv.userData.rel = pv.matrixWorld.clone().invert().multiply(o.outer.matrixWorld);
        target = pv;
      }
    } else if (s.tcs.some((t) => t.object === pv && (t.dragging || s.modal))) target = pv;
    // The Endless group's items stay where they are (s76): no handles.
    if (kind?.part.endless) target = undefined;
    // The orange outline: the picked item (a group with all it holds), or the picked piece.
    // Several picked: every one of them (s64, Guy: Select all with same material showed one).
    const others = pickedParts.filter((id) => id !== selectedPart).flatMap((id) => s.partObjs.get(id)?.outer ?? []);
    const own = o ? (selectedPiece !== null && o.pieceWraps?.[selectedPiece]) || o.outer : null;
    s.outline.set(own ? [own, ...others] : others);
    if (s.hold) wakeRef.current?.();
    for (const t of s.tcs) {
      if (!target) t.detach();
      else if (t.object !== target) {
        t.attach(target);
        if (s.picturing) t.getHelper().visible = false;
      }
      t.setSpace(lbl ? 'local' : space);
      // A label slides over the surface (no Z) and turns about its own Z.
      const turn = t.getMode() === 'rotate';
      t.showX = !lbl || !turn;
      t.showY = !lbl || !turn;
      t.showZ = !lbl || turn;
    }
    s.dirty = true;
  }, [selectedPart, pickedParts, selectedPiece, space, parts, activeLabel]);

    // Idle in render mode: after a moment untouched, show one full-quality frame
  // (full lighting, double sharpness) and hold it. Any click, drag, scroll,
  // key or change of what's shown drops straight back to the quick preview.
  useEffect(() => {
    const s = S.current;
    const el = host.current;
    if (!s || !el || !staging) return;
    let timer = 0;
    let token = 0;
    const basePr = () => Math.min(window.devicePixelRatio, 2);
    // What the still frame is doing (session 47, Guy: see how long shadows take).
    const showBadge = (text: string | null, title?: string) => {
      const b = badge.current;
      if (!b) return;
      b.style.display = text ? '' : 'none';
      if (text) b.textContent = text;
      if (title) b.title = title;
    };
    const refine = async () => {
      if (!activeRef.current) return;
      try {
        await refineFrame();
      } finally {
        s.refining = false;
      }
    };
    const refineFrame = async () => {
      const mine = ++token;
      if (s.paused) {
        timer = window.setTimeout(() => void refine(), IDLE_MS);
        return;
      }
      const T: [string, number][] = [['start', performance.now()]];
      const mark = (n: string) => T.push([n, performance.now()]);
      if (import.meta.env.DEV) Object.assign(window, { __refineT: T });
      if (s.envSize !== RENDER_ENV) await s.buildEnv?.(RENDER_ENV);
      mark('env');
      if (mine !== token || s.paused || S.current !== s) return;
      s.refining = true;
      showBadge('Quality…', 'Drawing the full-quality frame: full lighting at double sharpness.');
      const pr = Math.min(basePr() * 2, 4096 / Math.max(el.clientWidth, el.clientHeight, 1));
      s.renderer.setPixelRatio(pr);
      s.renderer.setSize(el.clientWidth, el.clientHeight, false);
      // The shadow again from the detail levels that suit this view, smooth as in Render.
      s.renderer.shadowMap.needsUpdate = true;
      shadowTaps.value = RENDER_SHADOW_TAPS;
      s.renderer.render(s.scene, s.camera);
      s.outline.draw(s.renderer, s.scene, s.camera);
      mark('hq render');
      // Shadows and depth (Lighting; session 47, Guy): on this still frame only,
      // never while moving. The picture so far with the layers multiplied over it,
      // shown on top of the view.
      // Between stretches of the work: let the view draw and take input; stop at
      // once if it's touched or the camera moved (session 47, Guy: navigation
      // must stay smooth; shadows only once the camera has fully stopped).
      const startCam = camKey(s);
      const gl = s.renderer.getContext();
      const px1 = new Uint8Array(4);
      const step = () => {
        // Finish this stretch on the graphics chip first (else it all piles up
        // and the view stalls at the end), then let input in.
        const was = s.renderer.getRenderTarget();
        s.renderer.setRenderTarget(null);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px1);
        s.renderer.setRenderTarget(was);
        return new Promise<boolean>((res) => setTimeout(() => res(mine === token && !s.paused && S.current === s && camKey(s) === startCam), 0));
      };
      const layered = async (): Promise<HTMLCanvasElement | string | null> => {
        const rs = useRender.getState();
        if (!(rs.shadows || rs.aoAmount > 0)) return null;
        showBadge('Shadows…', 'Working out the shadows (Lighting → Shadows and depth). Touch the view to stop.');
        const c = s.renderer.domElement;
        const W = c.width;
        const H = c.height;
        const pic = document.createElement('canvas');
        pic.width = W;
        pic.height = H;
        const g = pic.getContext('2d')!;
        g.drawImage(c, 0, 0);
        mark('read pic');
        // The layers read themselves back at ratio 1 and put the ratio back.
        const layers = await depthLayers(s, W, H, false, step, mark);
        if (!layers) return null;
        s.renderer.setPixelRatio(pr);
        s.renderer.setSize(el.clientWidth, el.clientHeight, false);
        if (!layers.length) {
          s.renderer.render(s.scene, s.camera);
          s.outline.draw(s.renderer, s.scene, s.camera);
          return null;
        }
        multiplyLayers(g, layers, W, H);
        mark('multiply');
        return pic;
      };
      // Depth of field: averaged over the lens, shown over the view.
      const dof = useStudio.getState().dof;
      if (dof) {
        // At the screen's own sharpness: the lens samples smooth the edges too.
        s.renderer.setPixelRatio(basePr());
        s.renderer.setSize(el.clientWidth, el.clientHeight, false);
        const c = s.renderer.domElement;
        const { focus, radius, n } = dofLens(s, dof, c.height, DOF_VIEW_MAX);
        showBadge('Depth of field…', 'Averaging the lens for depth of field.');
        const acc = new DofAccum(c.width, c.height);
        // Shown as it builds (s72, Guy: as KeyShot does): the running average
        // goes on screen after each few lens samples, rough at first, then
        // smoother. The samples are taken in a spread order so every early
        // batch covers the whole lens (in spiral order the first ones are all
        // near the middle: sharp, with the blur creeping in later).
        const order = lensOrder(n);
        try {
          for (let k = 0; k < n; k++) {
            const [dx, dy] = lensPoint(order[k], n);
            const undo = lensShift(s.camera, focus, dx * radius, dy * radius, halton(k, 2) / c.width, halton(k, 3) / c.height);
            acc.add(s.renderer, s.scene, s.camera, k);
            undo();
            if (k % 4 === 3) {
              acc.present(s.renderer);
              s.outline.draw(s.renderer, s.scene, s.camera);
              showBadge(`Depth of field ${Math.round((100 * (k + 1)) / n)} %`, 'Averaging the lens for depth of field: it gets smoother as it goes. Touch the view to stop.');
              await new Promise((r) => requestAnimationFrame(r));
              if (mine !== token || s.paused || S.current !== s) return;
            }
          }
          acc.present(s.renderer);
          s.outline.draw(s.renderer, s.scene, s.camera);
          const shot = await (async () => {
            const rs = useRender.getState();
            if (!(rs.shadows || rs.aoAmount > 0)) return null;
            showBadge('Shadows…', 'Working out the shadows (Lighting → Shadows and depth). Touch the view to stop.');
            const pic = document.createElement('canvas');
            pic.width = c.width;
            pic.height = c.height;
            const g = pic.getContext('2d')!;
            g.drawImage(c, 0, 0);
            const layers = await depthLayers(s, pic.width, pic.height, false, step);
            if (!layers) return null;
            s.renderer.setPixelRatio(basePr());
            s.renderer.setSize(el.clientWidth, el.clientHeight, false);
            if (layers.length) multiplyLayers(g, layers, pic.width, pic.height);
            return pic.toDataURL('image/png');
          })();
          if (mine !== token || s.paused || S.current !== s) return;
          setDofShot(shot ?? c.toDataURL('image/png'));
        } finally {
          acc.dispose();
        }
      } else {
        try {
          const shot = await layered();
          if (mine !== token || s.paused || S.current !== s) return;
          if (shot) setDofShot(shot);
        } catch (e) {
          console.error('Shadows and depth on the view failed', e);
        }
      }
      s.hold = true;
      s.heldCam = camKey(s);
      mark('done');
      const at = (n: string) => T.find(([k]) => k === n)?.[1];
      const t0 = T[0][1];
      const tq = at('read pic') ?? at('hq render') ?? t0;
      const sec = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
      const tEnd = at('done') ?? t0;
      const withShadows = tEnd - tq > 50;
      showBadge('Full quality', `Nothing touched for a moment: full-quality lighting${withShadows ? ` and shadows (${sec(tEnd - tq)})` : ''}. Touch anything to go back to the quick preview.`);
      // For view_stats (the AI checking how long a still frame takes).
      const seconds: Record<string, number> = {};
      T.forEach(([n, t], i) => i && (seconds[n] = Math.round(t - T[i - 1][1]) / 1000));
      viewStats.still = { at: Date.now(), seconds, shadows: withShadows };
    };
    const wake = () => {
      if (!activeRef.current) return;
      token++;
      clearTimeout(timer);
      setDofShot(null);
      showBadge(null);
      // Also when touched while the full-quality frame was still being made
      // (session 47: the view was left at double sharpness and dragged).
      if (s.hold || s.renderer.getPixelRatio() !== basePr() || shadowTaps.value !== VIEW_SHADOW_TAPS) {
        s.hold = false;
        shadowTaps.value = VIEW_SHADOW_TAPS;
        s.renderer.setPixelRatio(basePr());
        s.renderer.setSize(el.clientWidth, el.clientHeight, false);
      }
      timer = window.setTimeout(() => void refine(), IDLE_MS);
    };
    const onMove = (e: PointerEvent) => {
      if (e.buttons) wake();
    };
    wakeRef.current = wake;
    // Shadows and depth changed: draw the still frame again with them.
    const DEPTH_KEYS = ['shadows', 'shadowAmount', 'aoAmount'] as const;
    const unsubDepth = useRender.subscribe((a, b) => {
      if (DEPTH_KEYS.some((k) => a[k] !== b[k])) wake();
    });
    window.addEventListener('pointerdown', wake, true);
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('wheel', wake, true);
    window.addEventListener('keydown', wake, true);
    timer = window.setTimeout(() => void refine(), IDLE_MS);
    return () => {
      token++;
      clearTimeout(timer);
      unsubDepth();
      window.removeEventListener('pointerdown', wake, true);
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('wheel', wake, true);
      window.removeEventListener('keydown', wake, true);
      if (s.hold) {
        s.hold = false;
        shadowTaps.value = VIEW_SHADOW_TAPS;
        s.renderer.setPixelRatio(basePr());
        s.renderer.setSize(el.clientWidth, el.clientHeight, false);
      }
      // Leaving Scenes without a click (a tab change from the AI or a menu):
      // the held picture must go too, or Forms / Inflate show the scene (s51).
      setDofShot(null);
      showBadge(null);
      wakeRef.current = null;
    };
  }, [staging]);

  // Anything new to show (timeline playback, look, studio settings) wakes it
  // too, and is drawn on the next animation frame.
  useEffect(() => {
    if (S.current) S.current.dirty = true;
    wakeRef.current?.();
  });

  // Quick export PNG (top right): the view exactly as it is, drawn bigger.
  useEffect(() => {
    if (!active) return;
    quickShot.grab = (longSide) => {
      const s = S.current;
      const el = host.current;
      if (!s || !el) return null;
      const { renderer, scene, camera } = s;
      const w = el.clientWidth;
      const h = el.clientHeight;
      const big = Math.max(w, h, 1);
      const old = renderer.getPixelRatio();
      renderer.setPixelRatio(Math.min(longSide, renderer.capabilities.maxTextureSize) / big);
      renderer.setSize(w, h, false);
      // Every placed copy at full detail in the picture.
      FormLOD.full = true;
      renderer.shadowMap.needsUpdate = true;
      renderer.render(scene, camera);
      FormLOD.full = false;
      renderer.shadowMap.needsUpdate = true;
      // The canvas is see-through where there's no backdrop: lay it on the view's colour.
      const out = document.createElement('canvas');
      out.width = renderer.domElement.width;
      out.height = renderer.domElement.height;
      const g = out.getContext('2d')!;
      g.fillStyle = backgroundOf(el);
      g.fillRect(0, 0, out.width, out.height);
      g.drawImage(renderer.domElement, 0, 0);
      renderer.setPixelRatio(old);
      renderer.setSize(w, h, false);
      renderer.render(scene, camera);
      return out;
    };
    return () => {
      quickShot.grab = null;
    };
  }, [active]);

  // Web 3D preview from the Forms tab: the one piece on screen (share/capture.ts).
  const isSceneView = !!parts;
  useEffect(() => {
    if (isSceneView) return;
    shareHook.form = () => {
      const s = S.current;
      if (!s) return null;
      const m = s.smoothMesh.visible ? s.smoothMesh : s.mesh.visible ? s.mesh : null;
      if (!m) return null;
      return { renderer: s.renderer, scene: s.scene, camera: s.camera, target: s.controls.target, roots: [m], formRoots: true, catcher: null };
    };
    return () => {
      shareHook.form = null;
    };
  }, [isSceneView]);

  // The Render button: draw the current view at the chosen size.
  useEffect(() => {
    if (!stage || !active) return;
    renderHook.viewAspect = () => {
      const el = host.current;
      return el ? el.clientWidth / Math.max(el.clientHeight, 1) : 1;
    };
    renderHook.render = async (W, H, mime, progress, cancelled) => {
      const s = S.current;
      const el = host.current;
      if (!s || !el) return null;
      const { renderer, camera, scene } = s;
      const frame = () => new Promise((r) => requestAnimationFrame(r));
      // Hold the preview on screen while the canvas is busy rendering tiles.
      // Out of the idle full-quality frame first, then hold the preview on screen
      // while the canvas is busy rendering tiles.
      wakeRef.current?.();
      renderer.render(scene, camera);
      setFrozen(renderer.domElement.toDataURL('image/png'));
      s.paused = true;
      const A = el.clientWidth / Math.max(el.clientHeight, 1);
      const T = W / H;
      // Drawn 3× bigger, in tiles, and shrunk: clean edges and highlights at any size
      // (with depth of field the lens samples smooth the edges instead).
      const dofSet = useStudio.getState().dof;
      const ss = dofSet ? 1 : RENDER_SUPERSAMPLE;
      // Each tile is drawn with a margin all round (cropped off) so the contact
      // darkening, which looks at neighbouring pixels, has no seams between tiles.
      const margin = RENDER_AO ? 24 : 0;
      const tile = Math.min(renderer.capabilities.maxTextureSize, 2048) - 2 * margin * ss;
      const cols = Math.ceil((W * ss) / tile);
      const rows = Math.ceil((H * ss) / tile);
      // The whole job in work units (session 39, Guy: the bar covers everything):
      // lighting, one per piece's reflection view, three per tile, saving by size.
      const needEnv = s.envSize !== RENDER_ENV;
      const nRefl = neighbourItems(s).length;
      const bigRefl = useRender.getState().pieceReflect && shownPieces(s).length > NEIGHBOUR_MAX;
      const ssrU = bigRefl ? Math.max(2, Math.round(Math.min(W * H, SSR_LAYER_MAX * SSR_LAYER_MAX) / 2e6)) : 0;
      const tileU = 3;
      const saveU = Math.max(1, Math.round((W * H) / 4e6));
      const total = (needEnv ? 2 : 0) + nRefl + ssrU + cols * rows * tileU + saveU;
      const old = { pr: renderer.getPixelRatio(), fov: camera.fov, aspect: camera.aspect, bg: scene.background };
      let refl: FloorMirror | null = null;
      let undoNeighbours: (() => void) | null = null;
      try {
        // The final picture: every placed copy at full detail (and its shadow).
        FormLOD.full = true;
        // The picked part's move / turn handles stay out of the picture.
        s.picturing = true;
        for (const t of s.tcs) t.getHelper().visible = false;
        progress(0, total, 'Lighting');
        await frame();
        // Library photo maps (stone, wood …) and label images in before anything is drawn.
        await libTexturesReady();
        await labelTexturesReady();
        // Full-quality lighting first.
        if (needEnv) await s.buildEnv?.(RENDER_ENV);
        let done = needEnv ? 2 : 0;
        progress(done, total, nRefl ? 'Reflections between pieces' : 'Drawing');
        await frame();
        if (cancelled()) return null;
        // Keep the framing: a wider picture shows the same width as the view.
        if (T > A) camera.fov = (2 * Math.atan(Math.tan((old.fov * Math.PI) / 360) * (A / T)) * 180) / Math.PI;
        camera.aspect = T;
        camera.updateProjectionMatrix();
        const out = document.createElement('canvas');
        out.width = W;
        out.height = H;
        const g = out.getContext('2d')!;
        g.imageSmoothingEnabled = true;
        g.imageSmoothingQuality = 'high';
        // A gradient backdrop would restart in every tile: paint it once here.
        if (s.stageGrad && old.bg instanceof THREE.Texture) {
          paintGradient(g, W, H, s.stageGrad);
          scene.background = null;
        }
        renderer.setPixelRatio(1);
        renderer.setClearColor(0x000000, 0);
        // The floor shadow once for the whole picture (the same in every tile), at full detail.
        renderer.shadowMap.needsUpdate = true;
        // A smooth soft shadow: many more samples than the live view's.
        shadowTaps.value = RENDER_SHADOW_TAPS;
        // Small scenes: each piece reflects the others (and the floor with its shadows).
        undoNeighbours = await neighbourReflections(
          s,
          async (i) => {
            progress(done + i, total, `Reflections between pieces ${i + 1} / ${nRefl}`);
            await frame();
          },
          cancelled,
        );
        done += nRefl;
        if (cancelled()) return null;
        // Contact darkening as one layer for the whole picture (session 39: worked out
        // per tile, its reach on pieces close to the camera ran past the tile's margin,
        // so each tile came out a little different: square patches, seen in an 8K render).
        // Shadows and depth (Lighting): sun shadows on items, contact darkening
        // where pieces meet each other and the floor, room depth (session 47).
        const depth = (await depthLayers(s, W, H, true)) ?? [];
        // Big scenes: the pieces' reflections of each other as one layer for the whole picture.
        let layer: HTMLCanvasElement | null = null;
        if (bigRefl) {
          progress(done, total, 'Reflections between pieces');
          await frame();
          layer = renderDebug().ssr !== false ? sceneReflectionLayer(s, W, H) : null;
          done += ssrU;
          if (cancelled()) return null;
        }
        // A glossy floor: the pieces mirrored in it (Environment → Floor reflections).
        refl = useRender.getState().reflect && (useRender.getState().reflectAmount ?? 0.5) > 0 && s.floor.visible && renderDebug().mirror !== false ? floorMirror(s) : null;
        const dofR = dofSet ? dofLens(s, dofSet, H, DOF_RENDER_MAX) : null;
        const cw = Math.ceil(W / cols);
        const ch = Math.ceil(H / rows);
        const tiles = cols * rows;
        let tileNo = 0;
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const ox = c * cw;
            const oy = r * ch;
            const ow = Math.min(cw, W - ox);
            const oh = Math.min(ch, H - oy);
            if (ow > 0 && oh > 0) {
              const pw = (ow + 2 * margin) * ss;
              const ph = (oh + 2 * margin) * ss;
              const m = margin * ss;
              renderer.setSize(pw, ph, false);
              camera.setViewOffset(W * ss, H * ss, (ox - margin) * ss, (oy - margin) * ss, pw, ph);
              if (dofR) {
                // Depth of field: this tile drawn over the lens and averaged.
                const acc = new DofAccum(pw, ph);
                try {
                  for (let k = 0; k < dofR.n; k++) {
                    const [dx, dy] = lensPoint(k, dofR.n);
                    const undo = lensShift(camera, dofR.focus, dx * dofR.radius, dy * dofR.radius, halton(k, 2) / (W * ss), halton(k, 3) / (H * ss));
                    if (refl) mirrorPass(s, refl, pw, ph);
                    acc.add(renderer, scene, camera, k);
                    undo();
                    if (k % 8 === 7) {
                      progress(done + (tileU * k) / dofR.n, total, `Depth of field ${Math.round((100 * k) / dofR.n)} %`);
                      await frame();
                      if (cancelled()) return null;
                    }
                  }
                  acc.present(renderer);
                  g.drawImage(renderer.domElement, m, m, ow * ss, oh * ss, ox, oy, ow, oh);
                } finally {
                  acc.dispose();
                }
              } else {
                if (refl) mirrorPass(s, refl, pw, ph);
                renderer.render(scene, camera);
                g.drawImage(renderer.domElement, m, m, ow * ss, oh * ss, ox, oy, ow, oh);
              }
              if (layer) {
                const lx = layer.width / W;
                const ly = layer.height / H;
                g.drawImage(layer, ox * lx, oy * ly, ow * lx, oh * ly, ox, oy, ow, oh);
              }
              if (depth.length) multiplyLayers(g, depth, W, H, ox, oy, ow, oh);
            }
            done += tileU;
            tileNo++;
            progress(done, total, tileNo < tiles ? `Drawing ${tileNo + 1} / ${tiles}` : 'Saving picture');
            await frame();
            if (cancelled()) return null;
          }
        }
        const blob = await new Promise<Blob | null>((res) => out.toBlob(res, mime, 0.93));
        progress(total, total, 'Done');
        return blob;
      } finally {
        renderer.setRenderTarget(null);
        refl?.dispose();
        undoNeighbours?.();
        shadowTaps.value = VIEW_SHADOW_TAPS;
        FormLOD.full = false;
        s.picturing = false;
        if (!s.modal) for (const t of s.tcs) t.getHelper().visible = !!t.object;
        renderer.shadowMap.needsUpdate = true;
        camera.clearViewOffset();
        camera.fov = old.fov;
        camera.aspect = old.aspect;
        camera.updateProjectionMatrix();
        scene.background = old.bg;
        renderer.setPixelRatio(old.pr);
        renderer.setSize(el.clientWidth, el.clientHeight, false);
        s.paused = false;
        setFrozen(null);
      }
    };
    // Web 3D preview: what's on screen, for packing (share/capture.ts).
    shareHook.source = () => {
      const s = S.current;
      if (!s || !s.staging) return null;
      return { renderer: s.renderer, scene: s.scene, camera: s.camera, target: s.controls.target, roots: s.partsGroup.children.filter((o) => o !== s.endlessGround && (!o.userData.endless || o.userData.endless === endlessNow())), catcher: s.catcher, parts: s.partsGroup, room: s.envRoom ?? null, softDeg: Math.max(0, s.keyRadius - 2), endlessGround: s.endlessGround?.parent ? s.endlessGround : null };
    };
    return () => {
      renderHook.render = null;
      shareHook.source = null;
    };
  }, [stage, active]);

  const ratio = ASPECTS.find((a) => a.id === studio.aspect)?.ratio ?? null;
  return (
    <div ref={host} className={`viewport3d${staging && !studio.endless && studio.backdrop === 'transparent' ? ' see-through' : ''}`} data-testid="viewport3d">
      {staging && ratio && <RenderFrame view={viewSize} ratio={ratio} />}
      <span ref={badge} className="hq-badge" style={{ display: 'none' }} title="Nothing touched for a moment: showing full-quality lighting. Touch anything to go back to the quick preview.">
        Full quality
      </span>
      <div ref={dofImg} className="render-freeze dof-shot" style={{ display: 'none' }}>
        <img alt="" />
      </div>
      {frozen && (
        <div className="render-freeze">
          <img src={frozen} alt="" />
          <span>Rendering…</span>
        </div>
      )}
    </div>
  );
}

/** The studio's soft radial backdrop, painted straight onto the picture. */
function paintGradient(g: CanvasRenderingContext2D, W: number, H: number, [inner, outer]: [string, string]) {
  g.save();
  g.scale(W / 512, H / 512);
  const grad = g.createRadialGradient(256, 230, 20, 256, 256, 380);
  grad.addColorStop(0, inner);
  grad.addColorStop(1, outer);
  g.fillStyle = grad;
  g.fillRect(0, 0, 512, 512);
  g.restore();
}

/** Shades what falls outside the chosen picture shape. */
function RenderFrame({ view: [w, h], ratio }: { view: [number, number]; ratio: number }) {
  const A = w / Math.max(h, 1);
  const fw = ratio < A ? h * ratio : w;
  const fh = ratio < A ? h : w / ratio;
  return <div className="render-frame" style={{ width: fw, height: fh }} />;
}

/** Crease colour scale for this piece: its strongest folds (98th percentile)
 *  reach the top of the ramp, so a gently creased piece still shows its main
 *  crease instead of reading as all grey. */
/**
 * The Creases colour scale runs over this piece's own range — least creased
 * dark, most creased hot — so even a gently creased piece shows its main
 * folds. Percentiles (2nd–99th) so a single spike doesn't wash it out.
 */
/** Empty a group and free its lines' GPU buffers (they were redrawn on every
 *  outline or plate change and never released). */
/** A ring round one of the worst split-risk places, with its number. It
 *  always faces you (a ring on the seam would otherwise be seen edge-on), and
 *  is drawn over the piece so places on the far side still show. */
function ringMarker(spot: SplitSpot, n: number, frame: Float32Array, normals: THREE.BufferAttribute | undefined, r: number): THREE.Sprite {
  const v = spot.vertex;
  const p = new THREE.Vector3(frame[3 * v], frame[3 * v + 1], frame[3 * v + 2]);
  const nrm = normals ? new THREE.Vector3(normals.getX(v), normals.getY(v), normals.getZ(v)).normalize() : new THREE.Vector3(0, 0, 1);
  const colour = spot.risk >= 1 ? '#ff4a3d' : '#ffc23d';
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d')!;
  // The ring (radius 40 of the 64 half-width: world radius r).
  ctx.lineWidth = 5;
  ctx.strokeStyle = '#0b0d10';
  ctx.beginPath();
  ctx.arc(64, 64, 40, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = 3;
  ctx.strokeStyle = colour;
  ctx.stroke();
  // Its number, on the ring at the top right.
  const bx = 64 + 40 * Math.SQRT1_2, by = 64 - 40 * Math.SQRT1_2;
  ctx.fillStyle = '#0b0d10';
  ctx.beginPath();
  ctx.arc(bx, by, 17, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = colour;
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = '600 22px Inter, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(n), bx, by + 1);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true, toneMapped: false }));
  sprite.scale.setScalar((r * 128) / 40);
  sprite.position.copy(p).addScaledVector(nrm, r * 0.2);
  sprite.renderOrder = 6;
  return sprite;
}

function clearGroup(g: THREE.Group) {
  g.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry) m.geometry.dispose();
    if (m.material) [m.material].flat().forEach((mat) => mat.dispose());
  });
  g.clear();
}

function creaseRange(field: Float32Array): [number, number] {
  const vals = Float32Array.from(field).sort();
  if (vals.length < 8) return [0, 0.6];
  const lo = vals[Math.floor((vals.length - 1) * 0.02)];
  const hi = vals[Math.floor((vals.length - 1) * 0.99)];
  return [lo, Math.max(hi, lo + 1e-4)];
}

/** Per point: the sharpest fold between neighbouring triangles (radians / π),
 *  ignoring the welded rim where the two sheets meet. */
function foldSharpness(pos: Float32Array, idx: Uint32Array, weld: Uint8Array): Float32Array {
  const n = pos.length / 3;
  const out = new Float32Array(n);
  const tris = idx.length / 3;
  const fn = new Float32Array(tris * 3);
  for (let t = 0; t < tris; t++) {
    const a = idx[t * 3] * 3, b = idx[t * 3 + 1] * 3, c = idx[t * 3 + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    let x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    const l = Math.hypot(x, y, z) || 1;
    fn[t * 3] = x / l;
    fn[t * 3 + 1] = y / l;
    fn[t * 3 + 2] = z / l;
  }
  const edge = new Map<number, number>();
  for (let t = 0; t < tris; t++) {
    for (let k = 0; k < 3; k++) {
      const i = idx[t * 3 + k];
      const j = idx[t * 3 + ((k + 1) % 3)];
      if (weld[i] && weld[j]) continue;
      const key = i < j ? i * n + j : j * n + i;
      const other = edge.get(key);
      if (other === undefined) {
        edge.set(key, t);
        continue;
      }
      const d = fn[t * 3] * fn[other * 3] + fn[t * 3 + 1] * fn[other * 3 + 1] + fn[t * 3 + 2] * fn[other * 3 + 2];
      const ang = Math.acos(Math.max(-1, Math.min(1, d))) / Math.PI;
      if (ang > out[i]) out[i] = ang;
      if (ang > out[j]) out[j] = ang;
    }
  }
  return out;
}

/** Live (raw) mesh only, view only (session 33, Guy): a point on an internal
 *  weld line is shared by both sheets, so its normal averaged the top sheet's
 *  (up) with the bottom's (down) and came out sideways: a hard bright line
 *  along every internal weld while inflating. Shade those points with the top
 *  sheet's faces only, so the line reads as the soft valley the finished mesh
 *  shows. Outline / hole edges keep their rim highlight. */
const innerWeldCache = new WeakMap<object, { pts: Uint32Array; start: Uint32Array; tris: Uint32Array }>();
function softenInnerWelds(g: THREE.BufferGeometry, mesh: { indices: Uint32Array; weld: Uint8Array; topTriangles: number }) {
  const idx = mesh.indices;
  let c = innerWeldCache.get(mesh);
  if (!c) {
    const n = mesh.weld.length;
    // Edges of the top sheet used once lie on its boundary (outline, holes).
    const count = new Map<number, number>();
    for (let t = 0; t < mesh.topTriangles; t++) {
      for (let k = 0; k < 3; k++) {
        const i = idx[t * 3 + k], j = idx[t * 3 + ((k + 1) % 3)];
        const key = i < j ? i * n + j : j * n + i;
        count.set(key, (count.get(key) ?? 0) + 1);
      }
    }
    const edge = new Uint8Array(n);
    for (const [key, v] of count) {
      if (v !== 1) continue;
      edge[Math.floor(key / n)] = 1;
      edge[key % n] = 1;
    }
    const pick = new Int32Array(n).fill(-1);
    const list: number[] = [];
    for (let i = 0; i < n; i++) if (mesh.weld[i] && !edge[i]) { pick[i] = list.length; list.push(i); }
    const start = new Uint32Array(list.length + 1);
    for (let t = 0; t < mesh.topTriangles; t++) for (let k = 0; k < 3; k++) { const p = pick[idx[t * 3 + k]]; if (p >= 0) start[p + 1]++; }
    for (let i = 0; i < list.length; i++) start[i + 1] += start[i];
    const fill = start.slice(0, list.length);
    const tris = new Uint32Array(start[list.length]);
    for (let t = 0; t < mesh.topTriangles; t++) for (let k = 0; k < 3; k++) { const p = pick[idx[t * 3 + k]]; if (p >= 0) tris[fill[p]++] = t; }
    c = { pts: Uint32Array.from(list), start, tris };
    innerWeldCache.set(mesh, c);
  }
  if (!c.pts.length) return;
  const pos = (g.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
  const nrm = g.getAttribute('normal') as THREE.BufferAttribute;
  const a = nrm.array as Float32Array;
  for (let p = 0; p < c.pts.length; p++) {
    let x = 0, y = 0, z = 0;
    for (let q = c.start[p]; q < c.start[p + 1]; q++) {
      const t = c.tris[q];
      const i0 = idx[t * 3] * 3, i1 = idx[t * 3 + 1] * 3, i2 = idx[t * 3 + 2] * 3;
      const ux = pos[i1] - pos[i0], uy = pos[i1 + 1] - pos[i0 + 1], uz = pos[i1 + 2] - pos[i0 + 2];
      const vx = pos[i2] - pos[i0], vy = pos[i2 + 1] - pos[i0 + 1], vz = pos[i2 + 2] - pos[i0 + 2];
      x += uy * vz - uz * vy;
      y += uz * vx - ux * vz;
      z += ux * vy - uy * vx;
    }
    const l = Math.hypot(x, y, z);
    if (!l) continue;
    const v = c.pts[p] * 3;
    a[v] = x / l;
    a[v + 1] = y / l;
    a[v + 2] = z / l;
  }
  nrm.needsUpdate = true;
}

/** Average the normals of points that are one point of the watertight mesh
 *  (the seam, split so each sheet has its own), so a rounded seam shades
 *  smoothly across. */
function shareSeamNormals(g: THREE.BufferGeometry, origin: Uint32Array, solid = false) {
  const nrm = g.getAttribute('normal') as THREE.BufferAttribute;
  const a = nrm.array as Float32Array;
  if (solid) {
    // Solids (s72): all copies of a seam point share one normal, so the
    // rounding runs along every seam and round each corner (the 2D rule
    // below skipped pairs more than ~78 deg apart and stopped short of
    // every box corner). Exports use the same (io/files shareSolidSeams).
    shareSolidSeams(a, origin);
    nrm.needsUpdate = true;
    return;
  }
  const first = new Map<number, number>();
  const dup: [number, number][] = [];
  for (let i = 0; i < origin.length; i++) {
    const j = first.get(origin[i]);
    if (j === undefined) first.set(origin[i], i);
    else dup.push([j, i]);
  }
  for (const [i, j] of dup) {
    // Internal welds: the sheets lie back to back (normals opposed) — keep both.
    if (a[i * 3] * a[j * 3] + a[i * 3 + 1] * a[j * 3 + 1] + a[i * 3 + 2] * a[j * 3 + 2] < 0.2) continue;
    let x = a[i * 3] + a[j * 3], y = a[i * 3 + 1] + a[j * 3 + 1], z = a[i * 3 + 2] + a[j * 3 + 2];
    const l = Math.hypot(x, y, z) || 1;
    x /= l; y /= l; z /= l;
    a[i * 3] = a[j * 3] = x;
    a[i * 3 + 1] = a[j * 3 + 1] = y;
    a[i * 3 + 2] = a[j * 3 + 2] = z;
  }
  nrm.needsUpdate = true;
}

/** Distance to the TIG weld and position along it, per point (weld look). */
function setTig(g: THREE.BufferGeometry, uv: Float32Array, outlines: Vec2[][], solid?: { pos: ArrayLike<number>; seamPos: ArrayLike<number>; seams: Uint32Array; tris?: ArrayLike<number>; live?: boolean; index?: ArrayLike<number> }) {
  // Solids (s67): measured in 3D from the welded edges, and kept against this
  // uv array so exports and forms read the same bead.
  if (solid) setSolidTig(uv, solidTigFields(solid.pos, solid.seamPos, solid.seams));
  const f = tigDistances(uv, outlines);
  g.setAttribute('tig', new THREE.BufferAttribute(f.dist, 1));
  g.setAttribute('tigS', new THREE.BufferAttribute(f.along, 1));
  g.setAttribute('tigEnd', new THREE.BufferAttribute(tigEndsAttr(f, f.dist.length), 4));
  tigJointAttrs(f, f.dist.length).forEach((a, k) => g.setAttribute(['tigJ', 'tigR1', 'tigR2', 'tigR3'][k], new THREE.BufferAttribute(a, 4)));
  const tb = new Float32Array(4 * f.dist.length);
  if (f.corr) for (let i = 0; i < f.dist.length; i++) tb[4 * i + 3] = f.corr[i];
  g.setAttribute('tigB', new THREE.BufferAttribute(tb, 4));
  g.userData.tigF = f.seg && solid?.tris ? { f, seamPos: solid.seamPos, tris: solid.tris, live: !!solid.live } : undefined;
  // Weld method Wrapped: the same fields from the seams smoothed into clean
  // curves; the method picks which set the attributes hold.
  if (solid && f.seg) {
    const fw = wrappedTigFields(solid.pos, solid.seamPos, solid.seams, solid.index);
    g.userData.tigW = fw;
    setSolidTigWrapped(uv, fw, solid.pos);
    registerTigSets(g, tigSet(f), tigSet(fw));
  }
}

/** Wrapped weld method (s68): the swept bead (tigBand wrappedBead) drawn as a
 *  child of a form's mesh, in the same material, only while Wrapped is on.
 *  Kept up to date before each draw, so it follows new geometry. */
function withWrappedBead(mesh: THREE.Mesh) {
  if (mesh.userData.beadHook) return;
  mesh.userData.beadHook = true;
  mesh.onBeforeRender = () => {
    const g = mesh.geometry as THREE.BufferGeometry;
    const src = g.userData.tigBead as ReturnType<typeof import('./tigBand').wrappedBead> | undefined;
    let child = mesh.userData.beadMesh as THREE.Mesh | undefined;
    if (child && mesh.userData.beadSrc !== src) {
      child.removeFromParent();
      child.geometry.dispose();
      child = undefined;
      mesh.userData.beadMesh = undefined;
    }
    if (!child && src) {
      const bg = new THREE.BufferGeometry();
      const n = src.pos.length / 3;
      // Every attribute the weld shader reads, as on the form's own geometry.
      for (const [name, attr] of Object.entries(g.attributes)) {
        const a = attr as THREE.BufferAttribute;
        bg.setAttribute(name, new THREE.BufferAttribute(new Float32Array(n * a.itemSize), a.itemSize));
      }
      bg.setAttribute('position', new THREE.BufferAttribute(src.pos, 3));
      bg.setAttribute('normal', new THREE.BufferAttribute(src.nrm, 3));
      bg.setAttribute('tangent', new THREE.BufferAttribute(src.tan, 4));
      bg.setAttribute('tig', new THREE.BufferAttribute(src.tig, 1));
      bg.setAttribute('tigS', new THREE.BufferAttribute(src.tigS, 1));
      // The bead itself (tigJ.w -2e4: no joint, and the weld shader draws
      // the bead on it, not on the panels), its own normal as the crown.
      const tj = new Float32Array(4 * n), te = new Float32Array(4 * n), tb = new Float32Array(4 * n);
      for (let i = 0; i < n; i++) {
        tj[4 * i + 3] = -2e4;
        te[4 * i + 3] = 1e4;
        tb.set([src.nrm[3 * i], src.nrm[3 * i + 1], src.nrm[3 * i + 2], 0], 4 * i);
      }
      bg.setAttribute('tigJ', new THREE.BufferAttribute(tj, 4));
      bg.setAttribute('tigEnd', new THREE.BufferAttribute(te, 4));
      bg.setAttribute('tigB', new THREE.BufferAttribute(tb, 4));
      bg.setIndex(new THREE.BufferAttribute(src.index, 1));
      bg.computeBoundingSphere();
      child = new THREE.Mesh(bg, mesh.material);
      child.castShadow = mesh.castShadow;
      child.receiveShadow = mesh.receiveShadow;
      child.frustumCulled = false;
      child.userData.weldBead = true;
      mesh.add(child);
      mesh.userData.beadMesh = child;
      mesh.userData.beadSrc = src;
    }
    if (child) {
      child.material = mesh.material;
      child.visible = isTigWrapped(mesh.geometry as THREE.BufferGeometry);
    }
  };
}

/** Solids: the weld's halfway normals (tigBisect) from the normals as they
 *  are now. Call after computing the normals. */
function updateTigBisect(g: THREE.BufferGeometry) {
  const t = g.userData.tigF;
  const b = g.getAttribute('tigB') as THREE.BufferAttribute | undefined;
  if (!t || !b) return;
  // The live solver mesh moves each frame: its own positions are the seams'.
  const seamPos = t.live ? (g.getAttribute('position').array as Float32Array) : t.seamPos;
  const nrm = g.getAttribute('normal') as THREE.BufferAttribute | undefined;
  const pos = g.getAttribute('position').array as Float32Array;
  if (nrm && updateTigSets(g, (out) => tigBisect(t.f, seamPos, t.tris, out), pos, nrm.array as Float32Array, t.live)) return;
  tigBisect(t.f, seamPos, t.tris, b.array as Float32Array);
  b.needsUpdate = true;
}

function niceStep(x: number): number {
  const p = Math.pow(10, Math.floor(Math.log10(x)));
  const m = x / p;
  return (m < 2 ? 1 : m < 5 ? 2 : 5) * p;
}

/** Set by the mounted 3D view: draw it with its long side `longSide` px. */
/** Set by the mounted 3D view: time frames of what's on screen (AI connection: view_stats). */
/** Set by the mounted 3D view (Scenes): how far an item can drop straight
 *  down before it rests on another item or the floor (mm), or null. */
export const sceneOps: { dropGap: ((id: string) => number | null) | null } = { dropGap: null };

/** Shown: neither the item nor a group it is in has its eye off. */
function inView(o: PartObject, s: Scene): boolean {
  for (let q: THREE.Object3D | null = o.outer; q && q !== s.partsGroup; q = q.parent) if (!q.visible) return false;
  return true;
}

/** What a click in the view can land on (s76, Guy): the items shown. A hidden one is
 *  clicked straight through; picked in the tree it is still selected and moved. */
function clickable(s: Scene): THREE.Mesh[] {
  return [...s.partObjs.values()].filter((o) => inView(o, s)).flatMap((o) => o.pieceMeshes ?? o.pick ?? (o.mesh ? [o.mesh] : []));
}

/** Snap down (session 39, Guy): rays straight down from points across the
 *  item's underside (its lowest quarter) onto the other items and the floor;
 *  the shortest is how far it can drop. Not onto what hangs from it. */
function dropGap(s: Scene, id: string): number | null {
  const o = s.partObjs.get(id);
  if (!o) return null;
  s.partsGroup.updateMatrixWorld(true);
  const meshesOf = (p: PartObject) => p.pick ?? (p.mesh ? [p.mesh] : []);
  const inside = (obj: THREE.Object3D) => {
    for (let q: THREE.Object3D | null = obj; q; q = q.parent) if (q === o.outer) return true;
    return false;
  };
  const shown = (obj: THREE.Object3D) => {
    for (let q: THREE.Object3D | null = obj.parent; q && q !== s.partsGroup; q = q.parent) if (q !== obj.parent && !q.visible && !(q instanceof FormLOD)) return false;
    return true;
  };
  const others = [...s.partObjs.values()].filter((p) => p !== o && !inside(p.outer) && p.outer.visible).flatMap(meshesOf).filter(shown);
  // The item's points in the world, lowest first.
  const pts: THREE.Vector3[] = [];
  const v = new THREE.Vector3();
  for (const m of meshesOf(o)) {
    const pos = m.geometry.getAttribute('position');
    const step = Math.max(1, Math.floor(pos.count / 20000));
    for (let i = 0; i < pos.count; i += step) pts.push(v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld).clone());
  }
  if (!pts.length) return null;
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of pts) {
    lo = Math.min(lo, p.z);
    hi = Math.max(hi, p.z);
  }
  const under = pts.filter((p) => p.z <= lo + Math.max(2, (hi - lo) * 0.25));
  const every = Math.max(1, Math.floor(under.length / 300));
  const ray = new THREE.Raycaster();
  const down = new THREE.Vector3(0, 0, -1);
  // The floor, if it's there.
  let best = s.sceneFloor ? lo : Infinity;
  for (let i = 0; i < under.length; i += every) {
    ray.set(under[i], down);
    ray.far = best;
    const hit = ray.intersectObjects(others, false)[0];
    if (hit) best = Math.min(best, hit.distance);
  }
  return Number.isFinite(best) ? best : null;
}

export const viewStats: {
  measure: ((frames: number, orbitDeg: number, shadowEach: boolean) => Promise<Record<string, unknown>>) | null;
  snapshot: (() => Record<string, unknown>) | null;
  where: ((req: WhereRequest) => Record<string, unknown>) | null;
  /** Center and fit: these placed items (null = everything shown). */
  fit: ((ids: string[] | null) => boolean) | null;
  /** Inflate and Forms: frame the piece (Fit, session 47). */
  fitPiece?: (() => void) | null;
  /** Scenes: the scene id the view has framed itself on ('' before). */
  sceneFramed?: (() => string) | null;
  /** The last full-quality still frame (Scenes): when, and seconds per step (view_stats). */
  still?: { at: number; seconds: Record<string, number>; shadows: boolean } | null;
} = { measure: null, snapshot: null, where: null, fit: null };

/** Center and fit (session 47, Guy: "it's easy to get lost"): the camera keeps
 *  its direction and lens and moves along its line of sight until every corner
 *  of what's shown (or picked) is just inside the frame. Hidden items don't count. */
function fitTo(s: Scene, ids: string[] | null): boolean {
  s.scene.updateMatrixWorld(true);
  const want = ids ? new Set(ids) : null;
  const box = new THREE.Box3();
  for (const [id, o] of s.partObjs) {
    if (want && !want.has(id)) continue;
    let shown = true;
    for (let p: THREE.Object3D | null = o.outer; p; p = p.parent) if (!p.visible) shown = false;
    if (!shown) continue;
    // Quick boxes (each mesh's own box, turned): measuring every point of 100+
    // high-detail forms froze the window (session 47).
    if (o.pieceMeshes?.length) for (const m of o.pieceMeshes) box.union(new THREE.Box3().setFromObject(m));
    else box.union(new THREE.Box3().setFromObject(o.outer));
  }
  if (box.isEmpty() || !Number.isFinite(box.min.x) || !Number.isFinite(box.max.z)) return false;
  const cam = s.camera;
  const c = box.getCenter(new THREE.Vector3());
  const back = cam.position.clone().sub(s.controls.target);
  if (back.lengthSq() < 1e-6) back.set(0.35, -0.9, 0.55);
  back.normalize();
  const fwd = back.clone().negate();
  const right = new THREE.Vector3().crossVectors(fwd, cam.up);
  if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
  right.normalize();
  const up = new THREE.Vector3().crossVectors(right, fwd).normalize();
  const tv = Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2);
  const th = tv * cam.aspect;
  let d = 0;
  const p = new THREE.Vector3();
  for (let i = 0; i < 8; i++) {
    p.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(c);
    const towards = p.dot(back); // how far this corner sits towards the camera
    d = Math.max(d, towards + Math.abs(p.dot(right)) / th, towards + Math.abs(p.dot(up)) / tv);
  }
  d = Math.max(d * 1.05, 10);
  s.controls.target.copy(c);
  cam.position.copy(c).addScaledVector(back, d);
  if (cam.far < d * 4) {
    cam.far = d * 4;
    cam.updateProjectionMatrix();
  }
  s.controls.update();
  s.dirty = true;
  return true;
}

/** AI connection item_bounds (session 41, Guy): where things really are in the
 *  room, so an AI never works out group / form / piece placement by hand (in
 *  session 40 it wrote a script to find where the Full Blown strings attach). */
export interface WhereRequest {
  /** Item ids (default: every placed item). */
  items?: string[];
  /** Also each piece of a form (where it is now, moved or not). */
  pieces?: boolean;
  /** Points to turn between an item's own space and the room (mm). */
  toRoom?: { item: string; point: [number, number, number] }[];
  toItem?: { item: string; point: [number, number, number] }[];
  /** Where a ray (room mm, from → toward) first meets this item's surface:
   *  the spot, the surface's direction and the flat sheet's place, in the
   *  item's own space (labels; session 42). */
  surface?: { item: string; from: [number, number, number]; toward: [number, number, number] };
}

function whereIs(s: Scene, req: WhereRequest): Record<string, unknown> {
  const r1 = (v: number) => Math.round(v * 10) / 10;
  const boxOut = (b: THREE.Box3) => (b.isEmpty() ? null : { min: b.min.toArray().map(r1), max: b.max.toArray().map(r1), centre: b.getCenter(new THREE.Vector3()).toArray().map(r1), size: b.getSize(new THREE.Vector3()).toArray().map(r1) });
  s.scene.updateMatrixWorld(true);
  const want = req.items?.length ? new Set(req.items) : null;
  const items: Record<string, unknown>[] = [];
  for (const [id, o] of s.partObjs) {
    if (want && !want.has(id)) continue;
    const row: Record<string, unknown> = { id, visible: o.outer.visible, origin: o.outer.getWorldPosition(new THREE.Vector3()).toArray().map(r1), box: boxOut(new THREE.Box3().setFromObject(o.outer)) };
    // Pieces where they are now (moved ones too): each piece's own mesh.
    // Numbered from 1, as in the tree and the other AI tools.
    if (o.pieceMeshes?.length) {
      // The item's box from its pieces as they are now (the whole-form mesh
      // stays hidden where it was inflated, and turned corners made it loose).
      const boxes = o.pieceMeshes.map((m) => ({ piece: (m.userData.piece as number) + 1, b: new THREE.Box3().setFromObject(m, true) }));
      row.box = boxOut(boxes.reduce((u, x) => u.union(x.b), new THREE.Box3()));
      if (req.pieces) row.pieces = boxes.sort((a, b) => a.piece - b.piece).map((x) => ({ piece: x.piece, box: boxOut(x.b) }));
    } else if (req.pieces && o.mesh && o.triPiece) {
      // Older path (no piece meshes yet): the full-detail mesh, triangle by triangle.
      const g = o.mesh.geometry;
      const pos = g.getAttribute('position');
      const idx = g.getIndex();
      const boxes: THREE.Box3[] = [];
      const v = new THREE.Vector3();
      const tris = idx ? idx.count / 3 : pos.count / 3;
      for (let t = 0; t < tris; t++) {
        const p = o.triPiece[t];
        if (p < 0) continue;
        const b = (boxes[p] ??= new THREE.Box3());
        for (let k = 0; k < 3; k++) b.expandByPoint(v.fromBufferAttribute(pos, idx ? idx.getX(t * 3 + k) : t * 3 + k));
      }
      row.pieces = boxes.map((b, i) => (b ? { piece: i + 1, box: boxOut(b.clone().applyMatrix4(o.mesh!.matrixWorld)) } : null)).filter(Boolean);
    }
    items.push(row);
  }
  const conv = (list: WhereRequest['toRoom'], toRoom: boolean) =>
    list?.map(({ item, point }) => {
      const o = s.partObjs.get(item);
      if (!o) return { item, error: 'No placed item with that id (get_scene lists them).' };
      const p = new THREE.Vector3(...point);
      return { item, from: point, to: (toRoom ? o.outer.localToWorld(p) : o.outer.worldToLocal(p)).toArray().map(r1) };
    });
  let surface: Record<string, unknown> | undefined;
  if (req.surface) {
    const o = s.partObjs.get(req.surface.item);
    if (!o) surface = { error: 'No placed item with that id.' };
    else {
      const from = new THREE.Vector3(...req.surface.from);
      const dir = new THREE.Vector3(...req.surface.toward).sub(from).normalize();
      const h = new THREE.Raycaster(from, dir).intersectObjects(o.pick ?? (o.mesh ? [o.mesh] : []), false)[0];
      if (!h) surface = { error: 'Missed the item: aim at it.' };
      else {
        const inv = o.outer.matrixWorld.clone().invert();
        const at = h.point.clone().applyMatrix4(inv);
        const n = (h.face?.normal ?? dir.clone().negate()).clone().transformDirection(h.object.matrixWorld);
        if (n.dot(dir) > 0) n.negate();
        const nl = n.transformDirection(inv);
        surface = { at: at.toArray(), normal: nl.toArray(), ...(h.uv ? { uv: [h.uv.x, h.uv.y] } : {}), room: h.point.toArray().map(r1) };
      }
    }
  }
  return {
    items,
    ...(surface ? { surface } : {}),
    ...(req.toRoom ? { to_room: conv(req.toRoom, true) } : {}),
    ...(req.toItem ? { to_item: conv(req.toItem, false) } : {}),
    scene_box: s.partsBox && !s.partsBox.isEmpty() ? boxOut(s.partsBox) : null,
  };
}

/** What the 3D view holds now, read only (AI connection: inspect "view"). */
function viewSnapshot(s: Scene): Record<string, unknown> {
  const r = s.renderer;
  const levels: Record<string, number> = {};
  const items: { id: string; position: number[]; level: number | null; visible: boolean }[] = [];
  for (const [id, o] of s.partObjs) {
    const lv = o.lod ? o.lod.getCurrentLevel() : null;
    if (lv !== null) levels[String(lv)] = (levels[String(lv)] ?? 0) + 1;
    const p = o.outer.getWorldPosition(new THREE.Vector3());
    items.push({ id, position: p.toArray().map((v) => Math.round(v * 10) / 10), level: lv, visible: o.outer.visible });
  }
  const box = s.partsBox;
  const r1 = (v: number) => Math.round(v * 10) / 10;
  return {
    camera: { position: s.camera.position.toArray().map(r1), target: s.controls.target.toArray().map(r1), fov: r1(s.camera.fov), near: s.camera.near, far: s.camera.far },
    canvas: { width: r.domElement.width, height: r.domElement.height, pixel_ratio: r.getPixelRatio() },
    last_frame: { triangles: r.info.render.triangles, draw_calls: r.info.render.calls },
    memory: { geometries: r.info.memory.geometries, textures: r.info.memory.textures },
    staging: s.staging,
    floor: s.floor.visible,
    shadow: s.sun.castShadow,
    scene_box_mm: box && !box.isEmpty() ? { min: box.min.toArray().map(r1), max: box.max.toArray().map(r1) } : null,
    placed: items.length ? { count: items.length, detail_levels: levels, items } : null,
  };
}

async function measureView(s: Scene, frames: number, orbitDeg: number, shadowEach: boolean): Promise<Record<string, unknown>> {
  const { renderer, scene, camera, controls } = s;
  const gl = renderer.getContext();
  const px = new Uint8Array(4);
  const p0 = camera.position.clone();
  const t0 = controls.target.clone();
  const was = { paused: s.paused, hold: s.hold, pr: renderer.getPixelRatio() };
  const el = renderer.domElement;
  // Timed as when you're moving the view (the quick preview, not the held full-quality frame).
  s.paused = true;
  s.hold = false;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(el.clientWidth, el.clientHeight, false);
  const times: number[] = [];
  let tris = 0;
  let calls = 0;
  try {
    // One untimed frame first (shaders, detail levels settle).
    renderer.render(scene, camera);
    for (let i = 0; i < frames; i++) {
      const a = (orbitDeg * Math.PI) / 180 * (i / frames);
      const dx = p0.x - t0.x;
      const dy = p0.y - t0.y;
      camera.position.set(t0.x + dx * Math.cos(a) - dy * Math.sin(a), t0.y + dx * Math.sin(a) + dy * Math.cos(a), p0.z);
      camera.lookAt(t0);
      if (shadowEach) renderer.shadowMap.needsUpdate = true;
      const t = performance.now();
      // Counted over the whole frame (the floor shadow's own passes inside it reset
      // the count: it read ~2,000 triangles for the Ship Atrium's millions).
      const auto = renderer.info.autoReset;
      renderer.info.autoReset = false;
      renderer.info.reset();
      renderer.render(scene, camera);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      times.push(performance.now() - t);
      tris = renderer.info.render.triangles;
      calls = renderer.info.render.calls;
      renderer.info.autoReset = auto;
      // Let the window breathe between frames.
      if (i % 10 === 9) await new Promise((r) => setTimeout(r, 0));
    }
  } finally {
    camera.position.copy(p0);
    camera.lookAt(t0);
    renderer.setPixelRatio(was.pr);
    renderer.setSize(el.clientWidth, el.clientHeight, false);
    s.paused = was.paused;
    s.dirty = true;
  }
  times.sort((a, b) => a - b);
  const levels: Record<string, number> = {};
  let items = 0;
  s.partsGroup.traverse((o) => {
    if (o instanceof FormLOD) {
      items++;
      const k = String(o.getCurrentLevel());
      levels[k] = (levels[k] ?? 0) + 1;
    }
  });
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const r1 = (v: number) => Math.round(v * 10) / 10;
  return {
    frames,
    median_ms: r1(times[Math.floor(times.length / 2)]),
    worst_ms: r1(times[times.length - 1]),
    fps_at_median: r1(1000 / Math.max(times[Math.floor(times.length / 2)], 0.1)),
    triangles_per_frame: tris,
    draw_calls: calls,
    shadow: shadowEach ? 'redrawn each frame' : 'cached (redrawn only when something changes)',
    canvas: `${el.width}×${el.height} (pixel ratio ${r1(renderer.getPixelRatio())})`,
    gpu: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : 'unknown',
    memory: { geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures },
    ...(items ? { placed_forms: items, detail_levels: levels, levels_note: '0 = full detail, 1 ≈ 25k, 2 ≈ 6k, 3 ≈ 1.5k triangles' } : {}),
    // The full-quality still frame (Scenes, after a moment untouched): how long its steps took last time.
    ...(viewStats.still ? { last_still_frame: { seconds_ago: Math.round((Date.now() - viewStats.still.at) / 1000), step_seconds: viewStats.still.seconds, with_shadows: viewStats.still.shadows } } : {}),
  };
}

export const quickShot: { grab: ((longSide: number) => HTMLCanvasElement | null) | null } = { grab: null };

/** Geometry position: spin the piece in its own plane, tilt it up (0° on
 *  its back … 90° upright facing the camera at −y), then set its lowest
 *  point on the floor (z = 0) — always, so Wall and Standing sit in the same
 *  place; `floor` only shows the ground and the shadows. The camera follows
 *  the piece's middle wherever it moves (re-runs, inflating, tilt), so it
 *  stays where you had it on screen. Works from the shown frame; `outline`
 *  stands in before one. */
function placePiece(s: Scene, pos: { tilt: number; spin: number; floor: boolean; softness: number }, outline: THREE.Box3 | null) {
  // Shadow softness: as from a light 2° (crisp) … 45° (a big softbox) across.
  s.keyRadius = 2 + 43 * Math.min(1, Math.max(0, pos.softness));
  const deg = Math.PI / 180;
  s.piece.rotation.set(pos.tilt * deg, 0, pos.spin * deg);
  s.piece.position.set(0, 0, 0);
  s.piece.updateMatrixWorld();
  const e = s.piece.matrixWorld.elements;
  const arr = s.geometry.getAttribute('position')?.array as Float32Array | undefined;
  const lo = new THREE.Vector3(Infinity, Infinity, Infinity);
  const hi = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
  const n = arr && arr.length >= 9 && arr.some((v) => v !== 0) ? arr.length / 3 : 0;
  const world = (x: number, y: number, z: number, out: THREE.Vector3) => out.set(e[0] * x + e[4] * y + e[8] * z, e[1] * x + e[5] * y + e[9] * z, e[2] * x + e[6] * y + e[10] * z);
  const w = new THREE.Vector3();
  if (n) {
    for (let i = 0; i < n; i++) {
      world(arr![3 * i], arr![3 * i + 1], arr![3 * i + 2], w);
      lo.min(w);
      hi.max(w);
    }
  } else if (outline) {
    for (const [x, y] of [[outline.min.x, outline.min.y], [outline.max.x, outline.min.y], [outline.min.x, outline.max.y], [outline.max.x, outline.max.y]]) {
      world(x, y, 0, w);
      lo.min(w);
      hi.max(w);
    }
  } else return;
  const r = s.size;
  const lift = -lo.z;
  s.piece.position.z = lift;
  s.piece.updateMatrixWorld();
  const before = s.centre.clone();
  s.centre.set((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, (lo.z + hi.z) / 2 + lift);
  if (s.placed) {
    const d = s.centre.clone().sub(before);
    s.controls.target.add(d);
    s.camera.position.add(d);
  }
  s.placed = true;
  s.grid.position.set(s.centre.x, s.centre.y, 0);
  s.grid.visible = !s.staging;
  s.shadow.visible = s.staging && pos.floor && n > 0;
  s.catcher.visible = s.sun.castShadow = s.shadow.visible;
  placeSun(s, hi.z - lo.z);
  s.floor.visible = s.shadow.visible && !s.floorHidden;
  s.floor.scale.setScalar(Math.max(hi.x - lo.x, hi.y - lo.y, r) * 1.6);
  // Just under the grid, so its lines still show on it.
  s.floor.position.set(s.centre.x, s.centre.y, -floorGap(s));
  placeSky(s);
  if (!s.shadow.visible) return;
  // Dark where it touches (points within a few mm of the floor), soft under
  // its whole footprint.
  const near = Math.max(2, 0.03 * r);
  const clo = new THREE.Vector2(Infinity, Infinity);
  const chi = new THREE.Vector2(-Infinity, -Infinity);
  for (let i = 0; i < n; i++) {
    world(arr![3 * i], arr![3 * i + 1], arr![3 * i + 2], w);
    if (w.z - lo.z > near) continue;
    clo.set(Math.min(clo.x, w.x), Math.min(clo.y, w.y));
    chi.set(Math.max(chi.x, w.x), Math.max(chi.y, w.y));
  }
  const min = 0.06 * r;
  s.shadow.scale.set(Math.max(chi.x - clo.x, min) * 1.4, Math.max(chi.y - clo.y, min) * 1.4, 1);
  s.shadow.position.set((clo.x + chi.x) / 2, (clo.y + chi.y) / 2, 0.3);
}

/** The shadow light: from the studio's main light towards the piece, its
 *  shadow box just round the piece (sharp), reaching the floor however low
 *  the light is; the catcher under it all. */
function placeSun(s: Scene, tall = s.size) {
  const r = s.size;
  const dir = s.keyDir.clone();
  // Never from below the floor; a grazing light still lands its shadow.
  if (dir.z < 0.12) dir.setZ(0.12).normalize();
  const c = s.centre;
  s.sun.target.position.copy(c);
  s.sun.position.copy(c).addScaledVector(dir, 3 * r);
  const cam = s.sun.shadow.camera;
  // Wide: at the box edge the soft shadow leaves a faint line on the floor.
  const half = 3 * Math.max(r, tall);
  cam.left = -half;
  cam.right = half;
  cam.top = half;
  cam.bottom = -half;
  cam.near = 0.5 * r;
  cam.far = 3 * r + (c.z + r) / dir.z + r;
  cam.updateProjectionMatrix();
  // An HDRI's own light sets the size (Shadow softness at 0.5 = as photographed,
  // 0 … 1 = about a third … three times) and the darkness (hard sun dark,
  // overcast faint).
  const hk = s.hdriKey;
  const soft = (s.keyRadius - 2) / 43;
  const radius = hk ? Math.min(45, Math.max(1.5, hk.radius * Math.pow(2, (soft - 0.5) * 3))) : s.keyRadius;
  for (const c of s.catcher.children) {
    const m = (c as THREE.Mesh).material as THREE.Material;
    if (m && (m as THREE.ShadowMaterial).isShadowMaterial) m.opacity = hk ? SHADOW_OPACITY * Math.min(1, 0.45 + 0.75 * hk.share) : SHADOW_OPACITY;
  }
  // Penumbra per unit of shadow depth, in shadow-map widths: a light this
  // big blurs a shadow by distance × tan(its radius).
  s.softUniform.value = (Math.tan(radius * (Math.PI / 180)) * (cam.far - cam.near)) / (2 * half);
  s.sun.target.updateMatrixWorld();
  s.sun.updateMatrixWorld();
  // Long enough for the longest shadow (a low light throws it far).
  const reach = Math.min(12 * r, (c.z + tall) / dir.z + 2 * r);
  s.catcher.scale.set(2 * reach, 2 * reach, 1);
  s.catcher.position.set(c.x, c.y, 0.2);
}

/** The catcher's shadow lookup: a soft area-light shadow (PCSS) instead of
 *  the hard one — sharp where the piece touches the floor, wider and paler
 *  the further it falls from what casts it, as under a studio softbox
 *  (Guy: it looked like daylight). Finds the average blocker depth, then
 *  filters over the penumbra that depth gives. */
function areaShadowChunk(): string {
  const chunk = THREE.ShaderChunk.shadowmap_pars_fragment;
  // The plain (basic) getShadow, found by its depth lookup — the built
  // three.js has no comments to search for. Replaced whole.
  const mark = chunk.indexOf('float depth = texture2D( shadowMap, shadowCoord.xy ).r;');
  const start = chunk.lastIndexOf('float getShadow(', mark);
  const ret = chunk.indexOf('return mix( 1.0, shadow, shadowIntensity );', mark);
  const end = ret < 0 ? -1 : chunk.indexOf('}', ret) + 1;
  if (mark < 0 || start < 0 || end <= 0) {
    console.warn('Simflate: soft shadow not applied (three.js shadow code changed)');
    return chunk;
  }
  const area = `

		uniform float uSoft;
		uniform int uTaps;
		uniform float uWhite;

		float bsHash( vec2 p ) {
			vec3 q = fract( vec3( p.xyx ) * 0.1031 );
			q += dot( q, q.yzx + 33.33 );
			return fract( ( q.x + q.y ) * q.z );
		}

		float bsNoise( vec2 p ) {
			return fract( 52.9829189 * fract( dot( p, vec2( 0.06711056, 0.00583715 ) ) ) );
		}

		vec2 bsDisk( int i, int n, float phi ) {
			float r = sqrt( ( float( i ) + 0.5 ) / float( n ) );
			float t = float( i ) * 2.399963229728653 + phi;
			return vec2( cos( t ), sin( t ) ) * r;
		}

		float getShadow( sampler2D shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord ) {
			float shadow = 1.0;
			shadowCoord.xyz /= shadowCoord.w;
			shadowCoord.z += shadowBias;
			bool inFrustum = shadowCoord.x >= 0.0 && shadowCoord.x <= 1.0 && shadowCoord.y >= 0.0 && shadowCoord.y <= 1.0;
			if ( inFrustum && shadowCoord.z <= 1.0 ) {
				// Live view: an even pattern. Render (drawn 3x and shrunk): random, which
				// the shrinking averages out instead of leaving a fine diagonal hatch.
				float phi = mix( bsNoise( gl_FragCoord.xy ), bsHash( gl_FragCoord.xy ), uWhite ) * 6.2831853;
				float zR = shadowCoord.z;
				float search = min( zR * uSoft, 0.12 );
				float sum = 0.0;
				float n = 0.0;
				int nb = uTaps;
				for ( int i = 0; i < 64; i ++ ) {
					if ( i >= nb ) break;
					float d = texture2D( shadowMap, shadowCoord.xy + bsDisk( i, nb, phi ) * search ).r;
					if ( d < zR ) { sum += d; n += 1.0; }
				}
				if ( n > 0.0 ) {
					float rad = max( ( zR - sum / n ) * uSoft, 1.5 / shadowMapSize.x );
					float lit = 0.0;
					for ( int i = 0; i < 64; i ++ ) {
						if ( i >= uTaps ) break;
						lit += step( zR, texture2D( shadowMap, shadowCoord.xy + bsDisk( i, uTaps, phi ) * rad ).r );
					}
					shadow = lit / float( uTaps );
				}
			}
			return mix( 1.0, shadow, shadowIntensity );
		}

	`;
  return chunk.slice(0, start) + area + chunk.slice(end);
}

/** Ground colour before a background is known. */
const FLOOR_DARK = 0x12151a;

/** Outside Render the piece lies flat (the geometry position is Render's). */
const FLAT_VIEW = { tilt: 0, spin: 0, floor: false, softness: 0.5 };

/** Camera in front of the placed piece: looking down on a flat one,
 *  straight at an upright one, in between for a tilt. */
function frameCamera(s: Scene, tilt: number, fit: THREE.Vector3[] | null = null) {
  const c = s.centre;
  const r = s.size;
  const u = tilt / 90;
  s.controls.target.copy(c);
  // Framed as with the old 35° view whatever the lens (s77: Scenes' standard is now 50 mm).
  const k = Math.tan((35 * Math.PI) / 360) / Math.tan((s.camera.fov * Math.PI) / 360);
  s.camera.position.set(c.x + k * r * (0.55 - 0.25 * u), c.y - k * r * (1.35 + 0.75 * u), c.z + k * r * (0.95 - 0.8 * u));
  if (!fit?.length) return;
  // Inflate's Fit (Guy, s55): the same angle, centred on what is drawn and
  // only as far back as it takes for it to fill the view with a small margin,
  // whatever its shape. The points are in the drawing's own mm: place them as
  // the piece is (tilt, spin, lift).
  s.piece.updateMatrixWorld();
  const pts = fit.map((p) => p.clone().applyMatrix4(s.piece.matrixWorld));
  const dir = s.camera.position.clone().sub(c).normalize();
  const target = c.clone();
  const v = new THREE.Vector3();
  const place = (d: number) => {
    s.camera.position.copy(target).addScaledVector(dir, d);
    s.camera.lookAt(target);
    s.camera.updateMatrixWorld(true);
  };
  const spread = () => {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, behind = false;
    for (const p of pts) {
      v.copy(p).project(s.camera);
      if (v.z >= 1) behind = true;
      x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y);
    }
    return { x0, x1, y0, y1, behind };
  };
  const fits = (d: number) => {
    place(d);
    const b = spread();
    return !b.behind && b.x0 >= -0.88 && b.x1 <= 0.88 && b.y0 >= -0.8 && b.y1 <= 0.8;
  };
  let d = r * 6;
  for (let round = 0; round < 3; round++) {
    let lo = r * 0.05;
    let hi = r * 6;
    if (!fits(hi)) break;
    for (let i = 0; i < 30; i++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) hi = mid;
      else lo = mid;
    }
    d = hi;
    place(d);
    // Centre it: slide the view across by the middle of what's on screen.
    const b = spread();
    const mx = (b.x0 + b.x1) / 2;
    const my = (b.y0 + b.y1) / 2;
    if (Math.abs(mx) < 0.01 && Math.abs(my) < 0.01) break;
    const halfH = d * Math.tan((s.camera.fov * Math.PI) / 360);
    const right = new THREE.Vector3().setFromMatrixColumn(s.camera.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(s.camera.matrixWorld, 1);
    target.addScaledVector(right, mx * halfH * s.camera.aspect).addScaledVector(up, my * halfH);
  }
  place(d);
  s.controls.target.copy(target);
}

/** The floor disc's colour on a background: the same, lifted a little (as
 *  seen, not in light units — that made it mid-grey) when it's dark so a
 *  black shadow still shows on it. */
function floorColour(css: string): THREE.Color {
  const seen = new THREE.Color(css).convertLinearToSRGB();
  const lum = 0.2126 * seen.r + 0.7152 * seen.g + 0.0722 * seen.b;
  if (lum < 0.25) seen.lerp(new THREE.Color(1, 1, 1), 0.06);
  return seen.convertSRGBToLinear();
}

/** Alpha for the floor disc: solid over most of it, fading out at the rim. */
function floorTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  grad.addColorStop(0, 'rgb(255,255,255)');
  grad.addColorStop(0.45, 'rgb(255,255,255)');
  grad.addColorStop(1, 'rgb(0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(c);
}

/** Alpha for the contact shadow: dark in the middle, fading softly out. */
function shadowTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgb(255,255,255)');
  grad.addColorStop(0.35, 'rgb(150,150,150)');
  grad.addColorStop(1, 'rgb(0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

/** The first solid background colour behind an element. */
export function backgroundOf(el: Element | null): string {
  for (let e = el; e; e = e.parentElement) {
    const c = getComputedStyle(e).backgroundColor;
    if (c && c !== 'transparent' && !/rgba\(.*,\s*0\)$/.test(c)) return c;
  }
  return '#060708';
}

/** Grab the current view as a PNG data URL. */
export function snapshot(): string | null {
  const c = document.querySelector('.viewport3d canvas') as HTMLCanvasElement | null;
  return c ? c.toDataURL('image/png') : null;
}

// ── Render mode scene parts ─────────────────────────────────────────────

/** A form's longer flat side (mm): its UVs run 0–1 across it. */
/** mm one UV unit stands for on a form: a solid's layout, else its outline. */
function formSpan(form: Snapshot): number {
  return form.mesh.uvSpan ?? spanOf(form.outline);
}

function spanOf(outline: Vec2[][]): number {
  const pts = outline.flat();
  if (!pts.length) return 300;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of pts) {
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
  }
  return Math.max(x1 - x0, y1 - y0, 1);
}

/** The same form placed with both weld methods (s70): one geometry each, as
 *  the method lives in the geometry's weld attributes (last one won before). */
const methodTwins = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();
function geometryFor(geom: THREE.BufferGeometry, wrapped: boolean): THREE.BufferGeometry {
  const own = geom.userData.tigWrappedOwn as boolean | undefined;
  if (own === undefined || own === wrapped || !geom.userData.tigSets) return geom;
  let t = methodTwins.get(geom);
  if (!t) {
    t = new THREE.BufferGeometry();
    for (const [name, a] of Object.entries(geom.attributes)) t.setAttribute(name, TIG_ATTRS.includes(name) ? (a as THREE.BufferAttribute).clone() : a);
    t.setIndex(geom.index);
    for (const g of geom.groups) t.addGroup(g.start, g.count, g.materialIndex);
    if (!geom.boundingBox) geom.computeBoundingBox();
    t.boundingBox = geom.boundingBox!.clone();
    if (geom.boundingSphere) t.boundingSphere = geom.boundingSphere.clone();
    t.userData = { ...geom.userData };
    registerTigTwin(t, wrapped);
    methodTwins.set(geom, t);
  }
  return t;
}

/** Materials shared by every placed copy of a form (or model) in one finish. */
const sharedMats = new Map<string, { mats: ReturnType<typeof createMaterials>; material: THREE.Material; geom: THREE.BufferGeometry | null }>();

/** Each form's shape, built once: its smooth mesh when it has one, else the saved points. */
const partGeoms = new WeakMap<object, THREE.BufferGeometry>();
/** A placed form's material for a look (library material, Simflate finish
 *  with the item's own weld line, or bare stainless), with its weld and
 *  height uniforms set. */
function lookMaterial(look: PieceLook, mats: ReturnType<typeof createMaterials>, form: Snapshot, geom: THREE.BufferGeometry): THREE.Material {
  const f = look.finish;
  const material = look.material ? buildLibMaterial(look.material, undefined, mats.tig, formSpan(form)) : f ? applyLook(mats, f.look, { pvd: f.pvdColor, beetleFace: f.beetleFace, beetleEdge: f.beetleEdge }, f.welds ?? true, f.finishOpts, formSpan(form)).material : mats.metal;
  // Weld method (s68): the item's finish, else the form's own as saved.
  const wrapped = weldWrapped(f?.finishOpts?.weldMethod ?? form.finishOpts?.weldMethod);
  mats.tig.tigMethod.value = wrapped ? 3 : 0;
  setTigWrappedFor(geom, wrapped);
  mats.tig.tigFillet.value = form.render?.fillet ? 0 : (form.settings.weldFilletMm ?? 1.5);
  mats.tig.tigThick.value = form.render?.thick ? (form.settings.thicknessMm ?? 1) : 0;
  const bb0 = geom.boundingBox!;
  mats.overlay.uniforms.zRange.value.set(bb0.min.z, bb0.max.z);
  // The web preview rebuilds from this recipe: give it the method in use.
  const tagged = f ? { ...f, finishOpts: { ...f.finishOpts, weldMethod: wrapped ? 'wrapped' as const : 'shading' as const } } : null;
  tagLook(material, mats, tagged, look.material ?? null, look.material ? (look.material.welds ?? true) : (f?.welds ?? true), formSpan(form));
  return material;
}

/** Web 3D preview: the recipe a scene material was made from (share/materials.ts makes it again). */
function tagLook(material: THREE.Material, mats: ReturnType<typeof createMaterials>, finish: PieceLook['finish'] | null, lib: PieceLook['material'] | null, welds: boolean, span: number) {
  const z = mats.overlay.uniforms.zRange.value as THREE.Vector2;
  material.userData.share = { t: 'look', finish: finish ?? null, material: lib ?? null, welds, span, fillet: mats.tig.tigFillet.value, thick: mats.tig.tigThick.value, zRange: [z.x, z.y] };
}

/** Which piece each triangle belongs to: its middle, back on the flat
 *  drawing through its UVs (0–1 across the outline's longer side), inside
 *  which piece's outline (the nearest one for the few on a cut edge). */
const triPieces = new WeakMap<THREE.BufferGeometry, Int16Array>();
function trianglePieces(form: Snapshot, geom: THREE.BufferGeometry): Int16Array {
  const had = triPieces.get(geom);
  if (had) return had;
  const pa = geom.getAttribute('position').array as Float32Array;
  const same = form.render && pa === form.render.positions ? form.render.origin : undefined;
  const uv = geom.getAttribute('uv');
  const out = trianglePiecesOf(form, geom.getIndex()!.array, pa, uv ? (uv.array as Float32Array) : null, same);
  triPieces.set(geom, out);
  return out;
}

/** One geometry per piece, holding only that piece's vertices (session 41:
 *  sharing the form's whole vertex data gave every piece the form's bounding
 *  box, so a piece turned about the form's middle, not its own, and the Web
 *  3D preview packed the whole form once per piece). */
const pieceGeoms = new WeakMap<THREE.BufferGeometry, (THREE.BufferGeometry | null)[]>();
function pieceGeometries(geom: THREE.BufferGeometry, tri: Int16Array, n: number): (THREE.BufferGeometry | null)[] {
  const had = pieceGeoms.get(geom);
  if (had) return had;
  const idx = geom.getIndex()!;
  const lists: number[][] = Array.from({ length: n }, () => []);
  for (let t = 0; t < tri.length; t++) {
    const p = tri[t];
    if (p < 0 || p >= n) continue;
    lists[p].push(idx.getX(t * 3), idx.getX(t * 3 + 1), idx.getX(t * 3 + 2));
  }
  const out = lists.map((l) => {
    if (!l.length) return null;
    // Renumber the piece's vertices 0..k and copy just those.
    const remap = new Map<number, number>();
    const used: number[] = [];
    const index = new Uint32Array(l.length);
    l.forEach((v, i) => {
      let k = remap.get(v);
      if (k === undefined) {
        k = used.push(v) - 1;
        remap.set(v, k);
      }
      index[i] = k;
    });
    const g = new THREE.BufferGeometry();
    for (const [name, attr] of Object.entries(geom.attributes)) {
      const a = attr as THREE.BufferAttribute;
      const size = a.itemSize;
      const Arr = (a.array as unknown as { constructor: new (n: number) => THREE.TypedArray }).constructor;
      const arr = new Arr(used.length * size);
      used.forEach((v, k) => {
        for (let c = 0; c < size; c++) arr[k * size + c] = a.array[v * size + c];
      });
      g.setAttribute(name, new THREE.BufferAttribute(arr, size, a.normalized));
    }
    g.setIndex(new THREE.BufferAttribute(index, 1));
    registerTigPiece(g, geom, used, geom.getAttribute('position').count);
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  });
  pieceGeoms.set(geom, out);
  return out;
}

function partGeometry(form: Snapshot): THREE.BufferGeometry {
  const key: object = form.render ?? form.positions;
  const had = partGeoms.get(key);
  if (had) return had;
  const g = new THREE.BufferGeometry();
  if (form.render) {
    const r = form.render;
    const n = r.positions.length / 3;
    g.setAttribute('position', new THREE.BufferAttribute(r.positions, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(r.uv, 2));
    g.setAttribute('crease', new THREE.BufferAttribute(new Float32Array(n), 1));
    g.setAttribute('contact', new THREE.BufferAttribute(new Float32Array(n), 1));
    g.setAttribute('risk', new THREE.BufferAttribute(new Float32Array(n), 1));
    setTig(g, r.uv, form.outline, form.mesh.seams ? { pos: r.positions, seamPos: form.positions, seams: form.mesh.seams, tris: form.mesh.indices, index: r.indices } : undefined);
    g.setIndex(new THREE.BufferAttribute(r.indices, 1));
    g.computeVertexNormals();
    if (r.fillet) shareSeamNormals(g, r.origin, !!form.mesh.seams);
    updateTigBisect(g);
  } else {
    const n = form.mesh.vertexCount;
    g.setAttribute('position', new THREE.BufferAttribute(form.positions, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(form.mesh.uv, 2));
    g.setAttribute('crease', new THREE.BufferAttribute(form.crease && form.crease.length === n ? form.crease : new Float32Array(n), 1));
    g.setAttribute('contact', new THREE.BufferAttribute(new Float32Array(n), 1));
    g.setAttribute('risk', new THREE.BufferAttribute(new Float32Array(n), 1));
    setTig(g, form.mesh.uv, form.outline, form.mesh.seams ? { pos: form.positions, seamPos: form.positions, seams: form.mesh.seams, tris: form.mesh.indices, index: form.mesh.indices } : undefined);
    g.setIndex(new THREE.BufferAttribute(form.mesh.indices, 1));
    g.computeVertexNormals();
    softenInnerWelds(g, form.mesh);
    updateTigBisect(g);
  }
  g.computeTangents();
  g.computeBoundingBox();
  partGeoms.set(key, g);
  return g;
}

/** Floor, shadow and studio light round the whole scene. */
function placeScene(s: Scene) {
  const b = s.partsBox;
  if (!b || b.isEmpty()) {
    if (s.partObjs.size === 0 && s.pieceKey === '') {
      s.catcher.visible = s.sun.castShadow = false;
      s.floor.visible = false;
    }
    return;
  }
  const size = b.getSize(new THREE.Vector3());
  s.size = Math.max(size.x, size.y, size.z, 1);
  b.getCenter(s.centre);
  s.placed = true;
  s.shadow.visible = false;
  s.catcher.visible = s.sun.castShadow = s.staging && s.sceneFloor;
  placeSun(s, size.z);
  s.floor.visible = s.staging && s.sceneFloor && !s.floorHidden;
  s.floor.scale.setScalar(Math.max(size.x, size.y, s.size) * 1.6);
  s.floor.position.set(s.centre.x, s.centre.y, -floorGap(s));
  placeSky(s);
  s.grid.position.set(s.centre.x, s.centre.y, 0);
  s.grid.visible = !s.staging;
}

/** An item's place relative to its parent, as the scene keeps it. */
function placeOf(o: THREE.Object3D): PartPlace {
  const r = THREE.MathUtils.radToDeg;
  const e = new THREE.Euler().setFromQuaternion(o.quaternion, 'XYZ');
  const round = (v: number, k = 100) => Math.round(v * k) / k;
  return { x: round(o.position.x), y: round(o.position.y), z: round(o.position.z), rx: round(r(e.x)), ry: round(r(e.y)), rz: round(r(e.z)), scale: round(o.scale.x, 10000) };
}
