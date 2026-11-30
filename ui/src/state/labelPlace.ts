// Putting a label on (session 39): after "+ Label" (or Move) the next click
// on that part in the view says where it goes. The view calls `done` with
// the spot and the surface's direction there, in the part's own space.
import { create } from 'zustand';

export interface LabelPlacing {
  partId: string;
  done: (at: [number, number, number], normal: [number, number, number], uv?: [number, number]) => void;
}
/** The label picked in Scenes (mirrors useScenes' selected + label), for the
 *  view: its frame shows and a drag on it slides it over the part (session 42). */
export interface LabelPicked {
  partId: string;
  labelId: string;
}
export const useLabelPlace = create<{ placing: LabelPlacing | null; active: LabelPicked | null }>(() => ({ placing: null, active: null }));
