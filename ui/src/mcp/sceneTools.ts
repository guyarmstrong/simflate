// AI connection, Scenes half (session 36; Rev H 7, 8, 12): everything a
// person does in the Scenes mode, for an AI: scenes and their items (forms,
// groups, CAD models; hundreds at once, e.g. a vine or a panelled piece),
// materials, environments, cameras, pictures (one or every combination), CAD
// import and .simform / .simscene files. Each tool works on the app's own
// stores, so the window shows what the AI does and Ctrl+Z undoes it.

import { formPieceCount, solidPieceBoxes } from '../model/formPieces';
import { mayChangeView } from './hooks';
import * as THREE from 'three';
import type { Tool } from './tools';
import { useApp, type WorkbenchFinish } from '../state/store';
import { useLibrary, fileSnapshots } from '../library/library';
import type { Snapshot } from '../library/db';
import { adoptForm, activeScene, finishOfForm, PIECE_HOME, scenes, shapeOf, useScenes, type ItemSpec, type PlacePreset, type SceneItem, type SimScene } from '../state/scenes';
import { studio, useStudio, lensOfFov, fovOfLens, orbitOf, DOF_START, type SavedCamera, type SimEnvironment } from '../state/studio';
import { LABEL_FINISHES, LABEL_MAPPINGS, labelImageFromFile, textLabelSvg } from '../viewer/labels';
import type { SceneLabel } from '../state/scenes';
import { formatOf, modelParts, models, mtlPictures, pictureName, modelTemplate, useModels, MODEL_FORMATS, type ModelRecipe, type ModelUnits, type ModelUp, type SimModel } from '../state/models';
import { sceneHistory } from '../state/sceneHistory';
import { ASPECTS, renderHook, useRender, type Backdrop } from '../viewer/renderStore';
import { allStudios, skyRoom, studioById } from '../viewer/studio';
import { ENDLESS_DOMES, domeFits, endlessDomeFor } from '../viewer/endless';
import { leaveEndless, pickDome, setEndless } from '../viewer/endlessPick';
import { viewBridge } from '../viewer/viewBridge';
import { DEFAULT_FINISH_OPTS, LOOKS, METALS, type Coat, type Look, type MetalId } from '../viewer/materials';
import { LIBRARY, extraMaterials, libById, type ItemMaterial, type TexKind } from '../viewer/matLibrary';
import { aiMaterials, useAiMaterials, type AiMaterial, type AiWeld } from '../state/aiMaterials';
import { bringIn, formFileText, sceneFileText } from '../io/simfiles';
import { viewStats } from '../viewer/Viewport3D';
import { importHdris } from '../viewer/customHdri';
import { partObj, PART_KINDS, type PartKind, type PartSpec } from './makeModel';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const frames = (k: number) => new Promise<void>((done) => {
  const step = (left: number) => (left <= 0 ? done() : requestAnimationFrame(() => step(left - 1)));
  step(k);
});
async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}
const num = (description: string) => ({ type: 'number', description });
const str = (description: string) => ({ type: 'string', description });
const bool = (description: string) => ({ type: 'boolean', description });
const r1 = (v: number) => Math.round(v * 10) / 10;
const MAX_BATCH = 5000;

// ── Finding things by id or name ─────────────────────────────────────────

export function sceneRef(ref?: string): SimScene {
  const st = useScenes.getState();
  if (!ref) {
    const sc = activeScene();
    if (!sc) throw new Error('No scene open. Call scene_new first.');
    return sc;
  }
  const sc = st.scenes.find((s) => s.id === ref) ?? st.scenes.find((s) => s.name === ref);
  if (!sc) throw new Error(`No scene “${ref}”. Scenes: ${st.scenes.map((s) => `${s.name} (${s.id})`).join(' | ') || 'none'}.`);
  return sc;
}

/** A form by id, exact name or 1-based number in This file (Recent forms by id or name too). */
export function formRef(ref: string | number): Snapshot {
  const all = useLibrary.getState().snapshots;
  const mine = fileSnapshots();
  const f = typeof ref === 'number' ? mine[ref - 1] : (all.find((x) => x.id === ref) ?? mine.find((x) => x.name === ref) ?? all.find((x) => x.name === ref));
  if (!f) throw new Error(`No form “${ref}”. Forms in this file: ${mine.map((x, i) => `${i + 1}. ${x.name}`).join(' | ') || 'none'}.`);
  return f;
}

function modelRef(ref: string): SimModel {
  const list = useModels.getState().models;
  const m = list.find((x) => x.id === ref) ?? list.find((x) => x.name === ref);
  if (!m) throw new Error(`No model “${ref}”. Models: ${list.map((x) => `${x.name} (${x.id})`).join(' | ') || 'none (import_model first)'}.`);
  return m;
}

/** A model file from a path, or written straight in text (OBJ, STL in ASCII, PLY,
 *  glTF JSON...) with file_name for its type: no temporary file to lose (session 41). */
async function modelFile(path: unknown, text: unknown, fileName: unknown): Promise<{ file: string; data: Blob }> {
  if (typeof text === 'string' && text.trim()) {
    const file = typeof fileName === 'string' && fileName.trim() ? fileName.trim() : typeof path === 'string' && path ? String(path).split(/[\\/]/).pop()! : '';
    if (!/\.[a-z0-9]+$/i.test(file)) throw new Error('With text, give file_name ending in the format, e.g. strings.obj.');
    return { file, data: new Blob([text]) };
  }
  if (typeof path !== 'string' || !path) throw new Error('Give path (a file on this computer) or text (the file itself) with file_name.');
  const data = await invoke<ArrayBuffer>('mcp_read_bytes', { path }).catch((e) => {
    throw new Error(`Could not read ${path}: ${String((e as Error)?.message ?? e)}. If you made it, pass its contents as text (with file_name) instead.`);
  });
  return { file: String(path).split(/[\\/]/).pop()!, data: new Blob([data]) };
}

/** An OBJ's .mtl and what it can't show (session 47): the .mtl named by its
 *  `mtllib` line (or mtl_text given), read from beside the file; and how many
 *  line objects (`l`: outlines) it has, which are not drawn (only surfaces). */
async function objExtras(file: string, data: Blob, path: unknown, mtlText: unknown): Promise<{ mtl?: string; notes: string[] }> {
  const notes: string[] = [];
  if (!/\.obj$/i.test(file)) return { notes };
  const text = await data.text();
  const lines = (text.match(/^l\s/gm) ?? []).length;
  if (lines) notes.push(`${lines} line object${lines === 1 ? '' : 's'} (OBJ "l": outlines) not shown: only surfaces are drawn.`);
  if (typeof mtlText === 'string' && mtlText.trim()) return { mtl: mtlText, notes };
  const lib = text.match(/^mtllib\s+(.+?)\s*$/m)?.[1];
  if (!lib) return { notes };
  if (typeof path !== 'string' || !path) {
    notes.push(`It names ${lib}: pass its text as mtl_text to keep the colours.`);
    return { notes };
  }
  const where = String(path).replace(/[^\\/]*$/, '') + lib;
  try {
    const bytes = await invoke<ArrayBuffer>('mcp_read_bytes', { path: where });
    return { mtl: new TextDecoder().decode(bytes), notes };
  } catch {
    notes.push(`${lib} not found beside it: colours left grey (pass mtl_text to add them).`);
    return { notes };
  }
}

/** The pictures (textures) a DAE or OBJ points to, read from beside the file
 *  (as it names them, or by name beside it or in a folder named like it, as
 *  SketchUp exports them) (s64). Missing ones noted. */
async function modelPictures(file: string, data: Blob, path: unknown, mtl: string | undefined): Promise<{ pictures?: Map<string, Blob>; notes: string[] }> {
  const fmt = formatOf(file);
  if ((fmt !== 'dae' && fmt !== 'obj') || typeof path !== 'string' || !path) return { notes: [] };
  const text = fmt === 'dae' ? await data.text() : '';
  const raw = fmt === 'dae' ? Array.from(text.matchAll(/<image\b[^>]*>\s*<init_from>(?:\s*<ref>)?([^<]+)</g), (x) => x[1].trim()) : mtlPictures(mtl ?? '');
  if (!raw.length) return { notes: [] };
  const dir = path.replace(/[^\\/]*$/, '');
  const stem = file.replace(/\.[^.]+$/, '');
  const pictures = new Map<string, Blob>();
  const lost: string[] = [];
  for (const r of new Set(raw)) {
    let rel = r.replace(/^file:\/\/\/?/i, '');
    try {
      rel = decodeURIComponent(rel);
    } catch {
      /* as it is */
    }
    const name = pictureName(rel);
    const tries = /^([a-z]:|[\\/])/i.test(rel) ? [rel] : [];
    tries.push(dir + rel, dir + name, `${dir}${stem}/${name}`);
    let got: ArrayBuffer | null = null;
    for (const t of tries) {
      got = await invoke<ArrayBuffer>('mcp_read_bytes', { path: t }).catch(() => null);
      if (got) break;
    }
    if (got) pictures.set(name, new Blob([got]));
    else lost.push(name);
  }
  return { ...(pictures.size ? { pictures } : {}), notes: lost.length ? [`${lost.length} picture${lost.length > 1 ? 's' : ''} not found beside it (${lost.slice(0, 3).join(', ')}): shown in plain colour.`] : [] };
}

/** A recipe from tool arguments (none without text). */
function recipeFrom(text: unknown, note: unknown, language: unknown): ModelRecipe | null {
  if (typeof text !== 'string' || !text.trim()) return null;
  return { text, ...(typeof note === 'string' && note.trim() ? { note: note.trim() } : {}), ...(typeof language === 'string' && language.trim() ? { language: language.trim() } : {}), saved: Date.now() };
}

function envRef(ref: string): SimEnvironment {
  const list = useStudio.getState().environments;
  const e = list.find((x) => x.id === ref) ?? list.find((x) => x.name === ref);
  if (!e) throw new Error(`No environment “${ref}”. Environments: ${list.map((x) => x.name).join(' | ') || 'none (environment_save first)'}.`);
  return e;
}

function camRef(ref: string): SavedCamera {
  const list = useStudio.getState().cameras;
  const c = list.find((x) => x.id === ref) ?? list.find((x) => x.name === ref);
  if (!c) throw new Error(`No camera “${ref}”. Cameras: ${list.map((x) => x.name).join(' | ') || 'none (camera_save first)'}.`);
  return c;
}

function itemRef(sc: SimScene, id: string): SceneItem {
  // By id, its own name, or the name it shows (a placed form / model without a name of
  // its own shows the form's or model's: s51, "Paving" wasn't found).
  const it = sc.items.find((x) => x.id === id) ?? sc.items.find((x) => x.name === id) ?? sc.items.find((x) => !x.name && itemView(x).name === id);
  if (!it) throw new Error(`No item ${id} in “${sc.name}”. get_scene lists the ids.`);
  return it;
}

const LOOK_NAMES = LOOKS.filter((l) => l.group === 'finish').map((l) => l.value);
/** A finish from the AI's settings. prev: what the item or piece wears now; then
 *  only what is given changes (a new PVD colour keeps the PVD's size, place and
 *  amount, the look and the beetle colours), as changing one setting in the panel does. */
function finishFrom(a: any, welds?: unknown, prev?: WorkbenchFinish): WorkbenchFinish | undefined {
  if (!a) return undefined;
  // look left out: kept, or polished (s51: { coat: "pvd" } alone was refused).
  const look = a.look ?? prev?.look ?? 'polished';
  if (!LOOK_NAMES.includes(look)) throw new Error(`finish.look must be one of ${LOOK_NAMES.join(', ')}.`);
  const COATS: Coat[] = ['pvd', 'iridescent', 'heat', 'powder', 'candy'];
  if (a.coat && !COATS.includes(a.coat)) throw new Error(`finish.coat must be one of ${COATS.join(', ')} (or left out for bare steel).`);
  const base = useApp.getState().benchFinish ?? useApp.getState();
  // Exactly the finish asked for: bare steel unless a coat is given (or the item
  // already wears one). (It took the coat picked on the Finish panel before:
  // every AI-placed form came out gold.)
  const prevCoat = prev ? (prev.finishOpts.coat ?? null) : null;
  const coat: Coat | null = a.coat ?? (a.pvd_colour ? 'pvd' : prevCoat);
  if (a.metal !== undefined && !METALS.some((m) => m.id === a.metal)) throw new Error(`finish.metal must be one of ${METALS.map((m) => m.id).join(', ')}.`);
  if (a.weather !== undefined && !(typeof a.weather === 'number' && a.weather >= 0 && a.weather <= 1)) throw new Error('finish.weather is 0 (new) to 1 (aged).');
  // s70: the weld method on this item (left out: the item's own, else its form's).
  const wm = a.weldMethod === 'original' ? 'shading' : a.weldMethod;
  if (wm !== undefined && wm !== 'shading' && wm !== 'wrapped') throw new Error('finish.weldMethod is original (or shading) or wrapped.');
  const keep = prev && coat === prevCoat ? prev.finishOpts : { ...DEFAULT_FINISH_OPTS, weldRev: base.finishOpts.weldRev };
  return {
    ...(prev?.welds !== undefined ? { welds: prev.welds } : {}),
    look: look as Look,
    pvdColor: a.pvd_colour ?? prev?.pvdColor ?? base.pvdColor,
    finishOpts: { ...keep, coat, ...(a.metal ? { metal: a.metal as MetalId } : {}), ...(a.weather !== undefined ? { weather: a.weather } : {}), ...(wm ? { weldMethod: wm } : {}) },
    beetleFace: prev?.beetleFace ?? base.beetleFace,
    beetleEdge: prev?.beetleEdge ?? base.beetleEdge,
    ...(typeof welds === 'boolean' ? { welds } : typeof a.welds === 'boolean' ? { welds: a.welds } : {}),
  };
}

/** A library material by id (patinas, stone, wood ...), for an item or a piece. */
function materialFrom(id: unknown, welds?: unknown): ItemMaterial | undefined {
  if (id === undefined || id === null) return undefined;
  // Or with its own settings (session 49): { id, color, roughness, size_mm, rotation, mapping }.
  const o = typeof id === 'object' ? (id as Record<string, unknown>) : null;
  const mid = o ? o.id : id;
  if (typeof mid !== 'string' || !libById(mid)) throw new Error(`material must be a library id, e.g. ${LIBRARY.filter((m) => m.cat === 'patina').map((m) => m.id).join(', ')} (get_scene lists them all), or { id, color, roughness, size_mm, rotation, mapping }.`);
  const base = libById(mid)!;
  const out: ItemMaterial = { id: mid, ...(typeof welds === 'boolean' ? { welds } : {}) };
  if (o) {
    if (o.color !== undefined) out.color = hex(o.color, 'color');
    if (typeof o.roughness === 'number') out.roughness = Math.min(2, Math.max(0, o.roughness));
    if (typeof o.size_mm === 'number') out.scale = Math.min(20000, Math.max(1, o.size_mm)) / (base.size ?? 100);
    if (typeof o.rotation === 'number') out.rotation = o.rotation;
    if (o.mapping !== undefined) {
      if (o.mapping !== 'box' && o.mapping !== 'uv') throw new Error('mapping is box or uv.');
      out.mapping = o.mapping;
    }
  }
  return out;
}

/** The form's own finish, for an item that has none of its own. */
function finishOfFormOf(it: SceneItem): WorkbenchFinish | undefined {
  const f = it.formId ? useLibrary.getState().snapshots.find((x) => x.id === it.formId) : undefined;
  return f ? finishOfForm(f) : undefined;
}

