// Your own HDRIs for rendering (Render → Import HDRI). The files are kept in
// this browser's / app's storage so they're still there next time.

import { dropHdri, setImportedStudios, type HdriKind } from './studio';
import { useRender, type ImportedHdri } from './renderStore';

const DB = 'blownsim-render';
const STORE = 'hdri';

interface Saved {
  name: string;
  kind: HdriKind;
  data: Blob;
  added: number;
}

function open(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((res, rej) => {
    const req = run(db.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
}

export function kindOf(name: string): HdriKind | null {
  const ext = name.toLowerCase().split('.').pop();
  if (ext === 'hdr') return 'hdr';
  if (ext === 'exr') return 'exr';
  if (ext === 'jpg' || ext === 'jpeg' || ext === 'png') return 'image';
  return null;
}

/** In memory: id → file, kind and address. */
const loaded = new Map<string, { name: string; kind: HdriKind; url: string; added: number; data: Blob }>();

function publish() {
  const list = [...loaded.entries()].sort((a, b) => a[1].added - b[1].added).map(([id, h]) => ({ id, name: h.name, kind: h.kind, url: h.url, added: h.added }));
  setImportedStudios(list);
  useRender.setState({ hdris: list.map(({ id, name, url }): ImportedHdri => ({ id, name, url })) });
}

function add(id: string, saved: Saved) {
  loaded.set(id, { name: saved.name, kind: saved.kind, url: URL.createObjectURL(saved.data), added: saved.added, data: saved.data });
}

/** Add these files to the studio list; switches to the first. Returns how many were used. */
export async function importHdris(files: File[]): Promise<number> {
  const ok = files.filter((f) => kindOf(f.name));
  if (!ok.length) throw new Error('use .hdr or .exr files (or .jpg/.png panoramas)');
  const ids: string[] = [];
  for (const [i, f] of ok.entries()) {
    const id = `${Date.now().toString(36)}${i}${Math.random().toString(36).slice(2, 6)}`;
    const saved: Saved = { name: f.name, kind: kindOf(f.name)!, data: f, added: Date.now() + i };
    add(id, saved);
    ids.push(id);
    try {
      await tx('readwrite', (s) => s.put(saved, id));
    } catch {
      /* storage blocked: still works until the app closes */
    }
  }
  publish();
  useRender.getState().set({ studio: `hdri:${ids[0]}` });
  return ok.length;
}

export async function removeHdri(id: string) {
  const h = loaded.get(id);
  if (h) {
    dropHdri(h.url);
    URL.revokeObjectURL(h.url);
    loaded.delete(id);
  }
  publish();
  if (useRender.getState().studio === `hdri:${id}`) useRender.getState().set({ studio: 'studio' });
  try {
    await tx('readwrite', (s) => s.delete(id));
  } catch {
    /* ignore */
  }
}

/** An imported HDRI packed into a project or scene file (session 36): so an
 *  environment that uses it looks the same on another computer. */
export interface PackedHdri {
  id: string;
  name: string;
  kind: HdriKind;
  /** The file, base64. */
  data: string;
}

/** The imported HDRIs among these studio ids (`hdri:<id>`), packed. */
export async function packHdris(studioIds: string[]): Promise<PackedHdri[]> {
  const ids = [...new Set(studioIds.filter((s) => s.startsWith('hdri:')).map((s) => s.slice(5)))];
  const out: PackedHdri[] = [];
  for (const id of ids) {
    const h = loaded.get(id);
    if (!h) continue;
    const url = await new Promise<string>((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result));
      r.onerror = () => rej(r.error);
      r.readAsDataURL(h.data);
    });
    out.push({ id, name: h.name, kind: h.kind, data: url.slice(url.indexOf(',') + 1) });
  }
  return out;
}

/** HDRIs from a file join this computer's list (ones already here are kept as they are). */
export async function unpackHdris(list: PackedHdri[] | undefined) {
  if (!Array.isArray(list) || !list.length) return;
  let any = false;
  for (const p of list) {
    if (!p?.id || loaded.has(p.id) || typeof p.data !== 'string') continue;
    const bin = atob(p.data);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const saved: Saved = { name: p.name, kind: p.kind, data: new Blob([bytes]), added: Date.now() };
    add(p.id, saved);
    any = true;
    try {
      await tx('readwrite', (s) => s.put(saved, p.id));
    } catch {
      /* storage blocked: still works until the app closes */
    }
  }
  if (any) publish();
}

/** Bring back the HDRIs from last time (called once at start). */
export async function restoreHdris() {
  try {
    const keys = (await tx('readonly', (s) => s.getAllKeys())) as string[];
    for (const id of keys) {
      const saved = await tx<Saved | undefined>('readonly', (s) => s.get(id) as IDBRequest<Saved | undefined>);
      if (saved) add(id, { ...saved, added: saved.added ?? 0 });
    }
    publish();
    // Earlier single-HDRI version kept it as "custom".
    if (useRender.getState().studio === 'custom' && loaded.has('custom')) useRender.getState().set({ studio: 'hdri:custom' });
  } catch {
    /* nothing saved, or storage blocked */
  }
}
