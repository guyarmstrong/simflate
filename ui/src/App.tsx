import { SqueezeBar } from './ui/squeeze';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { preloadMenus } from './ui/preloadMenus';
import { drawInOverlay } from './model/drawIn';
import { DrawInKey, DrawInSwitch } from './ui/DrawInButton';
import { createOutlines } from './model/text';
import { useDrawIn } from './sim/drawInRun';
import { Eye, EyeOff, Sparkles, X } from 'lucide-react';
import { useApp } from './state/store';
import { sim, useSim } from './sim/simStore';
import { captureThumbnail, fileSnapshots, library, useLibrary } from './library/library';
import { PRESETS, usesPlates } from './model/presets';
import { buildPieces } from './model/pieces';
import { Editor3D } from './editor/Editor3D';
import { SolidTopRow, SolidPanel, SolidTools } from './ui/SolidUI';
import { solids, useSolids } from './state/solids';
import { appHooks } from './mcp/hooks';
// Endless packs follow the dome from the start, whichever tab is open (s76).
import './state/endlessPack';
import { boxCenter, boxHeight, boxOf, boxWidth, fmt, multiply, scaleAbout, translate, type Vec2 } from './model/geometry';
import { DXF_IN_ILLUSTRATOR, illustratorScale, setIllustratorScale, type IllustratorScale } from './io/clipboard';
import { newId, roleOf, shapesBox, type Shape, groupShapes, ungroupShapes } from './model/shapes';
import { guessChoices, remember } from './io/lineTypes';
import { LineTypesDialog, applyChoices } from './ui/LineTypesDialog';
import { Import3DDialog } from './ui/Import3DDialog';
import { transformSelected } from './model/transform';
import { importSummary, isDesktop, outlineFileText, readOutlineText, renderGeometry } from './io/files';
import { exportOutlines } from './io/solidUv';
import { isProjectName, loadProject, newProject, pickFile, saveProject } from './io/project';
import { okToLeave } from './io/unsaved';
import { bringIn, readProjectParts, type ProjectParts } from './io/simfiles';
import { ImportProjectDialog } from './ui/ImportProject';
import { Editor2D, board } from './editor/Editor2D';
import { copyShapes, ownShapes, pastedSvg, readClipboard } from './io/clipboard';
import { forgetRecent, readRecent, type RecentProject } from './io/recent';
import { Viewport3D } from './viewer/Viewport3D';
import { TopBar, type OnScreen } from './ui/TopBar';
import { NumField } from './ui/controls';
import { ControlBar, ToolPalette } from './ui/ShapeTools';
import { ShapePanel } from './ui/ShapePanel';
import { InflatePanel } from './ui/InflatePanel';
import { SnapshotsPanel } from './ui/SnapshotsPanel';
import { FormFinishDialog } from './ui/FormFinishDialog';
import { RenderPanel, SceneViewLabel } from './ui/RenderPanel';
import { FitViewButton, fitView } from './ui/FitViewButton';
import { MaterialMenu } from './ui/MaterialMenu';
import { scenes, useScenes } from './state/scenes';
import { useStudio } from './state/studio';
import { modelTemplate, useModels } from './state/models';
import { redoAny, undoAny } from './state/sceneHistory';
import type { PartView } from './viewer/Viewport3D';
import { Segmented } from './ui/controls';
import { guardFormFinish } from './state/formFinish';
import { LibraryTimeline, LiveTimeline, stepFrame } from './ui/Timeline';
import { ContactButton, LookPalette } from './ui/LookPalette';
import { SceneMaterials } from './ui/SceneMaterials';
import { GpuSwitch } from './ui/GpuSwitch';
import type { PlateView } from './viewer/drawing3d';
import { plateLoops } from './model/areas';

void library.load();
// Scenes' menus drawn in the background while Simflate is left alone (s77, Guy).
preloadMenus();

