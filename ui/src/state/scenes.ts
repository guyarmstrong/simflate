// Scenes (the Scenes mode, session 35): render rooms built from the
// project's forms. A scene holds forms placed in 3D (each with its own
// position, rotation, uniform scale and material), the studio settings, and
// saved cameras. Scenes live in the .simflate; each placed form points at a
// form in the same file (forms never change shape, so pointing is as safe as
// copying). Placing works like KeyShot's move tool (Guy).

import type { ItemMaterial } from '../viewer/matLibrary';
import * as THREE from 'three';
import { create } from 'zustand';
import { useLabelPlace } from './labelPlace';
import { useApp, type WorkbenchFinish } from './store';
import { useRender } from '../viewer/renderStore';
import { studio } from './studio';
import { modelAssembly, modelFileLook, modelParts, modelPoints, useModels, type AssemblyNode } from './models';
import { captureThumbnail, library, useLibrary } from '../library/library';
import { snapshotsDb, type Snapshot } from '../library/db';
import { formPieceCount, pieceNames, piecePoints } from '../model/formPieces';

/** Where an item sits, relative to its parent (the scene for top-level
 *  items): its middle at x, y, z (mm), turned about x, y, z (degrees, in that
 *  order) and scaled evenly (1 = true size). */
export interface PartPlace {
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
  rz: number;
  scale: number;
}

/** What a scene item is: a placed form, a group (e.g. a vine's stem or a
 *  branch that forms hang from), or later an imported CAD model. */
export type ItemKind = 'form' | 'group' | 'model';

/** One item in a scene's tree. Items hang under a parent and move with it. */
export interface SceneItem extends PartPlace {
  id: string;
  kind: ItemKind;
  /** The item it hangs from; null = the scene itself. */
  parentId: string | null;
  /** Shown in the tree (forms show their form's name when this is empty). */
  name?: string;
  /** kind 'form': which of the file's forms it shows. */
  formId?: string;
  /** kind 'model': which of the project's CAD models it shows (state/models.ts). */
  modelId?: string;
  /** kind 'model': just this part (mesh number in file order) of the model,
   *  as one item of a CAD assembly split into groups (session 42). */
  modelPart?: number;
  /** kind 'form': just this piece (number from 0) of a form of several, as
   *  one item of a split form (s72, Guy: forms split like CAD assemblies,
   *  2D and 3D alike). Its place is its own middle's. */
  formPiece?: number;
  /** A model just added: split into its assembly's groups once it has been read. */
  autoSplit?: boolean;
  /** Its material in this scene (forms start with the form's own; never changes the form). */
  finish?: WorkbenchFinish;
  /** A library material instead of a Simflate finish (session 39; no weld line on forms). */
  material?: ItemMaterial;
  /** Images pressed onto it (viewer/labels.ts). */
  labels?: SceneLabel[];
  /** A form's pieces with a look of their own (key: piece number from 0);
   *  the rest wear the item's. */
  pieces?: Record<string, PieceLook>;
  /** Folded in the tree. */
  collapsed?: boolean;
  /** Hidden in the view (and the picture), as Draft's eye does. */
  hidden?: boolean;
  /** Backdrop (s73, Guy: the Endless dome "should not get affected" by the
   *  shadows): shown in the view and the picture, but it casts no shadow,
   *  takes none and gets no ambient darkening (it and all under it). */
  backdrop?: boolean;
  /** s76 (Guy): part of the Endless dome on screen (its id), not of the scene: brought in
   *  and taken away with the dome, last in the tree. Can be hidden and given another
   *  material; never moved, deleted, grouped, copied or taken apart. */
  endless?: string;
  /** The Endless group's own rows (s76): its sky and its ground, drawn by the view (no
   *  children); `endlessLook` is what's been changed on them (none: as signed off). */
  endlessPart?: 'sky' | 'ground';
  endlessLook?: { gain?: number; tint?: string };
  /** On the Endless group: the version of the pack it was made from (a newer pack replaces it). */
  endlessVer?: string;
  /** Material link (session 42, Guy: KeyShot's Paste linked): everything with
   *  the same link wears the same material; changing one changes them all. */
  matLink?: string;
}
/** A piece's own look: a Simflate finish or a library material; and where
 *  it sits if moved inside its form (session 41, Guy: a form of many pieces
 *  works like a CAD group: click it to move it all, open its tree or
 *  double-click a piece to move that one within it). */
export interface PieceLook {
  finish?: WorkbenchFinish;
  material?: ItemMaterial;
  /** Moved from where it lies in the form (mm, in the form's own space),
   *  turned (degrees, XYZ) and sized about its own middle. Missing = as inflated. */
  place?: PartPlace;
  /** Material link, as SceneItem.matLink (a piece with its own look in a linked set). */
  matLink?: string;
}

/** A part to put a material on: a whole item, or one piece of a form. */
export interface LookTarget {
  itemId: string;
  piece: number | null;
}

/** The look alone (no place or link). */
const bareLook = (l: PieceLook): PieceLook => (l.material ? { material: l.material } : { finish: l.finish });

/** Every other member of a material link in a scene wears `look`. */
function spreadLink(items: SceneItem[], link: string, look: PieceLook, except: LookTarget): SceneItem[] {
  return items.map((it) => {
    let next = it;
    if (it.matLink === link && !(except.itemId === it.id && except.piece === null))
      next = look.material ? { ...next, material: look.material } : { ...next, finish: look.finish ?? next.finish, material: undefined };
    if (it.pieces && Object.values(it.pieces).some((p) => p.matLink === link)) {
      const pieces = { ...it.pieces };
      for (const [k, p] of Object.entries(pieces)) {
        if (p.matLink !== link || (except.itemId === it.id && except.piece === Number(k))) continue;
        pieces[k] = { ...(p.place ? { place: p.place } : {}), matLink: link, ...bareLook(look) };
      }
      next = { ...next, pieces };
    }
    return next;
  });
}

/** A piece moved nowhere: the place a piece starts from. */
export const PIECE_HOME: PartPlace = { x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0, scale: 1 };

/** What an item (or one of its pieces) wears, as text to compare. A CAD part
 *  given no material here wears the one it came with in its file (s64, Guy:
 *  all 246 parts of the leaf layout counted as one material, so Select all
 *  with same material picked them all and Link tied them together). */
function lookKeyOf(item: SceneItem, piece: number | null): string {
  const look = bareLook(lookOf(item, piece));
  if (!look.material && !look.finish && item.kind === 'model' && item.modelId && piece === null) return JSON.stringify({ file: modelFileLook(item.modelId, item.modelPart) });
  return JSON.stringify(look);
}

/** What an item (or one of its pieces) wears. */
export function lookOf(item: SceneItem, piece: number | null): PieceLook {
  const own = piece !== null ? item.pieces?.[piece] : undefined;
  if (own?.material) return { material: own.material };
  if (own?.finish) return { finish: own.finish };
  return { finish: item.finish, material: item.material };
}

/** A label on an item: an image pressed onto it from one direction. */
export interface SceneLabel {
  id: string;
  name: string;
  /** The image (PNG data URL, at most 1024 px). */
  image: string;
  /** Its height / width. */
  aspect: number;
  /** Where it was put on and the surface's direction there, in the item's own space (mm). */
  at: [number, number, number];
  normal: [number, number, number];
  /** Width, mm (in the item's own size). */
  size: number;
  /** Turned about the surface, degrees. */
  rotation: number;
  finish: 'print' | 'gloss' | 'foil' | 'colour' | 'etched' | 'engraved' | 'embossed' | 'material';
  /** finish 'material': a library material in the artwork's shape (session 42, Guy). */
  material?: ItemMaterial;
  /** How it wraps (viewer/labels.ts); missing = planar. */
  mapping?: 'planar' | 'cylinder' | 'sphere' | 'sheet';
  /** Cylinder: the part's axis it wraps round. */
  axis?: 'x' | 'y' | 'z';
  /** Sheet: where it was put on the flat sheet (the form's UVs there). */
  uvAt?: [number, number];
  /** Colour fill / etched / engraved / embossed: the mark's colour. */
  color?: string;
  hidden?: boolean;
}

/** Kept for the code written before items had kinds. */
export type ScenePart = SceneItem;

export interface SimScene {
  id: string;
  name: string;
  created: number;
  /** Every item, flat; the tree comes from parentId. Lighting and cameras
   *  are the file's, shared by every scene (state/studio.ts). */
  items: SceneItem[];
  /** Small JPEG of the view, taken on leaving the Scenes mode. */
  thumbnail?: string;
}

/** Handles follow the world's axes, or the picked form's own. */
export type SceneSpace = 'world' | 'local';
export type PlacePreset = 'flat' | 'wall' | 'standing';

interface ScenesState {
  scenes: SimScene[];
  activeId: string | null;
  /** The item the handles and the numbers are on. */
  selected: string | null;
  /** Everything picked (Ctrl / Shift-click adds); `selected` is the last one. */
  picked: string[];
  /** Scene rows picked in the tree with Ctrl / Shift-click, to merge (session 48). */
  scenePicks?: string[];
  /** One piece of the selected form (double-click in the view, or its tree row): materials go to it. */
  piece: number | null;
  /** One label of the selected item (its tree row, or double-click it in the view): materials go to it. */
  label: string | null;
  /** Copy position: a place, turn and size to paste onto other items. */
  placeClip: PartPlace | null;
  /** Copy material: a look to paste onto other parts, and where it came from (for Paste linked). */
  matClip: { look: PieceLook; from: LookTarget } | null;
  space: SceneSpace;
}

