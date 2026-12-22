// The 3D view's camera, for panels that keep or go back to a view (Scenes →
// Studio → Cameras). The view registers itself while it is on screen.

export interface ViewCamera {
  position: [number, number, number];
  target: [number, number, number];
  fov: number;
  /** Twist: the horizon tilted about the view direction, degrees (missing = 0). */
  roll?: number;
}

export interface ViewLink {
  get: () => ViewCamera;
  set: (c: ViewCamera) => void;
}

let current: ViewLink | null = null;
const movedBy = new Set<() => void>();
let held: () => boolean = () => false;
let heldCam: () => ViewCamera | null = () => null;
let home: (() => void) | null = null;
let locked: () => boolean = () => false;

export const viewBridge = {
  register(v: ViewLink) {
    current = v;
  },
  unregister(v: ViewLink) {
    if (current === v) current = null;
  },
  get: (): ViewCamera | null => current?.get() ?? null,
  set: (c: ViewCamera) => current?.set(c),
  /** Someone moved the view by hand (orbit, pan, zoom). */
  userMoved() {
    for (const f of movedBy) f();
  },
  onUserMove(f: () => void) {
    movedBy.add(f);
    return () => movedBy.delete(f);
  },
  /** True while the view is looking through a saved camera: don't re-frame it. */
  holdsView: () => held(),
  setHolds(f: () => boolean) {
    held = f;
  },
  /** The saved camera being looked through, as saved (null in the free camera). */
  heldCamera: () => heldCam(),
  setHeldCamera(f: () => ViewCamera | null) {
    heldCam = f;
  },
  /** Put the free camera at its standard start (the Scenes view sets this). */
  home: () => home?.(),
  setHome(f: () => void) {
    home = f;
  },
  /** True while looking through a locked camera: the view can't be moved by hand. */
  isLocked: () => locked(),
  setLocked(f: () => boolean) {
    locked = f;
  },
};
