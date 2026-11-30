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

export interface ImportedHdri {
  id: string;
  name: string;
  url: string;
}

const KEY = 'blownsim.render';
const DEFAULTS: RenderSettings = {
  open: false,
  studio: 'noir',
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
    if (raw) return foldColour({ ...DEFAULTS, ...JSON.parse(raw), open: false, hdris: [] });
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