export const useScenes = create<ScenesState>(() => ({ scenes: [], activeId: null, selected: null, picked: [], piece: null, label: null, placeClip: null, matClip: null, space: 'world' }));

// A new pick is the whole item unless a piece was picked with it.
useScenes.subscribe((s, prev) => {
  if (s.selected !== prev.selected && s.piece !== null && s.piece === prev.piece) useScenes.setState({ piece: null });
  if (s.selected !== prev.selected && s.label !== null && s.label === prev.label) useScenes.setState({ label: null });
});

// The view's copy of the picked label (state/labelPlace.ts).
useScenes.subscribe((s, prev) => {
  if (s.label === prev.label && s.selected === prev.selected) return;
  useLabelPlace.setState({ active: s.label && s.selected ? { partId: s.selected, labelId: s.label } : null });
});

// Picking one item the usual way picks only that one.
useScenes.subscribe((s, prev) => {
  if (s.selected === prev.selected || s.picked !== prev.picked) return;
  if (s.selected && s.picked.includes(s.selected)) return;
  useScenes.setState({ picked: s.selected ? [s.selected] : [] });
});

let n = 0;
const newId = (p: string) => `${p}-${Date.now().toString(36)}-${(n++).toString(36)}`;

export const activeScene = (): SimScene | null => {
  const s = useScenes.getState();
  return s.scenes.find((x) => x.id === s.activeId) ?? null;
};

const formById = (id: string) => useLibrary.getState().snapshots.find((x) => x.id === id);

function patchScene(id: string, fn: (s: SimScene) => SimScene) {
  useScenes.setState((st) => ({ scenes: st.scenes.map((x) => (x.id === id ? fn(x) : x)) }));
}

/** Is this item the Endless dome's (s76)? Those are locked in place. */
const isEndless = (sc: SimScene | null | undefined, id: string | null | undefined) => !!id && !!sc?.items.find((x) => x.id === id)?.endless;
/** What may change on a dome's item: shown or not, its look, folded in the tree. */
const ENDLESS_FREE = new Set(['hidden', 'finish', 'material', 'matLink', 'pieces', 'collapsed', 'endlessLook']);

/** A form's own finish, or the workbench's for forms older than saved finishes. */
export function finishOfForm(f: Snapshot): WorkbenchFinish {
  const a = useApp.getState();
  const bench = a.benchFinish ?? a;
  return {
    look: (f.look as WorkbenchFinish['look']) ?? bench.look,
    pvdColor: f.pvdColor ?? bench.pvdColor,
    finishOpts: f.finishOpts ?? bench.finishOpts,
    beetleFace: f.beetleFace ?? bench.beetleFace,
    beetleEdge: f.beetleEdge ?? bench.beetleEdge,
  };
}

/** The points the view draws for a form (smooth mesh when built) and their middle. */
const pointsCache = new WeakMap<Float32Array, { pts: Float32Array; c: THREE.Vector3; size: THREE.Vector3 }>();
export function pointsOf(f: Snapshot): { pts: Float32Array; c: THREE.Vector3; size: THREE.Vector3 } {
  const pts = f.render?.positions ?? f.positions;
  const had = pointsCache.get(pts);
  if (had) return { pts, c: had.c.clone(), size: had.size.clone() };
  const out = measure(pts);
  pointsCache.set(pts, out);
  return { pts, c: out.c.clone(), size: out.size.clone() };
}
function measure(pts: Float32Array): { pts: Float32Array; c: THREE.Vector3; size: THREE.Vector3 } {
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  for (let i = 0; i < pts.length; i += 3) box.expandByPoint(v.set(pts[i], pts[i + 1], pts[i + 2]));
  if (box.isEmpty()) box.set(new THREE.Vector3(-150, -150, 0), new THREE.Vector3(150, 150, 0));
  return { pts, c: box.getCenter(new THREE.Vector3()), size: box.getSize(new THREE.Vector3()) };
}

type Shape = { pts: Float32Array; c: THREE.Vector3; size: THREE.Vector3 };

/** What an item shows (a form or a model), as points about its middle; null for a group or one not read yet. */
export function shapeOf(it: Pick<SceneItem, 'formId' | 'modelId'> & { formPiece?: number }): Shape | null {
  if (it.formId) {
    const f = formById(it.formId);
    if (f && it.formPiece !== undefined) {
      const pts = piecePoints(f, it.formPiece);
      return pts.length ? measure(pts) : null;
    }
    return f ? pointsOf(f) : null;
  }
  if (it.modelId) {
    if ((it as { modelPart?: number }).modelPart !== undefined) return null;
    const m = modelPoints(it.modelId);
    return m ? { pts: m.pts, c: new THREE.Vector3(), size: m.size } : null;
  }
  return null;
}

/** Height of a placed form's middle that puts its lowest point on the floor. */
function floorZ(f: Snapshot, p: Pick<PartPlace, 'rx' | 'ry' | 'rz' | 'scale'>): number {
  return floorOf(pointsOf(f), p);
}

/** Height of an item's middle that puts its lowest point on the floor. */
function floorOf(sh: Shape, p: Pick<PartPlace, 'rx' | 'ry' | 'rz' | 'scale'>): number {
  const { pts, c } = sh;
  const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(THREE.MathUtils.degToRad(p.rx), THREE.MathUtils.degToRad(p.ry), THREE.MathUtils.degToRad(p.rz), 'XYZ'));
  const e = m.elements;
  let lo = Infinity;
  for (let i = 0; i < pts.length; i += 3) {
    const x = pts[i] - c.x;
    const y = pts[i + 1] - c.y;
    const z = pts[i + 2] - c.z;
    lo = Math.min(lo, e[2] * x + e[6] * y + e[10] * z);
  }
  return isFinite(lo) ? -lo * p.scale : 0;
}

/** Scenes saved by the first slice (parts with tilt / spin / lift) in today's terms. */
function upgradePart(q: SceneItem & { tilt?: number; spin?: number; lift?: number }): SceneItem {
  const p = { ...q, kind: q.kind ?? 'form', parentId: q.parentId ?? null } as SceneItem & { tilt?: number; spin?: number; lift?: number };
  if (typeof p.rx === 'number' && typeof p.scale === 'number' && typeof p.z === 'number') return p;
  const rx = p.tilt ?? 0;
  const rz = p.spin ?? 0;
  const f = p.formId ? formById(p.formId) : undefined;
  // Form not loaded yet: its height is worked out once it is (null until then).
  const z = f ? floorZ(f, { rx, ry: 0, rz, scale: 1 }) + (p.lift ?? 0) : (null as unknown as number);
  const { tilt: _t, spin: _s, lift: _l, ...rest } = p;
  return { ...rest, z, rx, ry: 0, rz, scale: 1 };
}
const upgradeScene = (s: SimScene & { parts?: SceneItem[]; stage?: unknown; floor?: unknown; cameras?: unknown }): SimScene => {
  // Before session 36 each scene kept its own lighting, floor and cameras.
  const { parts, stage: _s, floor: _f, cameras: _c, ...rest } = s;
  return { ...rest, items: (s.items ?? parts ?? []).map(upgradePart) };
};

