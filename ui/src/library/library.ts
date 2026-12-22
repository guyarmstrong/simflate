// The Snapshots tab: saved snapshots (and, in the browser preview, the
// command-line test runs). Viewing one never disturbs the live inflation.

import type { PlateView } from '../viewer/drawing3d';
import { create } from 'zustand';
import type { Vec2 } from '../model/geometry';
import type { InflateSettings } from '../model/presets';
import type { FrameInfo, RenderMeshData, SimMesh } from '../sim/simStore';
import { snapshotsDb, type Snapshot } from './db';
import { toSolverSettings, upgradeSettings } from '../model/presets';
import { solidSpec } from '../model/solids';
import type { FromWorker, ToWorker } from '../sim/worker';
import type { Piece } from '../model/pieces';

export interface LibraryView {
  kind: 'snapshot' | 'run';
  id: string;
  name: string;
  mesh: SimMesh;
  frames: Float32Array[];
  /** Crease field per frame, when known. */
  creases?: Float32Array[];
  infos: FrameInfo[];
  render: RenderMeshData | null;
  outline: Vec2[][];
  plates: PlateView | null;
  settings: InflateSettings | null;
  /** The drawing's pieces (snapshots), for the weight. */
  pieces?: Piece[];
  /** A 3D form's solids, for the weight (s72). */
  solids?: import('../model/solids').Solid[];
  done: boolean;
}

interface LibraryState {
  snapshots: Snapshot[];
  loaded: boolean;
  view: LibraryView | null;
  current: number;
  playing: boolean;
  viewVersion: number;
  setCurrent: (i: number) => void;
  setPlaying: (b: boolean) => void;
}

export const useLibrary = create<LibraryState>((set) => ({
  snapshots: [],
  loaded: false,
  view: null,
  current: 0,
  playing: false,
  viewVersion: 0,
  setCurrent: (i) => set((s) => ({ current: Math.max(0, Math.min((s.view?.frames.length ?? 1) - 1, i)) })),
  setPlaying: (playing) => set({ playing }),
}));

/** How many snapshots the Recent list keeps (Guy: a number, not an age). */
export const RECENT_LIMIT = 30;

