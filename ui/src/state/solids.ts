// The 3D drawing (Simflate 2.0): the solids, what is picked, its own undo,
// and the 2D / 3D switch. Saved in the project file beside the 2D drawing
// (two drawing slots: the switch flips between them, each keeps its own).

import { create } from 'zustand';
import { newId } from '../model/shapes';
import { ballSmooth, cleanStiff, edgeKey, edgesOf, sideEdges, solidGeom, turnedSolid, type Turn, type PanelType, type Solid, type SolidKind, type SolidLine, type V3 } from '../model/solids';
import { newPattern } from '../model/unfold';
import { bodyBox, bodyFromSolid, bodyOfPlane, movedBody, scaledBody, turnedBody, solidFromBody, type Body, type BodyLine, type ItemRole, type PlaneFrame } from '../model/bodies';

export type Dim = '2d' | '3d';
export type PickFilter = 'all' | 'panels' | 'edges' | 'lines';
export type SolidTool = 'select' | 'rigidLine' | 'box' | 'prism' | 'pyramid' | 'polyhedron' | 'cylinder' | 'cone' | 'ball' | 'plane';

/** A ball's own make-up (s66): smooth edges where its sheets are rolled, and
 *  the tennis ball's two U pieces already set as a flat pattern. */
export function ballExtras(s: Solid): Partial<Solid> {
  if (s.kind !== 'ball') return {};
  const soft = ballSmooth(s) ? sideEdges(s) : undefined;
  if (s.method !== 'tennis') return { soft, patterns: undefined };
  const p = newPattern(s, newId());
  // Left, Top, Right bent over the top; Front, Bottom, Back under the bottom.
  return { soft, patterns: [{ ...p, name: 'Tennis ball', pieces: [{ base: 0, bends: ['4-7', '5-6'] }, { base: 1, bends: ['0-1', '2-3'] }] }] };
}
export type LineType = 'rigid' | 'construction';

/** A picked thing: `${solidId}:p:${face}`, `${solidId}:e:${a}-${b}`, `${solidId}:l:${index}`. */
export type PickKey = string;
export type PickPart = { solid: string; kind: 'p' | 'e' | 'l'; ref: string };
/** Stiffness entries left out (s71): undefined when none remain. */
function dropStiff(st: Record<string, number> | undefined, keys: string[]): Record<string, number> | undefined {
  if (!st) return st;
  const out = { ...st };
  for (const k of keys) delete out[k];
  return Object.keys(out).length ? out : undefined;
}
export const pickKey = (solid: string, kind: 'p' | 'e' | 'l', ref: string | number): PickKey => `${solid}:${kind}:${ref}`;
export const parsePick = (k: PickKey): PickPart => {
  const [solid, kind, ref] = k.split(':');
  return { solid, kind: kind as 'p' | 'e' | 'l', ref };
};

/** What the project file keeps of the 3D drawing. */
export interface SolidsFile {
  dim: Dim;
  solids: Solid[];
  /** Items that aren't steel: Rigid (clamps) and Construction (s65). */
  bodies?: Body[];
  vacuum: boolean;
}

/** One undo step: the steel and the other items. */
type Snap = { solids: Solid[]; bodies: Body[] };

interface State {
  dim: Dim;
  solids: Solid[];
  /** Items that aren't steel: Rigid (clamps) and Construction. */
  bodies: Body[];
  picked: PickKey[];
  filter: PickFilter;
  tool: SolidTool;
  /** What the line tool draws. */
  lineType: LineType;
  /** Copied stiffness (s71): a value, null = Rigid, undefined = nothing copied. */
  stiffClip?: number | null;
  vacuum: boolean;
  past: Snap[];
  future: Snap[];
  /** Bumped to ask the 3D board to fit everything. */
  fitRequest: number;
  /** Volume the solids of the last run enclosed as drawn, mm³ (Volume gain), or null. */
  runVolumeMm3: number | null;
}

export const useSolids = create<State>(() => ({
  dim: '2d',
  solids: [],
  bodies: [],
  picked: [],
  filter: 'all',
  tool: 'select',
  lineType: 'rigid',
  vacuum: false,
  past: [],
  future: [],
  fitRequest: 0,
  runVolumeMm3: null,
}));

