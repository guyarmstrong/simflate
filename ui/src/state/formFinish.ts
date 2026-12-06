// Each place keeps its own finish (Guy, session 35). The store's look /
// pvdColor / finishOpts / beetle colours are what the 3D view shows now:
//  - Draft / Inflate: the workbench finish (saved with the project and with
//    every new form).
//  - Forms: the open form's own finish. The workbench finish is put aside
//    (benchFinish) on the way in and comes back on the way out, so browsing a
//    gold form never turns the live piece gold.
// A finish changed on an open form is only a trial until the person chooses:
// leaving the form asks Update form / Save as new form / Don't apply / Cancel.

import { appHooks } from '../mcp/hooks';
import { useApp } from './store';
import { captureThumbnail, library, useLibrary } from '../library/library';
import { snapshotsDb, type Snapshot } from '../library/db';
import { COATS, LOOKS, migrateFinish, type FinishOpts, type Look } from '../viewer/materials';

export interface Finish {
  look: Look;
  pvdColor: string;
  finishOpts: FinishOpts;
  beetleFace: string;
  beetleEdge: string;
}

type HasFinish = Finish;

export const finishOf = (s: HasFinish): Finish => ({
  look: s.look,
  pvdColor: s.pvdColor,
  finishOpts: s.finishOpts,
  beetleFace: s.beetleFace,
  beetleEdge: s.beetleEdge,
});

const isFinishLook = (l: Look) => LOOKS.find((x) => x.value === l)?.group === 'finish';

/** What the person sees, with an analysis view (Zebra, Height …) counted as
 *  "the saved finish": looking at stripes isn't a material change. */
function shownMaterial(now: Finish, saved: Finish): Finish {
  return isFinishLook(now.look) ? now : { ...now, look: saved.look };
}

function same(a: Finish, b: Finish): boolean {
  return a.look === b.look && a.pvdColor === b.pvdColor && a.beetleFace === b.beetleFace && a.beetleEdge === b.beetleEdge && JSON.stringify(a.finishOpts) === JSON.stringify(b.finishOpts);
}

/** A form's finish as saved, or null for forms older than saved finishes. */
function savedFinish(snap: Snapshot): Finish | null {
  if (!snap.look) return null;
  const st = useApp.getState();
  const { look, opts } = migrateFinish(snap.look, snap.finishOpts);
  return { look, finishOpts: opts, pvdColor: snap.pvdColor ?? st.pvdColor, beetleFace: snap.beetleFace ?? st.beetleFace, beetleEdge: snap.beetleEdge ?? st.beetleEdge };
}

/** Show a form's own finish and remember it as that form's baseline. */
function showFormFinish(snap: Snapshot) {
  const f = savedFinish(snap);
  if (f) useApp.setState(f);
  useApp.setState({ formFinish: { id: snap.id, saved: finishOf(useApp.getState()) } });
}

/** Open a form in Forms with its own finish (a gold one opens gold). */
export function openForm(snap: Snapshot) {
  library.open(snap);
  showFormFinish(snap);
}

/** The open form's finish has been changed and not yet kept or dropped. */
export function formFinishChanged(): boolean {
  const s = useApp.getState();
  if (s.mode !== 'snapshots' || !s.formFinish) return false;
  const v = useLibrary.getState().view;
  if (!v || v.kind !== 'snapshot' || v.id !== s.formFinish.id) return false;
  return !same(shownMaterial(finishOf(s), s.formFinish.saved), s.formFinish.saved);
}

/** Run `then` now, or first ask what to do with the open form's changed finish. */
export function guardFormFinish(then: () => void, o: { toMode?: string } = {}) {
  if (appHooks.drawInBusy) {
    useApp.getState().showToast('Draw-in correction is running: press Stop correcting first.');
    return;
  }
  // In draw-in mode you can go between Draw and Inflate, but not open or start another drawing.
  if (appHooks.drawInOn && !(o.toMode === 'shape' || o.toMode === 'inflate')) {
    useApp.getState().showToast('Correct draw-in is on: turn it off first.');
    return;
  }
  if (formFinishChanged()) useApp.setState({ finishAsk: { then } });
  else then();
}

