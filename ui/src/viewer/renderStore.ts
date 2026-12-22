// Render settings (Snapshots → Render): studio, light angle/height,
// background, format and size. Kept in its own small store and remembered
// in this browser, apart from the project file.

import { create } from 'zustand';
import type { StudioId } from './studio';

export type Backdrop = 'studio' | 'hdri' | 'black' | 'white' | 'colour' | 'transparent';
export type Aspect = 'view' | '1:1' | '4:5' | '3:2' | '16:9';

export interface RenderSettings {
  /** Render mode on: the Snapshots view shows the studio, backdrop and frame. */
  open: boolean;
  studio: StudioId;
  /** Light angle, degrees (turns the studio round the piece). */
  angle: number;
  /** Light height, −1 (low, grazing) … 1 (overhead). */
  height: number;
  /** Brightness, stops (±). */
  exposure: number;
  backdrop: Backdrop;
  colour: string;
  format: 'png' | 'jpeg';
  size: RenderSize;
  aspect: Aspect;
  /** Light edges: 0 crisp … 0.5 as designed … 1 very soft. */
  softness: number;
  /** Floor reflections in Render (a glossy floor): on / off. */
  reflect: boolean;
  /** Pieces reflect each other in Render (session 39, Guy): on by default. */
  pieceReflect: boolean;
  /** Floor reflections' strength, 0 (none) … 1 (near mirror); `reflect` is on when above 0. */
  reflectAmount: number;
  /** Warmth of the light: −1 cool (blue) … 1 warm (amber); KeyShot's white balance. */
  warmth: number;
  /** HDRI background: 0 sharp … 1 very soft. */
  bgBlur: number;
  /** HDRI background: the walls' distance in mm (0 = open); unset = the HDRI's own. */
  bgRoom?: number;
  /** Endless (s73, Guy): a sky dome round the scene, its horizon blending into the
   *  ground in the HDRI's own colours (viewer/endless.ts). The HDRI list keeps to
   *  the places its dome goes with. */
  endless?: boolean;
  /** Endless: the horizon's height, degrees (default 0). */
  endlessHorizon?: number;
  /** Endless: how far the horizon glow reaches up, degrees (default 8). */
  endlessBlend?: number;
  /** Endless: the dome's own ground in the middle (default on; off for your own). */
  endlessGround?: boolean;
  /** Endless: which of the dome's pictures (0 = its own; Picture row). */
  endlessPicture?: number;
  /** Endless: which dome, when two go with the HDRI's group (s75: Night sky / City at night). */
  endlessDome?: string;
  /** Endless (s76, Guy): the HDRI last used with each dome (dome id → HDRI id), so picking
   *  a dome brings back its lighting. Remembered in this browser, not saved with environments. */
  endlessHdri?: Record<string, string>;
  /** Endless (s76, Guy): the lighting on screen before Endless was picked, put back when it's left. */
  endlessBefore?: EndlessBefore;
  /** Exports (s76, Guy): the Endless group (props, ground) in KeyShot, SketchUp, Rhino, OBJ …
   *  files too; off by default (the tick shows only while Endless is the background). */
  exportEnv?: boolean;
  /** Your imported HDRIs, once loaded (the files live in IndexedDB, not here). */
  hdris: ImportedHdri[];
  // Shadows (session 47 rework, Guy): in Render and the view's still frame.
  /** The whole studio's light, shadowed by every item (floors shade the next, light
   *  comes in from the sides): on / off (off = quicker). */
  shadows: boolean;
  /** How much, 0 … 1: 1 = as in the real world. */
  shadowAmount: number;
  /** Ambient occlusion: fine contact darkening in folds and where pieces meet, 0 (off) … 1. */
  aoAmount: number;
}

export type EndlessBefore = Pick<RenderSettings, 'studio' | 'angle' | 'height' | 'exposure' | 'softness' | 'warmth'>;

export interface ImportedHdri {
  id: string;
  name: string;
  url: string;
}

