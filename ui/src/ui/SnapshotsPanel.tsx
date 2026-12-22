// Snapshots tab, right panel: this project's snapshots (saved inside its
// file), the last few from anywhere else (Recent), and in the browser preview
// the runs made by the command-line solver.

import { upgradeSettings } from '../model/presets';
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { ArchiveRestore, Camera, ChevronDown, ChevronRight, Clapperboard, Film, SlidersHorizontal } from 'lucide-react';
import { DeleteFormDialog, FormScreen } from './FormCard';
import { useApp } from '../state/store';
import { finishOf, guardFormFinish, openForm } from '../state/formFinish';
import { RECENT_LIMIT, fileSnapshots, library, recentSnapshots, useLibrary } from '../library/library';
import { saveProject } from '../io/project';
import { checkShapes } from '../model/shapes';
import type { Snapshot } from '../library/db';
import type { OnScreen } from './exports';
import { ExportTab, PanelTabs } from './ExportTab';
import { ContextMenu, ScenesFlyout } from './SceneMenus';
import { scenes, useScenes } from '../state/scenes';
import { solids } from '../state/solids';

/** Put forms into a scene (null: a new one), open it in Scenes and say so (session 50, Guy). */
export async function addFormsToScene(forms: Snapshot[], sceneId: string | null) {
  if (!forms.length) return;
  if (sceneId) scenes.open(sceneId);
  const sc = sceneId ? useScenes.getState().scenes.find((x) => x.id === sceneId) : scenes.create();
  if (!sc) return;
  for (const f of forms) await scenes.addForm(f);
  const st = useApp.getState();
  st.setMode('render');
  const msg = forms.length === 1 ? `Added “${forms[0].name}” to ${sc.name}` : `Added ${forms.length} forms to ${sc.name}`;
  st.showToast(msg);
  setTimeout(() => useApp.getState().toast === msg && useApp.getState().showToast(null), 3000);
}

interface RunEntry {
  name: string;
  frames: number;
  done: boolean;
}

/** Apply a snapshot's settings to whatever is on the board (shape untouched). */
export function applySettings(snap: Snapshot) {
  const st = useApp.getState();
  st.updateSettings(upgradeSettings(snap.settings), null);
  st.setMode('inflate');
  st.showToast(`Settings from "${snap.name}" applied to your shape, press Re-run to inflate with them.`);
}

/** Put a snapshot's shape and settings back on the board (replaces it; Ctrl+Z undoes). */
export function restoreAll(snap: Snapshot) {
  const st = useApp.getState();
  // A form made in 3D brings its solids back (and Draw in 3D); one made in 2D, its shapes.
  if (snap.solids) solids.load({ ...snap.solids, dim: '3d' });
  else {
    solids.setDim('2d');
    st.commit(checkShapes(snap.shapes).shapes);
  }
  st.select([]);
  st.updateSettings(upgradeSettings(snap.settings), null);
  // The form's material comes with its recipe: it becomes the workbench finish.
  const material = finishOf(useApp.getState());
  st.setMode('inflate');
  useApp.setState(material);
  setTimeout(() => useApp.getState().requestFit(), 0);
  st.showToast(`Restored the shape and settings of "${snap.name}", press Re-run to inflate. Ctrl+Z brings your previous shape back.`);
}

/** Open a snapshot with its own finish (Guy: a gold one opens gold). A
 *  changed material on the form open now is asked about first. */
function openSnapshot(snap: Snapshot) {
  const v = useLibrary.getState().view;
  if (v?.kind === 'snapshot' && v.id === snap.id) return;
  guardFormFinish(() => openForm(snap));
}

