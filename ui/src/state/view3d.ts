// 3D Draw view settings that are only about looking (s66): X-ray, dimensions.
import { create } from 'zustand';

const KEY = 'simflate.view3d.xray';
const DIMS = 'simflate.view3d.dims';
const read = (k: string, dflt: boolean) => {
  try {
    const v = localStorage.getItem(k);
    return v === null ? dflt : v === '1';
  } catch {
    return dflt;
  }
};
const keep = (k: string, on: boolean) => {
  try {
    localStorage.setItem(k, on ? '1' : '0');
  } catch {
    /* only a convenience */
  }
};

/** X-ray (Guy, s66, like SketchUp's): panels see-through like stained glass,
 *  their colours kept (inflating, rigid, clamps), edges behind show.
 *  Dims: the picked item's size tags on the board (s66), on by default. */
export const useView3d = create<{ xray: boolean; setXray: (on: boolean) => void; dims: boolean; setDims: (on: boolean) => void }>((set) => ({
  xray: read(KEY, false),
  setXray: (on) => {
    keep(KEY, on);
    set({ xray: on });
  },
  dims: read(DIMS, true),
  setDims: (on) => {
    keep(DIMS, on);
    set({ dims: on });
  },
}));