const KEY = 'blownsim.render';
/** Lighting, background and view settings a file keeps: not carried from the last session. */
const FILE_STAGE_KEYS = ['studio', 'angle', 'height', 'exposure', 'backdrop', 'colour', 'softness', 'reflect', 'reflectAmount', 'warmth', 'bgBlur', 'bgRoom', 'shadows', 'shadowAmount', 'aoAmount', 'pieceReflect'];
export const DEFAULTS: RenderSettings = {
  open: false,
  studio: 'studio', // s78 (Guy): the standard lighting, Studio on its white sweep (s77: White)
  angle: 0,
  height: 0,
  exposure: 0,
  backdrop: 'studio',
  colour: '#1b1d22',
  format: 'png',
  size: 2048,
  aspect: 'view',
  softness: 0.5,
  reflect: false,
  pieceReflect: true,
  reflectAmount: 0.5,
  warmth: 0,
  bgBlur: 0.3,
  hdris: [],
  shadows: true,
  shadowAmount: 1,
  aoAmount: 0.5,
};

/** Old Black / White backgrounds as Colour in that colour. */
function foldColour<T extends Pick<RenderSettings, 'backdrop' | 'colour'>>(r: T): T {
  if (r.backdrop === 'black' || r.backdrop === 'white') {
    r.colour = r.backdrop === 'black' ? '#000000' : '#ffffff';
    r.backdrop = 'colour';
  }
  return r;
}

function load(): RenderSettings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      // Lighting and background belong to the file (state/studio.ts), so a fresh start begins
      // in the standard White room, not the last session's lighting (s78, Guy). Output
      // settings (size, format) are still remembered; Endless is the scene's.
      const saved = JSON.parse(raw);
      for (const k of FILE_STAGE_KEYS) delete saved[k];
      return foldColour({ ...DEFAULTS, ...saved, open: false, hdris: [] });
    }
  } catch {
    /* private window or blocked storage: defaults */
  }
  return DEFAULTS;
}

interface RenderStore extends RenderSettings {
  set: (patch: Partial<RenderSettings>) => void;
}

export const useRender = create<RenderStore>((set) => ({
  ...load(),
  set: (patch) =>
    set((s) => {
      const next = { ...s, ...patch };
      // Another HDRI brings its own room size unless one is given with it.
      if (patch.studio !== undefined && patch.studio !== s.studio && !('bgRoom' in patch)) next.bgRoom = undefined;
      // Black and White are colours now (session 39): one Colour choice.
      foldColour(next);
      // JPEG has no see-through background.
      if (patch.backdrop === 'transparent') next.format = 'png';
      if (patch.format === 'jpeg' && next.backdrop === 'transparent') next.backdrop = 'studio';
      try {
        const { set: _, hdris: _h, ...keep } = next;
        localStorage.setItem(KEY, JSON.stringify(keep));
      } catch {
        /* ignore */
      }
      return next;
    }),
}));

export const ASPECTS: { id: Aspect; label: string; ratio: number | null }[] = [
  { id: 'view', label: 'View', ratio: null },
  { id: '1:1', label: '1:1', ratio: 1 },
  { id: '4:5', label: '4:5', ratio: 4 / 5 },
  { id: '3:2', label: '3:2', ratio: 3 / 2 },
  { id: '16:9', label: '16:9', ratio: 16 / 9 },
];

/** Long edge of the picture: 1K, 2K, 4K or 8K. */
export type RenderSize = 1024 | 2048 | 4096 | 8192;

/** Output pixel size from the long edge. */
export function outputSize(size: number, ratio: number): [number, number] {
  return ratio >= 1 ? [size, Math.round(size / ratio)] : [Math.round(size * ratio), size];
}

/** How far a Render is: done of total work units (the whole job, lighting to saved
 *  picture), and the step it's on in words (session 39). */
export type RenderProgress = (done: number, total: number, step: string) => void;

/** Hook for the viewer to register its renderer; the Render button calls it. */
export const renderHook: { render: ((w: number, h: number, mime: string, progress: RenderProgress, cancelled: () => boolean) => Promise<Blob | null>) | null; viewAspect: () => number } = {
  render: null,
  viewAspect: () => 1,
};
// Speed tests in a browser copy (scripts drive Render through it; development builds only).
if (import.meta.env.DEV) Object.assign(window, { __renderHook: renderHook });