export const scenes = {
  /** A new, empty scene, opened. */
  create(name?: string): SimScene {
    const st = useScenes.getState();
    const sc: SimScene = { id: newId('scene'), name: name ?? `Scene ${st.scenes.length + 1}`, created: Date.now(), items: [] };
    useScenes.setState({ scenes: [...st.scenes, sc], activeId: sc.id, selected: null });
    return sc;
  },

  open(id: string) {
    const sc = useScenes.getState().scenes.find((x) => x.id === id);
    if (!sc) return;
    if (useScenes.getState().activeId !== id) useScenes.setState({ activeId: id, selected: null });
  },

  rename(id: string, name: string) {
    patchScene(id, (s) => ({ ...s, name }));
  },

  duplicate(id: string) {
    const src = useScenes.getState().scenes.find((x) => x.id === id);
    if (!src) return;
    const copy: SimScene = { ...structuredClone(src), id: newId('scene'), name: `${src.name} copy`, created: Date.now() };
    const ids = new Map(copy.items.map((p) => [p.id, newId('item')]));
    copy.items = copy.items.map((p) => ({ ...p, id: ids.get(p.id)!, parentId: p.parentId ? (ids.get(p.parentId) ?? null) : null }));
    useScenes.setState((st) => ({ scenes: [...st.scenes, copy], activeId: copy.id, selected: null }));
  },

  remove(id: string) {
    useScenes.setState((st) => {
      const rest = st.scenes.filter((x) => x.id !== id);
      return { scenes: rest, activeId: st.activeId === id ? (rest[rest.length - 1]?.id ?? null) : st.activeId, selected: null };
    });
  },

  /** Put a form into the open scene (a new scene if none), on the floor beside
   *  what's there. A form from Recent joins this file, as scenes only use the file's forms. */
  async addForm(f: Snapshot) {
    if (!f.openFile) await adoptForm(f);
    const sc = activeScene() ?? scenes.create();
    const part: SceneItem = { id: newId('item'), kind: 'form', parentId: null, formId: f.id, ...besideOthers(sc, pointsOf(f)), finish: finishOfForm(f) };
    addPlaced(sc, part);
    // Several pieces: in as a group of them, as a CAD assembly comes in (s72).
    scenes.splitForm(part.id);
    void library.ensureRender(f);
  },

  /** Put a CAD model (already in the project, state/models.ts) into the open
   *  scene, on the floor beside what's there; it keeps its own materials. */
  addModel(modelId: string, name?: string): string {
    const sc = activeScene() ?? scenes.create();
    const sh = shapeOf({ modelId });
    const part: SceneItem = { id: newId('item'), kind: 'model', parentId: null, modelId, autoSplit: true, ...(name ? { name } : {}), ...(sh ? besideOthers(sc, sh) : { x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0, scale: 1 }) };
    addPlaced(sc, part);
    splitWaiting();
    return part.id;
  },

  /** Many items at once (for AI: hundreds in one go, e.g. a vine or a panelled
   *  piece). Each may hang from an item already in the scene (parent: id) or
   *  one earlier in the same list (parent: its ref). Places are relative to the
   *  parent; z left out = resting on the floor (top level only). Returns ids by ref. */
  addItems(specs: ItemSpec[]): { ids: Record<string, string>; added: number } {
    const sc = activeScene() ?? scenes.create();
    const have = new Set(sc.items.map((x) => x.id));
    const byRef: Record<string, string> = {};
    const out: SceneItem[] = [];
    specs.forEach((sp, i) => {
      if (sp.kind === 'form' && (!sp.formId || !formById(sp.formId))) throw new Error(`items[${i}]: no form ${sp.formId ?? '(none given)'} in this file.`);
      if (sp.kind === 'model' && !sp.modelId) throw new Error(`items[${i}]: give a model id.`);
      const parentId = sp.parent ? (byRef[sp.parent] ?? (have.has(sp.parent) ? sp.parent : null)) : null;
      if (sp.parent && !parentId) throw new Error(`items[${i}]: parent ${sp.parent} is neither an item in the scene nor a ref earlier in the list.`);
      const place = { rx: sp.rx ?? 0, ry: sp.ry ?? 0, rz: sp.rz ?? 0, scale: sp.scale && sp.scale > 0 ? sp.scale : 1 };
      const sh = sp.kind === 'group' ? null : shapeOf(sp);
      const z = sp.z ?? (!parentId && sh ? floorOf(sh, place) : 0);
      const f = sp.kind === 'form' ? formById(sp.formId!) : undefined;
      const it: SceneItem = {
        id: newId('item'),
        kind: sp.kind,
        parentId,
        ...(sp.name ? { name: sp.name } : {}),
        ...(sp.formId ? { formId: sp.formId } : {}),
        ...(sp.modelId ? { modelId: sp.modelId } : {}),
        ...((sp.kind === 'model' || sp.kind === 'form') && sp.split !== false ? { autoSplit: true } : {}),
        x: sp.x ?? 0,
        y: sp.y ?? 0,
        z,
        ...place,
        ...(sp.finish ? { finish: sp.finish } : f ? { finish: finishOfForm(f) } : {}),
        ...(sp.material ? { material: sp.material } : {}),
        ...(sp.hidden ? { hidden: true } : {}),
      };
      out.push(it);
      if (sp.ref) byRef[sp.ref] = it.id;
    });
    patchScene(sc.id, (s) => ({ ...s, items: [...s.items, ...out] }));
    if (out.some((x) => x.autoSplit)) setTimeout(splitWaiting, 0);
    const forms = new Set(out.map((x) => x.formId).filter((x): x is string => !!x));
    for (const id of forms) {
      const f = formById(id);
      if (f) void library.ensureRender(f);
    }
    return { ids: byRef, added: out.length };
  },

  updatePart(partId: string, patch: Partial<SceneItem>) {
    const sc = activeScene();
    if (!sc) return;
    if (isEndless(sc, partId)) {
      // The sky can't be hidden (it is the background); the rest only as ENDLESS_FREE says.
      const sky = sc.items.find((x) => x.id === partId)?.endlessPart === 'sky';
      patch = Object.fromEntries(Object.entries(patch).filter(([k]) => ENDLESS_FREE.has(k) && !(sky && k === 'hidden'))) as Partial<SceneItem>;
      if (!Object.keys(patch).length) return;
    }
    patchScene(sc.id, (s) => {
      let items = s.items.map((p) => (p.id === partId ? { ...p, ...patch } : p));
      // A linked item's material changed: the rest of its link follows.
      const it = items.find((p) => p.id === partId);
      if (it?.matLink && ('finish' in patch || 'material' in patch)) items = spreadLink(items, it.matLink, it.material ? { material: it.material } : { finish: it.finish }, { itemId: partId, piece: null });
      return { ...s, items };
    });
  },

  /** The same in any scene, open or not (e.g. a material removed everywhere). */
  updatePartIn(sceneId: string, partId: string, patch: Partial<SceneItem>) {
    patchScene(sceneId, (s) => ({ ...s, items: s.items.map((p) => (p.id === partId ? { ...p, ...patch } : p)) }));
  },

  /** Endless (s76): the scene's dome items replaced by these (none: taken away), last in the tree. */
  setEndlessItems(sceneId: string, items: SceneItem[]) {
    const sc = useScenes.getState().scenes.find((x) => x.id === sceneId);
    if (!sc) return;
    const gone = new Set(sc.items.filter((x) => x.endless).map((x) => x.id));
    if (!gone.size && !items.length) return;
    patchScene(sceneId, (s) => ({ ...s, items: [...s.items.filter((x) => !x.endless), ...items] }));
    const st = useScenes.getState();
    if (st.picked.some((id) => gone.has(id)) || (st.selected && gone.has(st.selected))) useScenes.setState({ picked: st.picked.filter((id) => !gone.has(id)), selected: st.selected && gone.has(st.selected) ? null : st.selected });
  },

  /** A new empty group (e.g. a stem or branch) at the scene's top level. */
  addGroup(name = 'Group'): string {
    const sc = activeScene() ?? scenes.create();
    // For AI and scripts (people group by picking forms, then Group).
    const g: SceneItem = { id: newId('item'), kind: 'group', parentId: null, name, x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0, scale: 1 };
    patchScene(sc.id, (s) => ({ ...s, items: [...s.items, g] }));
    useScenes.setState({ selected: g.id });
    return g.id;
  },

  /** Hang an item under another (or back at the top level with null). Its
   *  place becomes `place` (relative to the new parent) when given. */
  setParent(itemId: string, parentId: string | null, place?: PartPlace) {
    const sc = activeScene();
    if (!sc || itemId === parentId || isEndless(sc, itemId) || isEndless(sc, parentId)) return;
    // Never under itself or one of its own children.
    for (let p = parentId; p; p = sc.items.find((x) => x.id === p)?.parentId ?? null) if (p === itemId) return;
    patchScene(sc.id, (s) => ({ ...s, items: s.items.map((x) => (x.id === itemId ? { ...x, ...(place ?? {}), parentId } : x)) }));
  },

  /** Hang an item under another and keep it exactly where it is in the room. */
  reparentKeep(itemId: string, parentId: string | null) {
    const sc = activeScene();
    const it = sc?.items.find((x) => x.id === itemId);
    if (!sc || !it || it.parentId === parentId) return;
    scenes.setParent(itemId, parentId, placeOfMatrix(parentLocal(sc, parentId).multiply(worldMatrix(sc, it))));
    dropIfEmptied(it.parentId);
  },

  /** Ctrl+C in Scenes: keep the picked items (groups with everything in them) to paste. */
  copyItems(ids: string[]): number {
    const sc = activeScene();
    ids = ids.filter((id) => !isEndless(sc, id));
    const clip = sc ? clipOf(sc, ids) : null;
    if (clip) sceneClip = clip;
    return clip?.tops.length ?? 0;
  },

  /** Ctrl+V in Scenes: the copied items into the open scene, beside the originals
   *  when they're in it (again further along each time), else where they stood. One undo step. */
  pasteItems(): number {
    const sc = activeScene();
    if (!sc || !sceneClip) return 0;
    const same = sceneClip.sceneId === sc.id;
    if (same) sceneClip.pasted += 1;
    return pasteClip(sc, sceneClip, same ? sceneClip.pasted : 0);
  },

  /** Ctrl+D in Scenes: a copy of the picked items beside them (the clipboard stays as it was). */
  duplicateItems(ids: string[]): number {
    const sc = activeScene();
    ids = ids.filter((id) => !isEndless(sc, id));
    const clip = sc ? clipOf(sc, ids) : null;
    return sc && clip ? pasteClip(sc, clip, 1) : 0;
  },

  /** Copy to scene (session 48, Guy: KeyShot's): the items (each with
   *  everything hanging from it) into another scene, standing where they stood
   *  in the room, with new ids; forms and models are the project's, so the
   *  copies show the same ones. `toSceneId` null = a new scene (default name,
   *  not opened). One undo step. From the open scene unless `fromSceneId`. */
  copyItemsTo(ids: string[], toSceneId: string | null, fromSceneId?: string): { scene: SimScene; count: number } | null {
    const st = useScenes.getState();
    const from = st.scenes.find((x) => x.id === (fromSceneId ?? st.activeId));
    // The Endless group comes with the background in every scene: never copied (s76).
    ids = ids.filter((id) => !isEndless(from, id));
    const clip = from ? clipOf(from, ids) : null;
    if (!clip) return null;
    const target: SimScene | undefined = toSceneId ? st.scenes.find((x) => x.id === toSceneId) : { id: newId('scene'), name: `Scene ${st.scenes.length + 1}`, created: Date.now(), items: [] };
    if (!target) return null;
    const { out, tops } = clipItems(target, clip, 0);
    const next: SimScene = { ...target, items: [...target.items, ...out] };
    useScenes.setState((s) => ({ scenes: toSceneId ? s.scenes.map((x) => (x.id === next.id ? next : x)) : [...s.scenes, next] }));
    if (next.id === st.activeId) useScenes.setState({ picked: tops, selected: tops[tops.length - 1] ?? null });
    renderFormsOf(out);
    return { scene: next, count: tops.length };
  },

  /** Merge scenes (session 48, Guy: like Photoshop merging layers): every item
   *  of each scene in `fromIds`, copied with new ids into one new group named
   *  after it, all where they stood (groups at the room's origin), into
   *  `intoId` (default the open scene). The merged-in scenes are then removed
   *  and the result is opened (unless openIt is false). One undo step brings them back. */
  mergeScenes(fromIds: string[], intoId?: string, openIt = true): { groups: string[]; count: number; from: SimScene[]; into: SimScene } | null {
    const st = useScenes.getState();
    const into = st.scenes.find((x) => x.id === (intoId ?? st.activeId));
    if (!into) return null;
    const from = fromIds.map((id) => st.scenes.find((x) => x.id === id)).filter((x): x is SimScene => !!x && x.id !== into.id);
    if (!from.length) return null;
    const added: SceneItem[] = [];
    const groups: string[] = [];
    let count = 0;
    for (let f of from) {
      // Its Endless group stays behind: the scene merged into has its own (s76).
      f = { ...f, items: f.items.filter((x) => !x.endless) };
      if (!f.items.length) continue;
      const g: SceneItem = { id: newId('item'), kind: 'group', parentId: null, name: f.name, x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0, scale: 1 };
      const ids = new Map(f.items.map((p) => [p.id, newId('item')]));
      added.push(g, ...structuredClone(f.items).map((p) => ({ ...p, id: ids.get(p.id)!, parentId: p.parentId ? (ids.get(p.parentId) ?? g.id) : g.id })));
      groups.push(g.id);
      count += f.items.filter((x) => !x.parentId).length;
    }
    const gone = new Set(from.map((f) => f.id));
    const next: SimScene = { ...into, items: [...into.items, ...added] };
    useScenes.setState((s) => {
      // The AI's merge (openIt false) opens nothing, unless the open scene was merged away.
      const activeId = openIt || (s.activeId && gone.has(s.activeId)) ? into.id : s.activeId;
      const pick = activeId === into.id ? { selected: groups[groups.length - 1] ?? null, picked: groups } : {};
      return { scenes: s.scenes.filter((x) => !gone.has(x.id)).map((x) => (x.id === into.id ? next : x)), activeId, ...pick, scenePicks: [] };
    });
    renderFormsOf(added);
    return { groups, count, from, into: next };
  },

  /** One scene into another (the open one by default); see mergeScenes. */
  mergeScene(fromId: string, intoId?: string) {
    return scenes.mergeScenes([fromId], intoId);
  },

  /** Group the picked items (KeyShot's way: pick, then Group). The group sits
   *  at their middle; each keeps exactly where it is. Returns the group's id. */
  groupItems(ids: string[]): string | null {
    const sc = activeScene();
    if (!sc) return null;
    ids = ids.filter((id) => !isEndless(sc, id));
    const set = new Set(ids);
    const byId = new Map(sc.items.map((x) => [x.id, x]));
    const under = (it: SceneItem) => {
      for (let p = it.parentId; p; p = byId.get(p)?.parentId ?? null) if (set.has(p)) return true;
      return false;
    };
    // Only the top of what's picked moves (an item inside a picked group goes with it).
    const tops = sc.items.filter((it) => set.has(it.id) && !under(it));
    if (tops.length < 2) return null;
    const parentId = tops.every((t) => t.parentId === tops[0].parentId) ? tops[0].parentId : null;
    const c = new THREE.Vector3();
    for (const t of tops) c.add(new THREE.Vector3().setFromMatrixPosition(worldMatrix(sc, t)));
    c.divideScalar(tops.length);
    const world: PartPlace = { x: c.x, y: c.y, z: c.z, rx: 0, ry: 0, rz: 0, scale: 1 };
    const names = new Set(sc.items.filter((x) => x.kind === 'group').map((x) => x.name));
    let k = 1;
    while (names.has(`Group ${k}`)) k++;
    const g: SceneItem = { id: newId('item'), kind: 'group', parentId, name: `Group ${k}`, ...(parentId ? toLocal(sc, parentId, world) : world) };
    patchScene(sc.id, (s) => ({ ...s, items: [...s.items, g] }));
    for (const t of tops) scenes.reparentKeep(t.id, g.id);
    useScenes.setState({ selected: g.id, picked: [g.id] });
    return g.id;
  },

  /** Take a group apart: what hung from it stays where it is, one level up. */
  ungroup(groupId: string) {
    // A form of several pieces or a CAD model of several parts is a group too
    // (s72, Guy: "just as in CAD"): its pieces / parts come out loose.
    const was = activeScene()?.items.find((x) => x.id === groupId);
    if (was?.endless) return;
    if (was?.kind === 'form') scenes.splitForm(groupId);
    else if (was?.kind === 'model') scenes.splitModel(groupId);
    const sc = activeScene();
    const g = sc?.items.find((x) => x.id === groupId);
    if (!sc || !g || g.kind !== 'group') return;
    const kids = sc.items.filter((x) => x.parentId === groupId).map((x) => x.id);
    for (const id of kids) scenes.reparentKeep(id, g.parentId);
    patchScene(sc.id, (s) => ({ ...s, items: s.items.filter((x) => x.id !== groupId) }));
    useScenes.setState({ selected: kids[kids.length - 1] ?? null, picked: kids });
  },

  toggleCollapsed(itemId: string) {
    const it = activeScene()?.items.find((x) => x.id === itemId);
    if (!it) return;
    quiet = true;
    scenes.updatePart(itemId, { collapsed: !it.collapsed });
    quiet = false;
  },

  /** Rest the item's lowest point on the floor (KeyShot's Snap to ground). */
  dropToFloor(partId: string) {
    const p = activeScene()?.items.find((x) => x.id === partId);
    const sh = p ? shapeOf(p) : null;
    if (p && sh && !p.parentId) scenes.updatePart(partId, { z: floorOf(sh, p) });
  },

  /** Flat (on its back), Standing (upright on the floor) or Wall (upright,
   *  floor and shadows off, as hung on a wall). Keeps its turn in plan. */
  preset(partId: string, kind: PlacePreset) {
    const p = activeScene()?.items.find((x) => x.id === partId);
    const sh = p ? shapeOf(p) : null;
    if (!p) return;
    const place = { rx: kind === 'flat' ? 0 : 90, ry: 0, rz: p.rz, scale: p.scale };
    scenes.updatePart(partId, { ...place, ...(sh && !p.parentId ? { z: floorOf(sh, place) } : {}) });
    studio.setFloor(kind !== 'wall');
  },

  /** Drop it straight down onto whatever is under it: another item or the floor (top-level items). */
  async dropOnto(partId: string) {
    const p = activeScene()?.items.find((x) => x.id === partId);
    if (!p || p.parentId) return;
    const { sceneOps } = await import('../viewer/Viewport3D');
    const gap = sceneOps.dropGap?.(partId);
    if (gap == null || Math.abs(gap) < 0.01) return;
    scenes.updatePart(partId, { z: p.z - gap });
  },

  /** To the middle of the scene (x, y = 0), keeping its height. */
  centre(partId: string) {
    scenes.updatePart(partId, { x: 0, y: 0 });
  },

  /** Copy position: its place, turn and size. */
  copyPlace(partId: string) {
    const p = activeScene()?.items.find((x) => x.id === partId);
    if (p) useScenes.setState({ placeClip: { x: p.x, y: p.y, z: p.z, rx: p.rx, ry: p.ry, rz: p.rz, scale: p.scale } });
  },

  /** Paste position onto every picked item. */
  pastePlace() {
    const { placeClip, picked } = useScenes.getState();
    if (!placeClip) return;
    for (const id of picked) scenes.updatePart(id, { ...placeClip });
  },

  /** Back to how it came in: true size, lying flat, on the floor where it is. */
  reset(partId: string) {
    const p = activeScene()?.items.find((x) => x.id === partId);
    const sh = p ? shapeOf(p) : null;
    if (!p) return;
    const place = { rx: 0, ry: 0, rz: 0, scale: 1 };
    scenes.updatePart(partId, { ...place, ...(sh && !p.parentId ? { z: floorOf(sh, place) } : {}) });
  },

  /** Take an item (and everything hanging from it) out of the scene. */
  removePart(partId: string) {
    const sc = activeScene();
    if (!sc || isEndless(sc, partId)) return;
    const gone = new Set([partId]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const x of sc.items)
        if (x.parentId && gone.has(x.parentId) && !gone.has(x.id)) {
          gone.add(x.id);
          grew = true;
        }
    }
    const parent = sc.items.find((x) => x.id === partId)?.parentId ?? null;
    patchScene(sc.id, (s) => ({ ...s, items: s.items.filter((p) => !gone.has(p.id)) }));
    const st = useScenes.getState();
    if (st.picked.some((id) => gone.has(id))) useScenes.setState({ picked: st.picked.filter((id) => !gone.has(id)), selected: st.selected && gone.has(st.selected) ? null : st.selected });
    dropIfEmptied(parent);
  },

  /** Pick an item; `add` (Ctrl / Shift-click) adds it to what's picked, or takes it off. */
  select(partId: string | null, add = false) {
    const st = useScenes.getState();
    if (!add || !partId) {
      useScenes.setState({ selected: partId, picked: partId ? [partId] : [], label: null });
      return;
    }
    const picked = st.picked.includes(partId) ? st.picked.filter((x) => x !== partId) : [...st.picked, partId];
    useScenes.setState({ picked, selected: picked.includes(partId) ? partId : (picked[picked.length - 1] ?? null) });
  },

  /** A click in the view on a part (its innermost item, or null for empty
   *  space), CAD-style (session 42, Guy): it picks the whole group at the level
   *  you're working in (the top level, or inside the group you double-clicked
   *  into); empty space steps back out. */
  pickFromView(leafId: string | null, add = false) {
    if (!leafId) {
      if (!add) scenes.select(null);
      return;
    }
    scenes.select(levelTarget(leafId), add);
  },

  /** What a click on this part picks at the level being worked in. */
  atLevel(leafId: string): string {
    return levelTarget(leafId);
  },

  /** The forms and models an item stands for: itself, or everything inside a
   *  group (a material given to a group dresses all of it). */
  leavesOf(id: string): string[] {
    const sc = activeScene();
    const it = sc?.items.find((x) => x.id === id);
    if (!sc || !it) return [];
    if (it.kind !== 'group') return [id];
    return sc.items.filter((x) => x.parentId === id).flatMap((x) => scenes.leavesOf(x.id));
  },

  /** A double-click in the view: into the group at this level (the part under
   *  the pointer, one level down, is picked and the tree opens there); on a
   *  form of several pieces, that piece. */
  enterFromView(leafId: string, piece: number | null) {
    const sc = activeScene();
    const target = levelTarget(leafId);
    const t = sc?.items.find((x) => x.id === target);
    if (!sc || !t) return;
    if (t.kind === 'group') {
      const chain = ancestry(sc, leafId);
      const inner = chain.find((x) => x.parentId === t.id);
      if (t.collapsed) scenes.updatePart(t.id, { collapsed: undefined });
      if (inner) scenes.select(inner.id);
      return;
    }
    if (piece !== null && piece >= 0) scenes.selectPiece(t.id, piece);
  },

  /** Split a CAD model into its assembly: it becomes a group (same place and
   *  name) holding the file's groups and parts, each its own item to move and
   *  dress. Looks it wore go down to the parts. False if not read yet or a
   *  single part. */
  splitModel(itemId: string): boolean {
    const sc = activeScene();
    const it = sc?.items.find((x) => x.id === itemId);
    if (!sc || !it || it.kind !== 'model' || !it.modelId || it.modelPart !== undefined || it.endless) return false;
    const asm = modelAssembly(it.modelId);
    if (!asm) return false;
    if (modelParts(it.modelId).length < 2 || !asm.length) {
      if (it.autoSplit) scenes.updatePartIn(sc.id, it.id, { autoSplit: undefined });
      return false;
    }
    const model = useModels.getState().models.find((m) => m.id === it.modelId);
    const out: SceneItem[] = [];
    const add = (n: AssemblyNode, parentId: string) => {
      const id = newId('item');
      const pc = n.part !== undefined ? it.pieces?.[n.part] : undefined;
      const look = pc?.material ? { material: pc.material } : pc?.finish ? { finish: pc.finish } : { ...(it.material ? { material: it.material } : {}), ...(it.finish ? { finish: it.finish } : {}) };
      out.push({
        id,
        kind: n.part !== undefined ? 'model' : 'group',
        parentId,
        name: n.name,
        ...(n.part !== undefined ? { modelId: it.modelId, modelPart: n.part, ...look, ...(pc?.matLink ? { matLink: pc.matLink } : {}) } : { collapsed: true }),
        ...n.place,
      });
      for (const c of n.children) add(c, id);
    };
    for (const n of asm) add(n, it.id);
    // Coming in (not a later Ungroup): parts wearing the same material from the
    // file are linked, when the project says so (Settings, on by default).
    if (it.autoSplit && useModels.getState().linkOnImport) {
      const same = new Map<string, SceneItem[]>();
      for (const p of out) {
        if (p.kind !== 'model' || p.material || p.finish || p.matLink) continue;
        const k = modelFileLook(it.modelId, p.modelPart);
        if (!k) continue;
        if (!same.has(k)) same.set(k, []);
        same.get(k)!.push(p);
      }
      for (const ps of same.values()) {
        if (ps.length < 2) continue;
        const link = newId('link');
        for (const p of ps) p.matLink = link;
      }
    }
    patchScene(sc.id, (s) => ({
      ...s,
      items: s.items.flatMap((x) => {
        if (x.id !== it.id) return [x];
        const { modelId: _m, pieces: _p, finish: _f, material: _ml, autoSplit: _a, matLink: _l, ...rest } = x;
        return [{ ...rest, kind: 'group' as const, name: x.name || model?.name || 'Assembly' }, ...out];
      }),
    }));
    return true;
  },

  /** Split a form of several pieces (2D or 3D) into its pieces (s72): it
   *  becomes a group (same place and name) holding one form item per piece,
   *  each where it lies (or was moved to inside the form), wearing its own
   *  look or the form's; each label goes to the piece it sits on. False for
   *  a single piece or a piece already. */
  splitForm(itemId: string): boolean {
    const sc = activeScene();
    const it = sc?.items.find((x) => x.id === itemId);
    if (!sc || !it || it.kind !== 'form' || !it.formId || it.formPiece !== undefined) return false;
    const f = formById(it.formId);
    const clear = () => it.autoSplit && scenes.updatePartIn(sc.id, it.id, { autoSplit: undefined });
    if (!f || formPieceCount(f) < 2) {
      if (f) clear();
      return false;
    }
    const c = pointsOf(f).c;
    const names = pieceNames(f);
    const out: SceneItem[] = [];
    // Labels: in the form's own space (about its middle); each goes to the
    // piece it sits on, in that piece's own space (about its middle).
    const labels = it.labels ?? [];
    const best = labels.map(() => ({ d: Infinity, piece: -1, at: [0, 0, 0] as [number, number, number], normal: [0, 0, 1] as [number, number, number], scale: 1 }));
    const d2r = THREE.MathUtils.degToRad;
    for (let i = 0; i < formPieceCount(f); i++) {
      const pts = piecePoints(f, i);
      if (!pts.length || !labels.length) continue;
      const pc = measure(pts).c;
      const pl = it.pieces?.[i]?.place;
      const sc1 = pl?.scale || 1;
      const rot = new THREE.Quaternion().setFromEuler(new THREE.Euler(d2r(pl?.rx ?? 0), d2r(pl?.ry ?? 0), d2r(pl?.rz ?? 0), 'XYZ')).invert();
      const home = new THREE.Vector3(pc.x - c.x + (pl?.x ?? 0), pc.y - c.y + (pl?.y ?? 0), pc.z - c.z + (pl?.z ?? 0));
      labels.forEach((l, k) => {
        const q = new THREE.Vector3(...l.at).sub(home).applyQuaternion(rot).divideScalar(sc1);
        // Distance to the nearest of the piece's points (about its middle).
        let d = Infinity;
        for (let j = 0; j < pts.length; j += 3) d = Math.min(d, (pts[j] - pc.x - q.x) ** 2 + (pts[j + 1] - pc.y - q.y) ** 2 + (pts[j + 2] - pc.z - q.z) ** 2);
        if (d < best[k].d) best[k] = { d, piece: i, at: [q.x, q.y, q.z], normal: new THREE.Vector3(...l.normal).applyQuaternion(rot).normalize().toArray() as [number, number, number], scale: sc1 };
      });
    }
    let formLink: string | undefined;
    for (let i = 0; i < formPieceCount(f); i++) {
      const pts = piecePoints(f, i);
      if (!pts.length) continue;
      const pc = measure(pts).c;
      const own = it.pieces?.[i];
      const pl = own?.place;
      const mine = labels.flatMap((l, k) => (best[k].piece === i ? [{ ...l, at: best[k].at, normal: best[k].normal, size: l.size / best[k].scale }] : []));
      const look = own?.material ? { material: own.material } : own?.finish ? { finish: own.finish } : { ...(it.material ? { material: it.material } : {}), ...(it.finish ? { finish: it.finish } : {}) };
      // One form, one steel (s72, Guy: a word split into letters is still one
      // material): pieces wearing the form's look share one link.
      const link = own?.matLink ?? (own?.material || own?.finish ? undefined : (formLink ??= it.matLink ?? newId('link')));
      out.push({
        id: newId('item'),
        kind: 'form',
        parentId: it.id,
        name: names[i],
        formId: it.formId,
        formPiece: i,
        ...look,
        ...(link ? { matLink: link } : {}),
        x: pc.x - c.x + (pl?.x ?? 0),
        y: pc.y - c.y + (pl?.y ?? 0),
        z: pc.z - c.z + (pl?.z ?? 0),
        rx: pl?.rx ?? 0,
        ry: pl?.ry ?? 0,
        rz: pl?.rz ?? 0,
        scale: pl?.scale || 1,
        ...(mine.length ? { labels: mine } : {}),
      });
    }
    if (out.length < 2) {
      clear();
      return false;
    }
    patchScene(sc.id, (s) => ({
      ...s,
      items: s.items.flatMap((x) => {
        if (x.id !== it.id) return [x];
        const { formId: _f, pieces: _p, finish: _fi, material: _m, autoSplit: _a, matLink: _l, labels: _lb, ...rest } = x;
        return [{ ...rest, kind: 'group' as const, name: x.name || f.name }, ...out];
      }),
    }));
    return true;
  },

  /** Pick one piece of a form: its material and weld line are its own from now. */
  selectPiece(itemId: string, piece: number | null) {
    useScenes.setState({ selected: itemId, picked: [itemId], piece, label: null });
  },

  /** Pick one label of an item (session 42, Guy: a label is a part inside its
   *  item, like a CAD group's part): the Materials panel then dresses it. */
  selectLabel(itemId: string, label: string | null) {
    // Its row shows: open the item in the tree.
    const it = activeScene()?.items.find((x) => x.id === itemId);
    if (label && it && it.kind !== 'group' && it.collapsed !== false) scenes.updatePart(itemId, { collapsed: false });
    useScenes.setState({ selected: itemId, picked: [itemId], piece: null, label });
  },

  /** Change one label of an item. */
  updateLabel(itemId: string, labelId: string, patch: Partial<SceneLabel>) {
    const it = activeScene()?.items.find((x) => x.id === itemId);
    if (!it?.labels) return;
    scenes.updatePart(itemId, { labels: it.labels.map((l) => (l.id === labelId ? { ...l, ...patch } : l)) });
  },

  /** Set what an item, or one of its pieces, wears. */
  setLook(itemId: string, piece: number | null, look: PieceLook) {
    const it = activeScene()?.items.find((x) => x.id === itemId);
    if (!it) return;
    if (piece === null) {
      scenes.updatePart(itemId, { finish: look.finish ?? it.finish, material: look.material });
      return;
    }
    // Its place and link stay; only what it wears changes (and, linked, the rest of its link).
    const was = it.pieces?.[piece];
    const sc = activeScene()!;
    patchScene(sc.id, (s) => {
      let items = s.items.map((x) => (x.id === itemId ? { ...x, pieces: { ...x.pieces, [piece]: { ...bareLook(look), ...(was?.place ? { place: was.place } : {}), ...(was?.matLink ? { matLink: was.matLink } : {}) } } } : x));
      if (was?.matLink) items = spreadLink(items, was.matLink, bareLook(look), { itemId, piece });
      return { ...s, items };
    });
  },

  /** The material link a part is in (none: undefined). */
  linkOf(t: LookTarget): string | undefined {
    const it = activeScene()?.items.find((x) => x.id === t.itemId);
    return t.piece === null ? it?.matLink : it?.pieces?.[t.piece]?.matLink;
  },

  /** How many parts share this link (in the open scene). */
  linkCount(link: string): number {
    let n = 0;
    for (const it of activeScene()?.items ?? []) {
      if (it.matLink === link) n++;
      for (const p of Object.values(it.pieces ?? {})) if (p.matLink === link) n++;
    }
    return n;
  },

  /** Copy material (KeyShot): remember what this part wears. */
  copyLook(t: LookTarget) {
    // A group: what its first part wears.
    if (t.piece === null && activeScene()?.items.find((x) => x.id === t.itemId)?.kind === 'group') {
      const first = scenes.leavesOf(t.itemId)[0];
      if (!first) return;
      t = { itemId: first, piece: null };
    }
    const it = activeScene()?.items.find((x) => x.id === t.itemId);
    if (!it) return;
    useScenes.setState({ matClip: { look: bareLook(lookOf(it, t.piece)), from: t } });
  },

  /** Paste the copied material onto parts: linked (they and the part it came
   *  from share one material from now on) or unique (a copy of their own). */
  pasteLook(targets: LookTarget[], linked: boolean) {
    const clip = useScenes.getState().matClip;
    const sc = activeScene();
    if (!clip || !sc || !targets.length) return;
    const link = linked ? (scenes.linkOf(clip.from) ?? newId('link')) : undefined;
    const set = (items: SceneItem[], t: LookTarget, look: PieceLook, ml: string | undefined): SceneItem[] =>
      items.map((it) => {
        if (it.id !== t.itemId) return it;
        if (t.piece === null) return { ...it, ...(look.material ? { material: look.material } : { finish: look.finish ?? it.finish, material: undefined }), matLink: ml };
        const was = it.pieces?.[t.piece];
        return { ...it, pieces: { ...it.pieces, [t.piece]: { ...bareLook(look), ...(was?.place ? { place: was.place } : {}), ...(ml ? { matLink: ml } : {}) } } };
      });
    patchScene(sc.id, (s) => {
      let items = s.items;
      // The part it was copied from joins the link too.
      if (link && clip.from && items.some((x) => x.id === clip.from.itemId)) items = set(items, clip.from, lookOf(items.find((x) => x.id === clip.from.itemId)!, clip.from.piece), link);
      for (const t of targets) items = set(items, t, clip.look, link);
      return { ...s, items };
    });
  },

  /** Make unique (KeyShot): this part leaves its link and keeps the material as its own copy. */
  unlink(t: LookTarget) {
    const sc = activeScene();
    if (!sc) return;
    patchScene(sc.id, (s) => ({
      ...s,
      items: s.items.map((it) => {
        if (it.id !== t.itemId) return it;
        if (t.piece === null) return { ...it, matLink: undefined };
        const p = it.pieces?.[t.piece];
        if (!p) return it;
        const { matLink: _l, ...rest } = p;
        return { ...it, pieces: { ...it.pieces, [t.piece]: rest } };
      }),
    }));
  },

  /** Pick every whole item in this link (pieces can't be picked together). */
  pickLinked(link: string) {
    const ids = (activeScene()?.items ?? []).filter((it) => it.matLink === link).map((it) => it.id);
    if (ids.length) useScenes.setState({ picked: ids, selected: ids[ids.length - 1], piece: null });
  },

  /** What a part wears, as text to compare (same text = same material and settings). */
  lookKey(t: LookTarget): string {
    const it = activeScene()?.items.find((x) => x.id === t.itemId);
    return it ? lookKeyOf(it, t.piece) : '';
  },

  /** Whole items (forms and models) wearing exactly this part's material, linked or not. */
  sameLookItems(t: LookTarget): string[] {
    const key = scenes.lookKey(t);
    return (activeScene()?.items ?? []).filter((it) => it.kind !== 'group' && lookKeyOf(it, null) === key).map((it) => it.id);
  },

  /** Select all with the same material (whole items). */
  pickSameLook(t: LookTarget) {
    const ids = scenes.sameLookItems(t);
    if (ids.length) useScenes.setState({ picked: ids, selected: ids[ids.length - 1], piece: null });
  },

  /** Link materials: parts already wearing the same material share it from
   *  now on (joining a link one of them is in, else a new one). False when
   *  they don't all wear the same. */
  linkTogether(targets: LookTarget[]): boolean {
    const sc = activeScene();
    if (!sc || targets.length < 2) return false;
    const key = scenes.lookKey(targets[0]);
    if (targets.some((t) => scenes.lookKey(t) !== key)) return false;
    const link = targets.map((t) => scenes.linkOf(t)).find(Boolean) ?? newId('link');
    patchScene(sc.id, (s) => ({
      ...s,
      items: s.items.map((it) => {
        const mine = targets.filter((t) => t.itemId === it.id);
        if (!mine.length) return it;
        let next: SceneItem = it;
        for (const t of mine) {
          if (t.piece === null) next = { ...next, matLink: link };
          else {
            const p = next.pieces?.[t.piece] ?? bareLook(lookOf(next, t.piece));
            next = { ...next, pieces: { ...next.pieces, [t.piece]: { ...p, matLink: link } } };
          }
        }
        return next;
      }),
    }));
    return true;
  },

  /** Move one piece inside its form (null: back where it was inflated). Its look stays. */
  setPiecePlace(itemId: string, piece: number, place: PartPlace | null) {
    const it = activeScene()?.items.find((x) => x.id === itemId);
    if (!it) return;
    const { place: _was, ...look } = it.pieces?.[piece] ?? {};
    const home = !place || (Object.keys(PIECE_HOME) as (keyof PartPlace)[]).every((k) => Math.abs(place[k] - PIECE_HOME[k]) < 1e-6);
    const next: PieceLook = home ? look : { ...look, place };
    const pieces = { ...it.pieces };
    if (Object.keys(next).length) pieces[piece] = next;
    else delete pieces[piece];
    scenes.updatePart(itemId, { pieces: Object.keys(pieces).length ? pieces : undefined });
  },

  setSpace(space: SceneSpace) {
    useScenes.setState({ space });
  },

  setThumbnail(id: string, thumbnail: string) {
    quiet = true;
    patchScene(id, (s) => ({ ...s, thumbnail }));
    quiet = false;
  },

  /** How many times this form is placed in the file's scenes. */
  usesOf(formId: string): number {
    return useScenes.getState().scenes.reduce((k, s) => k + s.items.filter((p) => p.formId === formId).length, 0);
  },

  /** A model left the project: it leaves every scene (what hung from it moves up). */
  dropModel(modelId: string) {
    useScenes.setState((st) => ({
      scenes: st.scenes.map((s) => {
        const gone = new Set(s.items.filter((p) => p.modelId === modelId).map((p) => p.id));
        return { ...s, items: s.items.filter((p) => !gone.has(p.id)).map((p) => (p.parentId && gone.has(p.parentId) ? { ...p, parentId: null } : p)) };
      }),
      selected: null,
      picked: [],
    }));
  },

  /** How many times a model is placed in the file's scenes. */
  modelUses(modelId: string): number {
    return useScenes.getState().scenes.reduce((k, s) => k + s.items.filter((p) => p.modelId === modelId).length, 0);
  },

  /** A form left the file: it leaves every scene. */
  dropForm(formId: string) {
    // Anything hanging from it moves up to the top level.
    useScenes.setState((st) => ({
      scenes: st.scenes.map((s) => {
        const gone = new Set(s.items.filter((p) => p.formId === formId).map((p) => p.id));
        return { ...s, items: s.items.filter((p) => !gone.has(p.id)).map((p) => (p.parentId && gone.has(p.parentId) ? { ...p, parentId: null } : p)) };
      }),
      selected: null,
    }));
  },

  /** A scene from a .simscene (its forms already joined the file): a copy
   *  with fresh ids, named apart from the scenes here, opened. `formIds`:
   *  forms that came in under a new id (they differed from one held here). */
  addImported(src: SimScene, from: string, formIds?: Map<string, string>): SimScene {
    const base = upgradeScene(structuredClone(src));
    const names = new Set(useScenes.getState().scenes.map((s) => s.name));
    let name = base.name || from;
    for (let k = 2; names.has(name); k++) name = `${base.name} (${k})`;
    const ids = new Map(base.items.map((p) => [p.id, newId('item')]));
    const sc: SimScene = {
      ...base,
      id: newId('scene'),
      name,
      created: Date.now(),
      items: base.items.map((p) => ({
        ...p,
        id: ids.get(p.id)!,
        parentId: p.parentId ? (ids.get(p.parentId) ?? null) : null,
        ...(p.formId && formIds?.has(p.formId) ? { formId: formIds.get(p.formId) } : {}),
      })),
    };
    useScenes.setState((st) => ({ scenes: [...st.scenes, sc], selected: null }));
    scenes.open(sc.id);
    upgradeAll();
    return sc;
  },

  /** Opening or starting a project: its scenes (none for a new one). */
  load(list: SimScene[]) {
    quiet = true;
    const up = list.map(upgradeScene);
    useScenes.setState({ scenes: up, activeId: up[0]?.id ?? null, selected: null });
    quiet = false;
    upgradeAll();
  },
};

