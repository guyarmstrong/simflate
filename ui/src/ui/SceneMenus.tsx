// Scenes' right-click menus (session 48, Guy: KeyShot's). The item menu's
// "Copy to scene ›" submenu (the item menu itself is MaterialMenu.tsx), and
// the scene row's own menu: Open, Merge into ›, Merge into this scene ›,
// Duplicate, Rename, Export as .simscene…, Delete; with several scene rows
// picked (Ctrl / Shift-click), Merge N scenes.

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight } from 'lucide-react';
import { useApp } from '../state/store';
import { scenes, useScenes, type SimScene } from '../state/scenes';
import { exportScene, SCENE_EXT } from '../io/simfiles';

const items = (n: number) => `${n} item${n === 1 ? '' : 's'}`;

/** Copy the items to another scene (null = a new one) and say so (a plain message that fades; Guy, session 48). */
export function copyToSceneAndSay(ids: string[], toSceneId: string | null) {
  const got = scenes.copyItemsTo(ids, toSceneId);
  const st = useApp.getState();
  if (!got) return st.showToast('Nothing to copy: pick an item first.');
  const msg = `Copied ${items(got.count)} to ${got.scene.name}`;
  st.showToast(msg);
  // A quick confirmation (Guy, session 48): gone after 2.5 s, unless another message replaced it.
  setTimeout(() => useApp.getState().toast === msg && useApp.getState().showToast(null), 2500);
}

/** Merge scenes into one (removing them, like Photoshop's layers; Ctrl+Z brings them back), and say so. */
export function mergeAndSay(fromIds: string[], intoId: string | null) {
  const into = intoId ?? scenes.create(`Scene ${useScenes.getState().scenes.length + 1}`).id;
  const got = scenes.mergeScenes(fromIds, into);
  const st = useApp.getState();
  if (!got) return st.showToast('Nothing to merge.');
  const names = got.from.map((f) => f.name).join(', ');
  const msg = `Merged ${names} into ${got.into.name}. Ctrl+Z brings ${got.from.length === 1 ? 'it' : 'them'} back.`;
  st.showToast(msg);
  setTimeout(() => useApp.getState().toast === msg && useApp.getState().showToast(null), 4000);
}