let newId = 0;
const freshId = (now = Date.now()) => `snap-${now.toString(36)}-${(newId++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** The same form in every way that shows: name, settings, finish and shape. */
export function sameForm(a: Snapshot, b: Snapshot): boolean {
  if (a.name !== b.name || a.created !== b.created || a.positions.length !== b.positions.length) return false;
  for (let i = 0; i < a.positions.length; i++) if (a.positions[i] !== b.positions[i]) return false;
  const finish = (s: Snapshot) => JSON.stringify([s.settings, s.look, s.pvdColor, s.finishOpts, s.beetleFace, s.beetleEdge]);
  return finish(a) === finish(b);
}

/** Snapshots of the open project, oldest first (what goes into its file). */
export function fileSnapshots(): Snapshot[] {
  return useLibrary
    .getState()
    .snapshots.filter((s) => s.openFile)
    .sort((a, b) => a.created - b.created);
}

/** Snapshots from other projects (and unsaved work), newest first. */
export function recentSnapshots(): Snapshot[] {
  return useLibrary
    .getState()
    .snapshots.filter((s) => !s.openFile && s.recentAt)
    .sort((a, b) => (b.recentAt ?? 0) - (a.recentAt ?? 0));
}

async function putAll(snaps: Snapshot[]) {
  for (const s of snaps) await snapshotsDb.put(s);
}

/** Keep the newest RECENT_LIMIT in Recent. Older ones leave it; they're
 *  deleted unless they belong to the open project (then they stay in its file). */
async function trimRecent() {
  const recent = useLibrary
    .getState()
    .snapshots.filter((s) => s.recentAt)
    .sort((a, b) => (b.recentAt ?? 0) - (a.recentAt ?? 0));
  const old = recent.slice(RECENT_LIMIT);
  if (!old.length) return;
  const gone = new Set<string>();
  const kept: Snapshot[] = [];
  for (const s of old) {
    if (s.openFile) {
      const next = { ...s, recentAt: undefined };
      await snapshotsDb.put(next);
      kept.push(next);
    } else {
      await snapshotsDb.remove(s.id);
      gone.add(s.id);
    }
  }
  const byId = new Map(kept.map((k) => [k.id, k]));
  useLibrary.setState((st) => ({ snapshots: st.snapshots.filter((x) => !gone.has(x.id)).map((x) => byId.get(x.id) ?? x) }));
}

/** The forms kept on this computer, read once at start (s77): opening a project, or
 *  saving a form, in the first moments waits for it, or the late read replaced them. */
let ready: Promise<void> = Promise.resolve();

/** The open project's snapshots leave "This file": ones also in Recent stay there, the rest are dropped. */
async function releaseFile() {
  await ready;
  // Only the forms seen here change: forms added while the database works
  // stay (s77: the old list written back wiped a scene's forms just opened).
  const kept = new Map<string, Snapshot>();
  const gone = new Set<string>();
  for (const s of useLibrary.getState().snapshots) {
    if (!s.openFile) continue;
    if (s.recentAt) {
      const r = { ...s, openFile: false };
      await snapshotsDb.put(r);
      kept.set(s.id, r);
    } else {
      await snapshotsDb.remove(s.id);
      gone.add(s.id);
    }
  }
  useLibrary.setState((st) => ({ snapshots: st.snapshots.filter((x) => !gone.has(x.id)).map((x) => kept.get(x.id) ?? x) }));
}

const EXAMPLES_KEY = 'simflate.examplesAdded';

/** A fresh install starts with example forms in Recent (Guy's picks,
 *  bundled in public/examples). They sit below everything taken here and
 *  leave as Recent fills up. Only ever once, so deleting them sticks. */
async function addExamples(have: number): Promise<Snapshot[]> {
  try {
    if (localStorage.getItem(EXAMPLES_KEY)) return [];
    localStorage.setItem(EXAMPLES_KEY, '1');
  } catch {
    return [];
  }
  if (have) return [];
  try {
    const file = await (await fetch('/examples/forms.json')).json();
    const raw: unknown[] = file.examples ?? [];
    const snaps = raw
      .map(snapshotFromFile)
      .filter((s): s is Snapshot => !!s)
      .map((s, i, all) => ({ ...s, recentAt: all.length - i }));
    await putAll(snaps);
    return snaps;
  } catch {
    return [];
  }
}

export const library = {
  load() {
    ready = (async () => {
      try {
        const all = await snapshotsDb.all();
        all.push(...(await addExamples(all.length)));
        // Snapshots from before Recent / This file: treat as recent, in taking order.
        const upgraded = all.map((s) => (s.recentAt || s.openFile ? s : { ...s, recentAt: s.created }));
        // Any already here (brought in meanwhile) stay as they are.
        useLibrary.setState((st) => {
          const have = new Set(st.snapshots.map((x) => x.id));
          return { snapshots: [...upgraded.filter((x) => !have.has(x.id)), ...st.snapshots], loaded: true };
        });
        await putAll(upgraded.filter((s, i) => s !== all[i]));
        await trimRecent();
      } catch {
        useLibrary.setState({ loaded: true });
      }
    })();
    return ready;
  },

  /** A new snapshot: it belongs to the open project and joins Recent. */
  async save(snap: Omit<Snapshot, 'id' | 'created' | 'recentAt' | 'openFile'>): Promise<Snapshot> {
    await ready;
    const now = Date.now();
    const full: Snapshot = { ...snap, id: freshId(now), created: now, recentAt: now, openFile: true };
    await snapshotsDb.put(full);
    useLibrary.setState((s) => ({ snapshots: [full, ...s.snapshots] }));
    await trimRecent();
    return full;
  },

  async rename(id: string, name: string) {
    const snap = useLibrary.getState().snapshots.find((s) => s.id === id);
    if (!snap) return;
    const next = { ...snap, name };
    await snapshotsDb.put(next);
    useLibrary.setState((s) => ({
      snapshots: s.snapshots.map((x) => (x.id === id ? next : x)),
      view: s.view?.id === id ? { ...s.view, name } : s.view,
    }));
  },

  async remove(id: string) {
    await snapshotsDb.remove(id);
    useLibrary.setState((s) => ({ snapshots: s.snapshots.filter((x) => x.id !== id), view: s.view?.id === id ? null : s.view }));
  },

  /** A project was opened: its file's snapshots become "This file". */
  async openFile(snaps: Snapshot[]) {
    await releaseFile();
    const have = new Map(useLibrary.getState().snapshots.map((s) => [s.id, s]));
    const mine = snaps.map((s) => ({ ...s, openFile: true, recentAt: have.get(s.id)?.recentAt, render: have.get(s.id)?.render ?? null }));
    await putAll(mine);
    const ids = new Set(mine.map((s) => s.id));
    useLibrary.setState((st) => ({ snapshots: [...st.snapshots.filter((x) => !ids.has(x.id)), ...mine], view: null }));
  },

  /** Forms brought in from a .simform / .simscene join the open file. Only an
   *  exact match (same id, name and form) counts as one already held; one
   *  that differs in anything, its name included, comes in as a new form with
   *  a new id (session 46, Guy: a renamed file means a new form).
   *  `already`: those that were in this file already. `ids`: old id → new id. */
  async addToFile(snaps: Snapshot[]): Promise<{ forms: Snapshot[]; already: Snapshot[]; ids: Map<string, string> }> {
    await ready;
    const have = new Map(useLibrary.getState().snapshots.map((s) => [s.id, s]));
    const out: Snapshot[] = [];
    const already: Snapshot[] = [];
    const put: Snapshot[] = [];
    const ids = new Map<string, string>();
    for (const s of snaps) {
      const old = have.get(s.id);
      // Brought in before under a new id (it was renamed): that copy is the match.
      const twin = [...have.values()].find((x) => x.openFile && x.id !== s.id && sameForm(x, s));
      if (twin) {
        already.push(twin);
        out.push(twin);
        continue;
      }
      if (old && sameForm(old, s)) {
        if (old.openFile) already.push(old);
        const next = old.openFile ? old : { ...old, openFile: true };
        if (next !== old) put.push(next);
        have.set(next.id, next);
        out.push(next);
        continue;
      }
      const next: Snapshot = { ...s, id: old ? freshId() : s.id, openFile: true, recentAt: undefined, render: null };
      if (next.id !== s.id) ids.set(s.id, next.id);
      have.set(next.id, next);
      put.push(next);
      out.push(next);
    }
    await putAll(put);
    const putIds = new Set(put.map((s) => s.id));
    useLibrary.setState((st) => ({ snapshots: [...put, ...st.snapshots.filter((x) => !putIds.has(x.id))] }));
    return { forms: out, already, ids };
  },

  /** A new, empty project: nothing in "This file". */
  async newFile() {
    await releaseFile();
    useLibrary.setState({ view: null });
  },

  /** The project was saved under a (new) name: label its snapshots. */
  async relabel(fileLabel: string) {
    const mine = useLibrary
      .getState()
      .snapshots.filter((s) => s.openFile && s.fileLabel !== fileLabel)
      .map((s) => ({ ...s, fileLabel }));
    await putAll(mine);
    const byId = new Map(mine.map((m) => [m.id, m]));
    useLibrary.setState((st) => ({ snapshots: st.snapshots.map((x) => byId.get(x.id) ?? x) }));
  },

  open(snap: Snapshot) {
    stopPolling();
    useLibrary.setState((s) => ({
      view: {
        kind: 'snapshot',
        id: snap.id,
        name: snap.name,
        mesh: snap.mesh,
        frames: [snap.positions],
        creases: snap.crease ? [snap.crease] : undefined,
        infos: snap.info ? [snap.info] : [],
        render: snap.render ? { ...snap.render, frame: 0 } : null,
        outline: snap.outline,
        plates: snap.plates,
        settings: snap.settings,
        pieces: snap.pieces,
        ...(snap.solids ? { solids: snap.solids.solids } : {}),
        done: true,
      },
      current: 0,
      playing: false,
      viewVersion: s.viewVersion + 1,
    }));
    // Snapshots from a project file carry no smooth mesh (it's big): rebuild it.
    if (!snap.render) void rebuildRender(snap);
  },

  /** Make sure a form has its smooth mesh (scenes draw it; files don't carry it). */
  ensureRender(snap: Snapshot): Promise<void> {
    const now = useLibrary.getState().snapshots.find((x) => x.id === snap.id) ?? snap;
    if (now.render || pendingRender.has(snap.id)) return Promise.resolve();
    pendingRender.add(snap.id);
    return rebuildRender(now).finally(() => pendingRender.delete(snap.id));
  },

  /** Play back a run saved by the command-line solver (runs/<name>/). */
  async openRun(name: string) {
    stopPolling();
    const mesh = await (await fetch(`/runs/${encodeURIComponent(name)}/mesh.json`, { cache: 'no-store' })).json();
    const p = mesh.settings?.plates;
    useLibrary.setState((s) => ({
      view: {
        kind: 'run',
        id: name,
        name,
        mesh: {
          vertexCount: mesh.vertexCount,
          indices: new Uint32Array(mesh.indices),
          uv: new Float32Array(mesh.uv),
          weld: new Uint8Array(mesh.weld),
          topTriangles: mesh.topTriangles,
        },
        frames: [],
        infos: [],
        render: null,
        outline: mesh.outline ?? [],
        plates: p ? { bottom: p.offsetMm - p.thicknessMm / 2, top: p.offsetMm + p.thicknessMm / 2 } : null,
        settings: null,
        done: false,
      },
      current: 0,
      playing: false,
      viewVersion: s.viewVersion + 1,
    }));
    const poll = async () => {
      const v = useLibrary.getState().view;
      if (!v || v.kind !== 'run' || v.id !== name) return;
      const manifest = await (await fetch(`/runs/${encodeURIComponent(name)}/manifest.json`, { cache: 'no-store' })).json();
      const have = v.frames.length;
      const want = manifest.frames as number;
      const fresh: Float32Array[] = [];
      for (let i = have; i < want; i += 16) {
        const batch = await Promise.all(
          Array.from({ length: Math.min(16, want - i) }, (_, k) =>
            fetch(`/runs/${encodeURIComponent(name)}/frames/${String(i + k).padStart(5, '0')}.bin`, { cache: 'no-store' }).then((r) => r.arrayBuffer()),
          ),
        );
        fresh.push(...batch.map((b) => new Float32Array(b)));
      }
      const st = useLibrary.getState();
      if (!st.view || st.view.id !== name) return;
      const frames = [...st.view.frames, ...fresh];
      const atEnd = st.current >= st.view.frames.length - 1;
      const done = manifest.done && want === frames.length;
      useLibrary.setState({
        view: { ...st.view, frames, infos: manifest.info.slice(0, frames.length), done },
        current: atEnd ? frames.length - 1 : st.current,
      });
      if (!done) pollTimer = setTimeout(poll, 400);
    };
    await poll();
  },
};

let pollTimer: ReturnType<typeof setTimeout> | null = null;
function stopPolling() {
  if (pollTimer) clearTimeout(pollTimer);
  pollTimer = null;
}

/** Shrink the 3D canvas to a small JPEG for the snapshot card. */
export function captureThumbnail(): string {
  const c = document.querySelector('.viewport3d canvas') as HTMLCanvasElement | null;
  if (!c) return '';
  const w = 360;
  const h = Math.round((w * c.height) / Math.max(c.width, 1));
  const t = document.createElement('canvas');
  t.width = w;
  t.height = h;
  t.getContext('2d')!.drawImage(c, 0, 0, w, h);
  return t.toDataURL('image/jpeg', 0.82);
}

// --- Rebuilding a snapshot's smooth mesh (project files don't carry it).
// A second solver worker re-meshes the snapshot's outline with its settings
// (meshing is deterministic, so the points match) and runs the finisher on
// the saved shape. One at a time.
let finisher: Worker | null = null;
let queue: Promise<void> = Promise.resolve();
const pendingRender = new Set<string>();

function rebuildRender(snap: Snapshot): Promise<void> {
  queue = queue.then(() => rebuildOne(snap)).catch(() => {});
  return queue;
}

/** The smooth mesh straight from the form's own mesh (session 39): no run is built,
 *  so no re-meshing (that took 2–22 s a form after a reload). Null if it can't. */
function finishSaved(w: Worker, snap: Snapshot, s: ReturnType<typeof upgradeSettings>): Promise<RenderMeshData | null> {
  const { indices, uv, weld, topTriangles } = snap.mesh;
  if (!indices?.length || !uv?.length || !weld?.length || snap.positions.length !== weld.length * 3) return Promise.resolve(null);
  return new Promise((resolve) => {
    const onMsg = (ev: MessageEvent<FromWorker>) => {
      const m = ev.data;
      if (m.type !== 'finished' && m.type !== 'finishFailed') return;
      w.removeEventListener('message', onMsg);
      if (m.type === 'finishFailed') return resolve(null);
      const { frame, levels, ripples, fillet, ridges, thick, positions, indices, uv, origin, topTriangles } = m;
      resolve({ frame, levels, ripples, fillet, ridges, thick, positions, indices, uv, origin, topTriangles });
    };
    w.addEventListener('message', onMsg);
    const msg: ToWorker = {
      type: 'finishSaved',
      pieces: snap.pieces,
      settings: toSolverSettings(s),
      indices,
      uv,
      weld,
      topTriangles,
      frame: 0,
      positions: snap.positions.slice(),
      levels: s.quality === 'final' ? 2 : 1,
      iterations: 4,
      creaseDeg: 50,
      ripples: s.edgeRipples,
      fillet: s.weldFilletMm,
      ridges: s.ridgeSharpness,
      thick: s.showThickness,
      corners: s.cornerRadiusMm ?? -1,
    };
    w.postMessage(msg);
  });
}

async function rebuildOne(snap: Snapshot) {
  // A 3D form (2.0) is rebuilt from its solids: the run's own mesh then knows
  // its seams, rigid panels and drawn panels (the saved-mesh shortcut doesn't,
  // and its smooth mesh would come out with soft seams and wavy rigid panels).
  const solid = snap.solids?.solids?.length ? solidSpec(snap.solids.solids, snap.solids.vacuum, snap.solids.bodies ?? []) : null;
  if (!snap.pieces?.length && !solid) return;
  finisher ??= new Worker(new URL('../sim/worker.ts', import.meta.url), { type: 'module' });
  const w = finisher;
  const s = upgradeSettings(snap.settings);
  const t0 = performance.now();
  const quick = solid ? null : await finishSaved(w, snap, s);
  console.info(`smooth mesh ${snap.id}: ${quick ? 'from its saved mesh' : 'saved mesh failed, rebuilding'} ${Math.round(performance.now() - t0)} ms`);
  const render = quick ?? await new Promise<RenderMeshData | null>((resolve) => {
    const done = (r: RenderMeshData | null) => {
      w.removeEventListener('message', onMsg);
      resolve(r);
    };
    const finish = () => {
      const msg: ToWorker = {
        type: 'finish',
        frame: 0,
        positions: snap.positions.slice(),
        levels: s.quality === 'final' ? 2 : 1,
        iterations: 4,
        creaseDeg: 50,
        ripples: s.edgeRipples,
        fillet: s.weldFilletMm,
        ridges: s.ridgeSharpness,
        thick: s.showThickness,
        corners: s.cornerRadiusMm ?? -1,
      };
      w.postMessage(msg);
    };
    const onMsg = (ev: MessageEvent<FromWorker>) => {
      const m = ev.data;
      if (m.type === 'mesh') {
        // The mesher has changed since it was taken: finish the snapshot's own mesh instead.
        if (m.vertexCount !== snap.mesh.vertexCount) {
          const { indices, uv, weld, topTriangles } = snap.mesh;
          const adopt: ToWorker = { type: 'adopt', indices, uv, weld, topTriangles };
          w.postMessage(adopt);
        } else finish();
      } else if (m.type === 'adopted') {
        if (m.ok) finish();
        else done(null);
      } else if (m.type === 'finished') {
        const { frame, levels, ripples, fillet, ridges, thick, positions, indices, uv, origin, topTriangles } = m;
        done({ frame, levels, ripples, fillet, ridges, thick, positions, indices, uv, origin, topTriangles });
      } else if (m.type === 'error' || m.type === 'finishFailed') {
        done(null);
      }
    };
    w.addEventListener('message', onMsg);
    const start: ToWorker = { type: 'start', pieces: snap.pieces ?? [], settings: toSolverSettings(s), meshOnly: true, solid };
    w.postMessage(start);
  });
  if (!render) return;
  const st = useLibrary.getState();
  if (st.view?.kind === 'snapshot' && st.view.id === snap.id) useLibrary.setState({ view: { ...st.view, render } });
  // Keep it on this computer so reopening is instant (the file stays small).
  const rec = st.snapshots.find((x) => x.id === snap.id);
  if (rec) {
    const next = { ...rec, render };
    await snapshotsDb.put(next);
    useLibrary.setState((x) => ({ snapshots: x.snapshots.map((y) => (y.id === snap.id ? next : y)) }));
  }
}

// --- Snapshots inside project files: typed arrays as base64, no smooth mesh.
function b64(a: ArrayBufferView): string {
  const bytes = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function unb64(s: string): ArrayBuffer {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

/** A snapshot as stored in a project file. */
export function snapshotToFile(s: Snapshot): unknown {
  return {
    id: s.id,
    name: s.name,
    created: s.created,
    thumbnail: s.thumbnail,
    settings: s.settings,
    pieces: s.pieces,
    outline: s.outline,
    plates: s.plates,
    info: s.info,
    shapes: s.shapes,
    fileLabel: s.fileLabel,
    cameFrom: s.cameFrom,
    look: s.look,
    pvdColor: s.pvdColor,
    finishOpts: s.finishOpts,
    beetleFace: s.beetleFace,
    beetleEdge: s.beetleEdge,
    solids: s.solids,
    mesh: {
      vertexCount: s.mesh.vertexCount,
      topTriangles: s.mesh.topTriangles,
      indices: b64(s.mesh.indices),
      uv: b64(s.mesh.uv),
      weld: b64(s.mesh.weld),
      ...(s.mesh.seams ? { seams: b64(s.mesh.seams) } : {}),
      ...(s.mesh.uvSpan ? { uvSpan: s.mesh.uvSpan } : {}),
    },
    positions: b64(s.positions),
    crease: s.crease ? b64(s.crease) : undefined,
  };
}

/** Read one back; null if it's damaged. */
export function snapshotFromFile(raw: any): Snapshot | null {
  try {
    return {
      id: String(raw.id),
      name: String(raw.name),
      created: Number(raw.created),
      thumbnail: raw.thumbnail ?? '',
      settings: raw.settings,
      pieces: raw.pieces ?? [],
      outline: raw.outline ?? [],
      plates: raw.plates ?? null,
      info: raw.info ?? null,
      shapes: raw.shapes,
      fileLabel: raw.fileLabel,
      cameFrom: raw.cameFrom,
      look: raw.look,
      pvdColor: raw.pvdColor,
      finishOpts: raw.finishOpts,
      beetleFace: raw.beetleFace,
      beetleEdge: raw.beetleEdge,
      solids: raw.solids && Array.isArray(raw.solids.solids) ? raw.solids : undefined,
      mesh: {
        vertexCount: raw.mesh.vertexCount,
        topTriangles: raw.mesh.topTriangles,
        indices: new Uint32Array(unb64(raw.mesh.indices)),
        uv: new Float32Array(unb64(raw.mesh.uv)),
        weld: new Uint8Array(unb64(raw.mesh.weld)),
        ...(raw.mesh.seams ? { seams: new Uint32Array(unb64(raw.mesh.seams)) } : {}),
        ...(raw.mesh.uvSpan ? { uvSpan: raw.mesh.uvSpan } : {}),
      },
      positions: new Float32Array(unb64(raw.positions)),
      crease: raw.crease ? new Float32Array(unb64(raw.crease)) : undefined,
      render: null,
    };
  } catch {
    return null;
  }
}