// ── Copy / paste of scene items (session 39) ─────────────────────────────

interface SceneClip {
  sceneId: string;
  /** The top items (nothing picked above them) and, for each, its place in the room. */
  tops: { item: SceneItem; world: PartPlace }[];
  /** Everything inside the copied groups. */
  inner: SceneItem[];
  /** How far one step "beside" is (mm, along X). */
  step: number;
  pasted: number;
}
let sceneClip: SceneClip | null = null;

function clipOf(sc: SimScene, ids: string[]): SceneClip | null {
  const set = new Set(ids);
  const byId = new Map(sc.items.map((x) => [x.id, x]));
  const under = (it: SceneItem, of: Set<string>) => {
    for (let p = it.parentId; p; p = byId.get(p)?.parentId ?? null) if (of.has(p)) return true;
    return false;
  };
  const tops = sc.items.filter((it) => set.has(it.id) && !under(it, set));
  if (!tops.length) return null;
  const topIds = new Set(tops.map((t) => t.id));
  const inner = sc.items.filter((it) => !topIds.has(it.id) && under(it, topIds));
  // One step = the copied items' width in the room plus a fifth.
  let lo = Infinity, hi = -Infinity;
  for (const it of [...tops, ...inner]) {
    const sh = shapeOf(it);
    if (!sh) continue;
    const m = worldMatrix(sc, it);
    const at = new THREE.Vector3().setFromMatrixPosition(m).x;
    const w = (sh.size.x * new THREE.Vector3().setFromMatrixScale(m).x) / 2;
    lo = Math.min(lo, at - w);
    hi = Math.max(hi, at + w);
  }
  const step = hi > lo ? (hi - lo) * 1.2 : 200;
  return { sceneId: sc.id, tops: tops.map((item) => ({ item: structuredClone(item), world: placeOfMatrix(worldMatrix(sc, item)) })), inner: structuredClone(inner), step, pasted: 0 };
}

