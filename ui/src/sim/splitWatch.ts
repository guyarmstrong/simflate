// Keeps the Split risk alert up to date: watches the live run and the open
// form / saved run, and records the first frame where somewhere goes red.
// Imported once (main.tsx).

import { useSim } from './simStore';
import { useLibrary } from '../library/library';
import { useApp } from '../state/store';
import { alertIndex, makeWatcher, spanOfOutlines, spotText, useSplit } from './splitRisk';

const live = makeWatcher('live');
const library = makeWatcher('library');

// Live runs: frame 0 is the flat piece, so its extent is the drawing's.
const checkLive = () => {
  const s = useSim.getState();
  live(s.mesh, s.frames, null, s.meshVersion);
};
const checkLibrary = () => {
  const { view, viewVersion } = useLibrary.getState();
  // Snapshots carry their outline; command-line runs start from the flat piece.
  const span = view?.kind === 'snapshot' ? spanOfOutlines(view.outline as [number, number][][]) : null;
  library(view?.mesh ?? null, view?.frames ?? [], span, viewVersion);
};

useSim.subscribe((s, prev) => {
  if (s.frames !== prev.frames || s.meshVersion !== prev.meshVersion || s.mesh !== prev.mesh) checkLive();
});
useLibrary.subscribe((s, prev) => {
  if (s.view !== prev.view || s.viewVersion !== prev.viewVersion || s.view?.frames.length !== prev.view?.frames.length) checkLibrary();
});

/** Go to the first red frame and show Split risk. */
export function jumpToSplit(which: 'live' | 'library') {
  const a = useSplit.getState()[which];
  if (which === 'live') {
    const s = useSim.getState();
    const i = alertIndex(a, s.frames);
    if (i < 0) return;
    s.setPlaying(false);
    s.setCurrent(i);
  } else {
    const l = useLibrary.getState();
    const i = alertIndex(a, l.view?.frames);
    if (i < 0) return;
    l.setPlaying(false);
    l.setCurrent(i);
  }
  useApp.getState().setLook('split');
}

/** The alert for the view on screen: where it is and what to say, or null. */
export function useSplitAlert(which: 'live' | 'library'): { index: number; frames: number; title: string } | null {
  const alert = useSplit((s) => s[which]);
  const liveFrames = useSim((s) => s.frames);
  const libFrames = useLibrary((s) => s.view?.frames);
  const libThickness = useLibrary((s) => s.view?.settings?.thicknessMm);
  const liveThickness = useApp((s) => s.settings.thicknessMm);
  const frames = which === 'live' ? liveFrames : libFrames;
  const index = alertIndex(alert, frames);
  if (!alert || index < 0 || !frames) return null;
  const where = spotText(alert.spot, which === 'live' ? liveThickness : libThickness);
  const title = frames.length > 1 ? `Split risk from frame ${index + 1}: ${where}. Click to go there` : `Split risk: ${where}. Click to show it`;
  return { index, frames: frames.length, title };
}
