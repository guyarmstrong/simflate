// Fit (session 47, Guy): one button, in the same place in every mode (the top
// bar's right end), and the F key: Draw fits the drawing, Inflate and Forms frame
// the piece, Scenes frames what's picked or the whole scene (camera angle and
// lens kept; a locked camera stays put).

import { Scan } from 'lucide-react';
import { useApp } from '../state/store';
import { useScenes } from '../state/scenes';
import { useStudio } from '../state/studio';
import { solids, useSolids } from '../state/solids';
import { viewStats } from '../viewer/Viewport3D';
import { viewBridge } from '../viewer/viewBridge';

/** Scenes: what's picked (with everything hung under it), else the whole scene. */
function fitScene() {
  if (viewBridge.isLocked() || !viewStats.fit) return;
  const st = useScenes.getState();
  const sc = st.scenes.find((x) => x.id === st.activeId);
  const start = st.picked.length ? st.picked : st.selected ? [st.selected] : [];
  let ids: string[] | null = null;
  if (start.length && sc) {
    const all = new Set(start);
    for (let grew = true; grew; ) {
      grew = false;
      for (const it of sc.items)
        if (it.parentId && all.has(it.parentId) && !all.has(it.id)) {
          all.add(it.id);
          grew = true;
        }
    }
    ids = [...all];
  }
  if (!viewStats.fit(ids) && ids) viewStats.fit(null);
  viewBridge.userMoved();
}

/** Fit the view in whichever mode is open. */
export function fitView() {
  const st = useApp.getState();
  if (st.mode === 'shape' && useSolids.getState().dim === '3d') solids.fit();
  else if (st.mode === 'shape') st.requestFit();
  else if (st.mode === 'render') fitScene();
  else viewStats.fitPiece?.();
}

export function FitViewButton() {
  const mode = useApp((s) => s.mode);
  const camId = useStudio((s) => s.cameraId);
  const cams = useStudio((s) => s.cameras);
  const locked = mode === 'render' && !!camId && !!cams.find((c) => c.id === camId)?.locked;
  const what = mode === 'shape' ? 'the whole drawing' : mode === 'render' ? "what's picked, or the whole scene, keeping the camera's angle and lens" : 'the piece';
  return (
    <button className="icon-btn fit-view" onClick={fitView} disabled={locked} title={locked ? 'This camera is locked: unlock it to move it' : `Fit: frame ${what} (F)`} data-testid="center-fit">
      <Scan size={18} />
      <span className="icon-btn-label">Fit</span>
    </button>
  );
}