function pasteClip(sc: SimScene, clip: SceneClip, steps: number): number {
  const { out, tops } = clipItems(sc, clip, steps);
  patchScene(sc.id, (s) => ({ ...s, items: [...s.items, ...out] }));
  useScenes.setState({ picked: tops, selected: tops[tops.length - 1] ?? null });
  renderFormsOf(out);
  return tops.length;
}

/** A form's look is rendered for the items that show it. */
function renderFormsOf(items: SceneItem[]) {
  for (const id of new Set(items.map((x) => x.formId).filter((x): x is string => !!x))) {
    const f = formById(id);
    if (f) void library.ensureRender(f);
  }
}

/** The clip's items with new ids, ready to go into `sc` (nothing changed yet);
 *  `tops` are the new ids of the top items. */
function clipItems(sc: SimScene, clip: SceneClip, steps: number): { out: SceneItem[]; tops: string[] } {
  const ids = new Map<string, string>();
  for (const it of [...clip.tops.map((t) => t.item), ...clip.inner]) ids.set(it.id, newId('item'));
  const has = new Set(sc.items.map((x) => x.id));
  const out: SceneItem[] = [];
  for (const { item, world } of clip.tops) {
    // Same parent when it's in this scene, else the scene itself; placed in the room, moved along.
    const parentId = item.parentId && has.has(item.parentId) ? item.parentId : null;
    const at = { ...world, x: world.x + clip.step * steps };
    out.push({ ...item, id: ids.get(item.id)!, parentId, ...(parentId ? toLocal(sc, parentId, at) : at) });
  }
  for (const it of clip.inner) out.push({ ...it, id: ids.get(it.id)!, parentId: it.parentId ? (ids.get(it.parentId) ?? null) : null });
  return { out, tops: clip.tops.map((t) => ids.get(t.item.id)!) };
}

