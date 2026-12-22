// Endless packs (s76, Guy): the props that belong to a dome (City: lamp posts, café
// tables, planters …) come and go with it. They are not the scene's: when a dome is on,
// its pack is put in the open scene as one locked group, last in the tree ("Endless ·
// City at night"); its items can be hidden and given other materials, nothing else.
// Another dome, or Endless off, takes them away (with any changes made to them).
// Packs live in public/endless/packs/<name>.json, their models in public/endless/props.

import type * as THREE from 'three';
import { useRender } from '../viewer/renderStore';
import { studioById } from '../viewer/studio';
import { ENDLESS_DOMES, endlessDomeFor } from '../viewer/endless';
import { leaveEndless, pickDome } from '../viewer/endlessPick';
import { scenes, useScenes, type SceneItem } from './scenes';
import { models, useModels, type ModelUnits, type ModelUp } from './models';

interface PackModel {
  /** The model's key in the pack's items (their modelId). */
  key: string;
  name: string;
  /** File in public/endless/props. */
  file: string;
  units: ModelUnits;
  up: ModelUp;
}
interface Pack {
  /** Raised when the pack changes: scenes made from an older one get the new one. */
  version?: string;
  models: PackModel[];
  /** As scene items, ids and modelIds as keys; parentId null = straight under the pack's group. */
  items: SceneItem[];
}

/** Which pack each dome brings (City by day and at night share their props: Guy, s76). */
const PACK_OF: Record<string, string> = { city: 'city', 'city-night': 'city' };

const packs = new Map<string, Promise<Pack>>();
const loadPack = (name: string) => {
  let p = packs.get(name);
  if (!p) {
    p = fetch(`/endless/packs/${name}.json`).then((r) => {
      if (!r.ok) throw new Error(`Endless pack ${name}: ${r.status}`);
      return r.json() as Promise<Pack>;
    });
    packs.set(name, p);
    p.catch(() => packs.delete(name));
  }
  return p;
};

/** The project's copy of a pack model (read once; marked so it isn't listed as yours). */
const reading = new Map<string, Promise<string>>();
function packModel(pack: string, pm: PackModel): Promise<string> {
  const tag = `${pack}/${pm.key}`;
  const have = useModels.getState().models.find((m) => m.endless === tag);
  if (have) return Promise.resolve(have.id);
  let p = reading.get(tag);
  if (!p) {
    p = (async () => {
      const blob = await (await fetch(`/endless/props/${pm.file}`)).blob();
      const m = await models.add(pm.file, blob, { units: pm.units, up: pm.up, name: pm.name });
      useModels.setState((s) => ({ models: s.models.map((x) => (x.id === m.id ? { ...x, endless: tag } : x)) }));
      return m.id;
    })();
    reading.set(tag, p);
    p.finally(() => reading.delete(tag));
  }
  return p;
}

let n = 0;
const newId = () => `item-endless-${Date.now().toString(36)}-${(n++).toString(36)}`;

/** The dome whose group should be in the open scene now (null: Endless off). */
export function wanted(): string | null {
  const r = useRender.getState();
  return r.endless ? (endlessDomeFor(studioById(r.studio), r.endlessPicture ?? 0, r.endlessDome)?.id ?? null) : null;
}

/** Before an export (s76): the dome's items are in the scene and the view has drawn them,
 *  their models loaded (counted as meshes, steady for 0.3 s; at most 8 s). */
export async function endlessSettled(parts: THREE.Object3D | null | undefined): Promise<void> {
  await syncEndless();
  const want = wanted();
  if (!want || !parts) return;
  let last = -1;
  let same = 0;
  for (let i = 0; i < 80 && same < 3; i++) {
    await new Promise((r) => setTimeout(r, 100));
    let n = 0;
    for (const c of parts.children) if (c.userData.endless === want) c.traverse((o) => void ((o as THREE.Mesh).isMesh && n++));
    same = n === last ? same + 1 : 0;
    last = n;
  }
}

/** Pack versions, once read (pack name: version). */
const vers = new Map<string, string>();

/** The scene's Endless group is not the one wanted now: another dome, none, or an older pack. */
function stale(sc: { items: SceneItem[] } | undefined): boolean {
  if (!sc) return false;
  const want = wanted();
  const have = sc.items.find((x) => x.endless)?.endless ?? null;
  if (have !== want) return true;
  const pn = want ? PACK_OF[want] : undefined;
  if (!pn) return false;
  const v = vers.get(pn);
  if (v === undefined) return true; // not read yet: sync reads it, then decides
  return (sc.items.find((x) => x.endless && !x.parentId)?.endlessVer ?? '') !== v;
}

/** Put the right dome's items in the open scene (or take them away). Changes made to
 *  them stay while the same dome stays. One at a time; the last call wins. */
