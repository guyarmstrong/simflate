// The Studio tab's two lists (session 36, Guy): Environments and Cameras,
// kept in the project and shared by every scene (scenes are like KeyShot's
// model sets). The view and Render use one scene + one environment + one
// camera. Both lists start empty: until something is saved the lighting is
// just the settings on screen. An environment holds the lighting, the
// background, the floor and its shadow; a camera holds a view.

import { create } from 'zustand';
import { useApp } from './store';
import { useRender, DEFAULTS as RENDER_DEFAULTS, type RenderSettings } from '../viewer/renderStore';
import { viewBridge, type ViewCamera } from '../viewer/viewBridge';

export type StageSettings = Pick<RenderSettings, 'studio' | 'angle' | 'height' | 'exposure' | 'backdrop' | 'colour' | 'softness'> & { reflect?: boolean; reflectAmount?: number; warmth?: number; bgBlur?: number; bgRoom?: number; endless?: boolean; endlessHorizon?: number; endlessBlend?: number; endlessGround?: boolean; endlessPicture?: number; endlessDome?: string; endlessBefore?: RenderSettings['endlessBefore'] };
const STAGE_KEYS: (keyof StageSettings)[] = ['studio', 'angle', 'height', 'exposure', 'backdrop', 'colour', 'softness', 'reflect', 'reflectAmount', 'warmth', 'bgBlur', 'bgRoom', 'endless', 'endlessHorizon', 'endlessBlend', 'endlessGround', 'endlessPicture', 'endlessDome', 'endlessBefore'];

export interface SimEnvironment {
  id: string;
  name: string;
  stage: StageSettings;
  /** Floor and its shadows shown (off: as if hung on a wall). */
  floor: boolean;
  /** Shadow softness 0 (crisp) … 1 (very soft). */
  shadow: number;
  /** Shadow colour (#rrggbb; black when left out). */
  shadowColour?: string;
}

/** Depth of field (session 42, Guy; KeyShot's camera DOF, simplified): how
 *  wide the lens is open (f-stop: low = shallow, very blurred), and where it's
 *  sharp: a distance from the camera in mm, or null = the point the view turns
 *  about (it follows the view). */
export interface CameraDof {
  fstop: number;
  focus: number | null;
}
export const DOF_START: CameraDof = { fstop: 2.8, focus: null };

export interface SavedCamera extends ViewCamera {
  id: string;
  name: string;
  /** Its depth of field (missing = everything sharp). */
  dof?: CameraDof;
  /** Locked: the view can't be moved while looking through it (KeyShot's lock). */
  locked?: boolean;
}


/** The lists as saved in a project file (and a .simscene). */
export interface StudioFile {
  environments: SimEnvironment[];
  cameras: SavedCamera[];
  envId: string | null;
  cameraId: string | null;
  floor: boolean;
  /** The lighting on screen when saved, changes and all (s77): opening puts it back,
   *  so a scene keeps its Endless group whatever the window showed before. */
  screen?: Omit<ScreenEnv, 'envId'>;
  /** Shadows, ambient occlusion, pieces reflecting each other, and the free view's lens
   *  and depth of field (s77, Guy): the file's own, not the last file's. */
  view?: { shadows: boolean; shadowAmount: number; aoAmount: number; pieceReflect: boolean; fov: number; dof: CameraDof | null };
}

interface StudioState {
  environments: SimEnvironment[];
  cameras: SavedCamera[];
  /** The environment the settings on screen belong to (null: none saved / picked). */
  envId: string | null;
  /** The camera the view is looking through (null once the view is moved). */
  cameraId: string | null;
  /** Floor and shadows on screen now. */
  floor: boolean;
  /** The shadow's colour on screen now. */
  shadowColour: string;
  /** The view's lens now: vertical field of view, degrees. */
  fov: number;
  /** Depth of field now (null = off); saved with the camera. */
  dof: CameraDof | null;
  /** Waiting for a click in the view: where the lens should be sharp. */
  focusPick: boolean;
  /** The picked camera's view was moved since it was picked or saved (KeyShot's "unsaved"). */
  camChanged: boolean;
  /** Where the free view was, to go back to it from a saved camera. */
  freeView: ViewCamera | null;
  /** s76 (Guy): the picked environment was changed on screen since it was picked or saved
   *  (a dot on its row; Save keeps the change, Revert or picking another drops it). */
  envChanged: boolean;
}