const DEFAULTS: Record<SolidKind, Partial<Solid>> = {
  box: { l: 300, w: 200, h: 200 },
  prism: { l: 200, w: 200, h: 200, sides: 6 },
  pyramid: { l: 200, w: 200, h: 200, sides: 4, top: 0 },
  polyhedron: { l: 250, w: 250, h: 250, faces: 12 },
  extrude: { h: 100 },
  poly: {},
  ball: { l: 600, w: 600, h: 600, method: 'map', sides: 8, rows: 8, top: Math.SQRT2 - 1, chamfer: 1 - Math.SQRT1_2 },
};
const KIND_NAMES: Record<SolidKind, string> = { box: 'Box', prism: 'Prism', pyramid: 'Pyramid', polyhedron: 'Polyhedron', extrude: 'Pushed out', poly: 'Import', ball: 'Ball' };

/** Stiffness only on what is still rigid (s71): a panel or edge no longer
 *  Rigid drops its value, so tagging it Rigid again starts at ∞. */
function tidyStiff(s: Solid): Solid {
  if (!s.stiff) return s;
  const keep = Object.entries(s.stiff).filter(([k]) => (k.startsWith('p:') ? s.rigid.includes(Number(k.slice(2))) : s.framed.includes(k.slice(2))));
  if (keep.length === Object.keys(s.stiff).length) return s;
  return { ...s, stiff: keep.length ? Object.fromEntries(keep) : undefined };
}

function commit(next: Solid[], picked?: PickKey[], bodies?: Body[]) {
  next = next.map(tidyStiff);
  useSolids.setState((s) => ({ solids: next, ...(bodies ? { bodies } : {}), past: [...s.past.slice(-99), { solids: s.solids, bodies: s.bodies }], future: [], ...(picked ? { picked } : {}) }));
}

/** Every item of a group (or just this one), as ids. */
export function groupOf(id: string): string[] {
  const st = useSolids.getState();
  const g = st.solids.find((s) => s.id === id)?.group ?? st.bodies.find((b) => b.id === id)?.group;
  if (!g) return [id];
  return [...st.solids.filter((s) => s.group === g).map((s) => s.id), ...st.bodies.filter((b) => b.group === g).map((b) => b.id)];
}

/** Where the next solid goes: to the right of the others. */
function freeSpot(solids: Solid[], l: number): [number, number] {
  if (!solids.length) return [0, 0];
  const right = Math.max(...solids.map((s) => s.x + s.l / 2));
  return [Math.round(right + 80 + l / 2), 0];
}

/** The ids with everything grouped with them (things stay together, s65). */
export function withGroups(ids: string[]): Set<string> {
  const st = useSolids.getState();
  const want = new Set(ids);
  const groups = new Set([...st.solids, ...st.bodies].filter((q) => want.has(q.id) && q.group).map((q) => q.group!));
  for (const q of [...st.solids, ...st.bodies]) if (q.group && groups.has(q.group)) want.add(q.id);
  return want;
}

