// Top bar, laid out like a desktop app: File, Edit, New / Open / Save and
// undo / redo at the top left, the Draft / Inflate / Forms switch in the
// middle, the AI switch at the right (exports live on each mode's Export tab).

import { HistoryPanel, UndoList, useHistoryPanel } from './HistoryPanel';
import { redoAny, undoAny, useCanUndo } from '../state/sceneHistory';
import { guardFormFinish } from '../state/formFinish';
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Clapperboard, FolderOpen, Redo2, Save, SplinePointer, Undo2 } from 'lucide-react';
import { FormIcon, PressureDialIcon } from './icons';
import { useSim } from '../sim/simStore';
import { useInflateDone, wireInflateBadge } from '../sim/inflateBadge';
import { AiStatus, DevAccessDialog, SettingsButton, SettingsDialog } from './AiBar';
import { useApp, type Mode } from '../state/store';
import { useLibrary } from '../library/library';
import { useScenes } from '../state/scenes';
import { exportScene } from '../io/simfiles';
import { exportForm } from './FormCard';
import { exportItems, onPackTextures, packTextures, runExport, setPackTextures, type OnScreen } from './exports';
import { clearRecent, folderText, useRecent, whenText, type RecentProject } from '../io/recent';
import { nextRev } from '../io/project';
import { multiply, translate } from '../model/geometry';
import { newId, groupShapes, ungroupShapes } from '../model/shapes';
import { illustratorScale, onIllustratorScale, setIllustratorScale } from '../io/clipboard';
import { DiagnosticsDialog } from './Diagnostics';
import { FileOverview } from './FileOverview';
import { MacMenu, macMenuBar } from './macMenu';
import { isDesktop } from '../io/files';

export type { OnScreen } from './exports';

/** File actions (App owns them so the shortcuts and the menu share them). */
export interface FileActions {
  newProject: () => void;
  open: () => void | Promise<void>;
  importOutline: () => void | Promise<void>;
  save: (mode: 'save' | 'as' | 'rev') => void | Promise<void>;
  openRecent: (r: RecentProject) => void | Promise<void>;
  paste: () => void;
  copy: (cut: boolean) => void;
}

// Internal ids stay 'shape' / 'snapshots'; Guy's names are Draft and Forms.
const MODES: { id: Mode; label: string; icon: (p: { size?: number; strokeWidth?: number }) => React.ReactNode; title: string }[] = [
  // "Draw", not "Draft" (Guy, session 36): plainer, matches "drawing" everywhere, and
  // no clash with the Draft mesh quality. Icon: anchor-point edit (Pen is the pen tool's).
  { id: 'shape', label: 'Draw', icon: SplinePointer, title: 'Draw or import the flat outline' },
  { id: 'inflate', label: 'Inflate', icon: PressureDialIcon, title: 'Inflate it and watch' },
  { id: 'snapshots', label: 'Forms', icon: FormIcon, title: 'Saved forms' },
  { id: 'render', label: 'Scenes', icon: Clapperboard, title: 'Scenes: place forms together, light them, render pictures' },
];