/** What the Environment tab shows now, saved or not: to put back after a batch of renders. */
export interface ScreenEnv {
  envId: string | null;
  envChanged: boolean;
  stage: StageSettings;
  floor: boolean;
  shadow: number;
  shadowColour: string;
}

export const SHADOW_BLACK = '#000000';
/** The Scenes free camera's standard lens: 50 mm, the normal lens (s77, Guy; was about 38 mm). */
export const STANDARD_FOV = (360 / Math.PI) * Math.atan(12 / 50);
export const useStudio = create<StudioState>(() => ({ environments: [], cameras: [], envId: null, cameraId: null, floor: true, shadowColour: SHADOW_BLACK, fov: STANDARD_FOV, dof: null, focusPick: false, camChanged: false, freeView: null, envChanged: false }));

/** Lens in mm (full-frame, as photographers and KeyShot give it) ↔ vertical field of view. */
export const lensOfFov = (fov: number) => 12 / Math.tan((fov * Math.PI) / 360);
export const fovOfLens = (mm: number) => (360 / Math.PI) * Math.atan(12 / mm);

/** Where a view stands round the point it looks at (session 49): distance (mm), orbit
 *  (degrees round from the front, 90 = from the right) and height angle (degrees above the horizon). */
export function orbitOf(v: { position: [number, number, number]; target: [number, number, number] }) {
  const dx = v.position[0] - v.target[0];
  const dy = v.position[1] - v.target[1];
  const dz = v.position[2] - v.target[2];
  const distance = Math.hypot(dx, dy, dz);
  const flat = Math.hypot(dx, dy);
  return {
    distance,
    orbit: flat < 1e-6 ? 0 : (Math.atan2(dx, -dy) * 180) / Math.PI,
    incline: (Math.atan2(dz, flat) * 180) / Math.PI,
  };
}

let n = 0;
const newId = (p: string) => `${p}-${Date.now().toString(36)}-${(n++).toString(36)}`;
const nextName = (base: string, taken: string[]) => {
  let k = taken.length + 1;
  while (taken.includes(`${base} ${k}`)) k++;
  return `${base} ${k}`;
};

const liveStage = (): StageSettings => {
  const r = useRender.getState();
  return Object.fromEntries(STAGE_KEYS.map((k) => [k, r[k]])) as StageSettings;
};

// While an environment is being put on screen, its own write-back is off.
let applying = false;
const dirty = () => {
  const p = useApp.getState().project;
  if (!p.dirty) useApp.getState().setProject({ dirty: true });
};