/** An item's own material settings, as said back (size in mm). */
const matSettings = (m: ItemMaterial) => {
  const base = libById(m.id);
  return [
    m.color ? `tint ${m.color}` : '',
    typeof m.roughness === 'number' ? `roughness ${m.roughness}` : '',
    typeof m.scale === 'number' && m.scale !== 1 ? `size ${Math.round((base?.size ?? 100) * m.scale)} mm` : '',
    m.rotation ? `rotation ${m.rotation}` : '',
    m.mapping ? `mapping ${m.mapping}` : '',
  ].filter(Boolean);
};
const lookName = (f?: WorkbenchFinish, m?: ItemMaterial) =>
  // The PVD colour too (session 47: two sizes in different PVD colours both read "polished pvd").
  m ? [`material ${m.id}`, ...matSettings(m), m.welds === false ? 'welds off' : ''].filter(Boolean).join(', ') : f ? [f.finishOpts.metal, f.look, f.finishOpts.coat, f.finishOpts.coat === 'pvd' ? f.pvdColor : '', f.finishOpts.weather ? `weather ${f.finishOpts.weather}` : '', f.welds === false ? 'welds off' : ''].filter(Boolean).join(' ') : undefined;

/** How many pieces the form an item shows has (0 for groups and models). */
function pieceCount(it: SceneItem): number {
  if (it.modelId) return modelParts(it.modelId).length;
  const f = it.formId && it.formPiece === undefined ? useLibrary.getState().snapshots.find((x) => x.id === it.formId) : undefined;
  return f ? formPieceCount(f) : 0;
}

/** Where each piece of a form lies as inflated, in the form's own space
 *  (mm from its middle, Y up as on the board): the AI needs this to know
 *  which piece is which (they are not numbered left to right) and how far
 *  to move one. Up to 60 pieces. */
function pieceMap(it: SceneItem) {
  // A CAD model's parts (bodies): their names from the file, numbered from 1.
  if (it.modelId) {
    const names = modelParts(it.modelId);
    return names.length > 1 && names.length <= 200 ? names.map((name, i) => ({ piece: i + 1, name })) : undefined;
  }
  const f = it.formId && it.formPiece === undefined ? useLibrary.getState().snapshots.find((x) => x.id === it.formId) : undefined;
  if (f?.solids) {
    // 3D form: each body's middle and size (mm, the form's own space, Z up).
    const bs = formPieceCount(f) > 1 && formPieceCount(f) <= 60 ? solidPieceBoxes(f) : [];
    if (!bs.length) return undefined;
    const c = [0, 1, 2].map((k) => (Math.min(...bs.map((b) => b.min[k])) + Math.max(...bs.map((b) => b.max[k]))) / 2);
    return bs.map((b, i) => ({ piece: i + 1, centre: [0, 1, 2].map((k) => Math.round((b.min[k] + b.max[k]) / 2 - c[k])), size: [0, 1, 2].map((k) => Math.round(b.max[k] - b.min[k])) }));
  }
  const ps = f?.pieces ?? [];
  if (ps.length < 2 || ps.length > 60) return undefined;
  const boxes = ps.map((pc) => {
    const xs = pc.outer.map((q) => q[0]), ys = pc.outer.map((q) => q[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  });
  const cx = (Math.min(...boxes.map((b) => b[0])) + Math.max(...boxes.map((b) => b[2]))) / 2;
  const cy = (Math.min(...boxes.map((b) => b[1])) + Math.max(...boxes.map((b) => b[3]))) / 2;
  return boxes.map((b, i) => ({ piece: i + 1, centre: [Math.round((b[0] + b[2]) / 2 - cx), Math.round((b[1] + b[3]) / 2 - cy)], size: [Math.round(b[2] - b[0]), Math.round(b[3] - b[1])] }));
}

// ── What to send back ────────────────────────────────────────────────────

function itemView(it: SceneItem) {
  const forms = useLibrary.getState().snapshots;
  const mdl = it.modelId ? useModels.getState().models.find((m) => m.id === it.modelId) : undefined;
  return {
    id: it.id,
    kind: it.kind,
    name: it.name || (it.formId ? forms.find((f) => f.id === it.formId)?.name : mdl?.name) || it.kind,
    parent: it.parentId,
    ...(it.formId ? { form: it.formId } : {}),
    ...(it.formId && typeof it.formPiece === 'number' ? { form_piece: it.formPiece + 1 } : {}),
    ...(it.modelId ? { model: it.modelId } : {}),
    place: { x: r1(it.x), y: r1(it.y), z: r1(it.z), rx: r1(it.rx), ry: r1(it.ry), rz: r1(it.rz), scale: it.scale },
    ...(it.finish || it.material ? { finish: lookName(it.finish, it.material) } : {}),
    ...(it.hidden ? { hidden: true } : {}),
    ...(it.backdrop ? { backdrop: true } : {}),
    ...(it.endless ? { endless: it.endlessPart ?? true, ...(it.endlessLook?.gain !== undefined ? { brightness: it.endlessLook.gain } : {}), ...(it.endlessLook?.tint ? { tint: it.endlessLook.tint } : {}) } : {}),
    ...(it.matLink ? { material_link: it.matLink } : {}),
    ...(it.labels?.length
      ? { labels: it.labels.map((l) => ({ id: l.id, name: l.name, mapping: l.mapping ?? 'planar', ...(l.axis ? { axis: l.axis } : {}), finish: l.finish, ...(l.material ? { material: l.material } : {}), ...(l.color ? { colour: l.color } : {}), size_mm: r1(l.size), rotation: r1(l.rotation), at: l.at.map(r1), ...(l.hidden ? { hidden: true } : {}) })) }
      : {}),
    // One part of a split CAD model is one body: its name, not the model's whole
    // part list (session 47: 152 parts each repeating 152 names made replies ~1 MB).
    ...(it.modelId && typeof it.modelPart === 'number'
      ? { part: modelParts(it.modelId)[it.modelPart] ?? it.modelPart + 1 }
      : pieceCount(it) > 1
        ? { pieces: pieceCount(it), piece_map: pieceMap(it) }
        : {}),
    // Pieces moved or dressed on their own (numbers from 1, as in the tree).
    ...(it.pieces && Object.keys(it.pieces).length
      ? {
          piece_changes: Object.entries(it.pieces).map(([k, v]) => ({
            piece: Number(k) + 1,
            ...(v.place ? { place: { x: r1(v.place.x), y: r1(v.place.y), z: r1(v.place.z), rx: r1(v.place.rx), ry: r1(v.place.ry), rz: r1(v.place.rz), scale: v.place.scale } } : {}),
            ...(v.finish || v.material ? { finish: lookName(v.finish, v.material) } : {}),
            ...(v.matLink ? { material_link: v.matLink } : {}),
          })),
        }
      : {}),
  };
}

const dofView = (d: { fstop: number; focus: number | null }) => ({ f_stop: r1(d.fstop), focus_mm: d.focus === null ? 'auto' : Math.round(d.focus) });

function studioView() {
  const st = useStudio.getState();
  const r = useRender.getState();
  return {
    environment: st.envId ? st.environments.find((e) => e.id === st.envId)?.name : null,
    ...(st.envId ? { environment_changed: st.envChanged } : {}),
    camera: st.cameraId ? st.cameras.find((c) => c.id === st.cameraId)?.name : null,
    lighting: { hdri: r.studio, rotation: r.angle, light_height: r.height, brightness: r.exposure, light_edges: r.softness, background: r.endless ? 'endless' : r.backdrop, background_blur: r.bgBlur, background_room: skyRoom(studioById(r.studio), r.bgRoom) / 1000, ...(r.endless ? { endless: true, endless_dome: endlessDomeFor(studioById(r.studio), 0, r.endlessDome)?.id ?? null, hdri_matches_dome: (() => { const d = endlessDomeFor(studioById(r.studio), 0, r.endlessDome); return d ? domeFits(d, studioById(r.studio)) : null; })() } : {}), warmth: r.warmth, colour: r.colour, floor: st.floor, floor_reflections: !!r.reflect, shadow_colour: st.shadowColour, shadow_softness: useApp.getState().position.softness, shadows: r.shadows ? (r.shadowAmount ?? 1) : 0, ambient_occlusion: r.aoAmount ?? 0.5, pieces_reflect: r.pieceReflect !== false },
    environments: st.environments.map((e) => ({ id: e.id, name: e.name, hdri: e.stage.studio, floor: e.floor })),
    cameras: st.cameras.map((c) => ({ id: c.id, name: c.name, position: c.position.map(r1), target: c.target.map(r1), lens_mm: r1(lensOfFov(c.fov)), ...(c.dof ? { depth_of_field: dofView(c.dof) } : {}), ...(c.locked ? { locked: true } : {}) })),
    depth_of_field: st.dof ? dofView(st.dof) : 'off',
  };
}

// ── Getting the view ready for a picture ────────────────────────────────

export async function toScenes() {
  if (useApp.getState().mode !== 'render') {
    mayChangeView('Switching to the Scenes tab');
    useApp.getState().setMode('render');
    await sleep(400);
  }
}

/** Wait until the open scene's forms have their smooth mesh and its models are read (max 30 s:
 *  longer than the AI app waits for an answer, it timed out though the picture came). */
export async function sceneReady() {
  await toScenes();
  const end = Date.now() + 30000;
  for (;;) {
    const sc = activeScene();
    const forms = useLibrary.getState().snapshots;
    const waiting = (sc?.items ?? []).filter((p) => (p.formId ? !forms.find((f) => f.id === p.formId)?.render : p.modelId ? !modelTemplate(p.modelId) : false));
    if (!waiting.length) break;
    if (Date.now() > end) {
      console.warn(`render: no smooth mesh yet for ${[...new Set(waiting.map((p) => p.formId ?? p.modelId))].join(', ')}; rendering without waiting longer`);
      break;
    }
    await sleep(300);
  }
  await sleep(500);
  await frames(3);
}

function blobToBase64(b: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(b);
  });
}

async function renderTo(path: string, longSide: number, aspect: string, format: 'png' | 'jpeg'): Promise<{ path: string; width: number; height: number }> {
  if (!renderHook.render) throw new Error('The 3D view is not ready.');
  const ratio = ASPECTS.find((a) => a.id === aspect)?.ratio ?? renderHook.viewAspect();
  const L = Math.max(256, Math.min(8192, Math.round(longSide)));
  const [w, h] = ratio >= 1 ? [L, Math.round(L / ratio)] : [Math.round(L * ratio), L];
  if (format === 'jpeg' && useRender.getState().backdrop === 'transparent') throw new Error('A clear background needs PNG.');
  const blob = await renderHook.render(w, h, format === 'png' ? 'image/png' : 'image/jpeg', () => {}, () => false);
  if (!blob) throw new Error('Nothing was drawn (is there a form or model in the scene?).');
  const written = await invoke<string>('mcp_write_base64', { path, data: await blobToBase64(blob) });
  return { path: written, width: w, height: h };
}

const ext = (format: string) => (format === 'png' ? 'png' : 'jpg');
const safe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '-').trim();
const PLACE = {
  x: num('mm, relative to the parent (the scene for top-level items); the item\'s middle'),
  y: num('mm'),
  z: num('mm; left out for a top-level form / model = resting on the floor'),
  rx: num('Turn about X, degrees (XYZ order)'),
  ry: num('Turn about Y, degrees'),
  rz: num('Turn about Z, degrees'),
  scale: num('Even size, 1 = true size'),
};
const FINISH = {
  type: 'object',
  description: `A Simflate finish on this placed form or model (the form itself never changes): look one of ${LOOK_NAMES.join(', ')}; metal (${METALS.map((m) => m.id).join(', ')}; left out = stainless); weather 0 (new) to 1 (slightly aged); coat (pvd, iridescent, heat, powder, candy; left out = bare metal); pvd_colour hex for PVD (implies coat pvd); weldMethod original or wrapped (3D forms; left out = the form's own). On an item that has a finish (scene_update_items), only what you give changes: e.g. { pvd_colour } alone recolours its PVD and keeps its look and PVD settings.`,
  properties: {
    look: str('Finish'),
    metal: { type: 'string', enum: METALS.map((m) => m.id) },
    weather: num('0 new ... 1 slightly aged'),
    coat: { type: 'string', enum: ['pvd', 'iridescent', 'heat', 'powder', 'candy'] },
    pvd_colour: str('#rrggbb, for PVD'),
  },
};
const WELDS = bool('Welds on (default) or off. Every form keeps its welded shape; on shows the weld: TIG on metals and patinas, a clean seam through PVD / iridescent / heat tint, the bead under paint. It stays when the finish or material changes.');
const MATERIAL = {
  type: ['string', 'object'],
  description:
    "A library material id instead of a finish (the form keeps its weld; see welds): patinas for weathered metal (rust, verdigris, aged-brass, copper-worn ...), stone, concrete, wood, glass, or one an AI made (material_create). get_scene lists them. Or an object with this item's own settings: { id, color (#rrggbb tint), roughness (x the photo's, 0 … 2), size_mm (real size of one repeat), rotation (degrees), mapping (box: from all sides in real mm; uv: the part's own UVs, on a form the flat sheet, on a CAD model 1 UV square = 1 m) }.",
  properties: { id: str('Library or AI material id'), color: str('#rrggbb'), roughness: num('0 … 2'), size_mm: num('Real size of one repeat, mm'), rotation: num('Degrees'), mapping: { type: 'string', enum: ['box', 'uv'] } },
};


// ── AI-made materials (session 42, Guy: any AI makes its own materials from
// scratch: settings, a blotch layer and / or pictures) ─────────────────

const TEX_KINDS: TexKind[] = ['color', 'normal', 'rough', 'metal'];
const PICTURE_TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', svg: 'image/svg+xml' };

/** A picture for a material map: a file path, a data: URL or SVG text (an AI can
 *  draw a pattern itself). Shrunk to library size (colour 1024, others 512) and
 *  kept as JPEG in the project. */
async function pictureFrom(v: unknown, kind: TexKind): Promise<string> {
  if (typeof v !== 'string' || !v.trim()) throw new Error(`maps.${kind}: give a file path, a data: URL or SVG text.`);
  const t = v.trim();
  let blob: Blob;
  if (t.startsWith('data:image/')) blob = await (await fetch(t)).blob();
  else if (t.startsWith('<svg') || t.startsWith('<?xml')) blob = new Blob([t], { type: 'image/svg+xml' });
  else {
    const ext = t.split('.').pop()!.toLowerCase();
    const type = PICTURE_TYPES[ext];
    if (!type) throw new Error(`maps.${kind}: ${t.split(/[\\/]/).pop()} isn't a picture Simflate reads (PNG, JPEG, WebP, GIF, BMP or SVG; convert EXR / TIFF first).`);
    const data = await invoke<ArrayBuffer>('mcp_read_bytes', { path: t }).catch((e) => {
      throw new Error(`maps.${kind}: could not read ${t}: ${String((e as Error)?.message ?? e)}`);
    });
    blob = new Blob([data], { type });
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => {
      throw new Error(`maps.${kind}: the picture could not be opened.`);
    });
    const w0 = img.naturalWidth || 1024;
    const h0 = img.naturalHeight || 1024;
    const max = kind === 'color' ? 1024 : 512;
    const k = Math.min(1, max / Math.max(w0, h0));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w0 * k));
    c.height = Math.max(1, Math.round(h0 * k));
    const g = c.getContext('2d')!;
    if (kind === 'normal') {
      // Flat where the picture is see-through.
      g.fillStyle = '#8080ff';
      g.fillRect(0, 0, c.width, c.height);
    }
    g.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.9);
  } finally {
    URL.revokeObjectURL(url);
  }
}

