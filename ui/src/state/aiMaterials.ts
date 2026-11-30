// Materials an AI makes for this project (session 41, Guy: HANDOFF "AI
// material tools"): the library's "AI made" category. Made through the AI
// connection (material_create / material_edit), from settings (colour,
// metal, roughness, coat, sheen, glass) with an optional blotch layer (a
// second colour mixed in by noise, like the library's patinas), and / or
// from pictures on this computer (colour, bump, roughness, metal maps; e.g.
// CC0 textures the AI downloaded from ambientCG or Poly Haven). They are
// drawn exactly like library materials (viewer/matLibrary.ts), so they take
// Scale / Rotate, welds and the Web 3D preview, and are saved in the project
// and in .simscene files with the scenes that use them.

import { create } from 'zustand';
import { setExtraMaterials, type LibMaterial, type MatCat, type MatMapping, type TexKind } from '../viewer/matLibrary';
import { useApp } from './store';

export type AiWeld = 'metal' | 'patina' | 'paint' | 'other';

export interface AiMaterial {
  id: string;
  name: string;
  /** What it is and how it was made, in a line or two (for a later AI). */
  note?: string;
  /** Its colour; with a colour picture, a tint over it (white = as the picture). */
  color: string;
  metalness: number;
  roughness: number;
  clearcoat?: number;
  sheen?: number;
  /** Glass-like: how much shows through (0–1). */
  transmission?: number;
  ior?: number;
  /** Millimetres one repeat of the pictures / blotches covers. */
  size?: number;
  /** Strength of the bump (normal) picture. */
  bump?: number;
  /** A regular pattern (tiles, planks): keeps its repeat (no anti-repeat blend). */
  regular?: boolean;
  /** Has a direction (wood grain, banded stone): the anti-repeat blend never turns it. */
  grain?: boolean;
  /** How it's laid on by default (missing = box). */
  mapping?: MatMapping;
  /** The blotch layer: a second colour, roughness and metal mixed in by noise. */
  noise?: { color: string; rough: number; amount: number; metal?: number };
  /** Pictures as data URLs. */
  maps?: Partial<Record<TexKind, string>>;
  /** On a form, its weld: metal / patina show the TIG weld; paint / other the bead's shape. */
  weldAs?: AiWeld;
  /** Bumped on every change, so pictures are fetched afresh. */
  rev: number;
  made: number;
}

interface AiMaterialsState {
  list: AiMaterial[];
  version: number;
}

export const useAiMaterials = create<AiMaterialsState>(() => ({ list: [], version: 0 }));

/** As a library material (cat 'ai'). */
export function libOf(m: AiMaterial): LibMaterial {
  const kinds = (Object.keys(m.maps ?? {}) as TexKind[]).filter((k) => m.maps?.[k]);
  return {
    id: m.id,
    name: m.name,
    cat: 'ai',
    color: m.color,
    metalness: m.metalness,
    roughness: m.roughness,
    ...(m.clearcoat ? { clearcoat: m.clearcoat } : {}),
    ...(m.sheen ? { sheen: m.sheen } : {}),
    ...(m.transmission ? { transmission: m.transmission, ior: m.ior ?? 1.5 } : {}),
    size: m.size ?? 300,
    bump: m.bump ?? 1,
    ...(m.regular ? { regular: true } : {}),
    ...(m.grain ? { grain: true } : {}),
    ...(m.mapping ? { mapping: m.mapping } : {}),
    ...(m.noise ? { noise: m.noise } : {}),
    ...(kinds.length ? { tex: texId(m), texKinds: kinds, metalMap: kinds.includes('metal') } : {}),
    ...(m.weldAs === 'metal' || m.weldAs === 'patina' || m.weldAs === 'paint' ? { weldAs: m.weldAs as MatCat } : {}),
    ...(m.note ? { note: m.note } : {}),
    stamp: `ai${m.rev}`,
  };
}