/** An item's place in the room: its own place inside each parent's, up to the scene. */
function worldMatrix(sc: SimScene, it: SceneItem): THREE.Matrix4 {
  const d = THREE.MathUtils.degToRad;
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(it.x, it.y, it.z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(d(it.rx), d(it.ry), d(it.rz), 'XYZ')),
    new THREE.Vector3().setScalar(it.scale || 1),
  );
  const parent = it.parentId ? sc.items.find((x) => x.id === it.parentId) : undefined;
  return parent ? worldMatrix(sc, parent).multiply(m) : m;
}

/** A group that just lost its last item goes too (no empty groups lying
 *  about; Guy). Groups made empty on purpose, e.g. by an AI, stay. */
function dropIfEmptied(groupId: string | null) {
  const sc = activeScene();
  const g = groupId ? sc?.items.find((x) => x.id === groupId) : undefined;
  if (!sc || !g || g.kind !== 'group' || sc.items.some((x) => x.parentId === g.id)) return;
  patchScene(sc.id, (s) => ({ ...s, items: s.items.filter((x) => x.id !== g.id) }));
  const st = useScenes.getState();
  if (st.picked.includes(g.id)) useScenes.setState({ picked: st.picked.filter((x) => x !== g.id), selected: st.selected === g.id ? null : st.selected });
  dropIfEmptied(g.parentId);
}

