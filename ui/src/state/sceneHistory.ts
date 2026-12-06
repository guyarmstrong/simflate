// Undo / redo in the Scenes mode (session 36, Guy): any change to the scenes
// (placing, materials, groups, adding / removing, scenes themselves), the
// lighting on screen and the Studio's environments and cameras. A drag or a
// slider is one step (changes close together are joined). Moving the view is
// not a step (as KeyShot). Draft / Inflate keep their own drawing undo.

import { appHooks } from '../mcp/hooks';
import { create } from 'zustand';
import { historyHooks } from './historyHooks';
import { useApp } from './store';
import { useScenes, type SimScene } from './scenes';
import { useStudio, type SavedCamera, type SimEnvironment } from './studio';
import { useRender, type RenderSettings } from '../viewer/renderStore';

type Stage = Pick<RenderSettings, 'studio' | 'angle' | 'height' | 'exposure' | 'backdrop' | 'colour' | 'softness'>;
const STAGE: (keyof Stage)[] = ['studio', 'angle', 'height', 'exposure', 'backdrop', 'colour', 'softness'];

export interface SceneStep {
  scenes: SimScene[];
  activeId: string | null;
  environments: SimEnvironment[];
  cameras: SavedCamera[];
  envId: string | null;
  floor: boolean;
  stage: Stage;
  shadow: number;
}

const LIMIT = 100;
const JOIN_MS = 500;

export const useSceneHistory = create<{ past: SceneStep[]; future: SceneStep[] }>(() => ({ past: [], future: [] }));

export const captureScene = (): SceneStep => {
  const sc = useScenes.getState();
  const st = useStudio.getState();
  const r = useRender.getState();
  return {
    scenes: sc.scenes,
    activeId: sc.activeId,
    environments: st.environments,
    cameras: st.cameras,
    envId: st.envId,
    floor: st.floor,
    stage: Object.fromEntries(STAGE.map((k) => [k, r[k]])) as Stage,
    shadow: useApp.getState().position.softness,
  };
};

const same = (a: SceneStep, b: SceneStep) =>
  a.scenes === b.scenes &&
  a.activeId === b.activeId &&
  a.environments === b.environments &&
  a.cameras === b.cameras &&
  a.envId === b.envId &&
  a.floor === b.floor &&
  a.shadow === b.shadow &&
  STAGE.every((k) => a.stage[k] === b.stage[k]);

let last = captureScene();
let applying = false;
let joining: ReturnType<typeof setTimeout> | null = null;
/** An AI tool call is running: its changes join one step, however slow. */
let aiRun = false;
/** A new AI tool call began: its first change starts a new step, however quick. */
let fresh = false;

function changed() {
  const now = captureScene();
  if (same(now, last)) return;
  // Only changes made in the Scenes mode are steps (Inflate's shadow slider
  // isn't), and the AI's (it may work on scenes while the person is elsewhere).
  if (applying || (useApp.getState().mode !== 'render' && !historyHooks.aiActing())) {
    last = now;
    return;
  }
  const inRun = aiRun && historyHooks.aiActing();
  if (fresh || (!joining && !inRun)) useSceneHistory.setState((h) => ({ past: [...h.past, last].slice(-LIMIT), future: [] }));
  else if (joining) clearTimeout(joining);
  fresh = false;
  joining = setTimeout(() => (joining = null), JOIN_MS);
  last = now;
}

function apply(s: SceneStep) {
  applying = true;
  const sel = useScenes.getState().selected;
  const scene = s.scenes.find((x) => x.id === s.activeId);
  const keep = sel && scene?.items.some((i) => i.id === sel) ? sel : null;
  useScenes.setState({ scenes: s.scenes, activeId: s.activeId, selected: keep, picked: keep ? [keep] : [] });
  useStudio.setState({ environments: s.environments, cameras: s.cameras, envId: s.envId, floor: s.floor });
  useRender.getState().set({ ...s.stage });
  useApp.getState().setPosition({ softness: s.shadow });
  applying = false;
  last = captureScene();
}

const settle = () => {
  if (joining) clearTimeout(joining);
  joining = null;
  aiRun = false;
  fresh = false;
};

export const sceneHistory = {
  undo() {
    const { past, future } = useSceneHistory.getState();
    if (!past.length) return;
    settle();
    const now = captureScene();
    useSceneHistory.setState({ past: past.slice(0, -1), future: [now, ...future] });
    apply(past[past.length - 1]);
  },
  redo() {
    const { past, future } = useSceneHistory.getState();
    if (!future.length) return;
    settle();
    const now = captureScene();
    useSceneHistory.setState({ past: [...past, now], future: future.slice(1) });
    apply(future[0]);
  },
  /** The next change starts a new step (each AI tool call is its own step, however quick). */
  cut: settle,
  /** An AI (MCP) tool call begins: it is its own step (all its changes join it), apart from the call before. */
  aiCall() {
    settle();
    aiRun = true;
    fresh = true;
  },
  /** A project was opened or started: nothing to undo into. */
  reset() {
    settle();
    useSceneHistory.setState({ past: [], future: [] });
    last = captureScene();
  },
};

useScenes.subscribe(changed);
useStudio.subscribe(changed);
useRender.subscribe(changed);
useApp.subscribe((a, prev) => {
  if (a.position.softness !== prev.position.softness) changed();
});

/** Undo / redo for whichever mode is on: Scenes has its own; the others undo the drawing. */
export const undoAny = () => (appHooks.drawInBusy ? useApp.getState().showToast('Draw-in correction is running: press Stop correcting first.') : useApp.getState().mode === 'render' ? sceneHistory.undo() : useApp.getState().undo());
export const redoAny = () => (appHooks.drawInBusy ? useApp.getState().showToast('Draw-in correction is running: press Stop correcting first.') : useApp.getState().mode === 'render' ? sceneHistory.redo() : useApp.getState().redo());
export function useCanUndo(): [boolean, boolean] {
  const render = useApp((s) => s.mode === 'render');
  const appUndo = useApp((s) => s.past.length > 0);
  const appRedo = useApp((s) => s.future.length > 0);
  const sceneUndo = useSceneHistory((s) => s.past.length > 0);
  const sceneRedo = useSceneHistory((s) => s.future.length > 0);
  return render ? [sceneUndo, sceneRedo] : [appUndo, appRedo];
}