/** A menu row with a flyout of scenes (every scene but `except`), then New scene… if `onNew`. */
export function ScenesFlyout({ label, title, except, onPick, onNew, testId, disabled }: { label: string; title: string; except: string[]; onPick: (id: string) => void; onNew?: () => void; testId: string; disabled?: boolean }) {
  const list = useScenes((s) => s.scenes);
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const sub = useRef<HTMLDivElement>(null);
  const [side, setSide] = useState<{ left?: string; right?: string; top: number }>({ left: '100%', top: -6 });
  useLayoutEffect(() => {
    if (!open || !wrap.current || !sub.current) return;
    const w = wrap.current.getBoundingClientRect();
    const r = sub.current.getBoundingClientRect();
    const top = Math.min(-6, window.innerHeight - 8 - r.height - w.top);
    setSide(w.right + r.width + 4 > window.innerWidth ? { right: '100%', top } : { left: '100%', top });
  }, [open]);
  const others = list.filter((s) => !except.includes(s.id));
  const off = disabled || (!others.length && !onNew);
  return (
    <div className="ctx-sub-wrap" ref={wrap} onMouseEnter={() => !off && setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button role="menuitem" aria-haspopup="menu" aria-expanded={open} disabled={off} className={open ? 'open' : undefined} onClick={() => setOpen((o) => !o)} title={title} data-testid={testId}>
        <span>{label}</span>
        <ChevronRight size={13} className="ctx-sub-arrow" />
      </button>
      {open && (
        <div ref={sub} className="menu-list ctx-sub" style={{ left: side.left ?? 'auto', right: side.right ?? 'auto', top: side.top }} role="menu" data-testid={`${testId}-menu`}>
          {others.map((s) => (
            <button key={s.id} role="menuitem" className="clip" onClick={() => onPick(s.id)} title={s.name}>
              <span>{s.name}</span>
              <em>{s.items.length}</em>
            </button>
          ))}
          {onNew && others.length > 0 && <div className="menu-sep" />}
          {onNew && (
            <button role="menuitem" onClick={onNew} data-testid={`${testId}-new`}>
              <span>New scene…</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** "Copy to scene ›": every other scene by name, then New scene…, opening to the side. */
export function CopyToSceneItem({ ids, onDone }: { ids: string[]; onDone: () => void }) {
  const activeId = useScenes((s) => s.activeId);
  const go = (to: string | null) => {
    copyToSceneAndSay(ids, to);
    onDone();
  };
  return <ScenesFlyout label="Copy to scene" title="Copy them, with everything in them, into another scene, where they stand now" except={activeId ? [activeId] : []} onPick={go} onNew={() => go(null)} testId="mm-copy-to-scene" />;
}

/** A right-click menu at a screen point: closes on a click elsewhere, Escape
 *  or leaving the window, and stays on screen. Its clicks don't reach the row under it. */
export function ContextMenu({ at, onClose, width, testId, children }: { at: { x: number; y: number }; onClose: () => void; width: number; testId: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: at.x, top: at.y });
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const off = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== 'Escape') return;
      if (e.type === 'pointerdown' && box.current?.contains(e.target as Node)) return;
      close.current();
    };
    window.addEventListener('pointerdown', off, true);
    window.addEventListener('keydown', off, true);
    window.addEventListener('blur', off);
    return () => {
      window.removeEventListener('pointerdown', off, true);
      window.removeEventListener('keydown', off, true);
      window.removeEventListener('blur', off);
    };
  }, []);
  useLayoutEffect(() => {
    if (!box.current) return;
    const r = box.current.getBoundingClientRect();
    setPos({ left: Math.max(8, Math.min(at.x, window.innerWidth - r.width - 8)), top: Math.max(8, Math.min(at.y, window.innerHeight - r.height - 8)) });
  }, [at]);
  return createPortal(
    <div
      ref={box}
      className="menu-list mat-menu"
      style={{ position: 'fixed', left: pos.left, top: pos.top, right: 'auto', width }}
      role="menu"
      data-testid={testId}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {children}
    </div>,
    document.body,
  );
}

/** Right-click a scene row: Open, Merge into ›, Merge into this scene ›,
 *  Duplicate, Rename, Export as .simscene…, Delete. With several scene rows
 *  picked (and this one among them): Merge N scenes, into the top one. */
export function SceneRowMenu({ scene, at, onClose, onRename, onDelete }: { scene: SimScene; at: { x: number; y: number }; onClose: () => void; onRename: () => void; onDelete: () => void }) {
  const activeId = useScenes((s) => s.activeId);
  const list = useScenes((s) => s.scenes);
  const picks = useScenes((s) => s.scenePicks ?? []);
  const open = scene.id === activeId;
  const run = (f: () => void) => () => {
    onClose();
    f();
  };
  const merge = (from: string[], into: string | null) => () => {
    onClose();
    mergeAndSay(from, into);
  };
  const many = picks.length > 1 && picks.includes(scene.id) ? list.filter((s) => picks.includes(s.id)) : null;
  if (many) {
    const [top, ...rest] = many;
    const all = many.map((s) => s.id);
    return (
      <ContextMenu at={at} onClose={onClose} width={260} testId="scene-row-menu">
        <button role="menuitem" onClick={merge(rest.map((s) => s.id), top.id)} title={`${rest.map((s) => s.name).join(', ')} go into ${top.name}, a group each, and are removed (Ctrl+Z brings them back)`} data-testid="srm-merge-picked">
          <span>Merge {many.length} scenes into {top.name}</span>
        </button>
        <ScenesFlyout label={`Merge ${many.length} scenes into`} title="Pick the scene they all go into" except={all} onPick={(id) => merge(all, id)()} onNew={merge(all, null)} testId="srm-merge-picked-into" />
        <div className="menu-sep" />
        <button role="menuitem" onClick={run(() => useScenes.setState({ scenePicks: [] }))} data-testid="srm-unpick">
          <span>Unpick scenes</span>
        </button>
      </ContextMenu>
    );
  }
  return (
    <ContextMenu at={at} onClose={onClose} width={250} testId="scene-row-menu">
      <button role="menuitem" disabled={open} onClick={run(() => scenes.open(scene.id))} title={open ? 'This is the open scene' : 'Open this scene'} data-testid="srm-open">
        <span>Open</span>
      </button>
      <div className="menu-sep" />
      <ScenesFlyout
        label="Merge into"
        title={`${scene.name} goes into the scene you pick, as one group, and is removed (Ctrl+Z brings it back)`}
        except={[scene.id]}
        disabled={!scene.items.length}
        onPick={(id) => merge([scene.id], id)()}
        onNew={merge([scene.id], null)}
        testId="srm-merge-into"
      />
      <ScenesFlyout
        label="Merge into this scene"
        title={`The scene you pick comes into ${scene.name} as one group, and is removed (Ctrl+Z brings it back)`}
        except={[scene.id, ...list.filter((s) => !s.items.length).map((s) => s.id)]}
        onPick={(id) => merge([id], scene.id)()}
        testId="srm-merge"
      />
      <div className="menu-sep" />
      <button role="menuitem" onClick={run(() => scenes.duplicate(scene.id))} title="A copy of this scene, opened" data-testid="srm-duplicate">
        <span>Duplicate</span>
      </button>
      <button role="menuitem" onClick={run(onRename)} title="Rename this scene (or double-click its name)" data-testid="srm-rename">
        <span>Rename</span>
      </button>
      <div className="menu-sep" />
      <button role="menuitem" onClick={run(() => void exportScene(scene))} title={`Save this scene and its forms as its own file (${SCENE_EXT})`} data-testid="srm-export">
        <span>Export as {SCENE_EXT}…</span>
      </button>
      <div className="menu-sep" />
      <button role="menuitem" onClick={run(onDelete)} title="Delete this scene from the file" data-testid="srm-delete">
        <span>Delete</span>
      </button>
    </ContextMenu>
  );
}
