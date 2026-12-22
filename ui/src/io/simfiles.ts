// .simform and .simscene files (session 35/36, Guy): one form, or one scene
// plus copies of the forms it uses. Bringing one in copies it into the open
// project with a note of the file it came from; nothing links back (no
// updates between files, as KeyShot).

import { useApp } from '../state/store';
import { library, sameForm, snapshotFromFile, snapshotToFile, useLibrary } from '../library/library';
import type { Snapshot } from '../library/db';
import { scenes, type SimScene } from '../state/scenes';
import { studio, useStudio, type SavedCamera, type SimEnvironment } from '../state/studio';
import { pickTextFiles, saveFiles } from './files';
import { packHdris, unpackHdris, type PackedHdri } from '../viewer/customHdri';
import { models, type PackedModel } from '../state/models';
import { fixZipName } from './names';
import { aiMaterialIds, aiMaterials, type AiMaterial } from '../state/aiMaterials';

export const FORM_EXT = '.simform';
export const SCENE_EXT = '.simscene';

const safeName = (s: string, or: string) => s.replace(/[\\/:*?"<>|]+/g, '-').trim() || or;
const sourceNow = () => {
  const p = useApp.getState().project;
  return { file: `${p.name} Rev ${p.rev}`, path: p.path };
};
const baseName = (file: string) => file.replace(/\.[^.]+$/, '');

/** A .simscene's text: the scene, copies of its forms and CAD models, the
 *  file's environments and cameras (and the imported HDRIs they use). */
export async function sceneFileText(sc: SimScene): Promise<{ text: string; forms: number; models: number }> {
  const ids = new Set(sc.items.map((p) => p.formId).filter((x): x is string => !!x));
  const forms = useLibrary.getState().snapshots.filter((f) => ids.has(f.id) && f.openFile);
  const { environments, cameras } = useStudio.getState();
  const hdris = await packHdris(environments.map((e) => e.stage.studio));
  const cad = await models.pack(sc.items.map((p) => p.modelId).filter((x): x is string => !!x));
  const aiMats = aiMaterials.pack(aiMaterialIds(sc.items));
  const text = JSON.stringify({ app: 'Simflate', kind: 'scene', format: 1, saved: new Date().toISOString(), source: sourceNow(), scene: sc, forms: forms.map(snapshotToFile), environments, cameras, hdris, models: cad, ...(aiMats.length ? { aiMaterials: aiMats } : {}) }, null, 1);
  return { text, forms: forms.length, models: cad.length };
}

/** A .simform's text: the form as stored in a project, plus where it came from. */
export function formFileText(f: Snapshot): string {
  return JSON.stringify({ app: 'Simflate', kind: 'form', format: 1, saved: new Date().toISOString(), source: sourceNow(), form: snapshotToFile(f) }, null, 1);
}

/** Bring a .simform / .simscene's contents into the open project (forms;
 *  for a scene also its models, environments, cameras, HDRIs and the scene,
 *  opened). Throws a plain-English message. */
export async function bringIn(name: string, text: string): Promise<{ kind: 'form' | 'scene'; forms: Snapshot[]; already: Snapshot[]; scene?: SimScene }> {
  const sim = readSim(name, text);
  const { forms, already, ids } = await library.addToFile(sim.forms);
  let scene: SimScene | undefined;
  if (sim.kind === 'scene' && sim.scene) {
    const from = sim.forms[0]?.cameFrom ?? baseName(name);
    await unpackHdris(sim.hdris);
    await models.merge(sim.models, from);
    aiMaterials.merge(sim.aiMaterials);
    studio.merge(sim.environments, sim.cameras);
    scene = scenes.addImported(sim.scene, from, ids);
  }
  if (already.length) useApp.getState().showToast(alreadyText(already));
  useApp.getState().setProject({ dirty: true });
  return { kind: sim.kind, forms, already, scene };
}

/** "“Leaf 07 final” is already in this file." (or how many are). */
function alreadyText(already: Snapshot[]): string {
  return already.length === 1 ? `“${already[0].name}” is already in this file.` : `${already.length} of these forms are already in this file: ${already.map((f) => `“${f.name}”`).join(', ')}.`;
}

/** Save one scene as its own file: the scene and a copy of every form it uses. */
export async function exportScene(sc: SimScene) {
  const st = useApp.getState();
  const { text, forms } = await sceneFileText(sc);
  try {
    const where = await saveFiles([{ name: `${safeName(sc.name, 'Scene')}${SCENE_EXT}`, data: text, type: 'application/json' }]);
    if (where) st.showToast(`Saved “${sc.name}” with ${forms} form${forms === 1 ? '' : 's'} as ${SCENE_EXT} to ${where}`);
  } catch (e) {
    st.showToast(`Could not save the scene: ${String((e as Error)?.message ?? e)}`);
  }
}

interface SimFile {
  kind: 'form' | 'scene';
  forms: Snapshot[];
  scene?: SimScene;
  environments: SimEnvironment[];
  cameras: SavedCamera[];
  hdris: PackedHdri[];
  models: PackedModel[];
  aiMaterials: AiMaterial[];
}

/** Read a .simform / .simscene's text. Throws a plain-English message. */
function readSim(name: string, text: string): SimFile {
  let raw: any;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error(`${name} isn't a Simflate file.`);
  }
  if (raw?.app !== 'Simflate' || (raw.kind !== 'form' && raw.kind !== 'scene')) throw new Error(`${name} isn't a ${FORM_EXT} or ${SCENE_EXT} file.`);
  if (raw.format > 1) throw new Error(`${name} was saved by a newer Simflate. Update to open it.`);
  // Where it came from: the project it was saved out of, else the file's own name.
  const from = raw.source?.file || fixZipName(baseName(name));
  const list = raw.kind === 'form' ? [raw.form] : (raw.forms ?? []);
  const forms = list.map(snapshotFromFile).filter((x: Snapshot | null): x is Snapshot => !!x).map((f: Snapshot) => ({ ...f, cameFrom: f.cameFrom ?? from }));
  // A form file's name is the form's name (session 46, Guy: people rename the
  // files to sort them, e.g. draft → final). The name Simflate gave the file
  // when saving it doesn't count as a rename.
  if (raw.kind === 'form' && forms.length) {
    const file = fixZipName(baseName(name.split(/[\\/]/).pop() ?? name)).trim();
    if (file && file !== safeName(forms[0].name, 'Form')) forms[0] = { ...forms[0], name: file };
  }
  if (raw.kind === 'form' && !forms.length) throw new Error(`The form in ${name} is damaged.`);
  return {
    kind: raw.kind,
    forms,
    scene: raw.kind === 'scene' ? raw.scene : undefined,
    environments: Array.isArray(raw.environments) ? raw.environments : [],
    cameras: Array.isArray(raw.cameras) ? raw.cameras : [],
    hdris: Array.isArray(raw.hdris) ? raw.hdris : [],
    models: Array.isArray(raw.models) ? raw.models : [],
    aiMaterials: Array.isArray(raw.aiMaterials) ? raw.aiMaterials : [],
  };
}

/** Browse this computer for .simform files; their forms join the open file.
 *  Resolves to the forms brought in (already-there ones included). */
export async function importFormFiles(): Promise<Snapshot[]> {
  const picked = await pickTextFiles(`${FORM_EXT},${SCENE_EXT}`);
  const forms: Snapshot[] = [];
  for (const f of picked) {
    try {
      forms.push(...readSim(f.name, f.text).forms);
    } catch (e) {
      useApp.getState().showToast(String((e as Error).message));
    }
  }
  if (!forms.length) return [];
  const { forms: added, already } = await library.addToFile(forms);
  if (already.length) useApp.getState().showToast(alreadyText(already));
  useApp.getState().setProject({ dirty: true });
  return added;
}

/** Browse this computer for .simscene files: each scene and its forms join the open file. */
export async function importSceneFiles(): Promise<number> {
  const picked = await pickTextFiles(SCENE_EXT);
  let n = 0;
  for (const f of picked) {
    try {
      if (readSim(f.name, f.text).kind !== 'scene') throw new Error(`${f.name} holds a form, not a scene. Use + Form → Browse.`);
      await bringIn(f.name, f.text);
      n++;
    } catch (e) {
      useApp.getState().showToast(String((e as Error).message));
    }
  }
  if (n) {
    useApp.getState().setProject({ dirty: true });
    useApp.getState().showToast(n === 1 ? 'Scene brought in with its forms.' : `${n} scenes brought in with their forms.`);
  }
  return n;
}

/** What a .simflate holds, for File → Import's pick list (session 48). */
export interface ProjectParts {
  file: string;
  forms: Snapshot[];
  scenes: SimScene[];
  /** The drawing, only when it isn't already one of its forms (an unsaved drawing). */
  shapes: unknown[];
  models: PackedModel[];
  environments: SimEnvironment[];
  cameras: SavedCamera[];
  hdris: PackedHdri[];
  aiMaterials: AiMaterial[];
}

/** Read a .simflate for importing, without opening it. Throws a plain-English message. */
export function readProjectParts(name: string, text: string): ProjectParts {
  let f: any;
  try {
    f = JSON.parse(text);
  } catch {
    throw new Error(`${name} isn't a Simflate project.`);
  }
  if ((f?.app !== 'Simflate' && f?.app !== 'BlownSim') || !Array.isArray(f.shapes)) throw new Error(`${name} isn't a Simflate project.`);
  const file = baseName(name.split(/[\\/]/).pop() ?? name);
  const forms: Snapshot[] = (f.snapshots ?? []).map(snapshotFromFile).filter((x: Snapshot | null): x is Snapshot => !!x).map((s: Snapshot) => ({ ...s, cameFrom: s.cameFrom ?? file }));
  // A drawing that is already a form comes with that form: only an unsaved one is offered.
  const key = (shapes: unknown) => JSON.stringify(shapes ?? []);
  const asForm = forms.some((s) => key(s.shapes) === key(f.shapes));
  return {
    file,
    forms,
    scenes: Array.isArray(f.scenes) ? f.scenes : [],
    shapes: asForm ? [] : f.shapes,
    models: Array.isArray(f.models) ? f.models : [],
    environments: Array.isArray(f.studio?.environments) ? f.studio.environments : [],
    cameras: Array.isArray(f.studio?.cameras) ? f.studio.cameras : [],
    hdris: Array.isArray(f.hdris) ? f.hdris : [],
    aiMaterials: Array.isArray(f.aiMaterials) ? f.aiMaterials : [],
  };
}

/** How an incoming form compares with this file's: an exact copy (left out), the same name (renamed "(2)"), or new. */
export function formStatus(s: Snapshot): 'already' | 'renamed' | 'new' {
  const mine = useLibrary.getState().snapshots.filter((x) => x.openFile);
  if (mine.some((x) => sameForm(x, s))) return 'already';
  return mine.some((x) => x.name === s.name) ? 'renamed' : 'new';
}

function freeName(name: string): string {
  const names = new Set(useLibrary.getState().snapshots.filter((x) => x.openFile).map((x) => x.name));
  let k = 2;
  while (names.has(`${name} (${k})`)) k++;
  return `${name} (${k})`;
}

/** The incoming drawing's lines are all in the open drawing already (same
 *  kind, layer, size and place; ids, names and groups aside): not offered again. */
export function drawingAlreadyHere(shapes: unknown[]): boolean {
  if (!shapes.length) return false;
  const geo = (sh: unknown) => {
    const { id: _i, name: _n, group: _g, hidden: _h, locked: _l, ...rest } = (sh ?? {}) as Record<string, unknown>;
    return JSON.stringify(rest, Object.keys(rest).sort());
  };
  const mine = new Set(useApp.getState().shapes.map(geo));
  return shapes.every((sh) => mine.has(geo(sh)));
}

/** Bring the ticked parts of a .simflate into the open file. A ticked scene
 *  brings the forms and CAD models it uses. Returns a one-line summary. */
export async function importProjectParts(p: ProjectParts, pick: { forms: Set<string>; scenes: Set<string>; drawing: boolean }): Promise<string> {
  const chosenScenes = p.scenes.filter((sc) => pick.scenes.has(sc.id));
  const needed = new Set([...pick.forms, ...chosenScenes.flatMap((sc) => sc.items.map((it) => it.formId).filter((x): x is string => !!x))]);
  const incoming = p.forms
    .filter((s) => needed.has(s.id))
    .map((s) => (formStatus(s) === 'renamed' ? { ...s, name: freeName(s.name) } : s));
  const { forms, already, ids } = await library.addToFile(incoming);
  if (chosenScenes.length) {
    await unpackHdris(p.hdris);
    await models.merge(p.models, p.file);
    aiMaterials.merge(p.aiMaterials);
    studio.merge(p.environments, p.cameras);
    for (const sc of chosenScenes) scenes.addImported(sc, p.file, ids);
  }
  let drawn = 0;
  if (pick.drawing && p.shapes.length && !drawingAlreadyHere(p.shapes)) {
    const st = useApp.getState();
    const added = (p.shapes as { id: string }[]).map((s) => ({ ...s, id: `${s.id}-${Math.random().toString(36).slice(2, 7)}` }));
    st.commit([...st.shapes, ...(added as typeof st.shapes)]);
    st.select(added.map((s) => s.id));
    drawn = added.length;
  }
  useApp.getState().setProject({ dirty: true });
  const parts = [
    forms.length - already.length ? `${forms.length - already.length} form${forms.length - already.length === 1 ? '' : 's'}` : '',
    chosenScenes.length ? `${chosenScenes.length} scene${chosenScenes.length === 1 ? '' : 's'}` : '',
    drawn ? `${drawn} drawing line${drawn === 1 ? '' : 's'}` : '',
  ].filter(Boolean);
  const left = already.length ? ` ${alreadyText(already)}` : '';
  return parts.length ? `Imported ${parts.join(', ')} from ${p.file}.${left}` : `Nothing new imported from ${p.file}.${left}`;
}
