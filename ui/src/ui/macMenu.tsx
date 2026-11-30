// The Mac's own menu bar (Apple's guidelines): on macOS the desktop app's
// File and Edit live there, not in the window. This sends their items to
// src-tauri/src/macmenu.rs and runs the same actions as the in-window menus
// (TopBar's FileMenu / EditMenu) when one is picked.
//
// Shortcuts don't run twice: the webview sees a Cmd key first, and only one
// App's key handler leaves alone reaches the menu (wry). Items whose keys App
// already handles (Duplicate, Group, Ungroup) replay that key, so the logic
// for each mode stays in one place.
import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { isDesktop } from '../io/files';
import { useApp } from '../state/store';
import { redoAny, undoAny } from '../state/sceneHistory';
import { clearRecent, useRecent } from '../io/recent';
import { nextRev } from '../io/project';
import { illustratorScale, onIllustratorScale, setIllustratorScale } from '../io/clipboard';
import { exportItems, onPackTextures, packTextures, runExport, setPackTextures, type OnScreen } from './exports';
import { useSettings } from './AiBar';
import { DiagnosticsDialog } from './Diagnostics';
import { useLibrary } from '../library/library';
import { useScenes } from '../state/scenes';
import { exportScene } from '../io/simfiles';
import { exportForm } from './FormCard';
import type { FileActions } from './TopBar';

function mainWindow() {
  try {
    return getCurrentWindow().label === 'main';
  } catch {
    return false;
  }
}

/** The desktop app on a Mac, in the person's own window: menus in the menu bar. */
export const macMenuBar = isDesktop && typeof navigator !== 'undefined' && /Mac/.test(navigator.userAgent) && mainWindow();

/** One item, as macmenu.rs reads it. No id: a separator. */
interface NativeItem {
  id?: string;
  label?: string;
  accel?: string;
  disabled?: boolean;
  checked?: boolean;
  items?: NativeItem[];
  native?: 'cut' | 'copy' | 'paste' | 'select_all';
}

const SEP: NativeItem = {};

const editable = () => {
  const a = document.activeElement;
  return a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement || (a instanceof HTMLElement && a.isContentEditable);
};

/** Replays a Cmd shortcut to App's key handler (synthetic, so never back to the menu). */
const replayKey = (key: string, shift = false) => window.dispatchEvent(new KeyboardEvent('keydown', { key, metaKey: true, shiftKey: shift, bubbles: true, cancelable: true }));