/** The inverse of a parent's place in the room (the room itself for null). */
function parentLocal(sc: SimScene, parentId: string | null): THREE.Matrix4 {
  const p = parentId ? sc.items.find((x) => x.id === parentId) : undefined;
  return p ? worldMatrix(sc, p).invert() : new THREE.Matrix4();
}

function placeOfMatrix(m: THREE.Matrix4): PartPlace {
  const pos = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const sc3 = new THREE.Vector3();
  m.decompose(pos, q, sc3);
  const e = new THREE.Euler().setFromQuaternion(q, 'XYZ');
  const r = THREE.MathUtils.radToDeg;
  return { x: pos.x, y: pos.y, z: pos.z, rx: r(e.x), ry: r(e.y), rz: r(e.z), scale: sc3.x };
}

/** A place in the room, as seen from inside a parent. */
function toLocal(sc: SimScene, parentId: string, world: PartPlace): PartPlace {
  const d = THREE.MathUtils.degToRad;
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(world.x, world.y, world.z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(d(world.rx), d(world.ry), d(world.rz), 'XYZ')),
    new THREE.Vector3().setScalar(world.scale),
  );
  return placeOfMatrix(parentLocal(sc, parentId).multiply(m));
}

/** One item for scenes.addItems (AI / scripts). */
export interface ItemSpec {
  kind: 'form' | 'group' | 'model';
  /** A name to refer to it later in the same list (as parent). */
  ref?: string;
  /** An item id in the scene, or a ref earlier in the list. */
  parent?: string;
  name?: string;
  formId?: string;
  modelId?: string;
  x?: number;
  y?: number;
  z?: number;
  rx?: number;
  ry?: number;
  rz?: number;
  scale?: number;
  finish?: WorkbenchFinish;
  /** A library material instead of a finish. */
  material?: ItemMaterial;
  hidden?: boolean;
  /** Models: false keeps a CAD assembly as one item (default: split into its groups and parts). */
  split?: boolean;
}

