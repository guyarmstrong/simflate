// AI connection, exports (session 51): every file the Export tabs make, written
// straight to a path. The buttons save through io/files.ts saveFiles, which asks
// with a Save dialog an AI can't fill; here the same export code runs inside
// saveFilesTo (or its files go to writeFilesTo), so there is one export path.

import { useRender } from '../viewer/renderStore';
import type { Tool } from './tools';
import { mayChangeView } from './hooks';
import { formRef, sceneReady, sceneRef } from './sceneTools';
import { useApp } from '../state/store';
import { useLibrary } from '../library/library';
import { openForm } from '../state/formFinish';
import { activeScene, scenes } from '../state/scenes';
import { saveFilesTo, writeFilesTo } from '../io/files';
import { buildDxf, buildSvg } from '../io/flatExport';
import { exportItems, onScreenNow, packTextures, type ExportItem, type OnScreen } from '../ui/exports';
import { sceneExportItems } from '../ui/SceneExports';
import { animationFiles, type Prefs } from '../ui/AnimationExport';
import { quickPng } from '../ui/quickPng';
import { buildWebPreview, EMAIL_MB } from '../share/build';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor(pred: () => boolean, timeoutMs: number): Promise<boolean> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (pred()) return true;
    await sleep(100);
  }
  return pred();
}
async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}
const str = (description: string) => ({ type: 'string', description });
const bool = (description: string) => ({ type: 'boolean', description });
const quiet = () => {};
const size = (bytes: number) => (bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} kB`);
/** Where the files went, short: the folder once, then each name and size. */
const filesView = (w: { path: string; bytes: number }[]) => {
  const dir = w[0]?.path.replace(/[\/][^\/]*$/, '') ?? '';
  return { folder: dir, files: w.map((f) => `${f.path.slice(dir.length + 1)} (${size(f.bytes)})`) };
};
const pathProp = str('A folder (files keep their own names) or the main file\'s full path (extra files go beside it, named to match)');
const texProp = bool('Bake the finish and welds into texture maps (GLB, OBJ, DAE, 3DM; default: the Package textures switch)');

async function toMode(mode: 'shape' | 'inflate' | 'snapshots', what: string) {
  if (useApp.getState().mode === mode) return;
  mayChangeView(`Switching to the ${what} tab`);
  useApp.getState().setMode(mode);
  await sleep(500);
}

/** Open a saved form in Forms (as a click on its card) and wait for its mesh. */
async function showForm(ref: unknown) {
  const f = formRef(typeof ref === 'number' || /^\d+$/.test(String(ref)) ? Number(ref) : String(ref));
  await toMode('snapshots', 'Forms');
  if (useLibrary.getState().view?.id !== f.id) {
    mayChangeView('Opening a form');
    openForm(f);
  }
  await waitFor(() => !!useLibrary.getState().view?.frames.length && useLibrary.getState().view?.id === f.id, 15000);
  if (useApp.getState().smooth) await waitFor(() => useLibrary.getState().view?.render?.frame === useLibrary.getState().current, 10000);
  return f;
}

/** What gets exported: a saved form (opened in Forms), else what the 3D view shows. */
async function piece(form: unknown): Promise<OnScreen> {
  if (form !== undefined && form !== null && form !== '') await showForm(form);
  const o = onScreenNow();
  if (!o) throw new Error(useApp.getState().mode === 'snapshots' ? 'No form open: give form.' : 'Nothing inflated yet: inflate, or give form to export a saved one.');
  return o;
}

/** Run one export row with its files written to path. */
async function runTo(path: string, item: ExportItem | undefined, what: string) {
  if (!path) throw new Error('Give path: a folder or the file to write.');
  if (!item) throw new Error(`No ${what} export.`);
  const { written } = await saveFilesTo(path, async () => { await item.run(); });
  if (!written.length) throw new Error('Nothing was written.');
  return filesView(written);
}

const MESH_LABEL: Record<string, string> = { glb: 'KeyShot', keyshot: 'KeyShot', obj: 'OBJ', dae: 'SketchUp', '3dm': 'Rhino', step: 'STEP', stp: 'STEP', stl: 'STL', '3mf': '3MF' };
const MESH_FORMATS = ['glb', 'obj', 'dae', '3dm', 'step', 'stl', '3mf'];
const formatOf = (format: unknown, path: unknown) => String(format ?? /\.([a-z0-9]+)$/i.exec(String(path ?? ''))?.[1] ?? '').toLowerCase();

export const EXPORT_TOOLS: Tool[] = [
  {
    name: 'export_mesh',
    kind: 'destructive',
    title: 'Export the 3D piece',
    description:
      'Write the piece as the Export tab does: the live run, or a saved form (form: name or number; it opens in Forms), or the form open in Forms. format (or the path ending): glb (KeyShot: real size, finish and weld baked in, + settings .json), obj (+ .mtl, maps), dae (SketchUp; big pieces are cut to about 30k triangles unless full_detail), 3dm (Rhino), step (CAD solid), stl, 3mf (colour printing). mm throughout. Uses the smooth mesh when Smooth is on (raw: the solver mesh). Returns the files and sizes.',
    input: {
      type: 'object',
      properties: {
        path: pathProp,
        format: { type: 'string', enum: MESH_FORMATS },
        form: str('A saved form (name or 1-based number); default: the piece on screen'),
        package_textures: texProp,
        full_detail: bool('SketchUp: keep every triangle on a big piece'),
        raw: bool('The raw solver mesh, not the smooth one'),
      },
      required: ['path'],
    },
    run: async ({ path, format, form, package_textures, full_detail, raw }) => {
      const fmt = formatOf(format, path);
      if (!MESH_LABEL[fmt]) throw new Error(`format must be one of ${MESH_FORMATS.join(', ')} (or a path ending in one).`);
      const o = await piece(form);
      const src = raw ? { ...o, geom: o.raw.geom, pos: o.raw.pos } : o;
      const items = exportItems(() => src, quiet, { textures: package_textures ?? packTextures(), sketchupReduce: !full_detail });
      const files = await runTo(path, items.find((it) => it.label === MESH_LABEL[fmt]), fmt);
      return { piece: o.name, format: fmt, ...files };
    },
  },
  {
    name: 'export_scene',
    kind: 'destructive',
    title: 'Export a scene as 3D files',
    description:
      'Write a scene (default the open one) as Scenes, Export does: keyshot (.glb at real size with your cameras, + the environment as .hdr + a read-me), dae (SketchUp; forms cut to about 30k triangles), 3dm (Rhino: layers, materials, cameras as views), obj (+ .mtl), step (a solid per part), stl (one mesh), 3mf (colour printing). mm, Z up. With an Endless background its props and ground are left out unless include_environment is true. Opens the scene in the Scenes tab. Returns the files and sizes.',
    input: {
      type: 'object',
      properties: {
        path: pathProp,
        format: { type: 'string', enum: ['keyshot', 'dae', '3dm', 'obj', 'step', 'stl', '3mf'] },
        scene: str('Scene id or name (default: the open one)'),
        package_textures: texProp,
        include_environment: { type: 'boolean', description: 'Endless background on: its props and ground in the file too (default: as the Include environment tick)' },
      },
      required: ['path', 'format'],
    },
    run: async ({ path, format, scene, package_textures, include_environment }) => {
      const label = MESH_LABEL[String(format)];
      if (!label) throw new Error('format must be keyshot, dae, 3dm, obj, step, stl or 3mf.');
      const sc = sceneRef(scene);
      if (activeScene()?.id !== sc.id) {
        mayChangeView('Opening another scene');
        scenes.open(sc.id);
      }
      await sceneReady();
      const r = useRender.getState();
      const keep = r.exportEnv;
      if (typeof include_environment === 'boolean') r.set({ exportEnv: include_environment });
      try {
        const files = await runTo(path, sceneExportItems(quiet, package_textures ?? packTextures()).find((it) => it.label === label), String(format));
        return { scene: sc.name, format, ...(r.endless ? { environment_included: !!useRender.getState().exportEnv } : {}), ...files };
      } finally {
        if (typeof include_environment === 'boolean') useRender.getState().set({ exportEnv: keep });
      }
    },
  },
  {
    name: 'export_animation',
    kind: 'destructive',
    title: 'Export the inflation as an animation',
    description:
      'The inflation from the flat sheet to the last frame, as the Export tab\'s Animation row: abc (Alembic, for KeyShot, Houdini, Maya, Cinema 4D, Blender; finish maps beside it) or glb (animated, finish inside). Of the live run only: a saved form keeps just its last shape, not the frames (to animate one, form_edit {form, use:"shape_and_settings"}, inflate, then call this without form). frames: all, 250, 100 (default) or 50, picked evenly; fps 24 (default), 25, 30, 60; units m (default), cm, mm; up y (default) or z. Returns the files, sizes and length in seconds.',
    input: {
      type: 'object',
      properties: {
        path: pathProp,
        format: { type: 'string', enum: ['abc', 'glb'] },
        form: str('Not animatable (a saved form keeps only its last shape); refused with how to re-inflate it'),
        frames: { type: 'string', enum: ['all', '250', '100', '50'] },
        fps: { type: 'string', enum: ['24', '25', '30', '60'] },
        units: { type: 'string', enum: ['m', 'cm', 'mm'] },
        up: { type: 'string', enum: ['y', 'z'] },
        package_textures: texProp,
      },
      required: ['path'],
    },
    run: async ({ path, format = 'abc', form, frames = '100', fps = '24', units = 'm', up = 'y', package_textures }) => {
      const p: Prefs = { fmt: format, count: String(frames) as Prefs['count'], fps: String(fps) as Prefs['fps'], unit: units, up };
      if (!['abc', 'glb'].includes(p.fmt) || !['all', '250', '100', '50'].includes(p.count) || !['24', '25', '30', '60'].includes(p.fps) || !['m', 'cm', 'mm'].includes(p.unit) || !['y', 'z'].includes(p.up))
        throw new Error('format abc / glb; frames all / 250 / 100 / 50; fps 24 / 25 / 30 / 60; units m / cm / mm; up y / z.');
      if (!path) throw new Error('Give path.');
      // A saved form stores one frame (its last shape), so the Export tab hides
      // the Animation row for it; only the live run has the frames.
      const again = (name: string) =>
        `A saved form keeps only its last shape, not the inflation's frames, so "${name}" can't be animated. To animate it: form_edit {form:"${name}", use:"shape_and_settings"}, inflate, then export_animation without form.`;
      if (form !== undefined && form !== null && form !== '') {
        const f = formRef(typeof form === 'number' || /^\d+$/.test(String(form)) ? Number(form) : String(form));
        throw new Error(again(f.name));
      }
      const o = await piece(undefined);
      if (useApp.getState().mode === 'snapshots' && (o.anim?.frames.length ?? 0) < 2) throw new Error(again(o.name));
      const { files, frames: n } = await animationFiles(o, p, package_textures ?? packTextures());
      const written = await writeFilesTo(path, files);
      return { piece: o.name, frames: n, seconds: Math.round((n / Number(p.fps)) * 10) / 10, ...filesView(written) };
    },
  },
  {
    name: 'export_web_preview',
    kind: 'destructive',
    title: 'Export a Web 3D preview',
    description: `One .html the client double-clicks to turn the piece round in any browser (Export, Web 3D preview). what: scene (default; the open one or scene, with its lighting; shadows baked in unless shadows: false, when Shadows is on in the Environment tab) or form (the form open in Forms, or form; studio light on black). Returns its size and whether it fits an email (about ${EMAIL_MB} MB).`,
    input: {
      type: 'object',
      properties: {
        path: pathProp,
        what: { type: 'string', enum: ['scene', 'form'] },
        scene: str('Scene id or name (what: scene)'),
        form: str('Form name or number (what: form)'),
        shadows: bool('Bake the shadows in (default true; they add to the size)'),
      },
      required: ['path'],
    },
    run: async ({ path, what = 'scene', scene, form, shadows = true }) => {
      if (!path) throw new Error('Give path.');
      let name: string;
      if (what === 'form') {
        if (form !== undefined) await showForm(form);
        else await toMode('snapshots', 'Forms');
        name = useLibrary.getState().view?.name || 'Form';
      } else {
        const sc = sceneRef(scene);
        if (activeScene()?.id !== sc.id) {
          mayChangeView('Opening another scene');
          scenes.open(sc.id);
        }
        await sceneReady();
        name = sc.name;
      }
      const title = `${name} – Web 3D preview`;
      const { html, mb } = await buildWebPreview(title, what === 'form' ? 'form' : 'scene', { shadows: !!shadows });
      const written = await writeFilesTo(path, [{ name: `${title}.html`, data: html }]);
      return { file: written[0]?.path, mb: Math.round(mb * 10) / 10, fits_email: mb <= EMAIL_MB };
    },
  },
  {
    name: 'export_picture',
    kind: 'destructive',
    title: 'Save a picture of a view',
    description: 'Save the Draw board, the Inflate 3D view or the Forms 3D view (form: open that one first) as on screen, as the Export tab\'s Picture: size 1k, 2k or 4k (default; long side 1024, 2048, 3840 px), png (default) or jpeg. Switches tab. For Scenes use render_picture.',
    input: {
      type: 'object',
      properties: {
        path: pathProp,
        view: { type: 'string', enum: ['draw', 'inflate', 'forms'] },
        size: { type: 'string', enum: ['1k', '2k', '4k'] },
        format: { type: 'string', enum: ['png', 'jpeg'] },
        form: str('Forms: the form to show (name or number)'),
      },
      required: ['path', 'view'],
    },
    run: async ({ path, view, size: sz = '4k', format = 'png', form }) => {
      const px = { '1k': 1024, '2k': 2048, '4k': 3840 }[String(sz)];
      if (!px) throw new Error('size is 1k, 2k or 4k.');
      if (view === 'forms') {
        if (form !== undefined) await showForm(form);
        else await toMode('snapshots', 'Forms');
      } else if (view === 'draw') await toMode('shape', 'Draw');
      else if (view === 'inflate') await toMode('inflate', 'Inflate');
      else throw new Error('view is draw, inflate or forms.');
      await sleep(300);
      const { result, written } = await saveFilesTo(path, () => quickPng(px, format === 'jpeg' || format === 'jpg' ? 'jpg' : 'png'));
      if (!result || !written.length) throw new Error('Nothing on screen to save yet.');
      return filesView(written);
    },
  },
  {
    name: 'export_outline',
    kind: 'destructive',
    title: 'Flat outline as DXF or SVG',
    description: 'The drawing as a flat outline, real size in mm, a layer per line type (Simflate\'s exact copy inside the SVG, so import_file brings it back exactly): dxf (AutoCAD, cutting) or svg (default, or the path ending). selected: only the selected shapes. With path it writes the file; without, returns the text.',
    input: { type: 'object', properties: { path: str('A folder, or the file path ending .svg / .dxf (optional)'), format: { type: 'string', enum: ['svg', 'dxf'] }, selected: bool('Only the selected shapes') } },
    run: async ({ path, format, selected }) => {
      const st = useApp.getState();
      const shapes = selected ? st.shapes.filter((s) => st.selected.includes(s.id)) : st.shapes;
      if (!shapes.length) throw new Error(selected ? 'Nothing selected.' : 'The drawing is empty.');
      const fmt = formatOf(format, path) === 'dxf' ? 'dxf' : 'svg';
      const text = fmt === 'dxf' ? buildDxf(shapes) : buildSvg(shapes);
      if (!path) return text;
      // A path ending .svg / .dxf is the file; anything else is a folder (as every export tool), session 50.
      const p = String(path).toLowerCase().endsWith(`.${fmt}`) ? String(path) : `${String(path).replace(/[\/]+$/, '')}/${(useApp.getState().project.name || 'simflate').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'simflate'}-outline.${fmt}`;
      return { written: await invoke<string>('mcp_write_file', { path: p, text }), shapes: shapes.length, kb: Math.max(1, Math.round(text.length / 1000)) };
    },
  },
];