let running: Promise<void> = Promise.resolve();
export function syncEndless(): Promise<void> {
  running = running.then(sync, sync);
  return running;
}
async function sync() {
  const st = useScenes.getState();
  const sc = st.scenes.find((x) => x.id === st.activeId);
  if (!sc) return;
  const want = wanted();
  const have = sc.items.find((x) => x.endless)?.endless ?? null;
  if (have === want && !want) return;
  if (!want) {
    scenes.setEndlessItems(sc.id, []);
    return dropUnused();
  }
  const packName = PACK_OF[want];
  const pack = packName ? await loadPack(packName) : null;
  if (packName && pack) vers.set(packName, pack.version ?? '');
  // The same dome, from this pack's version: keep it as it is (with any changes made to it).
  if (have === want && !stale(useScenes.getState().scenes.find((x) => x.id === sc.id))) return;
  const ids = new Map(pack ? await Promise.all(pack.models.map(async (pm) => [pm.key, await packModel(packName!, pm)] as const)) : []);
  // Still wanted (the dome may have changed while the models were read)?
  if (wanted() !== want || useScenes.getState().activeId !== sc.id) return;
  const dome = ENDLESS_DOMES.find((d) => d.id === want)!;
  const at = { x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0, scale: 1 };
  // The group: its sky and ground (drawn by the view, changed on their rows), then the props.
  const root: SceneItem = { id: newId(), kind: 'group', parentId: null, name: `Endless · ${dome.name}`, ...at, endless: want, ...(pack?.version ? { endlessVer: pack.version } : {}) };
  const sky: SceneItem = { id: newId(), kind: 'group', parentId: root.id, name: 'Sky', ...at, endless: want, endlessPart: 'sky' };
  const ground: SceneItem = { id: newId(), kind: 'group', parentId: root.id, name: dome.ground.grass ? 'Ground (grass)' : 'Ground (paving)', ...at, endless: want, endlessPart: 'ground' };
  const items: SceneItem[] = [root, sky, ground];
  if (pack) {
    const props: SceneItem = { id: newId(), kind: 'group', parentId: root.id, name: 'Props', ...at, collapsed: true, endless: want };
    const idOf = new Map(pack.items.map((it) => [it.id, newId()]));
    items.push(
      props,
      ...pack.items.map((it) => ({
        ...it,
        id: idOf.get(it.id)!,
        parentId: it.parentId ? (idOf.get(it.parentId) ?? props.id) : props.id,
        ...(it.modelId ? { modelId: ids.get(it.modelId) ?? it.modelId } : {}),
        endless: want,
      })),
    );
  }
  scenes.setEndlessItems(sc.id, items);
  dropUnused();
}

/** Pack models no scene shows any more leave the project (they'd only make the file bigger);
 *  the dome reads them again when it's back. */
function dropUnused() {
  const used = new Set(useScenes.getState().scenes.flatMap((s) => s.items.map((i) => i.modelId)));
  for (const m of useModels.getState().models) if (m.endless && !used.has(m.id) && !reading.has(m.endless)) models.remove(m.id);
}

/** A project just opened (s77): its open scene has an Endless group but the lighting
 *  (a file saved before the lighting was kept, or one picked environment without
 *  Endless) shows another dome or none: show that group's dome rather than drop it.
 *  No group and no lighting of its own (an older file): Endless off, so the window's
 *  dome isn't added to a project that never had one (Guy). */
export function keepOpenedDome(ownLighting: boolean) {
  const st = useScenes.getState();
  const have = st.scenes.find((x) => x.id === st.activeId)?.items.find((x) => x.endless && !x.parentId)?.endless;
  if (have && wanted() !== have && ENDLESS_DOMES.some((d) => d.id === have)) pickDome(have);
  else if (!have && !ownLighting && useRender.getState().endless) leaveEndless();
}

// Follow the dome, and the scene being opened (each scene gets the dome's items when shown).
useRender.subscribe((r, prev) => {
  if (r.endless !== prev.endless || r.endlessDome !== prev.endlessDome || r.studio !== prev.studio) void syncEndless();
});
// Endless belongs to the scene (s77, Guy: a new scene starts in Studio, not in the last
// scene's dome): opening a scene shows its own dome, or none, so other scenes keep theirs.
useScenes.subscribe((s, prev) => {
  if (s.activeId !== prev.activeId) {
    const have = s.scenes.find((x) => x.id === s.activeId)?.items.find((x) => x.endless && !x.parentId)?.endless;
    if (have && wanted() !== have && ENDLESS_DOMES.some((d) => d.id === have)) pickDome(have);
    else if (!have && s.activeId && useRender.getState().endless) {
      // A scene just made starts on the Studio background; an older one keeps what it had.
      const made = !prev.scenes.some((x) => x.id === s.activeId) && !s.scenes.find((x) => x.id === s.activeId)?.items.length;
      leaveEndless(made ? { backdrop: 'studio' } : {});
    }
  }
  if (s.activeId !== prev.activeId || s.scenes !== prev.scenes) {
    if (stale(s.scenes.find((x) => x.id === s.activeId))) void syncEndless();
  }
});
// Once at start: the scene may have been opened before this ran (a project made from an older pack).
void syncEndless();