/** A place on the floor, to the right of everything already in the room (wherever it hangs). */
function besideOthers(sc: SimScene, me: Shape): PartPlace {
  let x = 0;
  for (const p of sc.items) {
    const other = shapeOf(p);
    if (!other) continue;
    const m = worldMatrix(sc, p);
    const at = new THREE.Vector3().setFromMatrixPosition(m);
    const w = other.size.x * new THREE.Vector3().setFromMatrixScale(m).x;
    x = Math.max(x, at.x + w / 2 + me.size.x * 0.2 + me.size.x / 2);
  }
  const place = { rx: 0, ry: 0, rz: 0, scale: 1 };
  return { x, y: 0, z: floorOf(me, place), ...place };
}

/** Add a placed item; into the picked group if one is picked (standing where it was put). */
/** An item and the groups it hangs in, innermost first. */
function ancestry(sc: SimScene, id: string): SceneItem[] {
  const out: SceneItem[] = [];
  for (let x = sc.items.find((i) => i.id === id); x; x = x.parentId ? sc.items.find((i) => i.id === x!.parentId) : undefined) out.push(x);
  return out;
}

/** What a click on this item picks at the level being worked in: the level is
 *  the group the picked item hangs in (top level when nothing is picked). */
function levelTarget(leafId: string): string {
  const sc = activeScene();
  if (!sc) return leafId;
  const chain = ancestry(sc, leafId);
  const sel = sc.items.find((x) => x.id === useScenes.getState().selected);
  const level = sel?.parentId ?? null;
  return (chain.find((x) => x.parentId === level) ?? chain[chain.length - 1]).id;
}

/** Models added to be split once read (they read in the background). */
function splitWaiting() {
  const sc = activeScene();
  for (const it of sc?.items ?? []) if (it.autoSplit) void (it.kind === 'form' ? scenes.splitForm(it.id) : scenes.splitModel(it.id));
}
useModels.subscribe((s, prev) => {
  if (s.version !== prev.version) splitWaiting();
});

function addPlaced(sc: SimScene, part: SceneItem) {
  const pick = sc.items.find((x) => x.id === useScenes.getState().selected);
  const parentId = pick?.kind === 'group' ? pick.id : null;
  const it: SceneItem = parentId ? { ...part, parentId, ...toLocal(sc, parentId, part) } : part;
  patchScene(sc.id, (s) => ({ ...s, items: [...s.items, it] }));
  useScenes.setState({ selected: it.id });
}

/** A Recent form joins the open project's file. */
export async function adoptForm(f: Snapshot) {
  const st = useApp.getState();
  const next: Snapshot = { ...f, openFile: true, fileLabel: f.fileLabel ?? `${st.project.name} Rev ${st.project.rev}` };
  await snapshotsDb.put(next);
  useLibrary.setState((x) => ({ snapshots: x.snapshots.map((y) => (y.id === f.id ? next : y)) }));
}

// Any change to the scenes (not opening a file, not a new thumbnail) is a change to the project.
let quiet = false;
useScenes.subscribe((s, prev) => {
  if (quiet || s.scenes === prev.scenes) return;
  const p = useApp.getState().project;
  if (!p.dirty) useApp.getState().setProject({ dirty: true });
});


// The material palette works on the picked form: show its material, and
// keep what's picked on the placed form (never on the form itself).
let showingPart = false;
let weldsOutside = true;
useScenes.subscribe((s, prev) => {
  if ((s.selected === prev.selected && s.piece === prev.piece) || !s.selected) return;
  const part = activeScene()?.items.find((p) => p.id === s.selected);
  const lib = part ? lookOf(part, s.piece).material : undefined;
  if (lib && useApp.getState().mode === 'render') {
    // A library material: the weld switch shows its own (session 41).
    showingPart = true;
    useApp.setState({ showWelds: lib.welds ?? true });
    showingPart = false;
    return;
  }
  const f = part ? (lookOf(part, s.piece).finish ?? part.finish) : undefined;
  if (!f || useApp.getState().mode !== 'render') return;
  showingPart = true;
  useApp.setState({ look: f.look, pvdColor: f.pvdColor, finishOpts: f.finishOpts, beetleFace: f.beetleFace, beetleEdge: f.beetleEdge, showWelds: f.welds ?? true });
  showingPart = false;
});
useApp.subscribe((a, prev) => {
  if (showingPart || a.mode !== 'render') return;
  if (a.look === prev.look && a.pvdColor === prev.pvdColor && a.finishOpts === prev.finishOpts && a.beetleFace === prev.beetleFace && a.beetleEdge === prev.beetleEdge && a.showWelds === prev.showWelds) return;
  const { selected: sel, piece } = useScenes.getState();
  const k = sel ? activeScene()?.items.find((x) => x.id === sel)?.kind : undefined;
  if (!sel || (k !== 'form' && k !== 'model')) return;
  // Only the weld switch changed on a piece wearing a library material: that
  // material's weld (session 41, Guy: the switch belongs to the piece).
  const item = activeScene()?.items.find((x) => x.id === sel);
  const lib = item ? lookOf(item, piece).material : undefined;
  if (lib && a.look === prev.look && a.pvdColor === prev.pvdColor && a.finishOpts === prev.finishOpts && a.beetleFace === prev.beetleFace && a.beetleEdge === prev.beetleEdge) {
    if (piece !== null && item?.pieces?.[piece]?.material) scenes.setLook(sel, piece, { ...item.pieces[piece], material: { ...lib, welds: a.showWelds } });
    else scenes.updatePart(sel, { material: { ...lib, welds: a.showWelds } });
    return;
  }
  // A Simflate finish picked: it replaces any library material (on that piece only, if one's picked).
  scenes.setLook(sel, piece, { finish: { look: a.look, pvdColor: a.pvdColor, finishOpts: a.finishOpts, beetleFace: a.beetleFace, beetleEdge: a.beetleEdge, welds: a.showWelds } });
});

// Into the Scenes mode: the studio is on, the open scene's settings come back
// (a first scene is made, with the form open in Forms in it). Out: a picture
// of the scene for its card, and the studio off.
useApp.subscribe((a, prev) => {
  if (a.mode === prev.mode) return;
  if (a.mode === 'render') {
    weldsOutside = a.showWelds;
    const st = useScenes.getState();
    if (!st.scenes.length) {
      scenes.create();
      const v = useLibrary.getState().view;
      const f = v?.kind === 'snapshot' ? formById(v.id) : undefined;
      if (f) void scenes.addForm(f);
    } else {
      scenes.open(st.activeId ?? st.scenes[0].id);
    }
    useRender.getState().set({ open: true });
    for (const sc of useScenes.getState().scenes)
      for (const p of sc.items) {
        const f = p.formId ? formById(p.formId) : undefined;
        if (f) void library.ensureRender(f);
      }
  } else if (prev.mode === 'render') {
    const sc = activeScene();
    const pic = captureThumbnail();
    if (sc && pic) scenes.setThumbnail(sc.id, pic);
    useScenes.setState({ selected: null });
    useRender.getState().set({ open: false });
    // The weld switch in Forms is as it was before Scenes.
    showingPart = true;
    useApp.setState({ showWelds: weldsOutside });
    showingPart = false;
  }
});

// Autosave: scenes come back when the app reopens, like the drawing does.
const AUTOSAVE = 'simflate.scenes.v1';
try {
  const raw = localStorage.getItem(AUTOSAVE);
  if (raw) {
    const saved = JSON.parse(raw);
    if (Array.isArray(saved.scenes)) {
      quiet = true;
      // Always in today's layout at once (the floor height of older placements
      // is worked out again once the forms have loaded).
      useScenes.setState({ scenes: saved.scenes.map(upgradeScene), activeId: saved.activeId ?? saved.scenes[0]?.id ?? null });
      quiet = false;
    }
  }
} catch {
  // Storage unavailable or damaged: start with none.
}
const upgradeAll = () => {
  const st = useScenes.getState();
  const unplaced = (p: SceneItem) => p.kind === 'form' && (typeof p.z !== 'number' || !isFinite(p.z));
  if (!st.scenes.some((s) => s.items.some(unplaced))) return;
  quiet = true;
  useScenes.setState({
    scenes: st.scenes.map((s) => ({
      ...s,
      items: s.items.map((p) => {
        if (!unplaced(p)) return p;
        const f = p.formId ? formById(p.formId) : undefined;
        return { ...p, z: f ? floorZ(f, p) : 0 };
      }),
    })),
  });
  quiet = false;
};
if (useLibrary.getState().loaded) upgradeAll();
else {
  const stop = useLibrary.subscribe((l) => {
    if (!l.loaded) return;
    upgradeAll();
    stop();
  });
}
let saveTimer: ReturnType<typeof setTimeout> | null = null;
useScenes.subscribe((s, prev) => {
  if (s.scenes === prev.scenes && s.activeId === prev.activeId) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(AUTOSAVE, JSON.stringify({ scenes: s.scenes, activeId: s.activeId }));
    } catch {
      /* storage full: the project file is the safe copy */
    }
  }, 400);
});