function formById(id: string): Snapshot | undefined {
  return useLibrary.getState().snapshots.find((x) => x.id === id);
}

function finishName(f: Finish): string {
  const base = LOOKS.find((x) => x.value === f.look)?.label ?? f.look;
  const coat = f.finishOpts.coat ? COATS.find((c) => c.value === f.finishOpts.coat)?.label : null;
  return coat ? `${base} + ${coat}` : base;
}

/** Keep the changed finish on the form itself (its shape is untouched). */
export async function updateFormFinish(): Promise<void> {
  const s = useApp.getState();
  const snap = s.formFinish && formById(s.formFinish.id);
  if (!snap || !s.formFinish) return;
  const f = shownMaterial(finishOf(s), s.formFinish.saved);
  const next: Snapshot = { ...snap, ...f, thumbnail: captureThumbnail() || snap.thumbnail };
  await snapshotsDb.put(next);
  useLibrary.setState((st) => ({ snapshots: st.snapshots.map((x) => (x.id === snap.id ? next : x)) }));
  useApp.setState({ formFinish: { id: snap.id, saved: f } });
  if (snap.openFile) useApp.getState().setProject({ dirty: true });
  useApp.getState().showToast(`Updated the material of “${snap.name}” to ${finishName(f)}.`);
}

/** Keep the changed finish as a new form in this file; the original stays as it was. */
export async function saveFormFinishAsNew(): Promise<void> {
  const s = useApp.getState();
  const snap = s.formFinish && formById(s.formFinish.id);
  if (!snap || !s.formFinish) return;
  const f = shownMaterial(finishOf(s), s.formFinish.saved);
  const { id: _id, created: _c, recentAt: _r, openFile: _o, ...rest } = snap;
  const copy = await library.save({
    ...rest,
    ...f,
    name: `${snap.name} · ${finishName(f)}`,
    thumbnail: captureThumbnail() || snap.thumbnail,
    fileLabel: `${s.project.name} Rev ${s.project.rev}`,
  });
  // The original keeps its own finish.
  useApp.setState({ ...s.formFinish.saved });
  useApp.getState().setProject({ dirty: true });
  useApp.getState().showToast(`Saved “${copy.name}” as a new form. “${snap.name}” keeps its material.`);
}

/** Drop the change: the open form shows its saved finish again. */
export function dropFormFinish() {
  const s = useApp.getState();
  if (s.formFinish) useApp.setState({ ...s.formFinish.saved, look: isFinishLook(s.look) ? s.formFinish.saved.look : s.look });
}

// Going in and out of Forms: put the workbench finish aside / bring it back.
// (Opening or starting a project clears benchFinish itself, so its own finish wins.)
// Render (a scene part's material) works the same way as Forms.
const onBench = (m: string) => m === 'shape' || m === 'inflate';
useApp.subscribe((s, prev) => {
  if (s.mode === prev.mode) return;
  if (onBench(prev.mode) && !onBench(s.mode)) useApp.setState({ benchFinish: finishOf(prev) });
  if (s.mode === 'snapshots') {
    useApp.setState({ formFinish: null });
    const v = useLibrary.getState().view;
    const snap = v?.kind === 'snapshot' ? formById(v.id) : undefined;
    if (snap) showFormFinish(snap);
  } else if (prev.mode === 'snapshots') {
    useApp.setState({ formFinish: null, finishAsk: null });
  }
  if (onBench(s.mode) && !onBench(prev.mode)) {
    const bench = useApp.getState().benchFinish;
    useApp.setState({ ...(bench ?? {}), benchFinish: null, formFinish: null, finishAsk: null });
  }
});