function SnapshotCard({ snap, active, fromFile, onRestore, onPick, onMenu }: { snap: Snapshot; active: boolean; fromFile: boolean; onRestore: (s: Snapshot) => void; onPick: (e: MouseEvent) => boolean; onMenu: (e: MouseEvent) => void }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(snap.name);
  const [deleting, setDeleting] = useState(false);
  return (
    <li
      className={`snap${active ? ' on' : ''}`}
      onClick={(e) => onPick(e) && openSnapshot(snap)}
      onContextMenu={(e) => {
        e.preventDefault();
        onMenu(e);
      }}
      data-testid="snapshot-card"
    >
      <FormScreen
        snap={snap}
        fromFile={fromFile}
        onDelete={() => setDeleting(true)}
        name={
          editing ? (
            <input
              className="snap-name-input"
              value={name}
              autoFocus
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => setName(e.target.value)}
              onBlur={() => {
                setEditing(false);
                if (name.trim() && name !== snap.name) void library.rename(snap.id, name.trim());
              }}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                if (e.key === 'Escape') {
                  setName(snap.name);
                  setEditing(false);
                }
              }}
            />
          ) : (
            <span
              className="snap-name"
              title="Double-click to rename"
              onDoubleClick={(e) => {
                e.stopPropagation();
                setEditing(true);
              }}
            >
              {snap.name}
            </span>
          )
        }
      />
      <div className="snap-buttons" onClick={(e) => e.stopPropagation()}>
        <button
          className="snap-btn"
          title="Copy these settings onto the shape on the board now (your shape stays)"
          onClick={() => guardFormFinish(() => applySettings(snap))}
          data-testid="snap-apply"
        >
          <SlidersHorizontal size={12} /> Apply settings
        </button>
        <button
          className="snap-btn"
          disabled={!snap.shapes?.length && !snap.solids}
          title={
            snap.solids
              ? 'Replace the 3D drawing with this form’s solids and settings'
              : snap.shapes?.length
              ? 'Replace the board with this form’s shape and settings'
              : 'This form is from before shapes were saved with it, use Apply settings'
          }
          onClick={() => onRestore(snap)}
          data-testid="snap-restore"
        >
          <ArchiveRestore size={12} /> Restore shape + settings
        </button>
      </div>
      {deleting && <DeleteFormDialog form={snap} fromFile={fromFile} onClose={() => setDeleting(false)} />}
    </li>
  );
}

/** Replace the board? Asked only when the current work isn't saved. */
function RestoreDialog({ snap, onClose }: { snap: Snapshot; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="dialog-backdrop dim" onPointerDown={onClose}>
      <div className="dialog ask" onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Escape' && onClose()} data-testid="restore-dialog">
        <h3>Replace your current work?</h3>
        <p className="muted small">“{snap.name}” will replace the shape and settings on the board. Your current work isn’t saved.</p>
        <div className="dialog-actions">
          <button type="button" className="btn ghost" onClick={onClose} autoFocus>
            Cancel
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              restoreAll(snap);
              onClose();
            }}
            data-testid="restore-replace"
          >
            Replace
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const where = await saveProject('save');
                if (where) {
                  useApp.getState().showToast(`Saved to ${where}`);
                  restoreAll(snap);
                  onClose();
                }
              } catch (e) {
                useApp.getState().showToast(`Could not save: ${String((e as Error)?.message ?? e)}`);
              } finally {
                setBusy(false);
              }
            }}
            data-testid="restore-save"
          >
            Save first
          </button>
        </div>
      </div>
    </div>
  );
}

type PanelTab = 'forms' | 'export';