export const solids = {
  setDim(dim: Dim) {
    useSolids.setState({ dim });
  },
  add(kind: SolidKind, extra: Partial<Solid> = {}) {
    const st = useSolids.getState();
    const base = { ...DEFAULTS[kind], ...extra };
    const n = st.solids.filter((s) => s.kind === kind).length + 1;
    const [x, y] = freeSpot(st.solids, base.l ?? 200);
    const s: Solid = {
      id: newId(),
      name: `${KIND_NAMES[kind]} ${n}`,
      kind,
      x,
      y,
      l: 200,
      w: 200,
      h: 200,
      sides: 6,
      top: 0,
      faces: 12,
      rigid: [],
      open: [],
      framed: [],
      lines: [],
      ...base,
    };
    if (s.kind === 'ball' && !extra.soft) Object.assign(s, ballExtras(s));
    commit([...st.solids, s], [s.id]);
    useSolids.setState((q) => ({ tool: 'select', fitRequest: q.fitRequest + 1 }));
    return s;
  },
  /** alone: its group stays put (a grip scaling it moves its middle, not the group). */
  update(id: string, patch: Partial<Solid>, alone = false) {
    const st = useSolids.getState();
    const me = st.solids.find((s) => s.id === id);
    // A grouped solid moved: the rest of its group goes with it (Guy, s65: things stay together).
    const d: V3 = me ? [(patch.x ?? me.x) - me.x, (patch.y ?? me.y) - me.y, (patch.z ?? me.z ?? 0) - (me.z ?? 0)] : [0, 0, 0];
    const groupMoves = !alone && !!me?.group && (d[0] || d[1] || d[2]);
    commit(
      st.solids.map((s) => {
        if (groupMoves && s.id !== id && s.group === me!.group) return { ...s, x: s.x + d[0], y: s.y + d[1], ...(d[2] ? { z: (s.z ?? 0) + d[2] || undefined } : {}) };
        if (s.id !== id) return s;
        const next = { ...s, ...patch };
        // A new number of sides or faces renumbers panels and edges: types reset.
        const shapeChanged =
          (patch.sides !== undefined && patch.sides !== s.sides) ||
          (patch.faces !== undefined && patch.faces !== s.faces) ||
          ((patch.top ?? s.top) > 0.001) !== (s.top > 0.001) ||
          (patch.method !== undefined && patch.method !== (s.method ?? 'drum')) ||
          (patch.rows !== undefined && patch.rows !== s.rows);
        if (shapeChanged && s.kind === 'ball') return { ...next, rigid: [], open: [], framed: [], lines: [], stiff: undefined, ...ballExtras(next) };
        // A cylinder or cone (every side edge smooth) stays one with its new sides.
        const wasRound = !!s.soft?.length && sideEdges(s).every((k) => s.soft!.includes(k));
        return shapeChanged ? { ...next, rigid: [], open: [], framed: [], lines: [], stiff: undefined, soft: wasRound ? sideEdges(next) : undefined } : next;
      }),
      undefined,
      groupMoves ? st.bodies.map((b) => (b.group === me!.group ? movedBody(b, d) : b)) : undefined,
    );
  },
  /** Change a body (name, hidden…). */
  updateBody(id: string, patch: Partial<Body>) {
    const st = useSolids.getState();
    commit(st.solids, undefined, st.bodies.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  },
  /** Move several whole items (solids and Rigid / Construction items, with
   *  their groups) by d, mm: Ctrl+A then the arrows (Guy, s66). */
  moveMany(ids: string[], d: V3) {
    const st = useSolids.getState();
    const want = new Set(ids);
    const groups = new Set([...st.solids, ...st.bodies].filter((q) => want.has(q.id) && q.group).map((q) => q.group!));
    const moves = (q: { id: string; group?: string }) => want.has(q.id) || (!!q.group && groups.has(q.group));
    commit(
      st.solids.map((s) => (moves(s) ? { ...s, x: s.x + d[0], y: s.y + d[1], ...(d[2] ? { z: (s.z ?? 0) + d[2] || undefined } : {}) } : s)),
      undefined,
      st.bodies.map((b) => (moves(b) ? movedBody(b, d) : b)),
    );
  },
  /** Several whole items (and their groups) moved and turned together by d (s66). */
  transformMany(ids: string[], d: Turn) {
    const st = useSolids.getState();
    const moves = withGroups(ids);
    commit(
      st.solids.map((s) => (moves.has(s.id) ? turnedSolid(s, d) : s)),
      undefined,
      st.bodies.map((b) => (moves.has(b.id) ? turnedBody(b, d) : b)),
    );
  },
  /** Several items lined up on one side or middle of their shared box, on
   *  one axis (0 x, 1 y, 2 z): at -1 low, 0 middle, 1 high (s66, like 2D).
   *  Grouped things move as one. */
  alignMany(ids: string[], axis: 0 | 1 | 2 | 'all', at: -1 | 0 | 1) {
    const axes = axis === 'all' ? ([0, 1, 2] as const) : [axis];
    const st = useSolids.getState();
    const all = withGroups(ids);
    const unitOf = (q: { id: string; group?: string }) => q.group ?? q.id;
    const boxes = new Map<string, { lo: V3; hi: V3 }>();
    const grow = (key: string, lo: V3, hi: V3) => {
      const b = boxes.get(key) ?? { lo: [Infinity, Infinity, Infinity] as V3, hi: [-Infinity, -Infinity, -Infinity] as V3 };
      for (let i = 0; i < 3; i++) {
        b.lo[i] = Math.min(b.lo[i], lo[i]);
        b.hi[i] = Math.max(b.hi[i], hi[i]);
      }
      boxes.set(key, b);
    };
    for (const sd of st.solids) {
      if (!all.has(sd.id)) continue;
      const v = solidGeom(sd).verts;
      const lo = [0, 1, 2].map((i) => Math.min(...v.map((p) => p[i]))) as V3;
      const hi = [0, 1, 2].map((i) => Math.max(...v.map((p) => p[i]))) as V3;
      grow(unitOf(sd), lo, hi);
    }
    for (const b of st.bodies) if (all.has(b.id)) { const bx = bodyBox(b); grow(unitOf(b), bx.lo, bx.hi); }
    if (boxes.size < 2) return;
    const vals = [...boxes.values()];
    const pick = (b: { lo: V3; hi: V3 }, a: number) => (at < 0 ? b.lo[a] : at > 0 ? b.hi[a] : (b.lo[a] + b.hi[a]) / 2);
    const target = axes.map((a) => (at < 0 ? Math.min(...vals.map((b) => pick(b, a))) : at > 0 ? Math.max(...vals.map((b) => pick(b, a))) : (Math.min(...vals.map((b) => b.lo[a])) + Math.max(...vals.map((b) => b.hi[a]))) / 2));
    const shift = (key: string): V3 => {
      const d: V3 = [0, 0, 0];
      axes.forEach((a, i) => (d[a] = target[i] - pick(boxes.get(key)!, a)));
      return d;
    };
    commit(
      st.solids.map((sd) => {
        if (!all.has(sd.id)) return sd;
        const d = shift(unitOf(sd));
        return d[0] || d[1] || d[2] ? { ...sd, x: sd.x + d[0], y: sd.y + d[1], z: (sd.z ?? 0) + d[2] || undefined } : sd;
      }),
      undefined,
      st.bodies.map((b) => (all.has(b.id) ? movedBody(b, shift(unitOf(b))) : b)),
    );
  },
  /** Several items scaled by k about the middle of their shared box (s66). */
  scaleMany(ids: string[], k: number) {
    if (!(k > 0) || k === 1) return;
    const st = useSolids.getState();
    const all = withGroups(ids);
    const lo: V3 = [Infinity, Infinity, Infinity];
    const hi: V3 = [-Infinity, -Infinity, -Infinity];
    const grow = (v: V3) => v.forEach((x, i) => { lo[i] = Math.min(lo[i], x); hi[i] = Math.max(hi[i], x); });
    for (const sd of st.solids) if (all.has(sd.id)) solidGeom(sd).verts.forEach(grow);
    for (const b of st.bodies) if (all.has(b.id)) { const bx = bodyBox(b); grow(bx.lo); grow(bx.hi); }
    if (lo[0] === Infinity) return;
    const c: V3 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
    const at = (p: V3): V3 => [c[0] + (p[0] - c[0]) * k, c[1] + (p[1] - c[1]) * k, c[2] + (p[2] - c[2]) * k];
    const r = (v: number) => Math.round(v * 100) / 100;
    commit(
      st.solids.map((sd) => {
        if (!all.has(sd.id)) return sd;
        const p = at([sd.x, sd.y, sd.z ?? 0]);
        const out: Solid = { ...sd, l: r(sd.l * k), w: r(sd.w * k), h: r(sd.h * k), x: r(p[0]), y: r(p[1]), z: r(p[2]) || undefined };
        if (sd.outline) out.outline = sd.outline.map(([x, y]) => [x * k, y * k] as [number, number]);
        return out;
      }),
      undefined,
      st.bodies.map((b) => {
        if (!all.has(b.id)) return b;
        const sb = scaledBody(b, [k, k, k], c);
        return b.plane ? { ...sb, plane: { ...b.plane, o: at(b.plane.o), l: b.plane.l * k, w: b.plane.w * k } } : sb;
      }),
    );
  },
  /** Snap to ground (Guy, s67): each item, or each group as one, dropped or
   *  lifted so its lowest point sits on the floor (z 0). One undo step. */
  snapToGround(ids: string[]) {
    const st = useSolids.getState();
    const all = withGroups(ids);
    const unitOf = (q: { id: string; group?: string }) => q.group ?? q.id;
    const low = new Map<string, number>();
    const grow = (key: string, z: number) => low.set(key, Math.min(low.get(key) ?? Infinity, z));
    for (const sd of st.solids) if (all.has(sd.id)) grow(unitOf(sd), Math.min(...solidGeom(sd).verts.map((p) => p[2])));
    for (const b of st.bodies) if (all.has(b.id)) grow(unitOf(b), bodyBox(b).lo[2]);
    const dz = (q: { id: string; group?: string }) => {
      const z = low.get(unitOf(q));
      return z === undefined || !isFinite(z) || Math.abs(z) < 1e-6 ? 0 : -z;
    };
    if (![...st.solids, ...st.bodies].some((q) => all.has(q.id) && dz(q))) return false;
    commit(
      st.solids.map((sd) => {
        const d = all.has(sd.id) ? dz(sd) : 0;
        return d ? { ...sd, z: Math.round(((sd.z ?? 0) + d) * 1000) / 1000 || undefined } : sd;
      }),
      undefined,
      st.bodies.map((b) => {
        const d = all.has(b.id) ? dz(b) : 0;
        return d ? movedBody(b, [0, 0, d]) : b;
      }),
    );
    return true;
  },
  /** Move a body (and its group) by d, mm. */
  moveBody(id: string, d: V3) {
    const st = useSolids.getState();
    const g = st.bodies.find((b) => b.id === id)?.group;
    commit(
      st.solids.map((s) => (g && s.group === g ? { ...s, x: s.x + d[0], y: s.y + d[1], ...(d[2] ? { z: (s.z ?? 0) + d[2] || undefined } : {}) } : s)),
      undefined,
      st.bodies.map((b) => (b.id === id || (g && b.group === g) ? movedBody(b, d) : b)),
    );
  },
  /** Items to Inflate (steel), Rigid or Construction. Steel that can't be
   *  (open, too many faces…) stays as it is: the reasons come back. */
  setItemRole(ids: string[], role: ItemRole): string[] {
    const st = useSolids.getState();
    const want = new Set(ids);
    const why: string[] = [];
    let solidsNext = st.solids;
    let bodiesNext = st.bodies;
    if (role === 'inflate') {
      const made: Solid[] = [];
      bodiesNext = st.bodies.filter((b) => {
        if (!want.has(b.id)) return true;
        const s = solidFromBody(b);
        if (typeof s === 'string') {
          why.push(`${b.name}: ${s}`);
          return true;
        }
        made.push({ ...(s as Solid), id: b.id, name: b.name, kind: 'poly', sides: 6, top: 0, faces: 12, rigid: [], open: (s as Solid).open ?? [], framed: [], lines: (s as Solid).lines ?? [] });
        return false;
      });
      solidsNext = [...st.solids, ...made];
    } else {
      const made: Body[] = [];
      solidsNext = st.solids.filter((s) => {
        if (!want.has(s.id)) return true;
        made.push(bodyFromSolid(s, role));
        return false;
      });
      bodiesNext = [...st.bodies.map((b) => (want.has(b.id) ? { ...b, role } : b)), ...made];
    }
    commit(solidsNext, st.picked, bodiesNext);
    return why;
  },
  /** Group the picked items (Ctrl+G): picked and moved together, never joined. */
  groupPicked(): boolean {
    const st = useSolids.getState();
    const ids = new Set(solidsOfPick(st.picked).flatMap(groupOf));
    if (ids.size < 2) return false;
    const g = newId();
    commit(st.solids.map((s) => (ids.has(s.id) ? { ...s, group: g } : s)), undefined, st.bodies.map((b) => (ids.has(b.id) ? { ...b, group: g } : b)));
    return true;
  },
  /** Ungroup the picked items' groups (Ctrl+Shift+G). */
  ungroupPicked(): boolean {
    const st = useSolids.getState();
    const ids = new Set(solidsOfPick(st.picked));
    const gs = new Set([...st.solids.filter((s) => ids.has(s.id) && s.group).map((s) => s.group!), ...st.bodies.filter((b) => ids.has(b.id) && b.group).map((b) => b.group!)]);
    if (!gs.size) return false;
    commit(st.solids.map((s) => (s.group && gs.has(s.group) ? { ...s, group: undefined } : s)), undefined, st.bodies.map((b) => (b.group && gs.has(b.group) ? { ...b, group: undefined } : b)));
    return true;
  },
  /** Add items in one step (an import): steel and bodies, picked, fitted. */
  /** A Plane (Guy s66): a flat rectangle anywhere (on the floor, or off a
   *  face), Clamp or Construction. It keeps its frame for its own L and W. */
  addPlane(frame: PlaneFrame, role: 'rigid' | 'construction', lines: BodyLine[] = []) {
    const st = useSolids.getState();
    const n = st.bodies.filter((b) => /^Plane \d+$/.test(b.name)).length + 1;
    const b = bodyOfPlane({ id: newId(), name: `Plane ${n}`, role, faces: [], lines }, frame);
    commit(st.solids, [b.id], [...st.bodies, b]);
    return b;
  },
  addItems(steel: Solid[], bodies: Body[]) {
    const st = useSolids.getState();
    commit([...st.solids, ...steel], [...steel.map((s) => s.id), ...bodies.map((b) => b.id)], [...st.bodies, ...bodies]);
    useSolids.setState((q) => ({ tool: 'select', fitRequest: q.fitRequest + 1 }));
  },
  /** A line drawn on a body (a bar). */
  addBodyLine(id: string, line: BodyLine) {
    const st = useSolids.getState();
    const b = st.bodies.find((q) => q.id === id);
    if (!b) return;
    commit(st.solids, [pickKey(id, 'l', b.lines.length)], st.bodies.map((q) => (q.id === id ? { ...q, lines: [...q.lines, line] } : q)));
  },
  /** Add one body (Offset face). */
  addBody(b: Body) {
    const st = useSolids.getState();
    commit(st.solids, [b.id], [...st.bodies, b]);
  },
  /** Delete what is picked: whole solids, or rigid lines. */
  deletePicked() {
    const st = useSolids.getState();
    const whole = new Set(st.picked.filter((k) => !k.includes(':')));
    const lines = st.picked.map(parsePick).filter((p) => p.kind === 'l');
    if (!whole.size && !lines.length) return false;
    const dropOf = (id: string) => new Set(lines.filter((p) => p.solid === id).map((p) => Number(p.ref)));
    commit(
      st.solids
        .filter((s) => !whole.has(s.id))
        .map((s) => {
          const drop = dropOf(s.id);
          return drop.size ? { ...s, lines: s.lines.filter((_, i) => !drop.has(i)) } : s;
        }),
      [],
      st.bodies
        .filter((b) => !whole.has(b.id))
        .map((b) => {
          const drop = dropOf(b.id);
          return drop.size ? { ...b, lines: b.lines.filter((_, i) => !drop.has(i)) } : b;
        }),
    );
    return true;
  },
  duplicatePicked() {
    const st = useSolids.getState();
    const ids = solidsOfPick(st.picked);
    const copies = st.solids.filter((s) => ids.includes(s.id)).map((s) => ({ ...s, id: newId(), name: `${s.name} copy`, x: s.x + s.l + 80, group: undefined }));
    const items = st.bodies.filter((b) => ids.includes(b.id)).map((b) => {
      const bx = bodyBox(b);
      return { ...movedBody(b, [bx.hi[0] - bx.lo[0] + 80, 0, 0]), id: newId(), name: `${b.name} copy`, group: undefined };
    });
    if (copies.length || items.length) commit([...st.solids, ...copies], [...copies.map((c) => c.id), ...items.map((b) => b.id)], [...st.bodies, ...items]);
  },
  /** Solids from the clipboard (Simflate's own copy): new ids, placed where
   *  they were copied, moved right past themselves (like Ctrl+D) while that
   *  spot is taken (pasting again cascades). */
  paste(list: Solid[], items: Body[] = []) {
    const st = useSolids.getState();
    if (!list.length && !items.length) return;
    const boxes = items.map(bodyBox);
    const lo = Math.min(...list.map((s) => s.x - s.l / 2), ...boxes.map((b) => b.lo[0]));
    const hi = Math.max(...list.map((s) => s.x + s.l / 2), ...boxes.map((b) => b.hi[0]));
    const step = hi - lo + 80;
    const taken = (k: number) =>
      list.some((c) => st.solids.some((s) => s.kind === c.kind && Math.abs(s.x - (c.x + k * step)) < 1 && Math.abs(s.y - c.y) < 1)) ||
      boxes.some((c) => st.bodies.some((b) => { const o = bodyBox(b); return Math.abs(o.lo[0] - (c.lo[0] + k * step)) < 1 && Math.abs(o.lo[1] - c.lo[1]) < 1 && Math.abs(o.lo[2] - c.lo[2]) < 1; }));
    let k = 0;
    while (k < 200 && taken(k)) k++;
    // Groups come in as new groups (never joined to the ones copied).
    const groups = new Map<string, string>();
    const regroup = (g?: string) => (g ? (groups.get(g) ?? (groups.set(g, newId()), groups.get(g)!)) : undefined);
    const copies: Solid[] = list.map((s) => ({
      ...s,
      id: newId(),
      x: s.x + k * step,
      hidden: undefined,
      group: regroup(s.group),
      ...(s.patterns ? { patterns: s.patterns.map((p) => ({ ...p, id: newId() })) } : {}),
    }));
    const bodyCopies: Body[] = items.map((b) => ({ ...movedBody(b, [k * step, 0, 0]), id: newId(), hidden: undefined, group: regroup(b.group) }));
    commit([...st.solids, ...copies], [...copies.map((c) => c.id), ...bodyCopies.map((b) => b.id)], [...st.bodies, ...bodyCopies]);
    useSolids.setState((q) => ({ tool: 'select', fitRequest: q.fitRequest + 1 }));
  },
  /** Delete whole items (Cut). */
  deleteSolids(ids: string[]) {
    const st = useSolids.getState();
    const drop = new Set(ids);
    if (st.solids.some((s) => drop.has(s.id)) || st.bodies.some((b) => drop.has(b.id))) commit(st.solids.filter((s) => !drop.has(s.id)), [], st.bodies.filter((b) => !drop.has(b.id)));
  },
  pick(keys: PickKey[], how: 'replace' | 'toggle' | 'add' = 'replace') {
    useSolids.setState((s) => {
      if (how === 'replace') return { picked: keys };
      const now = new Set(s.picked);
      for (const k of keys) {
        if (how === 'toggle' && now.has(k)) now.delete(k);
        else now.add(k);
      }
      return { picked: [...now] };
    });
  },
  /** Picked panels to Inflates, Rigid or Open. */
  setPanelType(type: PanelType) {
    const st = useSolids.getState();
    const panels = st.picked.map(parsePick).filter((p) => p.kind === 'p');
    commit(
      st.solids.map((s) => {
        const mine = panels.filter((p) => p.solid === s.id).map((p) => Number(p.ref));
        if (!mine.length) return s;
        const rigid = new Set(s.rigid);
        const open = new Set(s.open ?? []);
        for (const f of mine) {
          rigid.delete(f);
          open.delete(f);
          if (type === 'rigid') rigid.add(f);
          if (type === 'open') open.add(f);
        }
        const sort = (x: Set<number>) => [...x].sort((a, b) => a - b);
        // Tagged again (Rigid or not): back to fully Rigid (Guy s71).
        return { ...s, rigid: sort(rigid), open: sort(open), stiff: dropStiff(s.stiff, mine.map((f) => `p:${f}`)) };
      }),
    );
  },
  setPanelsRigid(rigid: boolean) {
    solids.setPanelType(rigid ? 'rigid' : 'inflates');
  },
  /** Picked edges to Welded (false) or Framed (true). */
  setEdgesFramed(framed: boolean) {
    const st = useSolids.getState();
    const edges = st.picked.map(parsePick).filter((p) => p.kind === 'e');
    commit(
      st.solids.map((s) => {
        const mine = edges.filter((p) => p.solid === s.id).map((p) => p.ref);
        if (!mine.length) return s;
        const set = new Set(s.framed);
        const soft = new Set(s.soft ?? []);
        for (const k of mine) {
          if (framed) set.add(k);
          else set.delete(k);
          soft.delete(k);
        }
        return { ...s, framed: [...set], soft: soft.size ? [...soft] : undefined, stiff: dropStiff(s.stiff, mine.map((k) => `e:${k}`)) };
      }),
    );
  },
  /** Picked edges smooth (s65): the panels either side bend as one sheet. */
  setEdgesSmooth() {
    const st = useSolids.getState();
    const edges = st.picked.map(parsePick).filter((p) => p.kind === 'e');
    commit(
      st.solids.map((s) => {
        const mine = edges.filter((p) => p.solid === s.id).map((p) => p.ref);
        if (!mine.length) return s;
        return { ...s, framed: s.framed.filter((k) => !mine.includes(k)), soft: [...new Set([...(s.soft ?? []), ...mine])], stiff: dropStiff(s.stiff, mine.map((k) => `e:${k}`)) };
      }),
    );
  },
  /** Picked lines to Rigid or Construction. */
  setLineType(type: LineType) {
    const st = useSolids.getState();
    const lines = st.picked.map(parsePick).filter((p) => p.kind === 'l');
    if (!lines.length) return;
    commit(
      st.solids.map((s) => {
        const mine = new Set(lines.filter((p) => p.solid === s.id).map((p) => Number(p.ref)));
        if (!mine.size) return s;
        return { ...s, lines: s.lines.map((ln, i) => (mine.has(i) ? { ...ln, construction: type === 'construction' || undefined, stiff: undefined } : ln)) };
      }),
      undefined,
      st.bodies.map((b) => {
        const mine = new Set(lines.filter((p) => p.solid === b.id).map((p) => Number(p.ref)));
        if (!mine.size) return b;
        return { ...b, lines: b.lines.map((ln, i) => (mine.has(i) ? { ...ln, construction: type === 'construction' || undefined } : ln)) };
      }),
    );
  },
  /** Stiffness of rigid panels, edges and lines (s71): 1 to under 10; 10,
   *  or undefined, back to Rigid (held). Only rigid items take it. */
  setStiff(keys: PickKey[], x: number | undefined) {
    const v = x === undefined ? undefined : cleanStiff(x);
    const picks = keys.map(parsePick);
    commit(
      useSolids.getState().solids.map((s) => {
        const mine = picks.filter((p) => p.solid === s.id);
        if (!mine.length) return s;
        const stiff = { ...(s.stiff ?? {}) };
        let lines = s.lines;
        for (const p of mine) {
          if (p.kind === 'l') {
            const i = Number(p.ref);
            if (lines[i] && !lines[i].construction) lines = lines.map((ln, j) => (j === i ? { ...ln, stiff: v } : ln));
            continue;
          }
          const ok = p.kind === 'p' ? s.rigid.includes(Number(p.ref)) : s.framed.includes(String(p.ref));
          const k = `${p.kind}:${p.ref}`;
          if (ok && v !== undefined) stiff[k] = v;
          else delete stiff[k];
        }
        return { ...s, lines, stiff: Object.keys(stiff).length ? stiff : undefined };
      }),
    );
  },
  /** Copy a stiffness (undefined = Rigid) for Paste stiffness. */
  copyStiff(x: number | undefined) {
    useSolids.setState({ stiffClip: x ?? null });
  },
  /** What the line tool draws next. */
  setNewLineType(lineType: LineType) {
    useSolids.setState({ lineType });
  },
  addLine(id: string, line: SolidLine) {
    const st = useSolids.getState();
    const s = st.solids.find((q) => q.id === id);
    if (!s) return;
    commit(st.solids.map((q) => (q.id === id ? { ...q, lines: [...q.lines, line] } : q)), [pickKey(id, 'l', s.lines.length)]);
  },
  setFilter(filter: PickFilter) {
    useSolids.setState({ filter });
  },
  setTool(tool: SolidTool) {
    useSolids.setState({ tool });
  },
  setVacuum(vacuum: boolean) {
    useSolids.setState({ vacuum });
  },
  undo() {
    const s = useSolids.getState();
    if (!s.past.length) return false;
    const back = s.past[s.past.length - 1];
    useSolids.setState({ solids: back.solids, bodies: back.bodies, past: s.past.slice(0, -1), future: [{ solids: s.solids, bodies: s.bodies }, ...s.future], picked: [] });
    return true;
  },
  redo() {
    const s = useSolids.getState();
    if (!s.future.length) return false;
    useSolids.setState({ solids: s.future[0].solids, bodies: s.future[0].bodies, future: s.future.slice(1), past: [...s.past, { solids: s.solids, bodies: s.bodies }], picked: [] });
    return true;
  },
  fit() {
    useSolids.setState((s) => ({ fitRequest: s.fitRequest + 1 }));
  },
  pack(): SolidsFile {
    const s = useSolids.getState();
    return { dim: s.dim, solids: s.solids, ...(s.bodies.length ? { bodies: s.bodies } : {}), vacuum: s.vacuum };
  },
  load(f: Partial<SolidsFile> | undefined) {
    loading = true;
    useSolids.setState({
      dim: f?.dim === '3d' ? '3d' : '2d',
      solids: Array.isArray(f?.solids) ? f!.solids : [],
      bodies: Array.isArray(f?.bodies) ? f!.bodies : [],
      vacuum: !!f?.vacuum,
      picked: [],
      past: [],
      future: [],
      tool: 'select',
    });
    loading = false;
  },
};

/** True while a file's 3D drawing is being put in (not a change to the file). */
let loading = false;

/** The solids touched by a pick (a whole solid, or one of its parts). */
export function solidsOfPick(picked: PickKey[]): string[] {
  return [...new Set(picked.map((k) => k.split(':')[0]))];
}

/** Every panel / edge / line key of a solid. */
export function partsOf(s: Solid, kind: 'p' | 'e' | 'l'): PickKey[] {
  const g = solidGeom(s);
  if (kind === 'p') return g.faces.map((_, i) => pickKey(s.id, 'p', i));
  if (kind === 'e') return edgesOf(g).map(([a, b]) => pickKey(s.id, 'e', edgeKey(a, b)));
  return s.lines.map((_, i) => pickKey(s.id, 'l', i));
}

// ── Autosave, like the 2D drawing's (state/store.ts). ──────────────────────
const KEY = 'simflate.solids.v1';
try {
  const raw = localStorage.getItem(KEY);
  if (raw) solids.load(JSON.parse(raw));
} catch {
  // Storage unavailable or corrupt: start empty.
}
let timer: ReturnType<typeof setTimeout> | null = null;
useSolids.subscribe((s, prev) => {
  if (s.solids === prev.solids && s.bodies === prev.bodies && s.dim === prev.dim && s.vacuum === prev.vacuum) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(solids.pack()));
    } catch {
      // Full: the project file is the safe copy.
    }
  }, 400);
  // The project file holds the 3D drawing too: mark it unsaved (not when opening or
  // starting a file: s77, a new file showed as unsaved straight away).
  if (loading) return;
  void import('./store').then(({ useApp }) => {
    const p = useApp.getState().project;
    if (!p.dirty) useApp.getState().setProject({ dirty: true });
  });
});