export const studio = {
  /** Keep the lighting on screen as a new environment, and pick it. */
  addEnvironment(name?: string): SimEnvironment {
    const st = useStudio.getState();
    const taken = st.environments.map((e) => e.name);
    let pick = name;
    for (let k = 2; pick && taken.includes(pick); k++) pick = `${name} ${k}`;
    const env: SimEnvironment = { id: newId('env'), name: pick ?? nextName('Environment', taken), stage: liveStage(), floor: st.floor, shadow: useApp.getState().position.softness, shadowColour: st.shadowColour };
    useStudio.setState({ environments: [...st.environments, env], envId: env.id, envChanged: false });
    dirty();
    return env;
  },

  /** Put an environment's lighting, floor and shadow on screen. */
  pickEnvironment(id: string) {
    const env = useStudio.getState().environments.find((e) => e.id === id);
    if (!env) return;
    applying = true;
    // Environments saved before floor reflections (or warmth, blur) existed have none.
    useRender.getState().set({ reflect: false, reflectAmount: env.stage.reflect ? 0.5 : 0, warmth: 0, bgBlur: 0.3, bgRoom: undefined, endless: false, endlessHorizon: undefined, endlessBlend: undefined, endlessGround: undefined, endlessPicture: undefined, endlessDome: undefined, endlessBefore: undefined, ...env.stage });
    useApp.getState().setPosition({ softness: env.shadow });
    useStudio.setState({ envId: id, envChanged: false, floor: env.floor, shadowColour: env.shadowColour ?? SHADOW_BLACK });
    applying = false;
  },

  /** Save: the picked environment takes the settings on screen. */
  updateEnvironment(id: string) {
    const st = useStudio.getState();
    const stage = liveStage();
    const shadow = useApp.getState().position.softness;
    useStudio.setState({ environments: st.environments.map((e) => (e.id === id ? { ...e, stage, floor: st.floor, shadow, shadowColour: st.shadowColour } : e)), envId: id, envChanged: false });
    dirty();
  },

  /** Revert: back to the picked environment as saved. */
  revertEnvironment(id: string) {
    studio.pickEnvironment(id);
  },

  /** The Environment tab as it is now, saved or not. */
  screen(): ScreenEnv {
    const st = useStudio.getState();
    return { envId: st.envId, envChanged: st.envChanged, stage: liveStage(), floor: st.floor, shadow: useApp.getState().position.softness, shadowColour: st.shadowColour };
  },

  /** Put back what `screen()` kept (after rendering other environments), changes and all. */
  restoreScreen(k: ScreenEnv) {
    applying = true;
    useRender.getState().set({ ...k.stage });
    useApp.getState().setPosition({ softness: k.shadow });
    useStudio.setState({ envId: k.envId, envChanged: k.envChanged, floor: k.floor, shadowColour: k.shadowColour });
    applying = false;
  },

  renameEnvironment(id: string, name: string) {
    useStudio.setState((s) => ({ environments: s.environments.map((e) => (e.id === id ? { ...e, name } : e)) }));
    dirty();
  },

  /** Delete one; the lighting on screen stays as it is. */
  removeEnvironment(id: string) {
    useStudio.setState((s) => ({ environments: s.environments.filter((e) => e.id !== id), envId: s.envId === id ? null : s.envId, envChanged: s.envId === id ? false : s.envChanged }));
    dirty();
  },

  /** Floor and shadows on or off (in the picked environment, if one is). */
  setFloor(on: boolean) {
    useStudio.setState({ floor: on });
  },

  /** The shadow's colour (in the picked environment, if one is); black is the default. */
  setShadowColour(css: string) {
    useStudio.setState({ shadowColour: css });
  },

  /** Keep the view as a camera, and look through it. */
  addCamera(): SavedCamera | null {
    const v = viewBridge.get();
    if (!v) return null;
    const st = useStudio.getState();
    const cam: SavedCamera = { id: newId('cam'), name: nextName('Camera', st.cameras.map((c) => c.name)), ...v, ...(st.dof ? { dof: st.dof } : {}) };
    useStudio.setState({ cameras: [...st.cameras, cam], cameraId: cam.id, camChanged: false, freeView: st.cameraId ? st.freeView : v });
    dirty();
    return cam;
  },

  /** Look through a saved camera (session 39, Guy: KeyShot-style). Moving the
   *  view then marks it changed until Save or Revert; the free view is kept
   *  to go back to. */
  pickCamera(id: string) {
    const st = useStudio.getState();
    const cam = st.cameras.find((c) => c.id === id);
    if (!cam) return;
    const freeView = st.cameraId ? st.freeView : (viewBridge.get() ?? st.freeView);
    viewBridge.set({ roll: 0, ...cam });
    useStudio.setState({ cameraId: id, fov: cam.fov, dof: cam.dof ?? null, camChanged: false, freeView });
  },

  /** Back to the free view (no saved camera touched by moving it). */
  pickFree() {
    const st = useStudio.getState();
    if (st.cameraId && st.freeView) viewBridge.set({ roll: 0, ...st.freeView });
    useStudio.setState({ cameraId: null, camChanged: false, fov: st.freeView?.fov ?? st.fov });
    // Nothing to go back to (a project opened through a saved camera): the standard start.
    if (st.cameraId && !st.freeView) viewBridge.home();
  },

  /** The view's lens (mm): a change to the picked camera until it's saved. */
  setLens(mm: number) {
    const v = viewBridge.get();
    const st = useStudio.getState();
    if (!v || st.cameras.find((c) => c.id === st.cameraId)?.locked) return;
    const fov = fovOfLens(Math.min(300, Math.max(10, mm)));
    viewBridge.set({ ...v, fov });
    useStudio.setState({ fov, camChanged: !!st.cameraId });
  },

  /** Depth of field on (null: off) or changed: a change to the picked camera until it's saved. */
  setDof(dof: CameraDof | null) {
    const st = useStudio.getState();
    if (st.cameras.find((c) => c.id === st.cameraId)?.locked) return;
    useStudio.setState({ dof: dof ? { fstop: Math.min(32, Math.max(0.7, dof.fstop)), focus: dof.focus === null ? null : Math.max(1, dof.focus) } : null, camChanged: !!st.cameraId });
  },

  /** Twist: tilt the horizon, degrees. */
  /** Where the camera stands round the point it looks at (session 49, Guy: KeyShot's sliders).
   *  Any left out stay as they are. */
  setOrbit(o: { distance?: number; orbit?: number; incline?: number }) {
    const v = viewBridge.get();
    const st = useStudio.getState();
    if (!v || st.cameras.find((c) => c.id === st.cameraId)?.locked) return;
    const now = orbitOf(v);
    const d = Math.max(1, o.distance ?? now.distance);
    const az = ((o.orbit ?? now.orbit) * Math.PI) / 180;
    const inc = (Math.min(89.5, Math.max(-89.5, o.incline ?? now.incline)) * Math.PI) / 180;
    const t = v.target;
    const pos: [number, number, number] = [t[0] + d * Math.sin(az) * Math.cos(inc), t[1] - d * Math.cos(az) * Math.cos(inc), t[2] + d * Math.sin(inc)];
    viewBridge.set({ ...v, position: pos });
    useStudio.setState({ camChanged: !!st.cameraId });
  },

  /** Lens as a photographer uses it (session 49, Guy): the subject keeps its size in the
   *  picture and the camera steps back (longer lens, flatter) or in (wider, more perspective). */
  setLensKeepFraming(mm: number) {
    const v = viewBridge.get();
    const st = useStudio.getState();
    if (!v || st.cameras.find((c) => c.id === st.cameraId)?.locked) return;
    const fov = fovOfLens(Math.min(300, Math.max(10, mm)));
    const t = v.target;
    const s = Math.tan((v.fov * Math.PI) / 360) / Math.tan((fov * Math.PI) / 360);
    const pos: [number, number, number] = [t[0] + (v.position[0] - t[0]) * s, t[1] + (v.position[1] - t[1]) * s, t[2] + (v.position[2] - t[2]) * s];
    viewBridge.set({ ...v, position: pos, fov });
    useStudio.setState({ fov, camChanged: !!st.cameraId });
  },

  /** A copy of a saved camera, just after it in the list, and look through it. */
  duplicateCamera(id: string) {
    const st = useStudio.getState();
    const i = st.cameras.findIndex((c) => c.id === id);
    if (i < 0) return;
    const src = st.cameras[i];
    const taken = st.cameras.map((c) => c.name);
    let name = `${src.name} copy`;
    for (let k = 2; taken.includes(name); k++) name = `${src.name} copy ${k}`;
    const cam: SavedCamera = { ...src, id: newId('cam'), name, locked: false };
    const list = [...st.cameras];
    list.splice(i + 1, 0, cam);
    useStudio.setState({ cameras: list });
    dirty();
    studio.pickCamera(cam.id);
  },

  setTwist(deg: number) {
    const v = viewBridge.get();
    const st = useStudio.getState();
    if (!v || st.cameras.find((c) => c.id === st.cameraId)?.locked) return;
    viewBridge.set({ ...v, roll: deg });
    useStudio.setState({ camChanged: !!st.cameraId });
  },

  /** Save: the picked camera takes the view as it is now. */
  updateCamera(id: string) {
    const v = viewBridge.get();
    if (!v) return;
    useStudio.setState((s) => ({ cameras: s.cameras.map((c) => (c.id === id ? { ...c, ...v, dof: s.dof ?? undefined } : c)), cameraId: id, camChanged: false }));
    dirty();
  },

  /** Revert: back to the picked camera as saved. */
  revertCamera(id: string) {
    const cam = useStudio.getState().cameras.find((c) => c.id === id);
    if (!cam) return;
    viewBridge.set({ roll: 0, ...cam });
    useStudio.setState({ fov: cam.fov, dof: cam.dof ?? null, camChanged: false });
  },

  /** Lock or unlock a camera (locked: the view can't be moved while looking through it). */
  toggleLock(id: string) {
    useStudio.setState((s) => ({ cameras: s.cameras.map((c) => (c.id === id ? { ...c, locked: !c.locked } : c)) }));
    dirty();
  },

  renameCamera(id: string, name: string) {
    useStudio.setState((s) => ({ cameras: s.cameras.map((c) => (c.id === id ? { ...c, name } : c)) }));
    dirty();
  },

  removeCamera(id: string) {
    useStudio.setState((s) => ({ cameras: s.cameras.filter((c) => c.id !== id), cameraId: s.cameraId === id ? null : s.cameraId, camChanged: s.cameraId === id ? false : s.camChanged }));
    dirty();
  },

  /** Environments and cameras brought in (a .simscene): ones already here are skipped. */
  merge(envs: SimEnvironment[], cams: SavedCamera[]) {
    const st = useStudio.getState();
    const haveE = new Set(st.environments.map((e) => e.id));
    const haveC = new Set(st.cameras.map((c) => c.id));
    const addE = envs.filter((e) => e && e.id && !haveE.has(e.id));
    const addC = cams.filter((c) => c && c.id && !haveC.has(c.id));
    if (!addE.length && !addC.length) return;
    useStudio.setState({ environments: [...st.environments, ...addE], cameras: [...st.cameras, ...addC] });
    dirty();
  },

  /** As saved in a project file. */
  toFile(): StudioFile {
    const s = useStudio.getState();
    const { envId: _e, ...screen } = studio.screen();
    const r = useRender.getState();
    const view = { shadows: r.shadows, shadowAmount: r.shadowAmount, aoAmount: r.aoAmount, pieceReflect: r.pieceReflect, fov: s.fov, dof: s.dof };
    return { environments: s.environments, cameras: s.cameras, envId: s.envId, cameraId: s.cameraId, floor: s.floor, screen, view };
  },

  /** Opening or starting a project. */
  load(f: Partial<StudioFile> | undefined) {
    // Putting the file's lighting on screen is not a change to the file.
    const wasDirty = useApp.getState().project.dirty;
    quiet = true;
    useStudio.setState({
      environments: Array.isArray(f?.environments) ? f.environments : [],
      cameras: Array.isArray(f?.cameras) ? f.cameras : [],
      envId: null,
      envChanged: false,
      cameraId: null,
      floor: f?.floor ?? true,
    });
    quiet = false;
    const envId = f?.envId;
    if (envId) studio.pickEnvironment(envId);
    const sc = f?.screen;
    if (sc?.stage) {
      const picked = useStudio.getState().envId;
      studio.restoreScreen({ ...sc, envId: picked, envChanged: !!picked && !!sc.envChanged });
    } else if (!envId) {
      // A new file, or one saved before files kept their lighting, starts in the default
      // lighting (Studio on white, s78, Guy), not whatever the last file used. Endless is left to
      // leaveEndless, which takes its dome down properly.
      const d = RENDER_DEFAULTS;
      const reset = Object.fromEntries(STAGE_KEYS.filter((k) => !k.startsWith('endless')).map((k) => [k, d[k as keyof typeof d]]));
      useRender.getState().set({ ...reset, studio: RENDER_DEFAULTS.studio });
      useStudio.setState({ shadowColour: SHADOW_BLACK });
      useApp.getState().setPosition({ softness: 0.5 });
    }
    // Shadows, AO, reflections between pieces, lens and depth of field: the file's, or the defaults.
    const d = RENDER_DEFAULTS;
    const v = f?.view;
    useRender.getState().set({
      shadows: v?.shadows ?? d.shadows,
      shadowAmount: v?.shadowAmount ?? d.shadowAmount,
      aoAmount: v?.aoAmount ?? d.aoAmount,
      pieceReflect: v?.pieceReflect ?? d.pieceReflect,
    });
    useStudio.setState({ fov: v?.fov ?? STANDARD_FOV, dof: v?.dof ?? null, freeView: null, camChanged: false });
    // Saved while looking through one of its cameras: opens through it (s77, Guy); the
    // free camera itself isn't kept and starts at the standard place.
    const cam = f?.cameraId ? useStudio.getState().cameras.find((c) => c.id === f.cameraId) : undefined;
    if (cam) {
      // The Scenes view puts it on when it shows the scene (not the Inflate view on screen now).
      useStudio.setState({ cameraId: cam.id, fov: cam.fov, dof: cam.dof ?? null });
    }
    if (!wasDirty && useApp.getState().project.dirty) useApp.getState().setProject({ dirty: false });
  },
};