/** The Draw / Inflate / Forms / Scenes switch, with a highlight that slides between them. */
function ModeSwitch() {
  const mode = useApp((s) => s.mode);
  const setMode = useApp((s) => s.setMode);
  const count = useLibrary((s) => s.snapshots.length);
  const running = useSim((s) => s.status === 'running' || s.status === 'meshing');
  const done = useInflateDone((s) => s.done);
  useEffect(wireInflateBadge, []);
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [pill, setPill] = useState<{ left: number; width: number } | null>(null);

  useLayoutEffect(() => {
    const measure = () => {
      const b = refs.current[mode];
      if (b) setPill({ left: b.offsetLeft, width: b.offsetWidth });
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [mode, count]);

  return (
    <nav className="modes" role="tablist">
      {pill && <span className="mode-pill" style={{ transform: `translateX(${pill.left}px)`, width: pill.width }} />}
      {MODES.map(({ id, label, icon: Icon, title }) => (
        <button
          key={id}
          ref={(el) => {
            refs.current[id] = el;
          }}
          role="tab"
          aria-selected={mode === id}
          className={[mode === id ? 'on' : '', id === 'inflate' && running ? 'dial-running' : '', id === 'inflate' && done && !running ? 'dial-done' : ''].filter(Boolean).join(' ')}
          onClick={() => guardFormFinish(() => setMode(id), { toMode: id })}
          title={id === 'inflate' && running ? 'Inflating…' : id === 'inflate' && done && !running ? 'Inflation finished: click to see it' : title}
          data-testid={`mode-${id}`}
        >
          <Icon size={24} strokeWidth={1.5} />
          <span className="mode-label">{label}</span>
          {id === 'snapshots' && count > 0 && <span className="mode-count">{count}</span>}
        </button>
      ))}
    </nav>
  );
}

export function TopBar({ files, onScreen }: { files: FileActions; onScreen: () => OnScreen | null }) {
  const [canUndo, canRedo] = useCanUndo();
  const dirty = useApp((s) => s.project.dirty);
  const undo = undoAny;
  const redo = redoAny;
  const [about, setAbout] = useState(false);
  const openAbout = (e: React.MouseEvent) => {
    e.preventDefault();
    setAbout(true);
  };

  return (
    <header className="topbar">
      <div className="brand">
        {/* Session 48 (Guy): the window's title bar already says Simflate;
            the logo stays clickable, "About" says what it does. */}
        <button className="brand-btn" onClick={openAbout} onContextMenu={openAbout} title={`Simflate v${import.meta.env.VITE_APP_VERSION}: about, checks and problem reports`} aria-label="About Simflate" data-testid="about">
          <img className="brand-mark" src="/favicon.png" alt="" />
        </button>
        {about && <DiagnosticsDialog onClose={() => setAbout(false)} />}
        {/* A Mac has File and Edit in its own menu bar (macMenu.tsx). */}
        {macMenuBar ? <MacMenu files={files} onScreen={onScreen} /> : (
          <nav className="menubar" aria-label="Menus">
            <button className="menubar-btn" onClick={openAbout} title={`Simflate v${import.meta.env.VITE_APP_VERSION}: about, checks and problem reports`} data-testid="about-menu">
              About
            </button>
            <FileMenu files={files} onScreen={onScreen} />
            <EditMenu files={files} />
          </nav>
        )}
        <SettingsButton />
        <SettingsDialog />
        <DevAccessDialog />
        <HistoryPanel />
        <div className="undo-redo">
          <button className="icon-btn" onClick={() => void files.open()} title="Open a project (Ctrl+O)" data-testid="quick-open">
            <FolderOpen size={16} />
          </button>
          <button className={`icon-btn save-btn${dirty ? ' dirty' : ''}`} onClick={() => void files.save('save')} title={dirty ? 'Save (Ctrl+S): there are unsaved changes' : 'Save (Ctrl+S)'} data-testid="quick-save">
            <Save size={16} />
          </button>
          <span className="cb-sep" />
          <button
            className="icon-btn"
            onClick={undo}
            onContextMenu={(e) => {
              e.preventDefault();
              if (canUndo) useHistoryPanel.setState({ open: true });
            }}
            onPointerDown={(e) => {
              if (e.button !== 0 || !canUndo) return;
              const t = window.setTimeout(() => useHistoryPanel.setState({ open: true }), 500);
              const up = () => {
                clearTimeout(t);
                window.removeEventListener('pointerup', up);
              };
              window.addEventListener('pointerup', up);
            }}
            disabled={!canUndo}
            title="Undo (Ctrl+Z). Right-click or hold: the list of steps"
            data-testid="undo"
          >
            <Undo2 size={16} />
          </button>
          <button className="icon-btn" onClick={redo} disabled={!canRedo} title="Redo (Ctrl+Shift+Z)" data-testid="redo">
            <Redo2 size={16} />
          </button>
        </div>
        <ProjectName />
      </div>
      <ModeSwitch />
      <div className="topbar-right">
        <AiStatus />
      </div>
    </header>
  );
}

function ProjectName() {
  const p = useApp((s) => s.project);
  const [overview, setOverview] = useState(false);
  const fileName = p.path ? (p.path.split(/[\\/]/).pop() ?? p.name).replace(/\.(simflate|simform|simscene)$/i, '') : p.name;
  // The file's name in the Windows title bar too (Guy, session 50), with a dot
  // while there are unsaved changes. Main window only: AI windows keep theirs.
  useEffect(() => {
    if (!isDesktop) return;
    void import('@tauri-apps/api/window').then(({ getCurrentWindow }) => {
      const w = getCurrentWindow();
      if (w.label === 'main') void w.setTitle(`${p.dirty ? '● ' : ''}${fileName} · Simflate`).catch(() => {});
    });
  }, [fileName, p.dirty]);
  return (
    <>
      <span
        className="project-name clickable"
        title={`${p.path ?? 'Not saved yet'}\nClick for the file overview`}
        onClick={() => setOverview(true)}
        data-testid="project-name"
      >
        {/* The file's own name as it is on disk (Guy, session 50: any ending, v2, A …, one colour). */}
        {fileName}
        {p.dirty && <i className="dirty-dot" title="Unsaved changes" />}
      </span>
      {overview && <FileOverview onClose={() => setOverview(false)} />}
    </>
  );
}

interface MenuItem {
  label: string;
  hint: string;
  run: () => void;
  sep?: boolean;
  disabled?: boolean;
  /** A small heading above this item (e.g. "Recent projects"). */
  head?: string;
  title?: string;
  /** One line: a long label ends in "…" (Recent projects; full path in the tooltip). */
  clip?: boolean;
  /** Opens to the side on hover (as KeyShot's Edit → Undo list); gets a "close the menu" callback. */
  flyout?: (close: () => void) => ReactNode;
}

/** A menu (File, Edit at the top left; `right`: one at the right, e.g. the
 *  outline export): opens under its button, closes on any click outside. */
function Menu({ title, items, note, testId, right, buttonClass, tip, access }: { title: ReactNode; items: MenuItem[]; note?: string; testId: string; right?: boolean; buttonClass?: string; tip?: string; /** Alt + this letter opens it (Windows standard, session 48). */ access?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, []);
  // Alt + letter opens the menu with its first item focused.
  useEffect(() => {
    if (!access) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === access) {
        e.preventDefault();
        setOpen(true);
        requestAnimationFrame(() => list.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus());
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [access]);
  // In an open menu: arrows move, Esc closes (Enter / Space run the focused item).
  const onListKey = (e: React.KeyboardEvent) => {
    const btns = Array.from(list.current?.querySelectorAll<HTMLButtonElement>('.menu-row > button:not(:disabled), .menu-fly > button:not(:disabled)') ?? []);
    const at = btns.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      btns[(at + step + btns.length) % btns.length]?.focus();
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      btns[e.key === 'Home' ? 0 : btns.length - 1]?.focus();
    }
  };
  return (
    <div className={right ? 'menu' : 'menu left'} ref={ref}>
      <button className={`${buttonClass ?? 'menubar-btn'}${open ? ' on' : ''}`} onClick={() => setOpen(!open)} title={tip ?? (access ? `Alt+${access.toUpperCase()}` : undefined)} data-testid={testId}>
        {title}
      </button>
      {open && (
        <div className="menu-list" ref={list} onKeyDown={onListKey}>
          {items.map((it) => (
            <Fragment key={it.label}>
              {it.sep && <hr className="menu-hr" />}
              {it.head && <p className="menu-head">{it.head}</p>}
              <div className={it.flyout ? 'menu-fly' : 'menu-row'}>
                <button
                  className={it.clip ? 'clip' : undefined}
                  disabled={it.disabled}
                  title={it.title ?? it.label}
                  onClick={() => {
                    setOpen(false);
                    it.run();
                  }}
                >
                  <span>{it.label}</span>
                  <em>{it.flyout && !it.disabled ? '›' : it.hint}</em>
                </button>
                {it.flyout && !it.disabled && <div className="menu-flyout">{it.flyout(() => setOpen(false))}</div>}
              </div>
            </Fragment>
          ))}
          {note && <p className="menu-note">{note}</p>}
        </div>
      )}
    </div>
  );
}

function EditMenu({ files }: { files: FileActions }) {
  const [canUndo, canRedo] = useCanUndo();
  const shapeMode = useApp((s) => s.mode === 'shape');
  const anySelected = useApp((s) => s.selected.length > 0);
  const anyShapes = useApp((s) => s.shapes.length > 0);
  const showToast = useApp((s) => s.showToast);
  const [illus, setIllus] = useState(illustratorScale);
  useEffect(() => onIllustratorScale(() => setIllus(illustratorScale())), []);
  const st = useApp.getState;
  const duplicate = () => {
    const { shapes, selected, commit, select } = st();
    const copies = shapes.filter((s) => selected.includes(s.id)).map((s) => ({ ...s, id: newId(), name: `${s.name} copy`, matrix: multiply(translate(20, -20), s.matrix) }));
    commit([...shapes, ...copies]);
    select(copies.map((c) => c.id));
  };
  const items: MenuItem[] = [
    { label: 'Undo', hint: 'Ctrl+Z', run: undoAny, disabled: !canUndo, title: "Undo one step (Ctrl+Z); hover for the list, yours and the AI's", flyout: (close) => <UndoList done={close} /> },
    { label: 'Redo', hint: 'Ctrl+Y', run: redoAny, disabled: !canRedo, title: 'Redo (Ctrl+Y or Ctrl+Shift+Z)' },
    { label: 'Cut', hint: 'Ctrl+X', run: () => files.copy(true), disabled: !shapeMode || !anySelected, sep: true },
    { label: 'Copy', hint: 'Ctrl+C', run: () => files.copy(false), disabled: !shapeMode || !anySelected },
    { label: 'Paste', hint: 'Ctrl+V', run: files.paste, title: 'Shapes copied here, or in Illustrator or Word' },
    {
      label: `Illustrator pastes: ${illus === 'dxf' ? 'DXF mm (×2.83)' : 'real size'}`,
      hint: 'switch',
      title: "Real size: as Illustrator holds it. DXF mm: for a DXF opened in Illustrator, which reads each DXF unit as a point: its numbers are read as mm (2.83× bigger).",
      run: () => {
        const next = illus === 'dxf' ? 'real' : 'dxf';
        setIllustratorScale(next);
        showToast(next === 'dxf' ? "Illustrator pastes now read Illustrator's numbers as mm (for DXFs opened in Illustrator)." : 'Illustrator pastes now come in at real size.');
      },
    },
    { label: 'Duplicate', hint: 'Ctrl+D', run: duplicate, disabled: !shapeMode || !anySelected, sep: true },
    { label: 'Delete', hint: 'Del', run: () => st().deleteSelected(), disabled: !shapeMode || !anySelected },
    { label: 'Select all', hint: 'Ctrl+A', run: () => st().select(st().shapes.map((s) => s.id)), disabled: !shapeMode || !anyShapes },
    {
      label: 'Group',
      hint: 'Ctrl+G',
      run: () => {
        const next = groupShapes(st().shapes, st().selected);
        if (next) st().commit(next);
      },
      disabled: !shapeMode || st().selected.length < 2,
    },
    {
      label: 'Ungroup',
      hint: 'Ctrl+Shift+G',
      run: () => {
        const next = ungroupShapes(st().shapes, st().selected);
        if (next) st().commit(next);
      },
      disabled: !shapeMode || !st().shapes.some((s) => s.group && st().selected.includes(s.id)),
      sep: true,
    },
    { label: 'Select none', hint: 'Esc', run: () => st().select([]), disabled: !shapeMode || !anySelected },
  ];
  return <Menu title="Edit" items={items} testId="edit-menu" access="e" />;
}

function FileMenu({ files, onScreen }: { files: FileActions; onScreen: () => OnScreen | null }) {
  const rev = useApp((s) => s.project.rev);
  const saved = useApp((s) => !!s.project.path);
  const showToast = useApp((s) => s.showToast);
  const recent = useRecent((s) => s.list);
  const current = useApp((s) => s.project.path);
  const [tex, setTex] = useState(packTextures);
  useEffect(() => onPackTextures(() => setTex(packTextures())), []);
  // Session 48 (Guy): Open recent as a submenu with the longer list (Windows / Mac standard).
  const others = recent.filter((r) => r.path !== current);
  const recentItems: MenuItem[] = [
    {
      label: 'Open recent',
      hint: '',
      disabled: !others.length,
      run: () => {},
      flyout: (close) => <RecentList list={others} open={(r) => { close(); files.openRecent(r); }} clear={() => { close(); clearRecent(); }} />,
    },
  ];
  // Export ›, following the tab (session 48, Guy): Forms gives this form as a
  // .simform first, Scenes this scene as a .simscene; then the 3D files of what
  // the 3D view shows (Scenes' own list stays in Scenes → Export).
  const mode = useApp((s) => s.mode);
  const view = useLibrary((s) => s.view);
  const form = useLibrary((s) => (view?.kind === 'snapshot' ? s.snapshots.find((x) => x.id === view.id) : undefined));
  const openScene = useScenes((s) => s.scenes.find((x) => x.id === s.activeId));
  const simflateItem: MenuItem[] =
    mode === 'snapshots'
      ? [{ label: 'Simflate form', hint: '.simform', title: 'This form as its own file: welds and materials kept', disabled: !form, run: () => form && void exportForm(form) }]
      : mode === 'render'
        ? [{ label: 'Simflate scene', hint: '.simscene', title: 'This scene as its own file: CAD models included', disabled: !openScene, run: () => openScene && void exportScene(openScene) }]
        : [];
  const threeD: MenuItem[] =
    mode === 'render'
      ? [{ label: 'KeyShot, SketchUp, Rhino, OBJ…', hint: 'Scenes → Export', run: () => showToast('The whole scene exports from Scenes → Export (right panel).') }]
      : exportItems(onScreen, showToast)
          .filter((it) => it.label !== 'PNG image')
          .map((it) => ({ label: it.label, hint: it.hint, disabled: it.disabled, run: () => void runExport(it, showToast) }));
  const exportList: MenuItem[] = [
    ...simflateItem,
    ...threeD.map((it, i) => ({ ...it, sep: i === 0 && simflateItem.length > 0 })),
    {
      label: `${tex ? '☑' : '☐'} Package textures`,
      hint: 'GLB, OBJ, DAE',
      sep: true,
      title: 'The finish and TIG weld baked into image maps, saved with the export. Off: plain stainless materials, quicker.',
      run: () => {
        setPackTextures(!tex);
        showToast(tex ? 'Exports now save plain materials, no textures.' : 'Exports now package the baked textures (GLB, OBJ, DAE).');
      },
    },
  ];
  const exports: MenuItem[] = [{ label: 'Export', hint: '', run: () => {}, flyout: (close) => <MenuList items={exportList} done={close} /> }];
  const items: MenuItem[] = [
    { label: 'New project', hint: 'Ctrl+N', run: files.newProject },
    { label: 'Open…', hint: 'Ctrl+O', run: () => void files.open() },
    ...recentItems,
    { label: 'Save', hint: 'Ctrl+S', run: () => void files.save('save'), sep: true },
    { label: 'Save as…', hint: 'Ctrl+Shift+S', run: () => void files.save('as') },
    { label: saved ? `Save as Rev ${nextRev(rev)}` : 'Save as next revision', hint: 'keeps the old one', run: () => void files.save('rev') },
    { label: 'Import…', hint: 'Ctrl+I', title: 'Add to this project: drawings (DXF, DWG, SVG, AI), .simflate (pick what comes in), .simform, .simscene', run: () => void files.importOutline(), sep: true },
    ...exports,
    // Windows standard (session 48): Exit last, as the window's X. A Mac quits from the Simflate menu.
    ...(isDesktop && !/Mac/.test(navigator.userAgent)
      ? [{ label: 'Exit', hint: 'Alt+F4', sep: true, run: () => void import('@tauri-apps/api/window').then((w) => w.getCurrentWindow().close()) }]
      : []),
  ];
  return <Menu title="File" items={items} testId="file-menu" access="f" note="Open starts from a .simflate, .simform or .simscene. Import adds drawings and Simflate files to this project. Export follows the tab you are in." />;
}

/** A submenu's rows (File → Export ›), styled as the menu's own. */
function MenuList({ items, done }: { items: MenuItem[]; done: () => void }) {
  return (
    <div className="menu-list sub" data-testid="export-submenu">
      {items.map((it) => (
        <Fragment key={it.label}>
          {it.sep && <hr className="menu-hr" />}
          <div className="menu-row">
            <button
              disabled={it.disabled}
              title={it.title ?? it.label}
              onClick={() => {
                done();
                it.run();
              }}
            >
              <span>{it.label}</span>
              <em>{it.hint}</em>
            </button>
          </div>
        </Fragment>
      ))}
    </div>
  );
}

/** File → Open recent: the recent projects, newest first, each with its folder. */
function RecentList({ list, open, clear }: { list: RecentProject[]; open: (r: RecentProject) => void; clear: () => void }) {
  return (
    <div className="recent-list" data-testid="recent-list">
      {list.map((r) => (
        <button key={r.path} className="recent-row" title={r.path} onClick={() => open(r)}>
          <span>
            <b>
              {r.name} <i>Rev {r.rev}</i>
            </b>
            <small>{folderText(r.path)}</small>
          </span>
          <em>{whenText(r.when)}</em>
        </button>
      ))}
      <hr className="menu-hr" />
      <button className="recent-row clear" onClick={clear}>
        Clear recent list
      </button>
    </div>
  );
}