export function SnapshotsPanel({ runsAvailable, onScreen }: { runsAvailable: boolean; onScreen: () => OnScreen | null }) {
  useLibrary((s) => s.snapshots); // re-render when they change
  const mine = fileSnapshots().reverse();
  const recent = recentSnapshots();
  const view = useLibrary((s) => s.view);
  const project = useApp((s) => s.project);
  const [asking, setAsking] = useState<Snapshot | null>(null);
  const onRestore = (snap: Snapshot) => guardFormFinish(() => (useApp.getState().project.dirty ? setAsking(snap) : restoreAll(snap)));
  // Picked forms (session 50): a click picks one and opens it, Ctrl-click adds
  // or drops one, Shift-click picks a run; Add to scene and the right-click
  // menu work on them all.
  const [picked, setPicked] = useState<string[]>([]);
  const anchor = useRef<string | null>(null);
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; ids: string[] } | null>(null);
  const [sceneList, setSceneList] = useState<{ x: number; y: number } | null>(null);
  const sceneList_ = useScenes((s) => s.scenes);
  const all = [...mine, ...recent];
  const openId = view?.kind === 'snapshot' ? view.id : null;
  const live = picked.filter((id) => all.some((f) => f.id === id));
  const formsOf = (ids: string[]) => ids.map((id) => all.find((f) => f.id === id)).filter((f): f is Snapshot => !!f);
  const targets = formsOf(live.length ? live : openId ? [openId] : []);
  const pickCard = (id: string) => (e: MouseEvent) => {
    if (e.ctrlKey || e.metaKey) {
      setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...(p.length ? p : openId ? [openId] : []), id]));
      anchor.current = id;
      return false;
    }
    if (e.shiftKey && anchor.current) {
      const a = all.findIndex((f) => f.id === anchor.current);
      const b = all.findIndex((f) => f.id === id);
      if (a >= 0 && b >= 0) {
        setPicked(all.slice(Math.min(a, b), Math.max(a, b) + 1).map((f) => f.id));
        return false;
      }
    }
    setPicked([id]);
    anchor.current = id;
    return true;
  };
  const menuFor = (id: string) => (e: MouseEvent) => {
    const ids = live.includes(id) ? live : [id];
    if (!live.includes(id)) {
      setPicked([id]);
      anchor.current = id;
    }
    setMenu({ at: { x: e.clientX, y: e.clientY }, ids });
  };
  const isOn = (id: string) => (live.length ? live.includes(id) : openId === id);
  const [runs, setRuns] = useState<RunEntry[]>([]);
  const [showRuns, setShowRuns] = useState(false);

  useEffect(() => {
    if (!runsAvailable || !showRuns) return;
    const refresh = () =>
      fetch('/api/runs', { cache: 'no-store' })
        .then((r) => r.json())
        .then(setRuns)
        .catch(() => setRuns([]));
    void refresh();
    const id = setInterval(refresh, 2000);
    return () => clearInterval(id);
  }, [runsAvailable, showRuns]);

  // Forms | Export (Render is its own mode now, session 35).
  const [tab, pick] = useState<PanelTab>('forms');
  const TABS: { id: PanelTab; label: string }[] = [
    { id: 'forms', label: 'Forms' },
    { id: 'export', label: 'Export' },
  ];

  return (
    <aside className="panel">
      <PanelTabs tabs={TABS} value={tab} onChange={pick} />
      {tab === 'export' && <ExportTab where="forms" onScreen={onScreen} />}
      {tab === 'forms' && (
        <>
          <section className="grow">
            <header className="panel-head">
              <h2>
                This file{' '}
                <span className="preset-name">· {project.path ? (project.path.split(/[\\/]/).pop() ?? project.name).replace(/\.(simflate|simform|simscene)$/i, '') : project.name}</span>
              </h2>
              <span className="value">{mine.length || ''}</span>
            </header>
            {mine.length === 0 ? (
              <div className="snap-empty">
                <Camera size={22} strokeWidth={1.4} />
                <p>
                  In <b>Inflate</b>, press <b>Save form</b> (or <b>S</b>) to save the piece exactly as it is on screen. Forms are saved inside this project’s
                  file.
                </p>
              </div>
            ) : (
              <ul className="snap-list">
                {mine.map((s) => (
                  <SnapshotCard key={s.id} snap={s} fromFile active={isOn(s.id)} onRestore={onRestore} onPick={pickCard(s.id)} onMenu={menuFor(s.id)} />
                ))}
              </ul>
            )}
            {recent.length > 0 && (
              <>
                <header className="panel-head snap-recent-head">
                  <h2>Recent</h2>
                  <span className="value" title={`The last ${RECENT_LIMIT} forms saved in this app, from any file`}>
                    {recent.length}
                  </span>
                </header>
                <ul className="snap-list">
                  {recent.map((s) => (
                    <SnapshotCard key={s.id} snap={s} fromFile={false} active={isOn(s.id)} onRestore={onRestore} onPick={pickCard(s.id)} onMenu={menuFor(s.id)} />
                  ))}
                </ul>
              </>
            )}
            {asking && <RestoreDialog snap={asking} onClose={() => setAsking(null)} />}
          </section>
          {menu && (
            <ContextMenu at={menu.at} onClose={() => setMenu(null)} width={210} testId="form-card-menu">
              <button
                role="menuitem"
                onClick={() => {
                  setMenu(null);
                  void addFormsToScene(formsOf(menu.ids), null);
                }}
                title="A new scene with these forms in it, opened in Scenes"
                data-testid="fcm-new-scene"
              >
                <span>{menu.ids.length > 1 ? `Add ${menu.ids.length} to new scene` : 'Add to new scene'}</span>
              </button>
              <ScenesFlyout
                label={menu.ids.length > 1 ? `Add ${menu.ids.length} to scene` : 'Add to scene'}
                title="Add to one of this file's scenes, beside what's there"
                except={[]}
                onPick={(id) => {
                  setMenu(null);
                  void addFormsToScene(formsOf(menu.ids), id);
                }}
                testId="fcm-to-scene"
              />
            </ContextMenu>
          )}
          {sceneList && (
            <ContextMenu at={sceneList} onClose={() => setSceneList(null)} width={220} testId="form-scene-list">
              {sceneList_.map((sc) => (
                <button
                  key={sc.id}
                  role="menuitem"
                  className="clip"
                  onClick={() => {
                    setSceneList(null);
                    void addFormsToScene(targets, sc.id);
                  }}
                  title={sc.name}
                >
                  <span>{sc.name}</span>
                  <em>{sc.items.length}</em>
                </button>
              ))}
              {sceneList_.length > 0 && <div className="menu-sep" />}
              <button
                role="menuitem"
                onClick={() => {
                  setSceneList(null);
                  void addFormsToScene(targets, null);
                }}
                data-testid="form-scene-list-new"
              >
                <span>New scene</span>
              </button>
            </ContextMenu>
          )}
          <div className="panel-foot">
            <div className="foot-row split-btn">
              <button
                className="btn primary big"
                disabled={!targets.length}
                onClick={() => void addFormsToScene(targets, null)}
                title={targets.length ? 'Put the picked form(s) in a new scene and open it (Ctrl / Shift-click to pick several)' : 'Pick a form first'}
                data-testid="forms-add-to-scene"
              >
                <Clapperboard size={16} /> {targets.length > 1 ? `Add ${targets.length} to new scene` : 'Add to new scene'}
                {/* One button; the chevron at its right end picks the scene (Guy, session 50: no split). */}
                <span
                  className="split-arrow"
                  role="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (!targets.length) return;
                    const r = (e.currentTarget as HTMLElement).closest('button')!.getBoundingClientRect();
                    setSceneList({ x: r.right - 220, y: r.top - 8 - 34 * (sceneList_.length + 1) - 12 });
                  }}
                  title="Choose which scene: one of this file's, or a new one"
                  data-testid="forms-add-to-scene-pick"
                >
                  <ChevronDown size={16} />
                </span>
              </button>
            </div>
          </div>

          {runsAvailable && (
            <section>
              <button className="disclosure" onClick={() => setShowRuns(!showRuns)}>
                {showRuns ? <ChevronDown size={14} /> : <ChevronRight size={14} />} Test runs (command line)
              </button>
              {showRuns && (
                <ul className="shape-list runs">
                  {runs.map((r) => (
                    <li
                      key={r.name}
                      className={view?.kind === 'run' && view.id === r.name ? 'on' : ''}
                      onClick={() => library.openRun(r.name)}
                      data-testid={`run-${r.name}`}
                    >
                      <Film size={14} strokeWidth={1.6} />
                      <span className="name">{r.name}</span>
                      <span className="size">{r.done ? `${r.frames} fr` : 'running…'}</span>
                    </li>
                  ))}
                  {!runs.length && <p className="muted small">None yet: double-click “Run test shapes.cmd”.</p>}
                </ul>
              )}
            </section>
          )}
        </>
      )}
    </aside>
  );
}