viewBridge.setHolds(() => !!useStudio.getState().cameraId);
viewBridge.setHeldCamera(() => {
  const s = useStudio.getState();
  return s.cameras.find((c) => c.id === s.cameraId) ?? null;
});
viewBridge.setLocked(() => {
  const s = useStudio.getState();
  return !!s.cameraId && !!s.cameras.find((c) => c.id === s.cameraId)?.locked;
});

// Moving the view by hand while looking through a camera: it's changed
// (KeyShot's "unsaved") until Save or Revert; the camera itself stays as saved.
viewBridge.onUserMove(() => {
  const s = useStudio.getState();
  if (s.cameraId && !s.camChanged) useStudio.setState({ camChanged: true });
});

// s76 (Guy): a change on screen no longer rewrites the picked environment (too easy to
// overwrite "City day" by accident): it's marked changed until Save or Revert.
const writeBack = () => {
  if (applying) return;
  const st = useStudio.getState();
  if (st.envId && !st.envChanged) useStudio.setState({ envChanged: true });
};
useRender.subscribe((r, prev) => {
  if (STAGE_KEYS.some((k) => r[k] !== prev[k])) writeBack();
});
useApp.subscribe((a, prev) => {
  if (a.position.softness !== prev.position.softness) writeBack();
});
useStudio.subscribe((s, prev) => {
  if (s.floor !== prev.floor || s.shadowColour !== prev.shadowColour) writeBack();
});

// Autosave, like the scenes.
let quiet = false;
const AUTOSAVE = 'simflate.studio.v1';
try {
  const raw = localStorage.getItem(AUTOSAVE);
  if (raw) {
    const saved = JSON.parse(raw);
    useStudio.setState({
      environments: Array.isArray(saved.environments) ? saved.environments : [],
      cameras: Array.isArray(saved.cameras) ? saved.cameras : [],
      envId: saved.envId ?? null,
      cameraId: null,
      floor: saved.floor ?? true,
    });
  }
} catch {
  /* storage unavailable or damaged: start with none */
}
let saveTimer: ReturnType<typeof setTimeout> | null = null;
useStudio.subscribe((s, prev) => {
  if (quiet || (s.environments === prev.environments && s.cameras === prev.cameras && s.envId === prev.envId && s.floor === prev.floor)) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(AUTOSAVE, JSON.stringify(studio.toFile()));
    } catch {
      /* storage full: the project file is the safe copy */
    }
  }, 400);
});
