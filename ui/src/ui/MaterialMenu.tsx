// Right-click a part in the scene tree or the 3D view (session 42, Guy:
// KeyShot's material linking): Copy material, Paste linked (they share one
// material from then on: change one, all change), Paste unique (a copy of
// their own), Link materials, Unlink material, Select all with linked /
// same material (Guy: KeyShot's wording).

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { activeScene, scenes, useScenes, type LookTarget } from '../state/scenes';
import { modelParts } from '../state/models';
import { useLibrary } from '../library/library';
import { formPieceCount } from '../model/formPieces';
import { CopyToSceneItem } from './SceneMenus';

const EVENT = 'simflate-material-menu';

/** Open the menu at a screen point for a part (from the tree or the view). */
export function openMaterialMenu(x: number, y: number, target: LookTarget) {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { x, y, target } }));
}

export function MaterialMenu() {
  const [at, setAt] = useState<{ x: number; y: number; target: LookTarget } | null>(null);
  const clip = useScenes((s) => s.matClip);
  useScenes((s) => s.scenes); // the link state shown stays current
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });

  useEffect(() => {
    const open = (e: Event) => {
      const d = (e as CustomEvent).detail as { x: number; y: number; target: LookTarget };
      // Right-clicking a part that isn't picked picks it (as in KeyShot).
      const st = useScenes.getState();
      if (d.target.piece !== null) {
        if (st.selected !== d.target.itemId || st.piece !== d.target.piece) scenes.selectPiece(d.target.itemId, d.target.piece);
      } else if (!st.picked.includes(d.target.itemId)) scenes.select(d.target.itemId);
      setAt(d);
    };
    window.addEventListener(EVENT, open);
    return () => window.removeEventListener(EVENT, open);
  }, []);

  useEffect(() => {
    if (!at) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== 'Escape') return;
      if (e.type === 'pointerdown' && box.current?.contains(e.target as Node)) return;
      setAt(null);
    };
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('keydown', close, true);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('pointerdown', close, true);
      window.removeEventListener('keydown', close, true);
      window.removeEventListener('blur', close);
    };
  }, [at]);

  // Keep it on screen.
  useLayoutEffect(() => {
    if (!at || !box.current) return;
    const r = box.current.getBoundingClientRect();
    setPos({ left: Math.min(at.x, window.innerWidth - r.width - 8), top: Math.min(at.y, window.innerHeight - r.height - 8) });
  }, [at]);

  if (!at) return null;
  const t = at.target;
  const link = scenes.linkOf(t);
  const linkedN = link ? scenes.linkCount(link) : 0;
  // Paste goes to every picked whole item, or to the one piece.
  const targets = (): LookTarget[] => {
    if (t.piece !== null) return [t];
    const picked = useScenes.getState().picked;
    // A group stands for everything inside it.
    const ids = (picked.includes(t.itemId) ? picked : [t.itemId]).flatMap((id) => scenes.leavesOf(id));
    return [...new Set(ids)].map((itemId) => ({ itemId, piece: null }));
  };
  const n = targets().length;
  const many = n > 1 ? <em>{n} parts</em> : null;
  // Link materials: two or more picked parts already wearing the same material.
  const canLink = n > 1 && (() => {
    const ts = targets();
    const key = scenes.lookKey(ts[0]);
    return ts.every((x) => scenes.lookKey(x) === key) && !ts.every((x) => link && scenes.linkOf(x) === link);
  })();
  const sameN = t.piece === null ? scenes.sameLookItems(t).length : 0;
  // A whole CAD model of several parts (added before assemblies came in as groups).
  const item = activeScene()?.items.find((x) => x.id === t.itemId);
  // Ungroup (s72, Guy: as in CAD): a group, or a form of several pieces, or a
  // whole CAD model of several parts: what's in it comes out loose.
  const canUngroup =
    t.piece === null &&
    !!item &&
    (item.kind === 'group' ||
      (item.kind === 'model' && item.modelPart === undefined && !!item.modelId && modelParts(item.modelId).length > 1) ||
      (item.kind === 'form' && item.formPiece === undefined && !!item.formId && (() => {
        const f = useLibrary.getState().snapshots.find((x) => x.id === item.formId);
        return !!f && formPieceCount(f) > 1;
      })()));
  const run = (f: () => void) => () => {
    f();
    setAt(null);
  };
  // The whole items (session 48, Guy: KeyShot's menu): what's picked, if this is one of them.
  const st = useScenes.getState();
  const ids = t.piece === null ? (st.picked.includes(t.itemId) ? st.picked : [t.itemId]) : [];
  const sc = activeScene();
  const all = ids.map((id) => sc?.items.find((x) => x.id === id)).filter((x): x is NonNullable<typeof x> => !!x);
  const allHidden = all.length > 0 && all.every((x) => x.hidden);
  const count = ids.length > 1 ? <em>{ids.length}</em> : null;
  return (
    <div ref={box} className="menu-list mat-menu" style={{ position: 'fixed', left: pos.left, top: pos.top, right: 'auto', width: 270 }} role="menu" data-testid="material-menu" onContextMenu={(e) => e.preventDefault()}>
      {ids.length > 0 && (
        <>
          <button role="menuitem" onClick={run(() => scenes.duplicateItems(ids))} title="A copy beside them, with everything in them (Ctrl+D)" data-testid="mm-duplicate">
            <span>Duplicate</span>
            {count}
          </button>
          <button role="menuitem" disabled={ids.length < 2} onClick={run(() => scenes.groupItems(ids))} title={ids.length < 2 ? 'Pick two or more (Ctrl or Shift-click) to group them' : 'Hang them from a new group, so they move together (Ctrl+G)'} data-testid="mm-group">
            <span>Group</span>
            {count}
          </button>
          <button role="menuitem" disabled={!canUngroup || ids.length > 1} onClick={run(() => scenes.ungroup(t.itemId))} title={canUngroup ? 'Take it apart: what is in it comes out loose, each where it is (Ctrl+Shift+G)' : 'Pick a group, a form of several pieces or a CAD model of several parts'} data-testid="mm-ungroup">
            <span>Ungroup</span>
          </button>
          <CopyToSceneItem ids={ids} onDone={() => setAt(null)} />
          <div className="menu-sep" />
          <button role="menuitem" onClick={run(() => ids.forEach((id) => scenes.updatePart(id, { hidden: allHidden ? undefined : true })))} title={allHidden ? 'Show in the view and the picture' : 'Hide in the view and the picture'} data-testid="mm-hide">
            <span>{allHidden ? 'Show' : 'Hide'}</span>
            {count}
          </button>
          <button role="menuitem" onClick={run(() => ids.forEach((id) => scenes.removePart(id)))} title="Take them, and everything hanging from them, out of the scene (the forms stay in the file)" data-testid="mm-delete">
            <span>Delete</span>
            {count}
          </button>
          <div className="menu-sep" />
        </>
      )}
      <button role="menuitem" onClick={run(() => scenes.copyLook(t))} data-testid="mm-copy">
        <span>Copy material</span>
      </button>
      <button role="menuitem" disabled={!clip} onClick={run(() => scenes.pasteLook(targets(), true))} title="These and the part it was copied from share one material: change one, all change" data-testid="mm-paste-linked">
        <span>Paste linked material</span>
        {many}
      </button>
      <button role="menuitem" disabled={!clip} onClick={run(() => scenes.pasteLook(targets(), false))} title="A copy of its own: changing it changes nothing else" data-testid="mm-paste-unique">
        <span>Paste unlinked material</span>
        {many}
      </button>
      <div className="menu-sep" />
      <button role="menuitem" disabled={!canLink} onClick={run(() => scenes.linkTogether(targets()))} title="Pick two or more parts wearing the same material: they share it from now on" data-testid="mm-link">
        <span>Link materials</span>
        {canLink ? many : null}
      </button>
      <button role="menuitem" disabled={!link} onClick={run(() => scenes.unlink(t))} title="Leave the link and keep the material as its own copy" data-testid="mm-unique">
        <span>Unlink material</span>
        {link && <em>linked to {linkedN - 1}</em>}
      </button>
      <div className="menu-sep" />
      <button role="menuitem" disabled={!link} onClick={run(() => link && scenes.pickLinked(link))} title="Select every part sharing this linked material" data-testid="mm-pick-linked">
        <span>Select all with linked material</span>
      </button>
      <button role="menuitem" disabled={sameN < 2} onClick={run(() => scenes.pickSameLook(t))} title="Select every part wearing exactly this material, linked or not" data-testid="mm-pick-same">
        <span>Select all with same material</span>
        {sameN > 1 && <em>{sameN}</em>}
      </button>
    </div>
  );
}