/** The AI materials a set of scene items wear (whole items and single pieces). */
export function aiMaterialIds(items: { material?: { id: string }; pieces?: Record<string, { material?: { id: string } }>; labels?: { material?: { id: string } }[] }[]): string[] {
  const have = new Set(useAiMaterials.getState().list.map((m) => m.id));
  const out = new Set<string>();
  for (const it of items) {
    if (it.material && have.has(it.material.id)) out.add(it.material.id);
    for (const p of Object.values(it.pieces ?? {})) if (p.material && have.has(p.material.id)) out.add(p.material.id);
    for (const l of it.labels ?? []) if (l.material && have.has(l.material.id)) out.add(l.material.id);
  }
  return [...out];
}
const texId = (m: AiMaterial) => `ai:${m.id}:${m.rev}`;

function publish(list: AiMaterial[]) {
  setExtraMaterials(
    list.map((m) => {
      const maps: Record<string, string> = {};
      for (const [k, url] of Object.entries(m.maps ?? {})) if (url) maps[`${texId(m)}/${k}`] = url;
      return { lib: libOf(m), maps };
    }),
  );
}

const dirty = () => {
  const p = useApp.getState().project;
  if (!p.dirty) useApp.getState().setProject({ dirty: true });
};
const set = (list: AiMaterial[], markDirty = true) => {
  publish(list);
  useAiMaterials.setState((s) => ({ list, version: s.version + 1 }));
  if (markDirty) dirty();
};

const newId = () => `ai-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

export const aiMaterials = {
  get: (id: string) => useAiMaterials.getState().list.find((m) => m.id === id),
  add(m: Omit<AiMaterial, 'id' | 'rev' | 'made'>): AiMaterial {
    const made: AiMaterial = { ...m, id: newId(), rev: 1, made: Date.now() };
    set([...useAiMaterials.getState().list, made]);
    return made;
  },
  update(id: string, patch: Partial<Omit<AiMaterial, 'id' | 'made'>>): AiMaterial {
    let out: AiMaterial | undefined;
    set(
      useAiMaterials.getState().list.map((m) => {
        if (m.id !== id) return m;
        out = { ...m, ...patch, id, made: m.made, rev: m.rev + 1 };
        return out;
      }),
    );
    if (!out) throw new Error(`No AI material “${id}”.`);
    return out;
  },
  remove(id: string) {
    set(useAiMaterials.getState().list.filter((m) => m.id !== id));
  },
  /** For a project or .simscene file (only those ids, when given). */
  pack(ids?: Iterable<string>): AiMaterial[] {
    const want = ids ? new Set(ids) : null;
    return useAiMaterials.getState().list.filter((m) => !want || want.has(m.id));
  },
  /** A project opened (replaces) or a new one (empty). */
  load(list: AiMaterial[] | undefined) {
    set(Array.isArray(list) ? list.filter((m) => m && typeof m.id === 'string') : [], false);
  },
  /** A .simscene brought in: its AI materials join the project's (same id kept once). */
  merge(list: AiMaterial[] | undefined) {
    if (!Array.isArray(list) || !list.length) return;
    const have = new Set(useAiMaterials.getState().list.map((m) => m.id));
    const add = list.filter((m) => m && typeof m.id === 'string' && !have.has(m.id));
    if (add.length) set([...useAiMaterials.getState().list, ...add]);
  },
};

// Kept with the open project between sessions (pictures can be big: IndexedDB, not localStorage).
const DB = 'simflate-ai-materials';
function store(): Promise<IDBObjectStore> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('list');
    r.onsuccess = () => res(r.result.transaction('list', 'readwrite').objectStore('list'));
    r.onerror = () => rej(r.error);
  });
}
void (async () => {
  try {
    const s = await store();
    const req = s.get('all');
    req.onsuccess = () => {
      const list = req.result as AiMaterial[] | undefined;
      // Only if nothing was opened meanwhile.
      if (Array.isArray(list) && list.length && !useAiMaterials.getState().version) set(list, false);
    };
  } catch {
    /* nothing kept */
  }
})();
useAiMaterials.subscribe((s, prev) => {
  if (s.list === prev.list) return;
  void store()
    .then((st) => st.put(s.list, 'all'))
    .catch(() => undefined);
});