/** Sends the menu bar's items and handles its clicks. Renders only the About window. */
export function MacMenu({ files, onScreen }: { files: FileActions; onScreen: () => OnScreen | null }) {
  const [about, setAbout] = useState(false);
  const mode = useApp((s) => s.mode);
  const selected = useApp((s) => s.selected);
  const shapes = useApp((s) => s.shapes);
  const rev = useApp((s) => s.project.rev);
  const current = useApp((s) => s.project.path);
  const showToast = useApp((s) => s.showToast);
  const recent = useRecent((s) => s.list);
  const [tex, setTex] = useState(packTextures);
  useEffect(() => onPackTextures(() => setTex(packTextures())), []);
  const [illus, setIllus] = useState(illustratorScale);
  useEffect(() => onIllustratorScale(() => setIllus(illustratorScale())), []);
  const st = useApp.getState;
  const shapeMode = mode === 'shape';
  const anySelected = selected.length > 0;

  // Each item's action, by id (rebuilt with the items; the listener reads the latest).
  const run: Record<string, () => void> = {
    about: () => setAbout(true),
    help: () => setAbout(true),
    settings: () => useSettings.setState({ open: true }),
    new: files.newProject,
    open: () => void files.open(),
    save: () => void files.save('save'),
    saveAs: () => void files.save('as'),
    saveRev: () => void files.save('rev'),
    import: () => void files.importOutline(),
    clearRecent,
    textures: () => {
      setPackTextures(!tex);
      showToast(tex ? 'Exports now save plain materials, no textures.' : 'Exports now package the baked textures (GLB, OBJ, DAE).');
    },
    // In a text field the Mac's Cmd+Z undoes the typing, as everywhere.
    undo: () => (editable() ? void document.execCommand('undo') : !document.querySelector('.dialog-backdrop') && undoAny()),
    redo: () => (editable() ? void document.execCommand('redo') : !document.querySelector('.dialog-backdrop') && redoAny()),
    illustrator: () => {
      const next = illus === 'dxf' ? 'real' : 'dxf';
      setIllustratorScale(next);
      showToast(next === 'dxf' ? "Illustrator pastes now read Illustrator's numbers as mm (for DXFs opened in Illustrator)." : 'Illustrator pastes now come in at real size.');
    },
    duplicate: () => replayKey('d'),
    delete: () => st().deleteSelected(),
    group: () => replayKey('g'),
    ungroup: () => replayKey('g', true),
    selectNone: () => st().select([]),
  };

  const recentItems: NativeItem[] = recent
    .filter((r) => r.path !== current)
    .slice(0, 20)
    .map((r, i) => {
      run[`recent${i}`] = () => void files.openRecent(r);
      return { id: `recent${i}`, label: `${r.name} Rev ${r.rev}` };
    });
  if (recentItems.length) recentItems.push(SEP, { id: 'clearRecent', label: 'Clear Menu' });

  // Export ›, following the tab, as the in-window File menu (TopBar's FileMenu, session 48):
  // Forms gives this form as a .simform, Scenes this scene as a .simscene, then the 3D files.
  const view = useLibrary((s) => s.view);
  const form = useLibrary((s) => (view?.kind === 'snapshot' ? s.snapshots.find((x) => x.id === view.id) : undefined));
  const openScene = useScenes((s) => s.scenes.find((x) => x.id === s.activeId));
  run.exportForm = () => form && void exportForm(form);
  run.exportScene = () => openScene && void exportScene(openScene);
  run.sceneExports = () => showToast('The whole scene exports from Scenes → Export (right panel).');
  const simflateItem: NativeItem[] =
    mode === 'snapshots'
      ? [{ id: 'exportForm', label: 'Simflate Form (.simform)…', disabled: !form }]
      : mode === 'render'
        ? [{ id: 'exportScene', label: 'Simflate Scene (.simscene)…', disabled: !openScene }]
        : [];
  const threeD: NativeItem[] =
    mode === 'render'
      ? [{ id: 'sceneExports', label: 'KeyShot, SketchUp, Rhino, OBJ… (Scenes → Export)' }]
      : exportItems(onScreen, showToast)
          .filter((it) => it.label !== 'PNG image')
          .map((it, i) => {
            run[`export${i}`] = () => void runExport(it, showToast);
            return { id: `export${i}`, label: `${it.label}…`, disabled: it.disabled };
          });
  const exportList: NativeItem[] = [...simflateItem, ...(simflateItem.length ? [SEP] : []), ...threeD, SEP, { id: 'textures', label: 'Package Textures (GLB, OBJ, DAE)', checked: tex }];

  const file: NativeItem[] = [
    { id: 'new', label: 'New Project', accel: 'Cmd+N' },
    { id: 'open', label: 'Open…', accel: 'Cmd+O' },
    { label: 'Open Recent', items: recentItems, disabled: !recentItems.length },
    SEP,
    { id: 'save', label: 'Save', accel: 'Cmd+S' },
    { id: 'saveAs', label: 'Save As…', accel: 'Cmd+Shift+S' },
    { id: 'saveRev', label: current ? `Save as Rev ${nextRev(rev)}` : 'Save as Next Revision' },
    SEP,
    { id: 'import', label: 'Import…', accel: 'Cmd+I' },
    { label: 'Export', items: exportList },
  ];

  const edit: NativeItem[] = [
    { id: 'undo', label: 'Undo', accel: 'Cmd+Z' },
    { id: 'redo', label: 'Redo', accel: 'Cmd+Shift+Z' },
    SEP,
    { native: 'cut' },
    { native: 'copy' },
    { native: 'paste' },
    { id: 'illustrator', label: `Illustrator Pastes: ${illus === 'dxf' ? 'DXF mm (×2.83)' : 'Real Size'}` },
    SEP,
    { id: 'duplicate', label: 'Duplicate', accel: 'Cmd+D', disabled: !((shapeMode && anySelected) || mode === 'render') },
    { id: 'delete', label: 'Delete', disabled: !shapeMode || !anySelected },
    { native: 'select_all' },
    { id: 'group', label: 'Group', accel: 'Cmd+G', disabled: !shapeMode || selected.length < 2 },
    { id: 'ungroup', label: 'Ungroup', accel: 'Cmd+Shift+G', disabled: !shapeMode || !shapes.some((s) => s.group && selected.includes(s.id)) },
    SEP,
    { id: 'selectNone', label: 'Select None', disabled: !shapeMode || !anySelected },
  ];

  const runRef = useRef(run);
  runRef.current = run;

  // Send the items when they change (not on every render).
  const spec = JSON.stringify({ file, edit });
  useEffect(() => {
    invoke('mac_menu_set', { spec: JSON.parse(spec) }).catch((e) => console.warn('Mac menu:', e));
  }, [spec]);

  // A picked item (or its shortcut) comes back as "menu" with its id.
  useEffect(() => {
    const off = listen<string>('menu', (e) => runRef.current[e.payload]?.());
    return () => void off.then((f) => f());
  }, []);

  // The Mac's own Cut / Copy / Paste picked from the menu with the mouse, off
  // any text field or selected text: the board's shapes or the scene's items,
  // as their keys. (A key App already took never gets here: it stops the copy.)
  useEffect(() => {
    const bridge = (key: string) => () => {
      if (editable() || document.getSelection()?.isCollapsed === false) return;
      replayKey(key);
    };
    const handlers = [['copy', bridge('c')], ['cut', bridge('x')], ['paste', bridge('v')]] as const;
    for (const [ev, h] of handlers) document.addEventListener(ev, h);
    return () => {
      for (const [ev, h] of handlers) document.removeEventListener(ev, h);
    };
  }, []);

  return about ? <DiagnosticsDialog onClose={() => setAbout(false)} /> : null;
}