const hex = (v: unknown, what: string) => {
  if (typeof v !== 'string' || !/^#[0-9a-f]{6}$/i.test(v.trim())) throw new Error(`${what} must be a colour like #8a8f94.`);
  return v.trim().toLowerCase();
};
const unit = (v: unknown) => Math.min(1, Math.max(0, Number(v)));

/** Material settings from tool arguments (only those given). */
async function aiMaterialArgs(a: Record<string, any>, was?: AiMaterial): Promise<Partial<AiMaterial>> {
  const out: Partial<AiMaterial> = {};
  if (typeof a.name === 'string' && a.name.trim()) out.name = a.name.trim();
  if (typeof a.note === 'string') out.note = a.note.trim() || undefined;
  if (a.color !== undefined) out.color = hex(a.color, 'color');
  if (typeof a.metalness === 'number') out.metalness = unit(a.metalness);
  if (typeof a.roughness === 'number') out.roughness = unit(a.roughness);
  if (typeof a.clearcoat === 'number') out.clearcoat = unit(a.clearcoat);
  if (typeof a.sheen === 'number') out.sheen = unit(a.sheen);
  if (typeof a.transmission === 'number') out.transmission = unit(a.transmission);
  if (typeof a.ior === 'number') out.ior = Math.min(2.5, Math.max(1, a.ior));
  if (typeof a.size_mm === 'number') out.size = Math.min(20000, Math.max(1, a.size_mm));
  if (typeof a.bump === 'number') out.bump = Math.min(5, Math.max(0, a.bump));
  if (typeof a.regular === 'boolean') out.regular = a.regular;
  if (typeof a.grain === 'boolean') out.grain = a.grain;
  if (a.mapping !== undefined) {
    if (a.mapping !== 'box' && a.mapping !== 'uv') throw new Error('mapping is box or uv.');
    out.mapping = a.mapping;
  }
  if (a.weld_as !== undefined) {
    if (!['metal', 'patina', 'paint', 'other'].includes(a.weld_as)) throw new Error('weld_as is metal, patina, paint or other.');
    out.weldAs = a.weld_as as AiWeld;
  }
  if (a.blotches === null) out.noise = undefined;
  else if (a.blotches && typeof a.blotches === 'object') {
    const b = a.blotches;
    const prev = was?.noise;
    out.noise = {
      color: b.color !== undefined ? hex(b.color, 'blotches.color') : (prev?.color ?? '#555555'),
      rough: typeof b.roughness === 'number' ? unit(b.roughness) : (prev?.rough ?? 0.8),
      amount: typeof b.amount === 'number' ? unit(b.amount) : (prev?.amount ?? 0.4),
      ...(typeof b.metalness === 'number' ? { metal: unit(b.metalness) } : prev?.metal !== undefined ? { metal: prev.metal } : {}),
    };
  }
  if (a.maps && typeof a.maps === 'object') {
    const maps: Partial<Record<TexKind, string>> = { ...(was?.maps ?? {}) };
    for (const [k, v] of Object.entries(a.maps)) {
      if (!TEX_KINDS.includes(k as TexKind)) throw new Error(`maps takes ${TEX_KINDS.join(', ')}.`);
      if (v === null) delete maps[k as TexKind];
      else maps[k as TexKind] = await pictureFrom(v, k as TexKind);
    }
    out.maps = maps;
  }
  return out;
}

/** Put a material on items / pieces ([{ id, piece? }]); the weld switch each had stays. */
function wearAiMaterial(id: string, list: unknown) {
  if (!Array.isArray(list)) return [];
  const sc = sceneRef();
  const done: string[] = [];
  for (const x of list as (string | { id: string; piece?: number })[]) {
    const a = typeof x === 'string' ? { id: x, piece: undefined } : x;
    const it = itemRef(sc, a.id);
    if (it.kind === 'group') throw new Error(`${it.id} is a group: give its forms or models.`);
    if (a.piece !== undefined) {
      const n = pieceCount(it);
      if (!Number.isInteger(a.piece) || a.piece < 1 || a.piece > n) throw new Error(`${it.id}: piece is 1 to ${n}.`);
      const own = it.pieces?.[a.piece - 1];
      scenes.setLook(it.id, a.piece - 1, { material: { id, welds: own?.material?.welds ?? own?.finish?.welds ?? it.material?.welds ?? it.finish?.welds ?? true } });
      done.push(`${it.id} piece ${a.piece}`);
    } else {
      scenes.updatePart(it.id, { material: { id, welds: it.material?.welds ?? it.finish?.welds ?? true } });
      done.push(it.id);
    }
  }
  return done;
}

/** Where a material is worn in every scene. */
function aiMaterialUses(id: string): string[] {
  const out: string[] = [];
  for (const sc of useScenes.getState().scenes)
    for (const it of sc.items) {
      if (it.material?.id === id) out.push(`${sc.name}: ${it.id}`);
      for (const [p, v] of Object.entries(it.pieces ?? {})) if (v.material?.id === id) out.push(`${sc.name}: ${it.id} piece ${Number(p) + 1}`);
    }
  return out;
}

function aiMaterialView(m: AiMaterial) {
  return {
    id: m.id,
    name: m.name,
    ...(m.note ? { note: m.note } : {}),
    color: m.color,
    metalness: m.metalness,
    roughness: m.roughness,
    ...(m.clearcoat ? { clearcoat: m.clearcoat } : {}),
    ...(m.sheen ? { sheen: m.sheen } : {}),
    ...(m.transmission ? { transmission: m.transmission, ior: m.ior ?? 1.5 } : {}),
    size_mm: m.size ?? 300,
    bump: m.bump ?? 1,
    ...(m.regular ? { regular: true } : {}),
    ...(m.grain ? { grain: true } : {}),
    ...(m.mapping && m.mapping !== 'box' ? { mapping: m.mapping } : {}),
    ...(m.noise ? { blotches: { color: m.noise.color, roughness: m.noise.rough, amount: m.noise.amount, ...(m.noise.metal !== undefined ? { metalness: m.noise.metal } : {}) } } : {}),
    maps: Object.keys(m.maps ?? {}),
    weld_as: m.weldAs ?? 'other',
    uses: aiMaterialUses(m.id).length,
  };
}

function aiMaterialRef(ref: unknown): AiMaterial {
  const list = useAiMaterials.getState().list;
  const m = list.find((x) => x.id === ref) ?? list.find((x) => x.name === ref);
  if (!m) throw new Error(`No AI material “${String(ref)}”. AI materials: ${list.map((x) => `${x.name} (${x.id})`).join(' | ') || 'none yet (material_create)'}.`);
  return m;
}

const AI_MAT_PROPS = {
  name: str('Its name in the AI made list'),
  note: str('What it is and how it was made, for a later AI or person (e.g. "weathered corten from Steve\'s photo IMG_2041, scale from the bolt spacing")'),
  color: str('#rrggbb: its colour; with a colour picture a tint over it (#ffffff = as the picture)'),
  metalness: num('0 not metal … 1 metal'),
  roughness: num('0 mirror … 1 matt'),
  clearcoat: num('0 … 1: a clear lacquer layer on top'),
  sheen: num('0 … 1: a soft velvet / dust sheen'),
  transmission: num('0 … 1: see-through, like glass'),
  ior: num('Glass: 1 … 2.5 (1.5 glass)'),
  size_mm: num('Millimetres one repeat of the pictures or blotches covers (real size: e.g. 600 for a 600 mm tile)'),
  bump: num('Strength of the bump (normal) picture, 0 … 5 (1 as made)'),
  regular: bool('A regular pattern (tiles, planks, tread plate): keeps its exact repeat (no blend that hides repeats)'),
  grain: bool('Has a direction (wood grain, banded stone): the blend that hides repeats shifts the pictures but never turns them'),
  mapping: { type: 'string', enum: ['box', 'uv'], description: "How it's laid on by default (each item can change it): box from all sides in real mm (no UVs needed); uv along the part's own UVs (a form: the flat sheet; a CAD model: 1 UV square = 1 m)" },
  blotches: {
    type: ['object', 'null'],
    description: 'A second layer mixed in by soft noise, like rust patches or verdigris on bronze (null removes it)',
    properties: { color: str('#rrggbb'), roughness: num('0 … 1'), amount: num('0 none … 1 mostly blotches'), metalness: num('0 … 1') },
  },
  maps: {
    type: 'object',
    description:
      'Pictures, each a file path on this computer (PNG, JPEG, WebP, GIF, BMP), a data:image URL, or SVG text you write yourself (a pattern drawn from scratch). color: the colour picture; normal: bumps (OpenGL style, green up); rough: roughness (white matt); metal: metalness (white metal). null removes one. They repeat every size_mm, laid on as mapping says (box: from all three sides, no UVs needed; uv: the part’s own UVs).',
    properties: { color: { type: ['string', 'null'] }, normal: { type: ['string', 'null'] }, rough: { type: ['string', 'null'] }, metal: { type: ['string', 'null'] } },
  },
  weld_as: { type: 'string', enum: ['metal', 'patina', 'paint', 'other'], description: 'On a form, the weld it shows: metal / patina a dirty TIG weld, paint / other just the bead shape' },
  apply_to: {
    type: 'array',
    description: 'Put it on these scene items (open scene) straight away: item ids, or { id, piece } (from 1) for one piece of a form',
    items: { type: ['string', 'object'], properties: { id: str('Item id'), piece: num('A piece of the form, from 1') } },
  },
};

/** The Camera tab's Standard view list (RenderPanel VIEWS). */
const STANDARD_VIEWS: Record<string, { orbit: number; incline: number }> = {
  front: { orbit: 0, incline: 0 },
  back: { orbit: 180, incline: 0 },
  left: { orbit: -90, incline: 0 },
  right: { orbit: 90, incline: 0 },
  top: { orbit: 0, incline: 89.5 },
  three_quarter: { orbit: -38.7, incline: 30 },
};

export const SCENE_TOOLS: Tool[] = [
  {
    name: 'get_scene',
    title: 'Read a scene',
    kind: 'read',
    description:
      'The scenes (names, ids, item counts) and the open one (or scene): by default a summary, its top-level items (groups with how many items are inside), the forms and CAD models in the project (has_recipe: an AI made it from a script; model_recipe reads it), the environments, cameras and the lighting on screen. Items in full (id, kind, name, parent, form or model id, place mm / degrees / scale relative to the parent, finish, hidden): items (ids or names), under (a group and all in it) or full: true (every item; big). lists adds the names to choose from: "hdris", "looks", "metals" or "materials" (or a list, or true for all).',
    input: {
      type: 'object',
      properties: {
        scene: str('Scene id or name (default: the open one)'),
        items: { type: 'array', items: { type: 'string' }, description: 'Only these items (ids or names)' },
        under: str('Only this group and everything in it (id or name)'),
        full: bool('Every item in full (big scenes: long)'),
        brief: bool('Items as id, name, kind, parent only (with items / under / full)'),
        lists: { type: ['boolean', 'string', 'array'], description: 'Names to choose from: "hdris", "looks", "metals", "materials", a list of them, or true for all' },
      },
    },
    run: async ({ scene, items, under, brief, full, lists }) => {
      const st = useScenes.getState();
      const sc = st.scenes.length ? (scene ? sceneRef(scene) : activeScene()) : null;
      // Big scenes (session 47: 268 items): some items, a branch of the tree, or the bare tree.
      let list = sc?.items ?? [];
      if (sc && Array.isArray(items) && items.length) {
        const want = new Set((items as string[]).map((r) => itemRef(sc, r).id));
        list = list.filter((x) => want.has(x.id));
      }
      if (sc && typeof under === 'string' && under) {
        const all = new Set([itemRef(sc, under).id]);
        for (let grew = true; grew; ) {
          grew = false;
          for (const x of sc.items)
            if (x.parentId && all.has(x.parentId) && !all.has(x.id)) {
              all.add(x.id);
              grew = true;
            }
        }
        list = list.filter((x) => all.has(x.id));
      }
      const chosen = (Array.isArray(items) && items.length) || (typeof under === 'string' && under) || full;
      let sceneOut: unknown = null;
      if (sc && chosen) {
        const rows = brief ? list.map((x) => ({ id: x.id, name: itemView(x).name, kind: x.kind, parent: x.parentId })) : list.map(itemView);
        sceneOut = { id: sc.id, name: sc.name, items: rows };
        // Asked for items: just them (s51: one item came with 3.7k of models, forms, cameras).
        if (!full) return { scene: sceneOut };
      } else if (sc) {
        // The summary (s51: the whole ring, 666 items, was 211k characters): top-level
        // items, each group with how many items are inside it.
        const kids = new Map<string, string[]>();
        for (const x of sc.items) if (x.parentId) kids.set(x.parentId, [...(kids.get(x.parentId) ?? []), x.id]);
        const inside = (id: string): number => (kids.get(id) ?? []).reduce((n, k) => n + 1 + inside(k), 0);
        const top = sc.items.filter((x) => !x.parentId);
        sceneOut = {
          id: sc.id,
          name: sc.name,
          items: sc.items.length,
          top: top.slice(0, 200).map((x) => {
            const v = itemView(x);
            const n = inside(x.id);
            return { id: v.id, kind: v.kind, name: v.name, ...(n ? { inside: n } : { place: v.place, ...('finish' in v ? { finish: v.finish } : {}) }) };
          }),
          ...(top.length > 200 ? { more_top_level: top.length - 200 } : {}),
          more: 'items / under / full: true for items in full',
        };
      }
      return {
        mode: useApp.getState().mode,
        scenes: st.scenes.map((s) => ({ id: s.id, name: s.name, items: s.items.length, open: s.id === st.activeId })),
        scene: sceneOut,
        picked: st.picked,
        models: useModels.getState().models.map((m) => ({ id: m.id, name: m.name, file: m.file, size_mm: m.size, units: m.units, up: m.up, triangles: m.triangles, uses: scenes.modelUses(m.id), ...(m.recipe ? { has_recipe: true, recipe_note: m.recipe.note } : {}) })),
        forms: fileSnapshots().map((f, i) => ({ number: i + 1, id: f.id, name: f.name })),
        ...studioView(),
        ai_materials: useAiMaterials.getState().list.map(aiMaterialView),
        ...(lists
          ? (() => {
              // s52: lists: true was 5.3k characters when only the HDRI names were wanted.
              const want = (k: string) => lists === true || (Array.isArray(lists) ? lists.includes(k) : lists === k);
              return {
                ...(want('hdris') ? { hdris: allStudios().map((s) => s.id) } : {}),
                ...(want('looks') ? { looks: LOOK_NAMES } : {}),
                ...(want('metals') ? { metals: METALS.map((m) => m.id) } : {}),
                ...(want('materials') ? { materials: [...LIBRARY, ...extraMaterials()].map((m) => `${m.id} (${m.cat})`) } : {}),
              };
            })()
          : { lists: 'lists: "hdris", "looks", "metals", "materials" (or a list of them, or true for all)' }),
      };
    },
  },
  {
    name: 'item_bounds',
    title: 'Where things are',
    kind: 'read',
    description:
      'Where the placed items really are in the room (mm, Z up, floor at z 0), with groups, parents and turns all applied: each item’s origin and box (min, max, centre, size); with pieces: true, each piece of a form too (numbered from 1, where it is now, moved or not). to_room / to_item turn points between an item’s own space and the room, e.g. where a hook on a letter is, to aim a string or rod at it. Use this instead of working placements out by hand. The Scenes tab must be showing the scene (the open one).',
    input: {
      type: 'object',
      properties: {
        items: { type: 'array', items: { type: 'string' }, description: 'Item ids or names (default: all); a group gives one box round all it holds' },
        pieces: { type: 'boolean', description: 'Also each piece of a form' },
        to_room: { type: 'array', items: { type: 'object', properties: { item: { type: 'string' }, point: { type: 'array', items: { type: 'number' } } } }, description: 'Points in an item’s own space (mm) to give in room space' },
        to_item: { type: 'array', items: { type: 'object', properties: { item: { type: 'string' }, point: { type: 'array', items: { type: 'number' } } } }, description: 'Room points (mm) to give in an item’s own space' },
      },
    },
    run: async ({ items, pieces, to_room, to_item }) => {
      if (!viewStats.where) throw new Error('The 3D view is not on screen: open the Scenes tab (set_mode render) with the scene, then ask again.');
      if (useApp.getState().mode !== 'render') throw new Error('Open the Scenes tab first (set_mode render): placed items are only laid out there.');
      const all = activeScene()?.items ?? [];
      const byId = new Map(all.map((x) => [x.id, x]));
      // Names as shown work too; a group gives one box round all it holds (s51: groups returned nothing).
      const asked: string[] | undefined = Array.isArray(items) ? items.map((k: string) => (byId.has(k) ? k : (all.find((x) => itemView(x).name === k)?.id ?? k))) : undefined;
      const under = (gid: string): string[] => all.filter((x) => x.parentId === gid).flatMap((x) => (x.kind === 'group' ? under(x.id) : [x.id]));
      const groups = (asked ?? []).filter((k) => byId.get(k)?.kind === 'group');
      const leaves = asked ? [...new Set(asked.flatMap((k) => (groups.includes(k) ? under(k) : [k])))] : undefined;
      const out = viewStats.where({ items: leaves, pieces: !!pieces, toRoom: to_room, toItem: to_item }) as { items?: { id: string; box?: { min: number[]; max: number[] } | null }[] };
      if (out.items && groups.length) {
        const rows = new Map(out.items.map((r) => [r.id, r]));
        const groupRows = groups.map((g) => {
          const boxes = under(g).map((k) => rows.get(k)?.box).filter((b): b is { min: number[]; max: number[] } => !!b);
          if (!boxes.length) return { id: g, kind: 'group', items: 0, box: null };
          const min = [0, 1, 2].map((i) => Math.min(...boxes.map((b) => b.min[i])));
          const max = [0, 1, 2].map((i) => Math.max(...boxes.map((b) => b.max[i])));
          const r1 = (v: number) => Math.round(v * 10) / 10;
          return { id: g, kind: 'group', items: under(g).length, box: { min, max, centre: min.map((v, i) => r1((v + max[i]) / 2)), size: min.map((v, i) => r1(max[i] - v)) } };
        });
        // The group's own row, not every item in it (asked for directly: kept).
        out.items = [...groupRows, ...out.items.filter((r) => asked!.includes(r.id))] as typeof out.items;
      }
      // Each row named, as in the tree (session 47: 260 rows of bare ids).
      if (out.items) out.items = out.items.map(({ id, ...row }) => ({ id, name: byId.get(id) ? itemView(byId.get(id)!).name : undefined, ...row }));
      return out;
    },
  },
  {
    name: 'scene_new',
    title: 'New scene',
    description: 'Start a new, empty scene and open it (switches to the Scenes tab).',
    input: { type: 'object', properties: { name: str('Its name (default Scene N)') } },
    run: async ({ name }) => {
      mayChangeView('Opening a new scene');
      const sc = scenes.create(name);
      await toScenes();
      return { id: sc.id, name: sc.name };
    },
  },
  {
    name: 'scene_open',
    title: 'Open a scene',
    description: 'Open a scene (by id or name) in the Scenes tab. The picked environment and camera stay.',
    input: { type: 'object', properties: { scene: str('Scene id or name') }, required: ['scene'] },
    run: async ({ scene }) => {
      const sc = sceneRef(scene);
      if (activeScene()?.id !== sc.id) mayChangeView(`Opening scene ${sc.name}`);
      scenes.open(sc.id);
      await toScenes();
      return { open: sc.name, items: sc.items.length };
    },
  },
  {
    name: 'scene_edit',
    title: 'Rename, copy or delete a scene',
    description: 'rename: give name. duplicate: a copy (opened). delete: removes it from the file (its forms and models stay).',
    input: { type: 'object', properties: { scene: str('Scene id or name'), action: { type: 'string', enum: ['rename', 'duplicate', 'delete'] }, name: str('New name (rename)') }, required: ['scene', 'action'] },
    run: async ({ scene, action, name }) => {
      const sc = sceneRef(scene);
      if (action === 'rename') {
        if (!name?.trim()) throw new Error('Give name.');
        scenes.rename(sc.id, name.trim());
      } else if (action === 'duplicate') scenes.duplicate(sc.id);
      else scenes.remove(sc.id);
      return { scenes: useScenes.getState().scenes.map((s) => s.name) };
    },
  },
  {
    name: 'scene_add_items',
    title: 'Add items to a scene',
    description: `Add forms, groups and CAD models to the open scene, up to ${MAX_BATCH} in one call (a vine: groups for stem and branches, forms hung on them; a panelled piece: the same form placed many times). Each item: kind (form, group, model); form (id, name or number) or model (id or name); ref (your name for it, so later items in the list can hang from it with parent: ref); parent (an existing item id or an earlier ref); name; place (x, y, z mm, rx, ry, rz degrees, scale) relative to the parent; finish. A top-level form or model without z rests on the floor. Forms take their own material unless finish is given. Returns the new ids by ref. One undo step.`,
    input: {
      type: 'object',
      properties: {
        scene: str('Scene id or name (default: the open one; a new scene if none)'),
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              kind: { type: 'string', enum: ['form', 'group', 'model'] },
              form: { type: 'string', description: 'Form id or name (or its number as text)' },
              model: str('Model id or name'),
              ref: str('Your name for this item in this call'),
              parent: str('Item id, or a ref given earlier in this list'),
              name: str('Shown in the tree'),
              ...PLACE,
              finish: FINISH,
              material: MATERIAL,
              split: bool('Models and forms: false keeps a CAD assembly, or a form of several pieces (2D or 3D), as one item; by default it comes in as a group of its parts / pieces, each its own item (double-click in the view to go into a group)'),
                welds: WELDS,
              hidden: bool('Hidden in the view and the picture'),
            },
            required: ['kind'],
          },
        },
        return_ids: bool('Return the id of every new item without a ref (default: only when 100 or fewer)'),
      },
      required: ['items'],
    },
    run: async ({ scene, items, return_ids }) => {
      if (scene && activeScene()?.id !== sceneRef(scene).id) {
        mayChangeView(`Opening scene ${sceneRef(scene).name}`);
        scenes.open(sceneRef(scene).id);
      }
      if (!items.length) throw new Error('Give at least one item.');
      if (items.length > MAX_BATCH) throw new Error(`At most ${MAX_BATCH} items per call; split the list.`);
      const specs: ItemSpec[] = [];
      for (const [i, a] of (items as any[]).entries()) {
        // kind left out: taken from form / model (an item with neither used to come in empty).
        a.kind ??= a.form != null ? 'form' : a.model != null ? 'model' : undefined;
        if (!['form', 'group', 'model'].includes(a.kind)) throw new Error(`items[${i}]: kind is form, group or model (or give form / model).`);
        const sp: ItemSpec = { kind: a.kind, ref: a.ref, parent: a.parent, name: a.name, x: a.x, y: a.y, z: a.z, rx: a.rx, ry: a.ry, rz: a.rz, scale: a.scale, hidden: a.hidden, finish: finishFrom(a.finish, a.welds), material: materialFrom(a.material, a.welds), ...(a.split === false ? { split: false } : {}) };
        try {
          if (a.kind === 'form') {
            const f = formRef(/^\d+$/.test(String(a.form ?? '')) ? Number(a.form) : a.form);
            if (!f.openFile) await adoptForm(f);
            sp.formId = f.id;
          } else if (a.kind === 'model') sp.modelId = modelRef(a.model).id;
        } catch (e) {
          throw new Error(`items[${i}]: ${(e as Error).message}`);
        }
        specs.push(sp);
      }
      const before = new Set(activeScene()?.items.map((x) => x.id) ?? []);
      const out = scenes.addItems(specs);
      const sc = activeScene()!;
      // Every new id in the order given (session 47: only refs came back, so 103
      // leaves without refs had to be found again by name).
      // s51: 600 ring tiles came back as 16k characters of ids nobody needed. Items with
      // a ref come back by ref; the rest only when few, or asked for.
      const byRef = new Set(Object.values(out.ids ?? {}));
      const loose = sc.items.filter((x) => !before.has(x.id) && !byRef.has(x.id)).map((x) => x.id);
      const ids = loose.length <= 100 || return_ids ? { ...(loose.length ? { new_ids: loose } : {}) } : { new_ids: `${loose.length} items without ref: return_ids: true lists them, or get_scene under their group` };
      return { scene: sc.name, added: out.added, ...(Object.keys(out.ids ?? {}).length ? { ids: out.ids } : {}), ...ids, items: sc.items.length };
    },
  },
  {
    name: 'scene_update_items',
    title: 'Move, rename, hang or restyle items',
    description:
      'Change items of the open scene, many in one call. The Endless group (last in the tree, endless: true) is the background\'s: its items only take hidden, finish / material (props) and brightness / tint (its Sky and Ground rows); the rest is ignored. Otherwise: place (x, y, z, rx, ry, rz, scale; relative to the parent), name, hidden, finish (or finish: "own" for a model\'s own materials / the form\'s own), parent (an item id, or null for the top level; it keeps its place in the room unless keep_world is false), snap_to_ground, preset (flat, wall, standing), material (a library id instead of a finish), welds (on / off, kept when finish or material changes). One piece of a form of several (e.g. one letter of a word inflated in one run), or one part (body) of a CAD model: give piece (number from 1, as in the tree; get_scene piece_map lists them, with CAD part names) with the item id; then place moves that piece inside the form (mm from where it was inflated, in the form\'s own axes; turned and sized about its own middle), finish / material dress only that piece, and back_in_place: true puts it back. One undo step.',
    input: {
      type: 'object',
      properties: {
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: str('Item id'),
              piece: num('A piece of the form (from 1, as in the tree): the change goes to that piece'),
              back_in_place: bool('With piece: back where it was inflated'),
              material_link: { type: ['string', 'null'], description: 'KeyShot-style linked material: items / pieces with the same link name share one material (changing one changes all; give the material once, on any of them). null = make unique.' },
              ...PLACE,
              material: MATERIAL,
              welds: WELDS,
              name: str('Name'),
              hidden: bool('Hide'),
              backdrop: bool('Backdrop (a sky dome, a backplate): shown, but no shadows cast or taken and no ambient darkening'),
              brightness: num('Endless group Sky / Ground rows only: 0.2 … 2, 1 = as made'),
              tint: { type: ['string', 'null'], description: 'Endless group Ground row only: #rrggbb laid over the ground (null: as made)' },
              finish: { description: 'A finish object, or "own"' },
              parent: { type: ['string', 'null'], description: 'New parent item id, or null' },
              keep_world: bool('Keep where it is in the room when re-hung (default true)'),
              snap_to_ground: bool('Rest its lowest point on the floor (top-level only)'),
              preset: { type: 'string', enum: ['flat', 'wall', 'standing'] },
            },
            required: ['id'],
          },
        },
      },
      required: ['items'],
    },
    run: async ({ items }) => {
      const sc = sceneRef();
      // The Endless group is locked (s76): checked for every item before anything changes.
      for (const a of items as any[]) {
        const it = itemRef(activeScene()!, a.id);
        const fixed = ['x', 'y', 'z', 'rx', 'ry', 'rz', 'scale', 'name', 'parent', 'backdrop', 'preset', 'snap_to_ground', 'back_in_place'].filter((k) => a[k] !== undefined);
        if (it.endless && fixed.length) throw new Error(`${it.id}: part of the Endless group (locked): ${fixed.join(', ')} can't change. Hidden and materials can; brightness / tint on its Sky and Ground rows. Nothing was changed.`);
        if (!it.endlessPart && (typeof a.brightness === 'number' || a.tint !== undefined)) throw new Error(`${it.id}: brightness and tint are for the Endless group's Sky and Ground rows. Nothing was changed.`);
      }
      for (const a of items as any[]) {
        const it = itemRef(activeScene()!, a.id);
        if (a.piece !== undefined) {
          const n = pieceCount(it);
          if (!Number.isInteger(a.piece) || a.piece < 1 || a.piece > n) throw new Error(`${it.id}: piece is 1 to ${n} (this form has ${n} piece${n === 1 ? '' : 's'}).`);
          const p = a.piece - 1;
          if (it.kind === 'model' && (a.back_in_place || ['x', 'y', 'z', 'rx', 'ry', 'rz', 'scale'].some((k) => typeof a[k] === 'number'))) throw new Error(`${it.id}: a CAD model's parts take their own material, but don't move on their own; move the whole model.`);
          if (a.back_in_place) scenes.setPiecePlace(it.id, p, null);
          const moved = { ...(activeScene()!.items.find((x) => x.id === it.id)!.pieces?.[p]?.place ?? PIECE_HOME) };
          let any = false;
          for (const k of ['x', 'y', 'z', 'rx', 'ry', 'rz'] as const)
            if (typeof a[k] === 'number') {
              moved[k] = a[k];
              any = true;
            }
          if (typeof a.scale === 'number') {
            moved.scale = Math.max(0.001, a.scale);
            any = true;
          }
          if (any) scenes.setPiecePlace(it.id, p, moved);
          if (a.material_link !== undefined) {
            const now = activeScene()!.items.find((x) => x.id === it.id)!;
            const own = now.pieces?.[p] ?? { finish: now.finish ?? finishOfFormOf(now), material: now.material };
            const { matLink: _m, ...rest } = own;
            scenes.updatePart(it.id, { pieces: { ...now.pieces, [p]: { ...rest, ...(a.material_link ? { matLink: String(a.material_link) } : {}) } } });
          }
          if (a.material) scenes.setLook(it.id, p, { material: materialFrom(a.material, a.welds) });
          else if (a.finish && a.finish !== 'own') {
            const now = activeScene()!.items.find((x) => x.id === it.id)!;
            const own = now.pieces?.[p];
            const prev = own?.material ? undefined : (own?.finish ?? (now.material ? undefined : (now.finish ?? finishOfFormOf(now))));
            scenes.setLook(it.id, p, { finish: finishFrom(a.finish, a.welds, prev) });
          }
          else if (typeof a.welds === 'boolean') {
            // Welds alone: on the look that piece wears now.
            const now = activeScene()!.items.find((x) => x.id === it.id)!;
            const own = now.pieces?.[p];
            const lk = own?.material ? { material: { ...own.material, welds: a.welds } } : { finish: { ...(own?.finish ?? now.finish ?? finishOfFormOf(now)), welds: a.welds } as WorkbenchFinish };
            scenes.setLook(it.id, p, lk);
          }
          continue;
        }
        const patch: Partial<SceneItem> = {};
        if (a.material_link !== undefined) patch.matLink = a.material_link ? String(a.material_link) : undefined;
        for (const k of ['x', 'y', 'z', 'rx', 'ry', 'rz'] as const) if (typeof a[k] === 'number') patch[k] = a[k];
        if (typeof a.scale === 'number') patch.scale = Math.max(0.001, a.scale);
        if (typeof a.name === 'string') patch.name = a.name;
        if (typeof a.hidden === 'boolean') patch.hidden = a.hidden || undefined;
        if (typeof a.backdrop === 'boolean') patch.backdrop = a.backdrop || undefined;
        if (typeof a.brightness === 'number' || a.tint !== undefined) {
          if (!it.endlessPart) throw new Error(`${it.id}: brightness and tint are for the Endless group's Sky and Ground rows.`);
          if (a.tint && !/^#[0-9a-f]{6}$/i.test(a.tint)) throw new Error('tint must be #rrggbb.');
          const look = { ...it.endlessLook, ...(typeof a.brightness === 'number' ? { gain: Math.min(2, Math.max(0.2, a.brightness)) } : {}), ...(a.tint !== undefined ? { tint: a.tint || undefined } : {}) };
          patch.endlessLook = look;
        }
        if (a.finish === 'own') {
          const f = it.formId ? useLibrary.getState().snapshots.find((x) => x.id === it.formId) : undefined;
          patch.finish = f ? finishOfForm(f) : undefined;
        } else if (a.finish) patch.finish = finishFrom(a.finish, a.welds, it.material ? undefined : (it.finish ?? finishOfFormOf(it)));
        if (a.material) patch.material = materialFrom(a.material, a.welds);
        else if (a.finish) patch.material = undefined;
        if (typeof a.welds === 'boolean' && !a.finish && !a.material) {
          // Welds alone: on whatever it wears now.
          if (it.material) patch.material = { ...it.material, welds: a.welds };
          else {
            const f = it.finish ?? finishOfFormOf(it);
            if (f) patch.finish = { ...f, welds: a.welds };
          }
        }
        if (Object.keys(patch).length || a.finish === 'own') scenes.updatePart(it.id, patch);
        if (a.parent !== undefined) {
          if (a.parent !== null) itemRef(activeScene()!, a.parent);
          if (a.keep_world === false) scenes.setParent(it.id, a.parent);
          else scenes.reparentKeep(it.id, a.parent);
        }
        if (a.preset) scenes.preset(it.id, a.preset as PlacePreset);
        if (a.snap_to_ground) scenes.dropToFloor(it.id);
      }
      return { scene: sc.name, items: activeScene()!.items.filter((x) => (items as any[]).some((a) => a.id === x.id)).map(itemView) };
    },
  },
  {
    name: 'scene_remove_items',
    title: 'Take items out of a scene',
    description: 'Take items (and everything hanging from them) out of the open scene. Forms and models stay in the file. Undo brings them back.',
    input: { type: 'object', properties: { ids: { type: 'array', items: { type: 'string' } } }, required: ['ids'] },
    run: async ({ ids }) => {
      const sc = activeScene() ?? sceneRef();
      const list = (ids as string[]).map((id) => itemRef(sc, id));
      const locked = list.filter((it) => it.endless).map((it) => it.id);
      for (const it of list) if (!it.endless) scenes.removePart(it.id);
      return { items: activeScene()!.items.length, ...(locked.length ? { not_removed: locked, note: 'Part of the Endless group (locked): it goes when the background changes; hide it with hidden: true.' } : {}) };
    },
  },
  {
    name: 'scene_select',
    title: 'Pick items in the scene',
    description: 'Pick items in the open scene as a click does (ids or names; several as Ctrl-click; [] picks nothing): the view outlines the picked item in orange (a group with everything in it) and puts the handles on it. Use it to show the person what you mean.',
    input: { type: 'object', properties: { items: { type: 'array', items: { type: 'string' }, description: 'Item ids or names ([] = nothing)' } }, required: ['items'] },
    run: async ({ items }) => {
      const sc = sceneRef();
      const ids = (items as string[]).map((r) => itemRef(sc, r).id);
      scenes.select(ids[0] ?? null);
      for (const id of ids.slice(1)) scenes.select(id, true);
      return { picked: useScenes.getState().picked };
    },
  },
  {
    name: 'scene_group',
    title: 'Group or ungroup',
    description: 'group: hang these items from a new group at their middle (each stays where it is); returns its id. ungroup: take a group apart (its items stay where they are). split_form: a form item of several pieces (2D or 3D) becomes a group holding one item per piece, each where it lies. Empty groups for building up (a stem, a branch) are made with scene_add_items kind group.',
    input: { type: 'object', properties: { ids: { type: 'array', items: { type: 'string' }, description: 'Items to group' }, ungroup: str('A group id to take apart'), split_form: str('A form item id to split into its pieces'), name: str('Group name') } },
    run: async ({ ids, ungroup, split_form, name }) => {
      if (split_form) {
        const id = itemRef(sceneRef(), split_form).id;
        if (!scenes.splitForm(id)) throw new Error('Not split: it is not a form of several pieces, or is one piece already.');
        const sc = activeScene();
        return { split: id, pieces: (sc?.items ?? []).filter((x) => x.parentId === id).map((x) => ({ id: x.id, name: x.name })) };
      }
      if (ungroup) {
        scenes.ungroup(itemRef(sceneRef(), ungroup).id);
        return { ungrouped: true };
      }
      const list = ((ids ?? []) as string[]).map((id) => itemRef(sceneRef(), id).id);
      if (list.some((id) => itemRef(sceneRef(), id).endless)) throw new Error('Part of the Endless group (locked): it can\u2019t be grouped. Nothing was changed.');
      // A group of one (session 47: the Stem and the Ceiling each wanted their own
      // group, to switch off on their own): a new group where the item is, the item in it.
      if (list.length === 1) {
        const it = itemRef(sceneRef(), list[0]);
        const made = scenes.addItems([{ kind: 'group', ref: 'g', ...(it.parentId ? { parent: it.parentId } : {}), name: name || it.name || 'Group', x: it.x, y: it.y, z: it.z }]);
        const g1 = made.ids.g;
        scenes.reparentKeep(it.id, g1);
        return { group: g1 };
      }
      const g = scenes.groupItems(list);
      if (!g) throw new Error('Give at least one item (not inside each other).');
      if (name) scenes.updatePart(g, { name });
      return { group: g };
    },
  },
  {
    name: 'scene_copy_items',
    title: 'Copy items to another scene',
    description: 'Copy items of the open scene (each with everything hanging from it) into another scene, where they stand in the room, with new ids. They show the same forms and models, with the same materials. One undo step. The open scene stays open.',
    input: { type: 'object', properties: { items: { type: 'array', items: { type: 'string' }, description: 'Item ids in the open scene' }, to_scene: str('Scene id or name to copy into') }, required: ['items', 'to_scene'] },
    run: async ({ items, to_scene }) => {
      const from = sceneRef();
      const to = sceneRef(to_scene);
      if (to.id === from.id) throw new Error('That is the open scene: to copy items within it, use scene_add_items or Duplicate.');
      const picked = ((items ?? []) as string[]).map((id) => itemRef(from, id));
      if (picked.some((it) => it.endless)) throw new Error('Part of the Endless group (locked): it comes with the background in every scene, so it isn\u2019t copied. Nothing was changed.');
      const got = scenes.copyItemsTo(picked.map((it) => it.id), to.id, from.id);
      if (!got) throw new Error('Give at least one item.');
      return { scene: got.scene.name, copied: got.count, items: got.scene.items.length };
    },
  },
  {
    name: 'scene_merge',
    title: 'Merge scenes into another',
    description: 'Like merging layers: every item of each from_scene goes into into_scene (default: the open scene) as one new group named after it, where they stand in the room; the merged-in scenes are then REMOVED (scene_undo brings them back). Opens nothing unless the open scene was merged away. Returns the group ids. One undo step.',
    input: { type: 'object', properties: { from_scene: { anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }], description: 'Scene id or name to merge in, or a list of them' }, into_scene: str('Scene id or name to merge into (default the open scene)') }, required: ['from_scene'] },
    run: async ({ from_scene, into_scene }) => {
      const into = sceneRef(into_scene);
      const from = (Array.isArray(from_scene) ? from_scene : [from_scene]).map((x: string) => sceneRef(x));
      if (from.some((f) => f.id === into.id)) throw new Error('A scene can’t be merged into itself.');
      const got = scenes.mergeScenes(from.map((f) => f.id), into.id, false);
      if (!got) throw new Error('Nothing to merge.');
      return { into: got.into.name, merged_and_removed: got.from.map((f) => f.name), groups: got.groups, items: got.count };
    },
  },
  {
    name: 'import_model',
    title: 'Import a CAD model into a scene',
    description: `Bring a 3D model file (${MODEL_FORMATS.join(', ')}) into the project, from path or straight from text (a model you write yourself, e.g. OBJ: give text and file_name, no temporary file needed), and (unless add_to_scene is false) place it in the open scene on the floor beside what's there, as + Model does. units (mm, cm, m, in) and up (y or z) override the guess per format (glTF / USDZ / DAE / VRML: m, Y up; FBX: cm, Y up; OBJ: mm, Y up; STL / PLY / 3MF / AMF / 3DS: mm, Z up; STEP / IGES / BREP: read in mm by OpenCascade, Z up; the first one takes a few seconds to load the reader; SKP: read by SketchUp's own SDK in the desktop app, mm, Z up, components shared, hidden items and hidden tags left out). If you made the file yourself from a script or parameters, pass that as recipe (with recipe_note: what it makes, how to run it): it is kept with the model in the project so a later session can read it (model_recipe), change it and make the model again. Returns the model (size in mm, triangles) and the item id.`,
    input: {
      type: 'object',
      properties: {
        path: str('Full path to the file (or give text)'),
        text: str('The file itself as text (OBJ, ASCII STL, PLY, glTF JSON), instead of path'),
        file_name: str('With text: its file name, e.g. strings.obj (the ending says the format)'),
        name: str('Name in the project'),
        units: { type: 'string', enum: ['mm', 'cm', 'm', 'in'] },
        up: { type: 'string', enum: ['y', 'z'] },
        add_to_scene: bool('Place it in the open scene (default true)'),
        recipe: str('The script or parameters you made this file from (full text), kept with the model'),
        recipe_note: str('What the recipe makes and how to run it (a line or two)'),
        recipe_language: str('Its language, e.g. python'),
        mtl_text: str('OBJ: its .mtl as text (colours, see-through). From a path the .mtl named inside the OBJ is read from beside it on its own.'),
        finish: { type: 'object', description: 'The placed item\'s finish, as scene_add_items' },
        material: { type: ['string', 'object'], description: 'Or a library / AI material id (or { id, color, size_mm … }), as scene_add_items' },
        ...PLACE,
      },
    },
    run: async ({ path, text, file_name, name, units, up, add_to_scene = true, recipe, recipe_note, recipe_language, mtl_text, finish, material, ...place }) => {
      // Dress checked first (s53: a wrong material id was refused after the model was already placed).
      const dress: Partial<SceneItem> = material ? { material: materialFrom(material) } : finish ? { finish: finishFrom(finish) } : {};
      const { file, data } = await modelFile(path, text, file_name);
      const r = recipeFrom(recipe, recipe_note, recipe_language);
      const extra = await objExtras(file, data, path, mtl_text);
      // OBJ has no up of its own: say which was used (session 47: a Z-up export lay on its side unless up: z was given).
      if (/\.obj$/i.test(file) && !up) extra.notes.push('Read with Y up (the OBJ default). If it lies on its side, model_edit up: z.');
      const pics = await modelPictures(file, data, path, extra.mtl);
      extra.notes.push(...pics.notes);
      const m = await models.add(file, data, { units: units as ModelUnits | undefined, up: up as ModelUp | undefined, name, ...(r ? { recipe: r } : {}), ...(extra.mtl ? { mtl: extra.mtl } : {}), ...(pics.pictures ? { pictures: pics.pictures } : {}) });
      let item: string | null = null;
      if (add_to_scene) {
        item = scenes.addModel(m.id);
        // Dressed in the same call (s51: each model needed a scene_update_items after).
        const p: Partial<SceneItem> = { ...dress };
        for (const k of ['x', 'y', 'z', 'rx', 'ry', 'rz', 'scale'] as const) if (typeof place[k] === 'number') p[k] = place[k];
        if (Object.keys(p).length) scenes.updatePart(item, p);
        await toScenes();
      }
      if (!['step', 'stp', 'iges', 'igs', 'brep'].includes(m.format) && (Math.max(...m.size) < 50 || Math.max(...m.size) > 100000)) extra.notes.unshift('Check the size: it may have been read in the wrong units (model_edit units).');
      return { model: { id: m.id, name: m.name, size_mm: m.size, units: m.units, up: m.up, triangles: m.triangles, has_recipe: !!m.recipe, ...(m.mtl ? { colours_from_mtl: true } : {}) }, item, note: extra.notes.length ? extra.notes.join(' ') : undefined };
    },
  },
  {
    name: 'make_model',
    title: 'Make a simple CAD part',
    description:
      'Make a simple CAD part from a few numbers (mm, Z up) and place it in the open scene, as import_model does: box (width x, depth y, height z: a plate, plinth, wall), cylinder (diameter, height), sphere (diameter), extrude (points: an outline in plan [[x, y], …], pushed up height), revolve (profile [[radius, z], …] bottom to top, turned about the Z axis, angle default 360: posts, bowls, domes, vases). segments (default 64) for round parts. It has UVs (1 square = 1 m), so brushed, wood and stone show properly. The numbers are kept as its recipe (model_recipe). Takes name, finish or material, and place (x, y, z, rx, ry, rz) as import_model. For anything else write the file yourself (import_model text).',
    input: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: PART_KINDS },
        width: num('box: along x, mm'),
        depth: num('box: along y, mm'),
        height: num('box, cylinder, extrude: along z, mm'),
        diameter: num('cylinder, sphere: mm'),
        points: { type: 'array', items: { type: 'array', items: { type: 'number' } }, description: 'extrude: the outline in plan [[x, y], …] mm' },
        profile: { type: 'array', items: { type: 'array', items: { type: 'number' } }, description: 'revolve: [[radius, z], …] bottom to top, mm' },
        angle: num('revolve: degrees (default 360)'),
        segments: num('Round parts: steps round (default 64)'),
        name: str('Name in the project'),
        add_to_scene: bool('Place it in the open scene (default true)'),
        finish: { type: 'object', description: 'The placed item\'s finish, as scene_add_items' },
        material: { type: ['string', 'object'], description: 'Or a library / AI material id (or { id, color, size_mm … }), as scene_add_items' },
        ...PLACE,
      },
      required: ['kind'],
    },
    run: async ({ kind, width, depth, height, diameter, points, profile, angle, segments, name, ...rest }) => {
      const spec: PartSpec = { kind: kind as PartKind, width, depth, height, diameter, points, profile, angle, segments };
      for (const k of Object.keys(spec) as (keyof PartSpec)[]) if (spec[k] === undefined) delete spec[k];
      const label = typeof name === 'string' && name.trim() ? name.trim() : `${kind[0].toUpperCase()}${kind.slice(1)}`;
      const { text } = partObj(spec, label);
      const imp = SCENE_TOOLS.find((t) => t.name === 'import_model')!;
      const out = (await imp.run({ text, file_name: `${label.replace(/[^\w -]+/g, '')}.obj`, name: label, units: 'mm', up: 'z', recipe: JSON.stringify(spec), recipe_note: 'make_model parameters (mm, Z up): call make_model with them again to remake it', recipe_language: 'json', ...rest })) as Record<string, unknown>;
      delete out.note; // the OBJ notes (Y up, units) don't apply: it was written Z up in mm
      return out;
    },
  },
  {
    name: 'model_edit',
    title: 'Change or delete a CAD model',
    description: 'Change a CAD model: put a new file in its place (path, or text + file_name; e.g. remade from its recipe): every item showing it changes and keeps its place, recipe / recipe_note replace its recipe; read it again in other units or with the other axis up; rename it; or delete it from the project (its items leave every scene).',
    input: {
      type: 'object',
      properties: {
        model: str('Model id or name'),
        path: str('A new file for it'),
        text: str('Or the new file itself as text'),
        file_name: str('With text: its file name, e.g. strings.obj'),
        recipe: str('The recipe the new file was made from (full text)'),
        recipe_note: str('What it makes and how to run it'),
        recipe_language: str('e.g. python'),
        units: { type: 'string', enum: ['mm', 'cm', 'm', 'in'] },
        up: { type: 'string', enum: ['y', 'z'] },
        name: str('New name'),
        delete: bool('Delete it'),
      },
      required: ['model'],
    },
    run: async ({ model, path, text, file_name, recipe, recipe_note, recipe_language, units, up, name, delete: del }) => {
      const m = modelRef(model);
      if (del) {
        scenes.dropModel(m.id);
        models.remove(m.id);
        return { deleted: m.name };
      }
      if (path || text) {
        const { file, data } = await modelFile(path, text, file_name);
        const r = recipeFrom(recipe, recipe_note ?? m.recipe?.note, recipe_language ?? m.recipe?.language);
        await models.replaceFile(m.id, file, data, { units: units as ModelUnits | undefined, up: up as ModelUp | undefined, ...(r ? { recipe: r } : {}) });
      } else if (units || up) await models.reread(m.id, { ...(units ? { units } : {}), ...(up ? { up } : {}) });
      if (!path && !text && recipe) {
        const r = recipeFrom(recipe, recipe_note ?? m.recipe?.note, recipe_language ?? m.recipe?.language);
        if (r) models.setRecipe(m.id, r);
      }
      if (name) models.rename(m.id, name);
      const n = useModels.getState().models.find((x) => x.id === m.id)!;
      return { id: n.id, name: n.name, file: n.file, size_mm: n.size, units: n.units, up: n.up, triangles: n.triangles, has_recipe: !!n.recipe, items_using_it: scenes.modelUses(n.id), ...((path || text) && n.size.join() !== m.size.join() ? { note: `Size changed from ${m.size.join(' × ')} mm: items keep their place (middle), so check they still rest where they should (scene_update_items snap_to_ground).` } : {}) };
    },
  },
  {
    name: 'model_export',
    title: 'Write a CAD model back to a file',
    description: 'Write a CAD model in the project back out as the file it came in as (same format and bytes), e.g. to edit it elsewhere or remake it. path: a full file path, or a folder (the original file name is used). The model stays in the project.',
    input: { type: 'object', properties: { model: str('Model id or name'), item: str('Or: a scene item id showing it'), path: str('File or folder to write to') }, required: ['path'] },
    run: async ({ model, item, path }) => {
      let m: SimModel;
      if (model) m = modelRef(model);
      else if (item) {
        const it = itemRef(sceneRef(), item);
        if (!it.modelId) throw new Error(`Item ${item} is not a CAD model.`);
        m = modelRef(it.modelId);
      } else throw new Error('Give model (id or name) or item.');
      const blob = models.fileOf(m.id);
      if (!blob) throw new Error(`${m.name}'s file isn't loaded yet; try again in a moment.`);
      const p = String(path);
      const target = /\.[a-z0-9]{2,5}$/i.test(p) ? p : `${p.replace(/[\\/]+$/, '')}/${m.file}`;
      const written = await invoke<string>('mcp_write_base64', { path: target, data: await blobToBase64(blob) });
      return { written, model: m.id, name: m.name, bytes: blob.size, has_recipe: !!m.recipe };
    },
  },
  {
    name: 'model_recipe',
    title: 'How an AI made a CAD model',
    description:
      'Read, keep or replace the recipe of a CAD model an AI made from a script or parameters (e.g. the Python that drew a set of strings): the text, a note on what it makes and how to run it, and its language. Give model (id or name) or item (a scene item showing it). With text: keeps it as the recipe (replacing any before); delete: drops it; neither: returns it. To change the model itself: edit the recipe, run it, then model_edit with the new file (path, or text + file_name) and recipe: every item showing it changes in place.',
    input: {
      type: 'object',
      properties: {
        model: str('Model id or name'),
        item: str('Or: a scene item id showing the model'),
        text: str('The recipe (full text) to keep'),
        note: str('What it makes and how to run it'),
        language: str('e.g. python'),
        delete: bool('Drop the recipe'),
      },
    },
    run: async ({ model, item, text, note, language, delete: del }) => {
      let m: SimModel;
      if (model) m = modelRef(model);
      else if (item) {
        const it = itemRef(sceneRef(), item);
        if (!it.modelId) throw new Error(`Item ${item} is not a CAD model.`);
        m = modelRef(it.modelId);
      } else throw new Error('Give model (id or name) or item.');
      if (del) {
        models.setRecipe(m.id, null);
        return { model: m.id, name: m.name, recipe: null };
      }
      const r = recipeFrom(text, note ?? m.recipe?.note, language ?? m.recipe?.language);
      if (r) models.setRecipe(m.id, r);
      else if ((note !== undefined || language !== undefined) && m.recipe)
        models.setRecipe(m.id, { ...m.recipe, ...(note !== undefined ? { note: String(note) } : {}), ...(language !== undefined ? { language: String(language) } : {}), saved: Date.now() });
      else if (note !== undefined || language !== undefined) throw new Error(`${m.name} has no recipe yet: give text.`);
      const now = useModels.getState().models.find((x) => x.id === m.id)!;
      return { model: now.id, name: now.name, file: now.file, recipe: now.recipe ?? null };
    },
  },
  {
    name: 'material_create',
    title: 'Make a material',
    description:
      'Make a new material for this project from scratch (it joins the "AI made" category in Scenes → materials, is saved with the project and with .simscene files, and shows in pictures and the Web 3D preview). Build it from settings (color, metalness, roughness, clearcoat, sheen, transmission), an optional blotch layer (a second colour mixed in by noise: rust patches, verdigris, dirt) and / or pictures (maps: colour, bump, roughness, metal; from files, e.g. CC0 textures you downloaded or photos the person gave you, or SVG you write). It is laid on in real millimetres (mapping: box from all sides, the default, or uv), so set size_mm to the real size of one repeat. Returns its id: use it as material in scene_add_items / scene_update_items, or give apply_to here. Look at it with render_picture before calling it done.',
    input: { type: 'object', properties: AI_MAT_PROPS, required: ['name'] },
    run: async (a) => {
      const set = await aiMaterialArgs(a);
      if (!set.name) throw new Error('Give name.');
      const m = aiMaterials.add({ color: '#808080', metalness: 0, roughness: 0.5, ...set, name: set.name } as Omit<AiMaterial, 'id' | 'rev' | 'made'>);
      const wearing = wearAiMaterial(m.id, a.apply_to);
      return { ...aiMaterialView(m), ...(wearing.length ? { applied_to: wearing } : {}) };
    },
  },
  {
    name: 'material_edit',
    title: 'Change or remove a material an AI made',
    description:
      'Change an AI-made material (material: its id or name) with any material_create setting (only those given change; maps.<kind>: null and blotches: null remove one); everything wearing it changes. apply_to puts it on more items. delete: true removes it (refused while scenes use it, unless force: true, which puts those items back to their own finish).',
    input: { type: 'object', properties: { material: str('AI material id or name'), ...AI_MAT_PROPS, delete: bool('Remove it'), force: bool('With delete: also while in use') }, required: ['material'] },
    run: async (a) => {
      const was = aiMaterialRef(a.material);
      if (a.delete) {
        const uses = aiMaterialUses(was.id);
        if (uses.length && !a.force) throw new Error(`${was.name} is in use (${uses.join(', ')}). Give force: true to remove it anyway (those go back to their own finish).`);
        for (const sc of useScenes.getState().scenes)
          for (const it of sc.items) {
            if (it.material?.id === was.id || Object.values(it.pieces ?? {}).some((p) => p.material?.id === was.id)) {
              const pieces = it.pieces ? Object.fromEntries(Object.entries(it.pieces).map(([k, p]) => [k, p.material?.id === was.id ? { ...p, material: undefined } : p])) : undefined;
              scenes.updatePartIn(sc.id, it.id, { ...(it.material?.id === was.id ? { material: undefined } : {}), ...(pieces ? { pieces } : {}) });
            }
          }
        aiMaterials.remove(was.id);
        return { removed: was.id, name: was.name, items_changed: uses.length };
      }
      const m = aiMaterials.update(was.id, await aiMaterialArgs(a, was));
      const wearing = wearAiMaterial(m.id, a.apply_to);
      return { ...aiMaterialView(m), ...(wearing.length ? { applied_to: wearing } : {}) };
    },
  },
  {
    name: 'material_group',
    title: 'Find, select or link parts by material',
    description:
      'For big scenes: the parts that wear the same material as one part (item, and piece from 1 for a piece of a form). find_same: every whole item wearing exactly that material (linked or not); find_linked: every item and piece in its material link; select_same / select_linked: pick them in the view; link_same: link every whole item wearing exactly that material (KeyShot "Link materials"), so one later change (scene_update_items material / finish on any of them) changes all. Two different forms that happen to wear the same material get linked too: to link by what items show, use find_same_form / link_same_form (every item showing the same form, or every part of a CAD model with the same name, e.g. all "Branches (n)"; they take this item\'s look; the link is named after the form unless link_name is given). Unlinking: scene_update_items material_link: null.',
    input: {
      type: 'object',
      properties: {
        item: str('Item id'),
        piece: num('A piece of the form, from 1 (optional)'),
        action: { type: 'string', enum: ['find_same', 'find_linked', 'select_same', 'select_linked', 'link_same', 'find_same_form', 'link_same_form'] },
        link_name: str('link_same_form: the link\'s name (default: the form\'s name, or the CAD part\'s name)'),
      },
      required: ['item', 'action'],
    },
    run: async ({ item, piece, action, link_name }) => {
      const it = itemRef(sceneRef(), item);
      const t = { itemId: it.id, piece: typeof piece === 'number' ? piece - 1 : null };
      const link = scenes.linkOf(t);
      const linked = () => {
        const out: { id: string; piece?: number }[] = [];
        if (!link) return out;
        for (const x of activeScene()!.items) {
          if (x.matLink === link) out.push({ id: x.id });
          for (const [k, p] of Object.entries(x.pieces ?? {})) if (p.matLink === link) out.push({ id: x.id, piece: Number(k) + 1 });
        }
        return out;
      };
      if (action === 'find_same') {
        const lk = JSON.parse(scenes.lookKey(t) || '{}') as { finish?: WorkbenchFinish; material?: ItemMaterial };
        return { material: lookName(lk.finish, lk.material), items: scenes.sameLookItems(t) };
      }
      if (action === 'find_linked') return { link: link ?? null, parts: linked() };
      if (action === 'select_same') {
        scenes.pickSameLook(t);
        return { picked: useScenes.getState().picked };
      }
      if (action === 'select_linked') {
        if (!link) throw new Error('That part is not in a material link.');
        scenes.pickLinked(link);
        return { picked: useScenes.getState().picked };
      }
      if (action === 'find_same_form' || action === 'link_same_form') {
        // By what it shows, not by its look (session 47: XL and L leaves wore the
        // same PVD, so link_same tied two sizes together). A form: every item showing
        // it. A CAD part: every part of that model with the same name ("Branches (12)"
        // counts as "Branches").
        const base = (s: string) => s.replace(/ \(\d+\)$/, '');
        const partName = (x: SceneItem) => (x.modelId && typeof x.modelPart === 'number' ? base(modelParts(x.modelId)[x.modelPart] ?? '') : null);
        const mine = partName(it);
        const same = activeScene()!.items.filter((x) => (it.formId ? x.formId === it.formId : !!it.modelId && x.modelId === it.modelId && partName(x) === mine));
        const ids = same.map((x) => x.id);
        if (action === 'find_same_form') return { items: ids };
        if (ids.length < 2) return { linked: 0, note: 'No other item shows this form or part.' };
        const formName = it.formId ? useLibrary.getState().snapshots.find((f) => f.id === it.formId)?.name : null;
        const name = String(link_name || formName || mine || link || `Link ${it.name || it.id}`);
        // One look for all (the picked item's), then one link.
        for (const x of same) scenes.updatePart(x.id, { matLink: name, finish: it.finish, material: it.material });
        return { linked: ids.length, link: name, items: ids };
      }
      const ids = scenes.sameLookItems(t);
      if (ids.length < 2) return { linked: 0, note: 'No other item wears exactly this material.' };
      scenes.linkTogether(ids.map((itemId) => ({ itemId, piece: null })));
      return { linked: ids.length, link: scenes.linkOf({ itemId: ids[0], piece: null }), items: ids };
    },
  },
  {
    name: 'set_lighting',
    title: 'Lighting on screen',
    description:
      'Change the lighting on screen (a picked environment is then marked changed: environment update saves it, revert drops it): hdri (an id from get_scene hdris; environment import_hdri adds your own), rotation (the Rotation slider, −180…180°), light_height (−1 low … 1 overhead), brightness (stops, −1.5…1.5), light_edges (0 crisp … 1 soft), background (studio, hdri = the place itself behind the pieces, endless = a park or city dome with its own ground (endless_dome picks which; its HDRIs are recommended, others allowed), black, white, colour, transparent), background_blur (0 sharp … 1 soft, with background hdri), background_room (metres: how far the HDRI walls stand, 0 = open; each HDRI has its own, a new hdri resets it), warmth (−1 cool … 1 warm), colour (#rrggbb, with background colour), floor (floor and shadows on / off), floor_reflections (a glossy floor reflecting the forms, in the full-quality view and pictures), pieces_reflect (pieces reflect each other, on by default), shadow_softness (0 crisp … 1 soft; every shadow), shadow_colour (#rrggbb, default black), shadows (0 off … 1 as in the real world: the studio light shadowed by every item, floors shading floors; pictures and the still view), ambient_occlusion (0 off … 1: fine contact darkening in folds).',
    input: {
      type: 'object',
      properties: {
        hdri: str('HDRI id'),
        rotation: num('Degrees (light_angle, the old name, works too)'),
        light_height: num('−1 … 1'),
        brightness: num('Stops'),
        light_edges: num('0 … 1'),
        background: { type: 'string', enum: ['studio', 'hdri', 'endless', 'black', 'white', 'colour', 'transparent'] },
        background_blur: num('0 … 1'),
        background_room: num('Metres, 0 = open'),
        endless: bool('Endless on / off (as background endless): a park or city round the scene, with its own ground'),
        endless_dome: str('Endless: which dome: park (park by day), night (park at night), city (city by day), city-night; turns Endless on and switches to an HDRI that goes with it unless hdri is given'),
        warmth: num('−1 cool … 1 warm'),
        colour: str('#rrggbb'),
        floor: bool('Floor and shadows'),
        floor_reflections: bool('A glossy floor: the forms reflected in it (full-quality view and pictures)'),
        pieces_reflect: bool('Pieces reflect each other (default on)'),
        shadow_colour: str('#rrggbb: the colour floor shadows fade to (default #000000)'),
        shadow_softness: num('0 … 1'),
        shadows: num('0 off … 1 as in the real world'),
        ambient_occlusion: num('0 off … 1'),
      },
    },
    run: async (a) => {
      const r = useRender.getState();
      if (a.hdri !== undefined && !allStudios().some((s) => s.id === a.hdri)) throw new Error(`hdri must be one of ${allStudios().map((s) => s.id).join(', ')}.`);
      const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
      if (typeof a.endless_dome === 'string' && !ENDLESS_DOMES.some((d) => d.id === a.endless_dome)) throw new Error(`endless_dome must be one of ${ENDLESS_DOMES.map((d) => d.id).join(', ')}.`);
      // Endless as the panel does it: the dome, then lighting that goes with it (an hdri given below wins).
      if (typeof a.endless_dome === 'string' && a.endless !== false) pickDome(a.endless_dome);
      else if (a.background === 'endless' || a.endless === true) setEndless(true);
      if (a.endless === false || (a.background && a.background !== 'endless')) leaveEndless();
      r.set({
        ...(a.hdri !== undefined ? { studio: a.hdri } : {}),
        ...(typeof (a.rotation ?? a.light_angle) === 'number' ? { angle: clamp(a.rotation ?? a.light_angle, -180, 180) } : {}),
        ...(typeof a.pieces_reflect === 'boolean' ? { pieceReflect: a.pieces_reflect } : {}),
        ...(typeof a.light_height === 'number' ? { height: clamp(a.light_height, -1, 1) } : {}),
        ...(typeof a.brightness === 'number' ? { exposure: clamp(a.brightness, -1.5, 1.5) } : {}),
        ...(typeof a.light_edges === 'number' ? { softness: clamp(a.light_edges, 0, 1) } : {}),
        ...(a.background && a.background !== 'endless' ? { backdrop: a.background as Backdrop } : {}),
        ...(typeof a.background_blur === 'number' ? { bgBlur: clamp(a.background_blur, 0, 1) } : {}),
        ...(typeof a.background_room === 'number' ? { bgRoom: Math.round(clamp(a.background_room, 0, 100) * 1000) } : {}),
        ...(typeof a.warmth === 'number' ? { warmth: clamp(a.warmth, -1, 1) } : {}),
        ...(typeof a.colour === 'string' ? { colour: a.colour } : {}),
        ...(typeof a.floor_reflections === 'boolean' ? { reflect: a.floor_reflections } : {}),
        ...(typeof a.shadows === 'number' ? { shadows: a.shadows > 0, ...(a.shadows > 0 ? { shadowAmount: clamp(a.shadows, 0, 1) } : {}) } : {}),
        ...(typeof a.ambient_occlusion === 'number' ? { aoAmount: clamp(a.ambient_occlusion, 0, 1) } : {}),
      });
      if (typeof a.floor === 'boolean') studio.setFloor(a.floor);
      if (typeof a.shadow_colour === 'string') {
        if (!/^#[0-9a-f]{6}$/i.test(a.shadow_colour)) throw new Error('shadow_colour must be #rrggbb.');
        studio.setShadowColour(a.shadow_colour.toLowerCase());
      }
      if (typeof a.shadow_softness === 'number') useApp.getState().setPosition({ softness: clamp(a.shadow_softness, 0, 1) });
      return studioView();
    },
  },
  {
    name: 'environment',
    title: 'Save, pick or delete an environment',
    description: 'save: keep the lighting on screen as a new environment (named), and pick it. pick: put an environment on screen (any scene can use any). Changing the lighting marks the picked one changed (get_scene environment_changed): update saves the changes into it, revert puts it back as saved. rename, delete. import_hdri: add an .hdr / .exr (or .jpg / .png panorama) from path to the HDRI list and light with it (as Import HDRI). Environments are shared by every scene in the file.',
    input: { type: 'object', properties: { action: { type: 'string', enum: ['save', 'pick', 'update', 'revert', 'delete', 'rename', 'import_hdri'] }, environment: str('Id or name (pick / update / revert / delete / rename; update and revert default to the picked one)'), name: str('Name (save / rename)'), path: str('import_hdri: the file') }, required: ['action'] },
    run: async ({ action, environment, name, path }) => {
      if (action === 'import_hdri') {
        if (!path) throw new Error('Give path: an .hdr or .exr file.');
        const file = String(path).split(/[\\/]/).pop()!;
        const bytes = await invoke<ArrayBuffer>('mcp_read_bytes', { path });
        mayChangeView('Lighting with a new HDRI');
        await importHdris([new File([bytes], file)]);
        return { imported: file, hdri: useRender.getState().studio };
      }
      if (action === 'save') {
        const e = studio.addEnvironment();
        if (name) studio.renameEnvironment(e.id, name);
      } else if (action === 'pick') {
        mayChangeView('Putting another environment on screen');
        studio.pickEnvironment(envRef(environment).id);
      } else if (action === 'update' || action === 'revert') {
        const id = environment ? envRef(environment).id : useStudio.getState().envId;
        if (!id) throw new Error('No environment picked: pick one, or give environment.');
        if (action === 'update') studio.updateEnvironment(id);
        else {
          mayChangeView('Putting the environment back as saved');
          studio.revertEnvironment(id);
        }
      }
      else if (action === 'rename') studio.renameEnvironment(envRef(environment).id, String(name ?? '').trim() || envRef(environment).name);
      else studio.removeEnvironment(envRef(environment).id);
      return studioView();
    },
  },
  {
    name: 'set_camera',
    title: 'Point the view',
    description: 'Set the view camera: position and target (mm, Z up, the floor at z 0), or as the Camera tab sliders round the target: distance (mm), rotation (degrees round from the front, 90 = from the right), height (degrees above the horizon), twist (tilt the horizon, degrees), standard_view (front, back, left, right, top, three_quarter; same distance). lens_mm: focal length (full-frame: 24 wide … 85 product … 200 flat); alone it only changes the angle (the framing changes); keep_framing: true steps the camera back or in so the subject keeps its size, as the Camera tab does. fit: true frames the open scene from the front. frame: item ids or names (a group brings what hangs under it), or "all": the Fit button centre-and-fit, keeping the camera direction and lens (applied after position / target / lens) and measured on what is shown. Switches to the Scenes tab. Then camera save to keep it.',
    input: {
      type: 'object',
      properties: {
        position: { type: 'array', items: { type: 'number' }, description: '[x, y, z] mm' },
        target: { type: 'array', items: { type: 'number' }, description: '[x, y, z] mm' },
        lens_mm: num('Focal length'),
        keep_framing: bool('lens_mm keeps the subject its size (the camera steps back or in), as the Camera tab'),
        distance: num('mm from the target'),
        rotation: num('Degrees round from the front (90 = from the right)'),
        height: num('Degrees above the horizon'),
        twist: num('Horizon tilt, degrees'),
        standard_view: { type: 'string', enum: ['front', 'back', 'left', 'right', 'top', 'three_quarter'] },
        fit: bool('Frame the whole scene from the front, a little above'),
        frame: { description: 'Item ids or names, or "all": centre and fit them, keeping the camera direction and lens (as the Fit button)' },
        depth_of_field: {
          type: 'object',
          description:
            'Depth of field (blur in front of and behind the focus, as a real lens; shown in the full-quality view and pictures; saved with a camera by camera save / update). on: false turns it off. f_stop: 1 … 22 (low = shallow, strong blur; 2.8 to start). focus_mm: distance from the camera where it is sharp, or "auto" = the target point. focus_on: an item id or name: sharp at its middle.',
          properties: { on: { type: 'boolean' }, f_stop: { type: 'number' }, focus_mm: {}, focus_on: { type: 'string' } },
        },
      },
    },
    run: async ({ position, target, lens_mm, keep_framing, distance, rotation, height, twist, standard_view, fit, frame, depth_of_field }) => {
      mayChangeView('Moving the camera');
      await toScenes();
      // Just opened or reloaded: let the view frame the scene first, or it frames over this camera (s70).
      const open = activeScene();
      if (open?.items.length) for (let t = 0; t < 25 && viewStats.sceneFramed?.() !== open.id; t++) await sleep(200);
      const v = viewBridge.get();
      if (!v) throw new Error('The 3D view is not ready.');
      let next = { ...v };
      if (fit) {
        const sc = activeScene();
        const box = new THREE.Box3();
        for (const it of sc?.items ?? []) {
          const sh = shapeOf(it);
          if (!sh) continue;
          const r = Math.max(sh.size.x, sh.size.y, sh.size.z) * (it.scale || 1) * 0.6;
          box.expandByPoint(new THREE.Vector3(it.x - r, it.y - r, it.z - r)).expandByPoint(new THREE.Vector3(it.x + r, it.y + r, it.z + r));
        }
        if (box.isEmpty()) throw new Error('Nothing in the scene to frame.');
        const c = box.getCenter(new THREE.Vector3());
        const d = box.getSize(new THREE.Vector3()).length() * 1.1;
        next = { ...next, target: [c.x, c.y, c.z], position: [c.x + d * 0.35, c.y - d * 0.9, c.z + d * 0.55] };
      }
      if (Array.isArray(position) && position.length === 3) next.position = position as [number, number, number];
      if (Array.isArray(target) && target.length === 3) next.target = target as [number, number, number];
      if (typeof lens_mm === 'number' && !keep_framing) next.fov = fovOfLens(Math.min(300, Math.max(10, lens_mm)));
      viewBridge.set(next);
      useStudio.setState({ cameraId: null, fov: next.fov });
      // The Camera tab's own controls (session 49), on the view just set.
      const sv = standard_view ? STANDARD_VIEWS[String(standard_view)] : undefined;
      if (standard_view && !sv) throw new Error(`standard_view must be one of ${Object.keys(STANDARD_VIEWS).join(', ')}.`);
      if (sv || [distance, rotation, height].some((x) => typeof x === 'number'))
        studio.setOrbit({ ...(sv ?? {}), ...(typeof distance === 'number' ? { distance } : {}), ...(typeof rotation === 'number' ? { orbit: rotation } : {}), ...(typeof height === 'number' ? { incline: height } : {}) });
      if (typeof lens_mm === 'number' && keep_framing) studio.setLensKeepFraming(lens_mm);
      if (typeof twist === 'number') studio.setTwist(Math.max(-180, Math.min(180, twist)));
      next = { ...next, ...viewBridge.get()! };
      if (frame !== undefined) {
        // Centre and fit (the Fit button): what's named, with everything hung under it.
        if (!viewStats.fit) throw new Error('The 3D view is not on screen.');
        const sc = activeScene();
        let ids: string[] | null = null;
        if (frame !== 'all') {
          const refs = (Array.isArray(frame) ? frame : [frame]).map(String);
          const all = new Set<string>();
          for (const r of refs) {
            const it = sc ? itemRef(sc, r) : null;
            if (!it) throw new Error(`frame: no item "${r}" in the open scene.`);
            all.add(it.id);
          }
          for (let grew = true; grew; ) {
            grew = false;
            for (const it of sc?.items ?? [])
              if (it.parentId && all.has(it.parentId) && !all.has(it.id)) {
                all.add(it.id);
                grew = true;
              }
          }
          ids = [...all];
        }
        // Just opened: the forms load over a few seconds; wait for them rather than fail.
        let framed = viewStats.fit(ids);
        for (let t = 0; !framed && t < 40; t++) {
          await new Promise((r) => setTimeout(r, 500));
          framed = !!viewStats.fit?.(ids);
        }
        if (!framed) throw new Error('frame: nothing shown to frame (hidden, or still loading after 20 s).');
        viewBridge.userMoved();
        const now = viewBridge.get();
        if (now) next = { ...next, position: now.position, target: now.target };
      }
      const d = depth_of_field as { on?: boolean; f_stop?: number; focus_mm?: number | string; focus_on?: string } | undefined;
      if (d) {
        if (d.on === false) studio.setDof(null);
        else {
          const was = useStudio.getState().dof ?? DOF_START;
          let focus = d.focus_mm === undefined ? was.focus : d.focus_mm === 'auto' ? null : Number(d.focus_mm);
          if (d.focus_on) {
            // Sharp at that item's middle: its distance along the view.
            const sc = activeScene();
            const it = sc ? itemRef(sc, d.focus_on) : null;
            const w = it && viewStats.where ? (viewStats.where({ items: [it.id] }) as { items: { box: { centre: number[] } | null }[] }) : null;
            const c = w?.items[0]?.box?.centre;
            if (!c) throw new Error('focus_on: that item is not on screen in the open scene.');
            const pos = new THREE.Vector3(...next.position);
            const dir = new THREE.Vector3(...next.target).sub(pos).normalize();
            focus = Math.max(1, new THREE.Vector3(...c).sub(pos).dot(dir));
          }
          studio.setDof({ fstop: typeof d.f_stop === 'number' ? d.f_stop : was.fstop, focus: focus !== null && !Number.isFinite(focus) ? null : focus });
        }
      }
      const dof = useStudio.getState().dof;
      const o = orbitOf(next);
      return { position: next.position.map(r1), target: next.target.map(r1), distance: r1(o.distance), rotation: r1(o.orbit), height: r1(o.incline), twist: r1(next.roll ?? 0), lens_mm: r1(lensOfFov(next.fov)), depth_of_field: dof ? dofView(dof) : 'off' };
    },
  },
  {
    name: 'camera',
    title: 'Saved cameras',
    description: 'save: keep the view as a camera (named) and look through it. pick: look through a camera. free: back to the free view. update: move a camera to the view as it is now. revert: back to the camera as saved. duplicate: a copy after it, looked through. lock / unlock: a locked camera cannot be moved. rename, delete. Cameras are shared by every scene.',
    input: { type: 'object', properties: { action: { type: 'string', enum: ['save', 'pick', 'free', 'update', 'revert', 'duplicate', 'lock', 'unlock', 'delete', 'rename'] }, camera: str('Id or name'), name: str('Name (save / rename)') }, required: ['action'] },
    run: async ({ action, camera, name }) => {
      await toScenes();
      if (action === 'free') {
        mayChangeView('Back to the free view');
        studio.pickFree();
      } else if (action === 'revert') {
        mayChangeView('Reverting the camera');
        studio.revertCamera(camRef(camera).id);
      } else if (action === 'duplicate') {
        mayChangeView('Looking through a copied camera');
        studio.duplicateCamera(camRef(camera).id);
      } else if (action === 'lock' || action === 'unlock') {
        const c = camRef(camera);
        if (!!c.locked !== (action === 'lock')) studio.toggleLock(c.id);
      } else if (action === 'save') {
        const c = studio.addCamera();
        if (!c) throw new Error('The 3D view is not ready.');
        if (name) studio.renameCamera(c.id, name);
      } else if (action === 'pick') {
        mayChangeView('Looking through another camera');
        studio.pickCamera(camRef(camera).id);
      }
      else if (action === 'update') studio.updateCamera(camRef(camera).id);
      else if (action === 'rename') studio.renameCamera(camRef(camera).id, String(name ?? '').trim() || camRef(camera).name);
      else studio.removeCamera(camRef(camera).id);
      return studioView();
    },
  },
  {
    name: 'label',
    title: 'Labels: add, change, move, remove',
    description:
      'Labels are pictures pressed onto a placed form or model (a logo, a plaque, a sticker), each a part of its item (in the tree under it). ' +
      'add: item + text (the words; \n for more lines; font (default Arial), bold, colour (default dark)) or image (a file path, a data: URL or SVG text you write) + where: side (front, back, left, right, top, bottom: the middle of that side) or aim {from, toward} (room mm: a ray, e.g. from the camera to a spot; item_bounds gives places). ' +
      'update: label (id or name) and any of text / image (new artwork), name, size_mm (its width), rotation (degrees), mapping (planar: pressed on from where it sits; cylinder: wrapped round axis x / y / z of the item; sphere; sheet: drawn on the flat sheet, stretching with it, forms only), finish (print, gloss, foil, colour, etched, engraved, embossed, material), colour (#rrggbb: the text colour, and the tint for colour / etched / engraved / embossed), material ({id, color, roughness, scale, rotation}: any library or AI-made material in the artwork’s shape; sets finish material), hidden, and side / aim to move it. remove: label. get_scene lists labels with their settings.',
    input: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['add', 'update', 'remove'] },
        item: str('Item id or name'),
        label: str('Label id or name (update / remove)'),
        image: str('add: file path, data: URL or SVG text'),
        text: str('The words for a text label (\n for more lines); made into an SVG sized to the text'),
        font: str('Text font (default Arial)'),
        bold: bool('Bold text'),
        name: str('Its name'),
        side: { type: 'string', enum: ['front', 'back', 'left', 'right', 'top', 'bottom'] },
        aim: { type: 'object', properties: { from: { type: 'array', items: { type: 'number' } }, toward: { type: 'array', items: { type: 'number' } } }, description: 'A ray in room mm; the label goes where it meets the item' },
        size_mm: num('Width, mm'),
        rotation: num('Turn about the surface, degrees'),
        mapping: { type: 'string', enum: LABEL_MAPPINGS.map((m) => m.value) },
        axis: { type: 'string', enum: ['x', 'y', 'z'] },
        finish: { type: 'string', enum: LABEL_FINISHES.map((f) => f.value) },
        colour: str('#rrggbb'),
        material: { type: 'object', properties: { id: { type: 'string' }, color: { type: 'string' }, roughness: { type: 'number' }, scale: { type: 'number' }, rotation: { type: 'number' } } },
        hidden: bool('Hidden'),
      },
      required: ['action', 'item'],
    },
    run: async (a) => {
      await toScenes();
      const sc = activeScene();
      if (!sc) throw new Error('No scene open.');
      const it = itemRef(sc, String(a.item));
      if (it.kind !== 'form' && it.kind !== 'model') throw new Error('Labels go on forms and models, not groups.');
      // Where on the item: a side's middle, or a ray.
      const spot = async (): Promise<Pick<SceneLabel, 'at' | 'normal' | 'uvAt'> | null> => {
        if (!a.side && !a.aim) return null;
        if (!viewStats.where) throw new Error('The 3D view is not on screen: open the Scenes tab with the scene.');
        await frames(2);
        type Hit = { surface?: { at?: number[]; normal?: number[]; uv?: number[]; error?: string } };
        const shoot = (from: number[], toward: number[]) => (viewStats.where!({ items: [it.id], surface: { item: it.id, from: from as [number, number, number], toward: toward as [number, number, number] } }) as Hit).surface;
        let s: Hit['surface'];
        if (a.aim) {
          const { from, toward } = a.aim as { from: number[]; toward: number[] };
          s = shoot(from, toward);
        } else {
          const w = viewStats.where({ items: [it.id] }) as { items: { box: { min: number[]; max: number[]; centre: number[]; size: number[] } | null }[] };
          const b = w.items[0]?.box;
          if (!b) throw new Error('That item is not on screen.');
          const far = Math.max(...b.size) * 2 + 100;
          const d: Record<string, number[]> = { front: [0, -1, 0], back: [0, 1, 0], left: [-1, 0, 0], right: [1, 0, 0], top: [0, 0, 1], bottom: [0, 0, -1] };
          const v = d[String(a.side)];
          // The side's middle, else the nearest spot to it that has something there
          // (an open frame or a hollow middle).
          const across = [0, 1, 2].filter((i) => v[i] === 0);
          const tries: number[][] = [];
          for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) tries.push([i, j]);
          tries.sort((p, q) => Math.hypot(p[0], p[1]) - Math.hypot(q[0], q[1]));
          for (const [i, j] of tries) {
            const c = [...b.centre];
            c[across[0]] += (i / 9) * b.size[across[0]];
            c[across[1]] += (j / 9) * b.size[across[1]];
            s = shoot(c.map((x, k) => x + v[k] * far), c);
            if (s?.at) break;
          }
        }
        if (!s?.at || !s.normal) throw new Error(s?.error ?? 'Could not find the surface there.');
        return { at: s.at as [number, number, number], normal: s.normal as [number, number, number], ...(s.uv ? { uvAt: s.uv as [number, number] } : {}) };
      };
      const settings = (): Partial<SceneLabel> => {
        const p: Partial<SceneLabel> = {};
        if (typeof a.name === 'string') p.name = a.name;
        if (typeof a.size_mm === 'number') p.size = Math.max(1, a.size_mm);
        if (typeof a.rotation === 'number') p.rotation = a.rotation;
        if (a.mapping) p.mapping = a.mapping as SceneLabel['mapping'];
        if (a.axis) p.axis = a.axis as SceneLabel['axis'];
        if (a.finish) p.finish = a.finish as SceneLabel['finish'];
        if (typeof a.colour === 'string') p.color = a.colour;
        if (typeof a.hidden === 'boolean') p.hidden = a.hidden;
        if (a.material && typeof a.material === 'object') {
          const m = a.material as ItemMaterial;
          if (!libById(m.id)) throw new Error(`material: no material "${m.id}" (get_scene / material lists them).`);
          p.material = { id: m.id, ...(m.color ? { color: m.color } : {}), ...(typeof m.roughness === 'number' ? { roughness: m.roughness } : {}), ...(typeof m.scale === 'number' ? { scale: m.scale } : {}), ...(typeof m.rotation === 'number' ? { rotation: m.rotation } : {}) };
          p.finish = 'material';
        }
        return p;
      };
      // The artwork from text (an SVG sized to the words) or image; null if neither.
      const artwork = async (): Promise<Pick<SceneLabel, 'image' | 'aspect'> | null> => {
        let blob: Blob;
        if (typeof a.text === 'string' && a.text.trim()) {
          const svg = textLabelSvg(a.text, { font: typeof a.font === 'string' ? a.font : undefined, bold: a.bold === true, colour: typeof a.colour === 'string' ? a.colour : undefined });
          blob = new Blob([svg], { type: 'image/svg+xml' });
        } else if (a.image) {
          const t = String(a.image).trim();
          if (t.startsWith('data:image/')) blob = await (await fetch(t)).blob();
          else if (t.startsWith('<svg') || t.startsWith('<?xml')) blob = new Blob([t], { type: 'image/svg+xml' });
          else {
            const type = PICTURE_TYPES[t.split('.').pop()!.toLowerCase()];
            if (!type) throw new Error('image: PNG, JPEG, WebP, GIF, BMP or SVG.');
            blob = new Blob([await invoke<ArrayBuffer>('mcp_read_bytes', { path: t })], { type });
          }
        } else return null;
        return labelImageFromFile(new File([blob], 'label', { type: blob.type }));
      };
      const labels = it.labels ?? [];
      if (a.action === 'add') {
        const art = await artwork();
        if (!art) throw new Error('add: give text (the words) or image (a file path, data: URL or SVG text).');
        const where = await spot();
        if (!where) throw new Error('add: say where: side (front, back, left, right, top, bottom) or aim {from, toward}.');
        const { image, aspect } = art;
        const l: SceneLabel = { id: `label-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name: typeof a.text === 'string' ? a.text.split(/\r?\n/)[0].slice(0, 40) : 'Label', image, aspect, size: 80, rotation: 0, finish: 'print', mapping: 'planar', ...where, ...settings() };
        scenes.updatePart(it.id, { labels: [...labels, l] });
        return { added: l.id, item: itemView(activeScene()!.items.find((x) => x.id === it.id)!) };
      }
      const want = String(a.label ?? '');
      const l = labels.find((x) => x.id === want) ?? labels.find((x) => x.name.toLowerCase() === want.toLowerCase());
      if (!l) throw new Error(`No label "${want}" on that item (get_scene lists its labels).`);
      if (a.action === 'remove') scenes.updatePart(it.id, { labels: labels.filter((x) => x.id !== l.id) });
      else scenes.updateLabel(it.id, l.id, { ...((await artwork()) ?? {}), ...settings(), ...((await spot()) ?? {}) });
      return { item: itemView(activeScene()!.items.find((x) => x.id === it.id)!) };
    },
  },
  {
    name: 'render_picture',
    kind: 'destructive',
    title: 'Render a picture to a file',
    description: 'Render the open scene (or scene) with the environment and camera given (or what is on screen) at full quality, long_side px (up to 8192 = 8K), aspect (view, 1:1, 4:5, 3:2, 16:9), PNG or JPEG, and write it to path. Waits for smooth meshes and models first; an 8K picture can take a minute or more.',
    input: {
      type: 'object',
      properties: {
        path: str('Full path of the picture'),
        scene: str('Scene id or name'),
        environment: str('Environment id or name'),
        camera: str('Camera id or name'),
        long_side: num('Pixels on the long side (default 2048, max 8192)'),
        aspect: { type: 'string', enum: ['view', '1:1', '4:5', '3:2', '16:9'] },
        format: { type: 'string', enum: ['png', 'jpeg'] },
        pieces_reflect: bool('Pieces reflect each other (on by default; kept for later pictures; set_lighting sets it too)'),
      },
      required: ['path'],
    },
    run: async ({ path, scene, environment, camera, long_side = 2048, aspect = 'view', format, pieces_reflect }) => {
      mayChangeView('Rendering a picture (it uses the view)');
      if (typeof pieces_reflect === 'boolean') useRender.getState().set({ pieceReflect: pieces_reflect });
      if (scene) scenes.open(sceneRef(scene).id);
      if (environment) studio.pickEnvironment(envRef(environment).id);
      await sceneReady();
      if (camera) studio.pickCamera(camRef(camera).id);
      await frames(2);
      const fmt = format ?? (String(path).toLowerCase().endsWith('.png') ? 'png' : 'jpeg');
      return renderTo(path, long_side, aspect, fmt);
    },
  },
  {
    name: 'render_batch',
    kind: 'destructive',
    title: 'Render every combination',
    description:
      'Render scenes × environments × cameras (each list of ids or names; left out = what is on screen) into a folder, named Scene - Environment - Camera.png / .jpg, one after another (as the frames list in Scenes, Export). Puts the view back after. Long: a few seconds to a minute per picture.',
    input: {
      type: 'object',
      properties: {
        folder: str('Folder to write into'),
        scenes: { type: 'array', items: { type: 'string' } },
        environments: { type: 'array', items: { type: 'string' } },
        cameras: { type: 'array', items: { type: 'string' } },
        long_side: num('Pixels on the long side (default 2048, max 8192)'),
        aspect: { type: 'string', enum: ['view', '1:1', '4:5', '3:2', '16:9'] },
        format: { type: 'string', enum: ['png', 'jpeg'] },
      },
      required: ['folder'],
    },
    run: async ({ folder, scenes: sl, environments: el, cameras: cl, long_side = 2048, aspect = 'view', format = 'png' }) => {
      mayChangeView('Rendering a picture (it uses the view)');
      const S = sl?.length ? (sl as string[]).map((x) => sceneRef(x)) : [sceneRef()];
      const E = el?.length ? (el as string[]).map(envRef) : [null];
      const C = cl?.length ? (cl as string[]).map(camRef) : [null];
      if (S.length * E.length * C.length > 200) throw new Error('More than 200 pictures: split it into several calls.');
      const back = { scene: useScenes.getState().activeId, cam: useStudio.getState().cameraId, view: viewBridge.get(), screen: studio.screen() };
      const sep = String(folder).includes('\\') ? '\\' : '/';
      const out: string[] = [];
      try {
        for (const sc of S)
          for (const env of E)
            for (const cam of C) {
              scenes.open(sc.id);
              if (env) studio.pickEnvironment(env.id);
              await sceneReady();
              if (cam) studio.pickCamera(cam.id);
              await frames(2);
              const name = [sc.name, env?.name, cam?.name].filter(Boolean).map((x) => safe(x!)).join(' - ');
              out.push((await renderTo(`${String(folder).replace(/[\\/]+$/, '')}${sep}${name}.${ext(format)}`, long_side, aspect, format)).path);
            }
      } finally {
        if (back.scene) scenes.open(back.scene);
        studio.restoreScreen(back.screen);
        await frames(2);
        if (back.cam) studio.pickCamera(back.cam);
        else if (back.view) {
          viewBridge.set(back.view);
          useStudio.setState({ cameraId: null });
        }
      }
      return { written: out };
    },
  },
  {
    name: 'scene_undo',
    title: 'Undo / redo in Scenes',
    description: 'Undo (or redo) the last changes to scenes, lighting, environments and cameras, steps times (Ctrl+Z in Scenes). Moving the view is not a step. list: true shows the named steps, newest first, yours and the AI\'s (as the undo list); back_to: a step from that list goes back to before it (it and every later step undone; redo brings them back).',
    input: { type: 'object', properties: { redo: bool('Redo instead'), steps: num('How many (default 1)'), list: bool('List the steps instead'), back_to: num('Go back to before this step (from list)') } },
    run: async ({ redo, steps = 1, list, back_to }) => {
      const { sceneEntries, historyView } = await import('../state/historyLog');
      if (list) return historyView(sceneEntries());
      const have = sceneEntries().length;
      const n = back_to !== undefined ? Math.round(back_to) : Math.max(1, Math.min(100, steps));
      if (back_to !== undefined && !(n >= 1 && n <= have)) throw new Error(`back_to: a step 1 to ${have} (list: true shows them)`);
      for (let i = 0; i < n; i++) (redo ? sceneHistory.redo : sceneHistory.undo)();
      return { scene: activeScene()?.name ?? null, items: activeScene()?.items.length ?? 0, ...historyView(sceneEntries(), 5) };
    },
  },
  {
    name: 'import_sim_file',
    title: 'Bring in a .simform or .simscene',
    description: 'Bring a .simform (one form) or .simscene (a scene with copies of its forms and models, and the environments and cameras) from a path into the open project, as copies (nothing links back). A scene is opened. paths: several files; folder: every .simform in it (an inflate_queue out_folder) in one call.',
    input: { type: 'object', properties: { path: str('Full path'), paths: { type: 'array', items: { type: 'string' }, description: 'Several files' }, folder: str('Every .simform in this folder') } },
    run: async ({ path, paths, folder }) => {
      const one = async (p: string) => bringIn(p.split(/[\\/]/).pop()!, await invoke<string>('mcp_read_file', { path: p }));
      // s52: an inflate_queue's forms come in with one call.
      let list: string[] = Array.isArray(paths) ? paths.map(String) : [];
      if (typeof folder === 'string' && folder) {
        const found = await invoke<{ path: string; dir: boolean }[]>('mcp_list_dir', { path: folder, ext: ['simform'], recursive: false });
        const sims = found.filter((e) => !e.dir && /\.simform$/i.test(e.path)).map((e) => e.path);
        if (!sims.length) throw new Error(`No .simform files in ${folder}.`);
        list = list.concat(sims);
      }
      if (list.length) {
        const forms: string[] = [], already: string[] = [];
        for (const p of list) {
          const got = await one(p);
          forms.push(...got.forms.map((f) => f.name));
          already.push(...got.already.map((f) => f.name));
        }
        return { files: list.length, forms, ...(already.length ? { already_in_file: already } : {}) };
      }
      if (typeof path !== 'string' || !path) throw new Error('Give path, paths or folder.');
      const r = await one(path);
      if (r.scene) await toScenes();
      return { kind: r.kind, forms: r.forms.map((f) => f.name), already_in_file: r.already.map((f) => f.name), scene: r.scene ? { id: r.scene.id, name: r.scene.name, items: r.scene.items.length } : null };
    },
  },
  {
    name: 'export_sim_file',
    kind: 'destructive',
    title: 'Save a form or scene as its own file',
    description: 'Write a form (form: id, name or number) as a .simform, or a scene (scene: id or name) as a .simscene with copies of its forms, models, environments and cameras, to path.',
    input: { type: 'object', properties: { path: str('Full path'), form: str('Form id, name or number'), scene: str('Scene id or name') }, required: ['path'] },
    run: async ({ path, form, scene }) => {
      if (!form === !scene) throw new Error('Give form or scene (one of them).');
      // A folder: the file goes inside it, named after the form / scene, as other exports
      // do (s51: "…/exports" wrote "…/exports.simform" beside the folder).
      const isDir = await invoke('mcp_list_dir', { path, ext: [], recursive: false }).then(() => true, () => false);
      const inDir = (n: string) => `${String(path).replace(/[\\/]+$/, '')}/${n.replace(/[\\/:*?"<>|]+/g, '-')}`;
      if (form) {
        const f = formRef(/^\d+$/.test(form) ? Number(form) : form);
        const p = isDir ? inDir(`${f.name}.simform`) : String(path).toLowerCase().endsWith('.simform') ? path : `${path}.simform`;
        return { written: await invoke<string>('mcp_write_file', { path: p, text: formFileText(f) }), form: f.name };
      }
      const sc = sceneRef(scene);
      const { text, forms, models: m } = await sceneFileText(sc);
      const p = isDir ? inDir(`${sc.name}.simscene`) : String(path).toLowerCase().endsWith('.simscene') ? path : `${path}.simscene`;
      return { written: await invoke<string>('mcp_write_file', { path: p, text }), scene: sc.name, forms, models: m };
    },
  },
];