export function App() {
  const mode = useApp((s) => s.mode);
  const shapes = useApp((s) => s.shapes);
  const settings = useApp((s) => s.settings);
  const showPlates = useApp((s) => s.showPlates);
  const toast = useApp((s) => s.toast);
  const toastActions = useApp((s) => s.toastActions);
  const simError = useSim((s) => s.error);
  const simStatus = useSim((s) => s.status);
  const drawInBusy = useDrawIn((s) => s.busy);
  const smooth = useApp((s) => s.smooth);
  const liveMesh = useSim((s) => s.mesh);
  // A live run is drawn with the outlines it ran (the drawing may have changed since, e.g. a draw-in copy).
  const runOutlines = useSim((s) => (s.source === 'live' ? s.runOutlines : null));
  const liveVersion = useSim((s) => s.meshVersion);
  const liveFrame = useSim((s) => s.frames[s.current]);
  const liveFirst = useSim((s) => s.frames[0]);
  const liveCrease = useSim((s) => s.crease[s.current]);
  const liveContact = useSim((s) => s.contact[s.current]);
  const libView = useLibrary((s) => s.view);
  const libCurrent = useLibrary((s) => s.current);
  const libVersion = useLibrary((s) => s.viewVersion);
  const current = useSim((s) => s.current);
  const simSource = useSim((s) => s.source);
  const render = useSim((s) => s.render);
  const finishing = useSim((s) => s.finishing);
  // A Reference run takes minutes per frame: frames scrubbed back to can be smoothed meanwhile.
  const refBrowsing = useSim((s) => s.reference && !s.follow);
  const levels = settings.quality === 'final' ? 2 : 1;
  const ripples = settings.edgeRipples;
  const fillet = settings.weldFilletMm;
  const ridges = settings.ridgeSharpness;
  const thick = settings.showThickness;
  const corners = settings.cornerRadiusMm ?? -1;
  const finishDone = !!render && render.frame === current;
  // A height run that came to rest short of its target: say why.
  const lastInfo = useSim((s) => s.infos[s.infos.length - 1]);
  const shortOfTarget =
    simStatus === 'settled' && !useSim.getState().reference && settings.inflateBy === 'height' && lastInfo && lastInfo.heightMm < settings.heightMm * 0.97 ? lastInfo : null;

  // The finisher runs whenever the piece is at rest on screen (settled,
  // paused or scrubbed) and Smooth is on. Final quality subdivides twice.
  useEffect(() => {
    // Also in the background for a run the AI started while the person is in another tab.
    if (!smooth || simSource !== 'live' || (mode !== 'inflate' && !appHooks.aiRun)) return;
    if ((simStatus === 'running' && !refBrowsing) || simStatus === 'meshing' || simStatus === 'idle') return;
    if (render && render.frame === current && render.levels === levels && render.ripples === ripples && render.fillet === fillet && (render.ridges ?? 0) === ridges && (render.thick ?? true) === thick && (render.corners ?? -1) === corners) return;
    const t = setTimeout(() => sim.finish(current, levels, ripples, fillet, ridges, thick, corners), 150);
    return () => clearTimeout(t);
  }, [smooth, simSource, simStatus, refBrowsing, current, render, levels, mode, ripples, fillet, ridges, thick, corners]);
  const fileInput = useRef<HTMLInputElement>(null);
  const [runsAvailable, setRunsAvailable] = useState(false);

  const hiddenRoles = useApp((s) => s.hiddenRoles);
  const report = useMemo(() => buildPieces(shapes, hiddenRoles), [shapes, hiddenRoles]);
  // Draw in 3D (2.0): the solid drawing is used instead of the flat one.
  const dim = useSolids((s) => s.dim);
  const solidList = useSolids((s) => s.solids);
  const outlines = useMemo<Vec2[][]>(() => report.pieces.flatMap((p) => [p.outer, ...p.holes]), [report]);
  // Draw-in correction mode: the drawing (yellow, bold) and the adjusted outline (red), as in Draw.
  const drawInOn = useDrawIn((s) => s.on || s.showLines);
  const overlapAt = useDrawIn((s) => (s.showLines ? s.overlapAt : null));
  const drawInLines = useMemo(() => (drawInOn ? { ...drawInOverlay(shapes), marks: overlapAt ?? undefined } : null), [drawInOn, shapes, overlapAt]);
  const narrowest = useMemo(() => {
    if (!report.pieces.length) return 100;
    const b = boxOf(report.pieces.flatMap((p) => p.outer));
    return Math.min(boxWidth(b), boxHeight(b));
  }, [report]);

  // The Runs tab only exists when the preview server can serve saved runs.
  useEffect(() => {
    fetch('/api/runs')
      .then((r) => setRunsAvailable(r.ok && (r.headers.get('content-type') ?? '').includes('json')))
      .catch(() => setRunsAvailable(false));
  }, []);

  /** A file's name and text, by type (session 48, Guy): Open starts from it,
   *  Import adds to the open file. Open's "save changes?" is asked before this.
   *  .simflate: open it / pick what to bring in. .simform, .simscene: a new
   *  project holding it / added to this one. Outlines: into the drawing. */
  const openText = async (name: string, text: string, how: 'open' | 'import' = 'open', batch = false) => {
    const st = useApp.getState();
    try {
      if (isProjectName(name) && how === 'import') {
        setPendingProject(readProjectParts(name, text));
        return;
      }
      if (/\.(simform|simscene)$/i.test(name)) {
        if (how === 'open') await newProject();
        const r = await bringIn(name, text);
        const file = name.split(/[\\/]/).pop();
        if (r.kind === 'scene' && r.scene) {
          scenes.open(r.scene.id);
          st.setMode('render');
        } else st.setMode('snapshots');
        if (!batch) st.showToast(how === 'open' ? `Opened ${file} in a new project` : r.kind === 'scene' ? `Added the scene from ${file}, with its forms` : `Added the form from ${file}`);
        return;
      }
      if (isProjectName(name)) {
        const dropped = loadProject(text, name);
        const file = name.split(/[\\/]/).pop();
        st.showToast(dropped ? `Opened ${file}: ${dropped} damaged shape${dropped === 1 ? ' was' : 's were'} left out.` : `Opened ${file}`);
        return;
      }
      const imp = readOutlineText(name, text);
      st.setMode('shape');
      st.setTool('select');
      // Lines on different layers / colours: ask what each one is first.
      if (imp.sources.length > 1) setPendingImport(imp);
      else placeImport(imp.shapes, imp.name, imp.note);
    } catch (e) {
      if (batch) throw e;
      st.showToast(String((e as Error).message ?? e));
    }
  };
  /** Several files imported at once (s64, Guy: pick them all in the file
   *  picker): each as Import does, then one note for them all. */
  const importMany = async (list: { name: string; text?: string; error?: string }[]) => {
    if (list.length === 1 && list[0].text !== undefined) return openText(list[0].name, list[0].text, 'import');
    const st = useApp.getState();
    const bad: string[] = [];
    let ok = 0;
    for (const f of list) {
      const file = f.name.split(/[\\/]/).pop() ?? f.name;
      try {
        if (f.text === undefined) throw new Error(f.error ?? 'could not be read');
        await openText(f.name, f.text, 'import', true);
        ok++;
      } catch (e) {
        bad.push(`${file}: ${String((e as Error)?.message ?? e)}`);
      }
    }
    if (list.length > 1) st.showToast(`Imported ${ok} of ${list.length} files.${bad.length ? ` Not imported: ${bad.join('; ')}` : ''}`);
  };
  const placeImport = (added: Shape[], label: string, note: string, pasted = false) => {
    const st = useApp.getState();
    if (!added.length) return st.showToast(`${label}: every line was left out, nothing imported.`);
    st.commit([...st.shapes, ...added]);
    st.select(added.map((s) => s.id));
    if (pasted && label === 'Illustrator') return illustratorPasted(added);
    if (pasted) return st.showToast(`Pasted from ${label}. ${importSummary(added)}. It's a fixed outline: move, scale and rotate it like an import.`);
    setTimeout(() => st.requestFit(), 0);
    st.showToast(
      `${label}: ${note}. ${importSummary(added)}. Type the real width or length into a dimension to scale it. Double-click a line to pick it out (Shift+double-click for more), then set Outline / Weld line / Construction in the Shapes panel, or press Delete.`,
    );
  };
  /** Illustrator paste: apply the Edit → Illustrator pastes setting, and
   *  offer the other one (which also becomes the setting). */
  const illustratorPasted = (added: Shape[]) => {
    const ids = added.map((s) => s.id);
    const rescale = (f: number) => {
      const now = useApp.getState();
      const box = shapesBox(now.shapes.filter((s) => ids.includes(s.id)));
      if (box) now.commit(transformSelected(now.shapes, ids, scaleAbout(f, f, boxCenter(box))));
    };
    const k = DXF_IN_ILLUSTRATOR;
    const say = (mode: IllustratorScale) => {
      const now = useApp.getState();
      const b = shapesBox(now.shapes.filter((s) => ids.includes(s.id)));
      const size = b ? `${fmt(boxWidth(b))} × ${fmt(boxHeight(b))} mm` : '';
      now.showToast(
        mode === 'dxf'
          ? `Pasted from Illustrator at ${size}: Illustrator's numbers read as mm (DXF opened in Illustrator, ×2.83). Set in Edit → Illustrator pastes.`
          : `Pasted from Illustrator at real size, ${size}. If it came from a DXF opened in Illustrator, it's 2.83× too small: switch below (also in Edit → Illustrator pastes).`,
        {
          label: mode === 'dxf' ? 'Use real size' : 'Read as DXF mm (×2.83)',
          run: () => {
            const next: IllustratorScale = mode === 'dxf' ? 'real' : 'dxf';
            setIllustratorScale(next);
            rescale(next === 'dxf' ? k : 1 / k);
            say(next);
          },
        },
      );
    };
    const mode = illustratorScale();
    if (mode === 'dxf') rescale(k);
    say(mode);
  };
  const [pendingProject, setPendingProject] = useState<ProjectParts | null>(null);
  const [pendingImport, setPendingImport] = useState<(ReturnType<typeof readOutlineText> & { pasted?: boolean; from?: string }) | null>(null);

  /** Ctrl+V: shapes copied in Simflate, Illustrator or Word, dropped in the
   *  middle of the board. */
  const paste = async () => {
    const st = useApp.getState();
    // In Scenes, Paste means the copied scene items (session 39).
    if (st.mode === 'render') {
      scenes.pasteItems();
      return;
    }
    if (st.mode !== 'shape') {
      st.setMode('shape');
      await new Promise((r) => setTimeout(r, 50));
    }
    let clip;
    try {
      clip = await readClipboard();
    } catch (e) {
      return st.showToast(`Could not read the clipboard: ${String((e as Error)?.message ?? e)}`);
    }
    const centre = board.centre?.() ?? [0, 0];
    const toCentre = (list: Shape[]) => {
      const b = shapesBox(list);
      if (!b) return list;
      const c = boxCenter(b);
      return list.map((s) => ({ ...s, matrix: multiply(translate(centre[0] - c[0], centre[1] - c[1]), s.matrix) }));
    };
    const own = clip ? ownShapes(clip.text) : null;
    if (own?.length) {
      // Fresh ids; shapes copied together stay grouped together.
      const groups = new Map<string, string>();
      const copies = own.map((s) => ({ ...s, id: newId(), group: s.group ? (groups.get(s.group) ?? groups.set(s.group, newId()).get(s.group)) : undefined }));
      const placed = toCentre(copies);
      st.commit([...useApp.getState().shapes, ...placed]);
      st.select(placed.map((s) => s.id));
      return;
    }
    const svg = clip ? pastedSvg(clip) : null;
    if (!svg) {
      return st.showToast(
        isDesktop
          ? /Mac/.test(navigator.userAgent)
            ? 'Nothing to paste. In Illustrator or Word, select a shape and press ⌘C, then come back and press ⌘V.'
            : 'Nothing to paste. In Illustrator or Word, select a shape and press Ctrl+C, then come back and press Ctrl+V.'
          : 'Nothing to paste. In the browser only Illustrator copies can be pasted (Word needs the desktop app).',
      );
    }
    const from = clip!.source === 'illustrator' ? 'Illustrator' : clip!.source === 'svg' ? 'Word / Office' : 'the clipboard';
    try {
      const imp = readOutlineText('Pasted.svg', svg);
      const shapes = toCentre(imp.shapes);
      if (imp.sources.length > 1) setPendingImport({ ...imp, shapes, name: `pasted from ${from}`, pasted: true, from });
      else placeImport(shapes, from, imp.note, true);
    } catch (e) {
      st.showToast(`Could not paste from ${from}: ${String((e as Error)?.message ?? e)}`);
    }
  };
  const copy = async (cut: boolean) => {
    const st = useApp.getState();
    const sel = st.shapes.filter((s) => st.selected.includes(s.id));
    if (st.mode !== 'shape' || !sel.length) return;
    try {
      await copyShapes(sel);
      if (cut) st.deleteSelected();
    } catch (e) {
      st.showToast(`Could not copy: ${String((e as Error)?.message ?? e)}`);
    }
  };
  // A dropped / picked file leaves Forms (Draft or a new project): ask about a changed form material first.
  const importFile = (file: File, how: 'open' | 'import' = 'import') =>
    guardFormFinish(async () => {
      try {
        await openText(file.name, await outlineFileText(file), how);
      } catch (e) {
        useApp.getState().showToast(String((e as Error)?.message ?? e));
      }
    });

  // Closing the main window (X, Alt+F4, File → Exit) asks about unsaved
  // changes first, as every Windows / Mac program does (session 48).
  // One listener only (Guy, session 48: Cancel had to be pressed twice): in
  // development the app mounts twice and reloads keep old listeners, so the
  // last one set up replaces any before it, and a second close request while
  // the question is showing is ignored.
  useEffect(() => {
    if (!isDesktop) return;
    const g = globalThis as { __simflateCloseOff?: () => void; __simflateAsking?: boolean };
    let gone = false;
    void import('@tauri-apps/api/window').then(async ({ getCurrentWindow }) => {
      const win = getCurrentWindow();
      if (win.label !== 'main' || gone) return;
      g.__simflateCloseOff?.();
      const off = await win.onCloseRequested(async (e) => {
        if (!useApp.getState().project.dirty) return;
        e.preventDefault();
        if (g.__simflateAsking) return;
        g.__simflateAsking = true;
        try {
          if (await okToLeave('closing')) await win.destroy();
        } finally {
          g.__simflateAsking = false;
        }
      });
      if (gone) off();
      else g.__simflateCloseOff = off;
    });
    return () => {
      gone = true;
      g.__simflateCloseOff?.();
      g.__simflateCloseOff = undefined;
    };
  }, []);

  const fileInput2 = useRef<HTMLInputElement>(null);
  const files = {
    newProject: () =>
      guardFormFinish(() => {
        void okToLeave('starting a new project').then((ok) => ok && void newProject());
      }),
    open: () => guardFormFinish(() => void files.openPicked()),
    openPicked: async () => {
      if (!(await okToLeave('opening another project'))) return;
      if (!isDesktop) return fileInput2.current?.click();
      try {
        const f = await pickFile(true);
        if (f) openText(f.path, f.text);
      } catch (e) {
        useApp.getState().showToast(String((e as Error)?.message ?? e));
      }
    },
    importOutline: async () => {
      if (!isDesktop) return fileInput.current?.click();
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        const got = await invoke<[string, { Ok?: string; Err?: string }][]>('open_files');
        if (got.length) await importMany(got.map(([name, r]) => ({ name, text: r.Ok, error: r.Err })));
      } catch (e) {
        useApp.getState().showToast(String((e as Error)?.message ?? e));
      }
    },
    openRecent: (r: RecentProject) => guardFormFinish(() => void files.openRecentNow(r)),
    openRecentNow: async (r: RecentProject) => {
      const st = useApp.getState();
      if (!(await okToLeave('opening another project'))) return;
      try {
        openText(r.path, await readRecent(r));
      } catch (e) {
        const msg = String((e as Error)?.message ?? e);
        if (/isn't there any more|wasn't kept/.test(msg)) forgetRecent(r.path);
        st.showToast(msg);
      }
    },
    paste: () => void paste(),
    copy: (cut: boolean) => void copy(cut),
    save: async (mode: 'save' | 'as' | 'rev') => {
      try {
        const where = await saveProject(mode);
        if (where) useApp.getState().showToast(`Saved to ${where}`);
      } catch (e) {
        useApp.getState().showToast(`Could not save: ${String((e as Error)?.message ?? e)}`);
      }
    },
  };
  const filesRef = useRef(files);
  filesRef.current = files;

  // Keyboard shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return;
      if (document.querySelector('.dialog-backdrop')) return; // a dialog has the keys
      const st = useApp.getState();
      const ctrl = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (ctrl && k === 'z') {
        e.preventDefault();
        // Scenes has its own undo (placing, lighting…); the other modes undo the drawing.
        e.shiftKey ? redoAny() : undoAny();
      } else if (ctrl && k === 'y') {
        e.preventDefault();
        redoAny();
      } else if (ctrl && k === 's') {
        e.preventDefault();
        void filesRef.current.save(e.shiftKey ? 'as' : 'save');
      } else if (ctrl && e.shiftKey && k === 'o' && st.mode === 'shape' && st.selected.length) {
        // Create Outlines (Illustrator's Type menu, same keys): text into one shape per letter.
        e.preventDefault();
        const r = createOutlines(st.shapes, st.selected);
        if (!r) return st.showToast('Select text to create outlines from it.');
        st.commit(r.shapes);
        st.select(r.made);
      } else if (ctrl && k === 'o') {
        e.preventDefault();
        void filesRef.current.open();
      } else if (ctrl && k === 'i') {
        e.preventDefault();
        void filesRef.current.importOutline();
      } else if (ctrl && k === 'n') {
        e.preventDefault();
        filesRef.current.newProject();
      } else if (ctrl && (k === 'c' || k === 'v' || k === 'd') && st.mode === 'render') {
        // Scenes: copy / paste / duplicate the picked items (session 39).
        const picked = useScenes.getState().picked;
        // s72: with SketchUp too (io/sceneClipboard.ts), as 3D Draw.
        if (k === 'v') {
          e.preventDefault();
          void import('./io/sceneClipboard').then((m) => m.pasteSceneItems());
        } else if (picked.length) {
          e.preventDefault();
          if (k === 'c') void import('./io/sceneClipboard').then((m) => m.copySceneItems(picked));
          else scenes.duplicateItems(picked);
        }
      } else if (ctrl && k === 'v' && st.mode === 'shape') {
        // Only on the Draw board: elsewhere you mean the tab you're on, so no jump to Draw (Guy, session 39).
        e.preventDefault();
        filesRef.current.paste();
      } else if (ctrl && (k === 'c' || k === 'x') && st.mode === 'shape' && st.selected.length) {
        e.preventDefault();
        filesRef.current.copy(k === 'x');
      } else if (ctrl && k === 'a' && st.mode === 'shape') {
        e.preventDefault();
        st.select(st.shapes.filter((s) => !s.hidden && !st.hiddenRoles.includes(roleOf(s))).map((s) => s.id));
      } else if (ctrl && k === 'g' && st.mode === 'shape' && st.selected.length) {
        e.preventDefault();
        const next = e.shiftKey ? ungroupShapes(st.shapes, st.selected) : groupShapes(st.shapes, st.selected);
        if (next) st.commit(next);
        st.showToast(next ? (e.shiftKey ? 'Ungrouped: each line now selects on its own.' : `Grouped ${st.selected.length} lines: a click selects them all; double-click opens the group to pick one.`) : e.shiftKey ? 'Nothing selected is grouped.' : 'Select two or more lines to group them.');
      } else if (ctrl && k === 'd' && st.mode === 'shape' && st.selected.length) {
        e.preventDefault();
        const copies = st.shapes
          .filter((s) => st.selected.includes(s.id))
          .map((s) => ({ ...s, id: newId(), name: `${s.name} copy`, matrix: multiply(translate(20, -20), s.matrix) }));
        st.commit([...st.shapes, ...copies]);
        st.select(copies.map((c) => c.id));
      } else if (ctrl) {
        return;
      } else if (st.mode === 'inflate' && k === 's') {
        takeSnapshotRef.current();
      } else if (k === 'f' && !e.shiftKey && !e.altKey) {
        // Fit, in every mode (session 47).
        fitView();
      } else if (st.mode !== 'shape' && (k === 'arrowleft' || k === 'arrowright')) {
        e.preventDefault();
        stepFrame(st.mode === 'inflate' ? 'live' : 'library', k === 'arrowleft' ? -1 : 1);
      } else if (st.mode === 'shape') {
        if (k === 'v') st.setTool('select');
        else if (k === 'm') st.setTool(e.shiftKey ? 'builder' : 'rect');
        else if (k === 'n') st.setTool('pen');
        else if (k === 'c') st.setTool('circle');
        else if (k === 'l' || k === 'e') st.setTool('ellipse');
        else if (k === 'p') st.setTool('polygon');
        else if (k === 'r') st.setTool('triangle');
        else if (k === 'd') st.setTool('diamond');
        else if (k === 'o') st.setTool('pill');
        else if (k === 'g') st.setTool('body');
        else if (k === 's') st.setTool('star');
        else if (k === 't') st.setTool('text');
        else if (k === 'w') st.setTool('weld');
        else if (k === 'delete' || k === 'backspace') st.deleteSelected();
        else if (k === 'escape') {
          st.select([]);
          st.setTool('select');
        } else if (k.startsWith('arrow') && st.selected.length) {
          e.preventDefault();
          const d = e.shiftKey ? 10 : 1;
          const [dx, dy] = { arrowleft: [-d, 0], arrowright: [d, 0], arrowup: [0, d], arrowdown: [0, -d] }[k] as [number, number];
          st.commit(transformSelected(st.shapes, st.selected, translate(dx, dy)));
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Toasts fade on their own.
  // Changing mode clears a popup that was already up: it was about the page
  // you left (Guy, s55). One shown with the switch itself (an action that
  // changes page and says so) stays.
  const modeNow = useApp((s) => s.mode);
  const shownBefore = useRef<{ mode: string; toast: string | null }>({ mode: modeNow, toast: null });
  useEffect(() => {
    const before = shownBefore.current;
    if (before.mode !== modeNow && before.toast && useApp.getState().toast === before.toast) useApp.getState().showToast(null);
    shownBefore.current = { mode: modeNow, toast: useApp.getState().toast };
  });

  useEffect(() => {
    if (!toast) return;
    // One with a button stays longer, so there's time to read and press it.
    const id = setTimeout(() => useApp.getState().showToast(null), useApp.getState().toastMs ?? (toastActions.length ? 20000 : 7000));
    return () => clearTimeout(id);
  }, [toast, toastActions]);

  // Drag-and-drop a DXF / DWG / SVG / AI anywhere.
  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const f = e.dataTransfer.files?.[0];
    if (f) void importFile(f);
  };

  // With clamp areas drawn the plates take their shapes, the gap centred on
  // the weld (as the solver has them); otherwise two full plates at gap and offset.
  const livePlates = useMemo<PlateView | null>(() => {
    if (!settings.platesOn || !usesPlates(settings.solver)) return null;
    const clamps = report.pieces.flatMap((p) => p.clamps ?? []);
    if (!clamps.length) return { bottom: settings.plateOffsetMm - settings.plateThicknessMm / 2, top: settings.plateOffsetMm + settings.plateThicknessMm / 2 };
    const side = (sd: 'top' | 'bottom', r: number) => {
      const l = plateLoops(clamps, sd);
      return l ? { ...l, r } : null;
    };
    // One gap, centred on the weld (the offset is only for plain plates).
    const half = Math.max(0, settings.plateThicknessMm) / 2;
    return { bottom: -half, top: half, shaped: { top: side('top', settings.clampTopRadiusMm), bottom: side('bottom', settings.clampBottomRadiusMm) } };
  }, [settings.platesOn, settings.solver, settings.plateOffsetMm, settings.plateThicknessMm, settings.clampTopRadiusMm, settings.clampBottomRadiusMm, report]);
  const inLibrary = mode === 'snapshots';
  const inRender = mode === 'render';
  // Render mode: the open scene's parts, each with the form it shows.
  const sceneList = useScenes((s) => s.scenes);
  const sceneId = useScenes((s) => s.activeId);
  const selectedPart = useScenes((s) => s.selected);
  const pickedParts = useScenes((s) => s.picked);
  const selectedPiece = useScenes((s) => s.piece);
  const sceneSpace = useScenes((s) => s.space);
  const studioFloor = useStudio((s) => s.floor);
  const modelsRead = useModels((s) => s.version);
  const allForms = useLibrary((s) => s.snapshots);
  const scene = sceneList.find((x) => x.id === sceneId) ?? null;
  // The Scenes view is built once and kept (s77, Guy: switching back to Scenes took about
  // 4 s, rebuilding everything). Its box moves into the window while Scenes is open.
  const [scenesHost] = useState(() => {
    const d = document.createElement('div');
    d.className = 'scenes-host';
    return d;
  });
  const [scenesBuilt, setScenesBuilt] = useState(false);
  useEffect(() => {
    if (inRender) setScenesBuilt(true);
  }, [inRender]);
  // Let the kept Scenes view go after 10 minutes away from Scenes (s77, Guy): its models and
  // Endless stop holding memory; coming back then builds it again once. Any change to the
  // scenes (an AI building one in the background) starts the 10 minutes again.
  useEffect(() => {
    if (inRender || !scenesBuilt) return;
    let t = 0;
    const wait = () => {
      clearTimeout(t);
      t = window.setTimeout(() => setScenesBuilt(false), 10 * 60_000);
    };
    wait();
    const off = useScenes.subscribe(wait);
    return () => {
      clearTimeout(t);
      off();
    };
  }, [inRender, scenesBuilt]);
  const partViews = useMemo<PartView[]>(() => {
    if (!scene) return [];
    const byId = new Map(allForms.map((f) => [f.id, f]));
    // Groups always; forms when their form is in the file; models once read.
    return scene.items.flatMap((part) => {
      if (part.kind === 'model') {
        const model = part.modelId ? modelTemplate(part.modelId) : null;
        return model ? [{ part, model }] : [{ part }];
      }
      if (part.kind !== 'form') return [{ part }];
      const form = part.formId ? byId.get(part.formId) : undefined;
      return form ? [{ part, form }] : [];
    });
    // modelsRead: re-run once a model has been read.
  }, [scene, allForms, modelsRead]);
  const plates = inLibrary ? libView?.plates ?? null : livePlates;
  // Plates coming into use (switched on, or a solver that uses them) are
  // always shown, whatever the eye was left at (Guy: hidden plates on a
  // fresh switch-on would confuse a new user).
  const platesInUse = !!livePlates;
  useEffect(() => {
    if (platesInUse) useApp.getState().setShowPlates(true);
  }, [platesInUse]);

  /** Save the live piece, exactly as on screen, to Snapshots. */
  const takeSnapshot = async () => {
    const s = useSim.getState();
    const frame = s.frames[s.current];
    if (!s.mesh || !frame) {
      useApp.getState().showToast('Inflate something first, then save it as a form.');
      return;
    }
    const st = useApp.getState();
    const smoothRender = st.smooth && s.render && s.render.frame === s.current ? s.render : null;
    const preset = PRESETS.find((p) => p.id === st.presetId)?.name ?? 'Custom';
    const solid = useSolids.getState().dim === '3d' ? solids.pack() : undefined;
    const b = !solid && report.pieces.length ? boxOf(report.pieces.flatMap((p) => p.outer)) : null;
    const s0 = solid?.solids[0];
    const size = b ? ` · ${Math.round(boxWidth(b))}×${Math.round(boxHeight(b))}` : s0 ? ` · ${s0.name}${solid!.vacuum ? ' vacuum' : ''}` : '';
    const n = fileSnapshots().length + 1;
    try {
      const snap = await library.save({
        name: `${n}. ${preset}${size}`,
        thumbnail: captureThumbnail(),
        settings: st.settings,
        pieces: solid ? [] : report.pieces,
        outline: solid ? [] : outlines,
        solids: solid,
        plates: livePlates,
        info: s.infos[s.current] ?? null,
        mesh: { vertexCount: s.mesh.vertexCount, indices: s.mesh.indices, uv: s.mesh.uv, weld: s.mesh.weld, topTriangles: s.mesh.topTriangles, ...(s.mesh.seams ? { seams: s.mesh.seams } : {}), ...(s.mesh.uvSpan ? { uvSpan: s.mesh.uvSpan } : {}) },
        positions: frame.slice(),
        crease: s.crease[s.current]?.slice(),
        render: smoothRender ? { ...smoothRender, positions: smoothRender.positions.slice() } : null,
        shapes: st.shapes,
        fileLabel: `${st.project.name} Rev ${st.project.rev}`,
        look: st.look,
        pvdColor: st.pvdColor,
        finishOpts: st.finishOpts,
        beetleFace: st.beetleFace,
        beetleEdge: st.beetleEdge,
      });
      // It's part of the project now, so the file has unsaved changes.
      useApp.getState().setProject({ dirty: true });
      st.showToast(
        `Saved “${snap.name}” to Forms${smoothRender ? '' : ' (raw mesh: turn on Smooth and let it settle to save the smooth one)'}.`,
      );
    } catch (e) {
      st.showToast(`Could not save the form: ${String((e as Error)?.message ?? e)}`);
    }
  };
  const takeSnapshotRef = useRef(takeSnapshot);
  takeSnapshotRef.current = takeSnapshot;
  appHooks.snapshot = () => takeSnapshotRef.current();

  /** Whatever the 3D view shows, for the Export menu. */
  const onScreen = (): OnScreen | null => {
    const smoothOn = useApp.getState().smooth;
    if (useApp.getState().mode === 'snapshots') {
      const v = useLibrary.getState().view;
      const i = useLibrary.getState().current;
      if (!v || !v.frames[i]) return null;
      const useRender = smoothOn && v.render && v.render.frame === i;
      return {
        name: v.name,
        geom: useRender ? renderGeometry(v.render!, !!v.mesh.seams) : v.mesh,
        pos: useRender ? v.render!.positions : v.frames[i],
        settings: v.settings,
        pieces: null,
        info: v.infos[i] ?? null,
        raw: { geom: v.mesh, pos: v.frames[i] },
        anim: { geom: v.mesh, frames: v.frames },
        outlines: exportOutlines({ uv: (useRender ? v.render! : v.mesh).uv, uvSpan: v.mesh.uvSpan }, v.outline ?? []),
      };
    }
    const s = useSim.getState();
    if (!s.mesh || !s.frames[s.current]) return null;
    const useRender = smoothOn && s.render && s.render.frame === s.current;
    return {
      name: PRESETS.find((p) => p.id === useApp.getState().presetId)?.name ?? 'simflate',
      geom: useRender ? renderGeometry(s.render!, !!s.mesh.seams) : s.mesh,
      pos: useRender ? s.render!.positions : s.frames[s.current],
      settings: useApp.getState().settings,
      pieces: report.pieces,
      info: s.infos[s.current] ?? null,
      raw: { geom: s.mesh, pos: s.frames[s.current] },
      anim: { geom: s.mesh, frames: s.frames },
      outlines: exportOutlines({ uv: (useRender ? s.render! : s.mesh).uv, uvSpan: s.mesh.uvSpan }, outlines),
    };
  };

  return (
    <div className={`app mode-${mode}`} onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
      <TopBar files={files} onScreen={onScreen} />
      <input
        ref={fileInput}
        type="file"
        accept=".dxf,.dwg,.svg,.ai,.simflate,.blownsim,.simform,.simscene"
        hidden
        multiple
        onChange={(e) => {
          const picked = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (picked.length === 1) void importFile(picked[0]);
          else if (picked.length > 1)
            void Promise.all(picked.map(async (f) => ({ name: f.name, text: await outlineFileText(f) }))).then((list) => guardFormFinish(() => importMany(list)));
        }}
        data-testid="file-input"
      />
      <input
        ref={fileInput2}
        type="file"
        accept=".simflate,.blownsim,.simform,.simscene,.dxf,.dwg,.svg,.ai"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void importFile(f, 'open');
          e.target.value = '';
        }}
        data-testid="project-input"
      />

      {mode === 'shape' && dim === '3d' ? (
        <div className="workspace">
          <SolidTools />
          <div className="center">
            <SolidTopRow />
            <Editor3D />
          </div>
          <SolidPanel onInflate={() => { appHooks.startOnInflate = true; useApp.getState().setMode('inflate'); }} />
        </div>
      ) : mode === 'shape' ? (
        <div className="workspace">
          <ToolPalette onImport={() => void files.importOutline()} />
          <div className="center">
            <SqueezeBar className="controlbar-row">
              <DrawInSwitch />
              <ControlBar />
              <FitViewButton />
            </SqueezeBar>
            <Editor2D pieces={report.pieces} problems={report.problems} onOpenRecent={(r) => void files.openRecent(r)} />
          </div>
          <ShapePanel report={report} onInflate={() => { appHooks.startOnInflate = true; useApp.getState().setMode('inflate'); }} />
        </div>
      ) : (
        <div className={`workspace${inRender && !selectedPart ? ' no-part' : ''}`}>
          {inRender ? <SceneMaterials /> : <LookPalette />}
          <div className="center">
            <SqueezeBar className="viewbar">
              {inRender ? (
                <SceneViewLabel />
              ) : inLibrary ? (
                <span className="viewbar-title">{libView ? libView.name : 'Pick a form on the right'}</span>
              ) : (
                dim === '3d' ? null : <DrawInSwitch />
              )}
              <span className="cb-spacer" />
              {inRender && (
                <Segmented
                  small
                  value={sceneSpace}
                  options={[
                    { value: 'world', label: 'World', title: "Handles follow the room's axes" },
                    { value: 'local', label: 'Form axis', title: "Handles follow the picked item's own axes" },
                  ]}
                  onChange={(v) => scenes.setSpace(v)}
                />
              )}
              {!inRender && (<>
              {/* Graphics chip, beside the view it draws (Guy, session 16). */}
              <GpuSwitch />
              <button
                className={`icon-btn${smooth ? ' on' : ''}`}
                onClick={() => useApp.getState().setSmooth(!smooth)}
                title="Smooth render mesh: subdivided and smoothed, keeping creases and the weld crisp. Shown once the piece is at rest."
                data-testid="smooth"
              >
                <Sparkles size={14} />
                <span className="icon-btn-label">{!inLibrary && finishing ? 'Smoothing…' : 'Smooth'}</span>
              </button>
              {/* Always there, greyed while Smooth is off, so the bar doesn't jump (Guy, session 33). */}
              {!inLibrary && (
                <NumField
                  label="Corners"
                  disabled={!smooth}
                  value={settings.cornerRadiusMm ?? 3}
                  min={0}
                  max={50}
                  width={40}
                  onCommit={(v) => useApp.getState().updateSettings({ cornerRadiusMm: Math.max(0, v) })}
                  title={smooth ? 'Outline corners on the smooth mesh: radius in plan, mm. 0 keeps every corner sharp exactly as drawn (the rest stays smooth).' : 'Corners round the smooth mesh only: switch Smooth on to use it.'}
                  testId="corner-radius"
                />
              )}
              {plates && (
                <button className="icon-btn" onClick={() => useApp.getState().setShowPlates(!showPlates)} title={showPlates ? 'Hide plates' : 'Show plates'}>
                  {showPlates ? <Eye size={14} /> : <EyeOff size={14} />}
                  <span className="icon-btn-label">Plates</span>
                </button>
              )}
              <ContactButton plates={!!plates} />
              </>)}
              {/* Fit: the same place in every mode, the bar's right end (session 47, Guy). */}
              <FitViewButton />
            </SqueezeBar>
            <div className="viewport-wrap">
              {inRender && <MaterialMenu />}
              {!inRender && !inLibrary && <DrawInKey />}
              {inRender ? (
                <div className="scenes-slot" ref={(el) => void (el && scenesHost.parentElement !== el && el.appendChild(scenesHost))} />
              ) : inLibrary ? (
                <Viewport3D
                  outlines={libView?.outline ?? []}
                  plates={plates}
                  mesh={libView?.mesh ?? null}
                  meshVersion={100000 + libVersion}
                  frame={libView?.frames[libCurrent]}
                  first={libView?.frames[0]}
                  crease={libView?.creases?.[libCurrent]}
                  current={libCurrent}
                  render={libView?.render ?? null}
                  stage
                />
              ) : (
                <Viewport3D
                  outlines={dim === '3d' ? [] : liveMesh && runOutlines ? runOutlines : outlines}
                  drawInLines={drawInLines}
                  pieces={dim === '3d' ? [] : report.pieces}
                  solids={dim === '3d' ? solidList : null}
                  plates={plates}
                  mesh={liveMesh}
                  meshVersion={liveVersion}
                  frame={liveFrame}
                  first={liveFirst}
                  crease={liveCrease}
                  contact={liveContact}
                  current={current}
                  render={render}
                />
              )}
              {!inLibrary && !inRender && simStatus === 'error' && simError && <div className="view-error">{simError}</div>}
              {!inLibrary && !inRender && simStatus === 'idle' && (
                <div className="view-hint">
                  Pick a preset or press <b>Inflate</b> to watch it blow up.
                </div>
              )}
              {!inLibrary && !inRender && shortOfTarget && (
                <div className="view-hint subtle" data-testid="short-of-target">
                  Came to rest at {Math.round(shortOfTarget.heightMm)} mm at full pressure: this outline can't rise to {Math.round(settings.heightMm)} mm
                  {shortOfTarget.maxStretchPct >= 39 ? ' (the metal has reached its stretch limit)' : ''}. Lower the target height.
                </div>
              )}
              {!inLibrary && !inRender && smooth && simStatus === 'settled' && !finishDone && finishing && <div className="view-hint subtle">Smoothing…</div>}
              {inLibrary && !libView && <div className="view-hint">Your forms are listed on the right.</div>}
              {inRender && partViews.length === 0 && <div className="view-hint">Press <b>+ Form</b> on the right to add a form to this scene.</div>}
            </div>
            {inRender ? null : inLibrary ? <LibraryTimeline /> : <LiveTimeline />}
          </div>
          {inRender ? <RenderPanel onScreen={onScreen} /> : inLibrary ? <SnapshotsPanel runsAvailable={runsAvailable} onScreen={onScreen} /> : <InflatePanel pieces={dim === '3d' ? [] : report.pieces} copyBlocked={report.problems.some((p) => shapes.find((x) => x.id === p.shapeId)?.drawIn)} narrowestMm={narrowest} onSnapshot={takeSnapshot} canSnapshot={!!liveFrame && !drawInBusy} onScreen={onScreen} />}
        </div>
      )}

      {pendingProject && <ImportProjectDialog parts={pendingProject} onClose={() => setPendingProject(null)} />}
      {pendingImport && (
        <LineTypesDialog
          title={`Import ${pendingImport.name}`}
          okLabel="Import"
          shapes={pendingImport.shapes}
          sources={pendingImport.sources}
          initial={guessChoices(pendingImport.sources)}
          onCancel={() => setPendingImport(null)}
          onApply={(choices) => {
            remember(choices);
            setPendingImport(null);
            placeImport(applyChoices(pendingImport.shapes, choices), pendingImport.from ?? pendingImport.name, pendingImport.note, pendingImport.pasted);
          }}
        />
      )}

      <Import3DDialog />
      <FormFinishDialog />
      {(scenesBuilt || inRender) &&
        createPortal(
          <Viewport3D
            outlines={[]}
            plates={null}
            mesh={null}
            meshVersion={-1}
            current={0}
            render={null}
            stage
            active={inRender}
            parts={partViews}
            sceneKey={sceneId ?? ''}
            sceneFloor={studioFloor}
            selectedPart={selectedPart}
            pickedParts={pickedParts}
            selectedPiece={selectedPiece}
            space={sceneSpace}
            onSelectPart={(id, add) => scenes.pickFromView(id, add)}
            onMovePart={(id, place) => scenes.updatePart(id, place)}
            onMovePiece={(id, piece, place) => scenes.setPiecePlace(id, piece, place)}
            onDeletePart={(id) => scenes.removePart(id)}
          />,
          scenesHost,
        )}
      {toast && (
        <div className="toast" onClick={() => useApp.getState().showToast(null)}>
          <button className="icon-btn toast-close" onClick={() => useApp.getState().showToast(null)} title="Close" data-testid="toast-close">
            <X size={14} />
          </button>
          {toast}
          {toastActions.length > 0 && (
            <div className="toast-actions">
              {toastActions.map((a, i) => (
                <button
                  key={a.label}
                  className={`btn${i === 0 ? ' primary' : ''}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    a.run();
                  }}
                  data-testid={`toast-action-${i}`}
                >
                  {a.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
