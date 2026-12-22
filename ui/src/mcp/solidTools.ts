// AI tools for 3D Draw (s67, Guy: "add all"): draw, list, change, arrange,
// delete, group and export solids and Clamp / Construction items, through the
// same store the board uses (state/solids.ts), so every change is one undo
// step and shows in the window. Inflate runs through the usual inflate tool.

import type { Tool } from './tools';
import { useApp } from '../state/store';
import { mayChangeView, personActive } from './hooks';
import { groupOf, pickKey, solids as api, useSolids, withGroups } from '../state/solids';
import {
  checkSolids,
  edgeKey,
  edgesOf,
  faceNormal,
  lineWorld,
  MIN_ROUND_SIDES,
  panelType,
  sideEdges,
  solidGeom,
  toShares,
  type BallMethod,
  type Quat,
  type Solid,
  type SolidKind,
  type SolidLine,
  type V3,
} from '../model/solids';
import { bodyBox, planeOfFace, polyNormal, type Body, type PlaneFrame } from '../model/bodies';
import { BALL_CHOICES } from '../editor/ballMethods';
import { newId } from '../model/shapes';
import { useView3d } from '../state/view3d';
import { lastSettings } from '../state/flat';
import type { FlatSettings } from '../model/unfold';

const num = (description: string) => ({ type: 'number', description });
const str = (description: string) => ({ type: 'string', description });
const bool = (description: string) => ({ type: 'boolean', description });
const v3 = (description: string) => ({ type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, description });
const ids = (description: string) => ({ type: 'array', items: { type: 'string' }, description });
const r1 = (v: number) => Math.round(v * 10) / 10;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 3D Draw on screen (the Draw tab, 3D switched on). The tab only changes if the person isn't using the window. */
async function show3d() {
  if (useSolids.getState().dim !== '3d') api.setDim('3d');
  if (useApp.getState().mode !== 'shape' && !personActive()) {
    useApp.getState().setMode('shape');
    await sleep(150);
  }
}

function solidById(id: string): Solid {
  const s = useSolids.getState().solids.find((q) => q.id === id);
  if (!s) throw new Error(`No steel solid with id ${id}. Call solid_list for the ids.`);
  return s;
}
function anyItem(id: string): { solid?: Solid; body?: Body } {
  const st = useSolids.getState();
  const solid = st.solids.find((q) => q.id === id);
  const body = solid ? undefined : st.bodies.find((q) => q.id === id);
  if (!solid && !body) throw new Error(`No 3D item with id ${id}. Call solid_list for the ids.`);
  return { solid, body };
}

/** A unit quaternion turning `deg` degrees about `axis`. */
function axisQuat(axis: V3, deg: number): Quat {
  const n = Math.hypot(...axis);
  if (!(n > 0)) throw new Error('turn.axis must not be [0, 0, 0]');
  const h = (deg * Math.PI) / 360;
  const s = Math.sin(h) / n;
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(h)];
}
const quatRot = (q: Quat, v: V3): V3 => {
  const [x, y, z, w] = q;
  const t = [2 * (y * v[2] - z * v[1]), 2 * (z * v[0] - x * v[2]), 2 * (x * v[1] - y * v[0])];
  return [v[0] + w * t[0] + (y * t[2] - z * t[1]), v[1] + w * t[1] + (z * t[0] - x * t[2]), v[2] + w * t[2] + (x * t[1] - y * t[0])];
};

/** The middle of the items' shared box (groups included). */
function boxMiddle(list: string[]): V3 {
  const st = useSolids.getState();
  const all = withGroups(list);
  const lo: V3 = [Infinity, Infinity, Infinity];
  const hi: V3 = [-Infinity, -Infinity, -Infinity];
  const grow = (p: V3) => p.forEach((x, i) => { lo[i] = Math.min(lo[i], x); hi[i] = Math.max(hi[i], x); });
  for (const s of st.solids) if (all.has(s.id)) solidGeom(s).verts.forEach(grow);
  for (const b of st.bodies) if (all.has(b.id)) { const bx = bodyBox(b); grow(bx.lo); grow(bx.hi); }
  return [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
}

function describeSolid(s: Solid, detail: boolean) {
  const g = solidGeom(s);
  const lo = [0, 1, 2].map((i) => Math.min(...g.verts.map((p) => p[i])));
  const hi = [0, 1, 2].map((i) => Math.max(...g.verts.map((p) => p[i])));
  const round = !!s.soft?.length && (s.kind === 'prism' || s.kind === 'pyramid') && sideEdges(s).every((k) => s.soft!.includes(k));
  const counts = { inflate: 0, rigid: 0, open: 0 };
  g.faces.forEach((_, i) => { const t = panelType(s, i); counts[t === 'inflates' ? 'inflate' : t]++; });
  return {
    id: s.id,
    name: s.name,
    type: 'inflate',
    kind: round ? (s.kind === 'prism' ? 'cylinder' : 'cone') : s.kind,
    ...(s.kind === 'ball' ? { method: s.method ?? 'drum', ...(s.rows !== undefined ? { rows: s.rows } : {}) } : {}),
    at: [r1(s.x), r1(s.y), r1(s.z ?? 0)],
    size: [r1(s.l), r1(s.w), r1(s.h)],
    ...(s.kind === 'prism' || s.kind === 'pyramid' || s.kind === 'ball' ? { sides: s.sides } : {}),
    ...(s.kind === 'pyramid' ? { top: s.top } : {}),
    ...(s.kind === 'polyhedron' ? { faces: s.faces } : {}),
    ...(s.kind === 'extrude' && s.outline ? { outline: s.outline.map(([x, y]) => [r1(x), r1(y)]) } : {}),
    ...(s.q ? { q: s.q.map((x) => Math.round(x * 1e4) / 1e4) } : s.rot ? { rot: r1(s.rot) } : {}),
    box: { lo: lo.map(r1), hi: hi.map(r1) },
    panels: detail
      ? g.faces.map((f, i) => ({ i, name: s.partNames?.[`p:${i}`] ?? g.names[i], type: panelType(s, i) === 'inflates' ? 'inflate' : panelType(s, i), ...(s.stiff?.[`p:${i}`] ? { stiff: s.stiff[`p:${i}`] } : {}), normal: faceNormal(g, f).map((x) => Math.round(x * 100) / 100) }))
      : { count: g.faces.length, ...counts },
    edges: detail
      ? edgesOf(g).map(([a, b]) => { const k = edgeKey(a, b); return { key: k, ...(s.partNames?.[`e:${k}`] ? { name: s.partNames[`e:${k}`] } : {}), type: s.framed.includes(k) ? 'rigid' : s.soft?.includes(k) ? 'smooth' : 'weld', ...(s.stiff?.[`e:${k}`] ? { stiff: s.stiff[`e:${k}`] } : {}) }; })
      : { count: edgesOf(g).length, rigid: s.framed.length, smooth: s.soft?.length ?? 0 },
    lines: s.lines.map((ln, i) => { const [a, b] = lineWorld(s, ln); return { i, ...(ln.name ? { name: ln.name } : {}), face: ln.face, a: a.map(r1), b: b.map(r1), type: ln.construction ? 'construction' : 'rigid', ...(ln.stiff ? { stiff: ln.stiff } : {}) }; }),
    ...(s.patterns?.length ? { flat_patterns: s.patterns.map((p) => p.name) } : {}),
    ...(s.hidden ? { hidden: true } : {}),
    ...(s.group ? { group: s.group } : {}),
  };
}
function describeBody(b: Body) {
  const bx = bodyBox(b);
  return {
    id: b.id,
    name: b.name,
    type: b.role === 'rigid' ? 'clamp' : 'construction',
    ...(b.plane ? { plane: { middle: b.plane.o.map(r1), u: b.plane.u, v: b.plane.v, size: [r1(b.plane.l), r1(b.plane.w)] } } : {}),
    faces: b.faces.length,
    lines: b.lines.length,
    box: { lo: bx.lo.map(r1), hi: bx.hi.map(r1) },
    ...(b.hidden ? { hidden: true } : {}),
    ...(b.group ? { group: b.group } : {}),
  };
}

const KINDS = ['box', 'prism', 'pyramid', 'polyhedron', 'cylinder', 'cone', 'ball', 'extrude', 'plane'] as const;
type AddKind = (typeof KINDS)[number];
const BALL_IDS = BALL_CHOICES.map((m) => m.id);

/** A face to put a plane on: a steel solid's panel or a Clamp / Construction item's face. */
function faceOf(id: string, face: number): { pts: V3[]; n: V3 } {
  const { solid, body } = anyItem(id);
  if (solid) {
    const g = solidGeom(solid);
    const f = g.faces[face];
    if (!f) throw new Error(`${solid.name} has panels 0 to ${g.faces.length - 1}`);
    return { pts: f.map((v) => g.verts[v]), n: faceNormal(g, f) };
  }
  const f = body!.faces[face];
  if (!f) throw new Error(`${body!.name} has faces 0 to ${body!.faces.length - 1}`);
  return { pts: f.o, n: polyNormal(f.o) };
}

function addOne(a: any): ReturnType<typeof describeSolid> | ReturnType<typeof describeBody> {
  const kind = a.kind as AddKind;
  if (!KINDS.includes(kind)) throw new Error(`kind: one of ${KINDS.join(', ')}`);
  if (kind === 'plane') {
    const l = a.l ?? 500;
    const w = a.w ?? 500;
    let frame: PlaneFrame;
    if (a.on) {
      const f = faceOf(a.on.id, a.on.face ?? 0);
      const base = planeOfFace(f.pts, f.n);
      const d = a.on.offset ?? 0;
      frame = { ...base, o: [base.o[0] + f.n[0] * d, base.o[1] + f.n[1] * d, base.o[2] + f.n[2] * d], l: a.l ?? base.l, w: a.w ?? base.w };
    } else {
      frame = { o: [a.x ?? 0, a.y ?? 0, a.z ?? 0], u: [1, 0, 0], v: [0, 1, 0], l, w };
    }
    const role = a.type === 'construction' ? 'construction' : 'rigid';
    const b = api.addPlane(frame, role);
    if (a.name) api.updateBody(b.id, { name: String(a.name) });
    return describeBody(useSolids.getState().bodies.find((q) => q.id === b.id)!);
  }
  const solidKind: SolidKind = kind === 'cylinder' ? 'prism' : kind === 'cone' ? 'pyramid' : kind;
  const extra: Partial<Solid> = {};
  for (const k of ['l', 'w', 'h', 'x', 'y', 'top', 'faces', 'rows', 'chamfer', 'rot'] as const) if (typeof a[k] === 'number') (extra as any)[k] = a[k];
  if (typeof a.size === 'number') extra.l = extra.w = extra.h = a.size;
  if (typeof a.diameter === 'number') extra.l = extra.w = a.diameter;
  if (typeof a.z === 'number' && a.z) extra.z = a.z;
  if (typeof a.sides === 'number') extra.sides = Math.round(a.sides);
  if (kind === 'cylinder' || kind === 'cone') {
    extra.sides = Math.max(MIN_ROUND_SIDES, Math.min(64, extra.sides ?? 24));
    extra.l ??= 500;
    extra.w ??= extra.l;
    extra.h ??= 500;
  }
  if (kind === 'prism' || kind === 'pyramid') extra.sides = Math.max(3, Math.min(64, extra.sides ?? (kind === 'prism' ? 6 : 4)));
  if (kind === 'pyramid' || kind === 'cone') extra.top = Math.max(0, Math.min(0.95, extra.top ?? 0));
  if (kind === 'polyhedron') {
    if (extra.faces !== undefined && ![4, 6, 8, 12, 20].includes(extra.faces)) throw new Error('polyhedron faces: 4, 6, 8, 12 or 20');
    if (extra.l !== undefined) extra.w = extra.h = extra.l;
  }
  if (kind === 'ball') {
    const m = (a.method ?? 'map') as BallMethod;
    if (!BALL_IDS.includes(m)) throw new Error(`ball method: one of ${BALL_IDS.join(', ')}`);
    extra.method = m;
    const start = BALL_CHOICES.find((q) => q.id === m)!.start as Partial<Solid>;
    for (const [k, v] of Object.entries(start)) if ((extra as any)[k] === undefined) (extra as any)[k] = v;
    const d = extra.l ?? extra.w ?? extra.h ?? 600;
    extra.l ??= d;
    extra.w ??= d;
    extra.h ??= d;
  }
  if (kind === 'extrude') {
    const o = a.outline;
    if (!Array.isArray(o) || o.length < 3) throw new Error('extrude needs outline: [[x, y], …] (at least 3 corners, mm, around 0, 0)');
    let area = 0;
    for (let i = 0; i < o.length; i++) { const p = o[i], q = o[(i + 1) % o.length]; area += p[0] * q[1] - q[0] * p[1]; }
    const pts = (area < 0 ? [...o].reverse() : o).map((p: number[]) => [Number(p[0]), Number(p[1])] as [number, number]);
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    // Centred on its box, so x, y place its middle as for every other kind.
    const cx = (Math.max(...xs) + Math.min(...xs)) / 2;
    const cy = (Math.max(...ys) + Math.min(...ys)) / 2;
    extra.outline = pts.map(([x, y]) => [x - cx, y - cy] as [number, number]);
    extra.l = Math.max(...xs) - Math.min(...xs);
    extra.w = Math.max(...ys) - Math.min(...ys);
    extra.h ??= 100;
  }
  if (a.name) extra.name = String(a.name);
  const made = api.add(solidKind, extra);
  if (kind === 'cylinder' || kind === 'cone')
    api.update(made.id, { soft: sideEdges(made), ...(a.name ? {} : { name: made.name.replace(/^(Prism|Pyramid)/, kind === 'cylinder' ? 'Cylinder' : 'Cone') }) });
  if (a.type === 'clamp' || a.type === 'construction') api.setItemRole([made.id], a.type === 'clamp' ? 'rigid' : 'construction');
  const st = useSolids.getState();
  const s = st.solids.find((q) => q.id === made.id);
  return s ? describeSolid(s, false) : describeBody(st.bodies.find((q) => q.id === made.id)!);
}

const PANEL = { inflate: 'inflates', rigid: 'rigid', open: 'open' } as const;

/** One steel solid changed in one undo step: shape, place, panels, edges, lines. */
function editSolid(s: Solid, a: any): string[] {
  const notes: string[] = [];
  const patch: Partial<Solid> = {};
  for (const k of ['name', 'x', 'y', 'l', 'w', 'h', 'top', 'faces', 'rows', 'chamfer', 'method', 'hidden'] as const) if (a[k] !== undefined) (patch as any)[k] = a[k];
  if (a.z !== undefined) patch.z = a.z || undefined;
  if (a.sides !== undefined) patch.sides = Math.round(a.sides);
  if (a.rot !== undefined) { patch.rot = a.rot; patch.q = undefined; }
  if (a.q !== undefined) patch.q = a.q;
  // An extrude's outline (s77): corners around its base centre, mm; its size follows.
  if (a.outline !== undefined) {
    if (s.kind !== 'extrude') throw new Error(`${s.name} is a ${s.kind}: only an extrude has an outline`);
    const pts = (a.outline as number[][]).map((p) => [Number(p[0]), Number(p[1])] as [number, number]);
    if (pts.length < 3 || pts.some((p) => !Number.isFinite(p[0]) || !Number.isFinite(p[1]))) throw new Error('outline: 3 or more corners [[x, y], …] in mm');
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    patch.outline = pts;
    patch.l = Math.max(...xs) - Math.min(...xs);
    patch.w = Math.max(...ys) - Math.min(...ys);
    notes.push('the outline changed: panels renumbered, their types reset');
  }
  // Shape fields first (they can renumber panels and edges), then types.
  if (Object.keys(patch).length) api.update(s.id, patch);
  let cur = solidById(s.id);
  const g = solidGeom(cur);
  const t: Partial<Solid> = {};
  if (a.panels) {
    const rigid = new Set(cur.rigid);
    const open = new Set(cur.open ?? []);
    for (const [k, v] of Object.entries(a.panels as Record<string, string>)) {
      const keys = k === 'all' ? g.faces.map((_, i) => i) : [Number(k)];
      for (const f of keys) {
        if (!(f >= 0 && f < g.faces.length)) throw new Error(`${cur.name}: panels are 0 to ${g.faces.length - 1} (solid_list with detail shows names)`);
        if (!(v in PANEL)) throw new Error('panel type: inflate, rigid or open');
        rigid.delete(f);
        open.delete(f);
        if (v === 'rigid') rigid.add(f);
        if (v === 'open') open.add(f);
      }
    }
    t.rigid = [...rigid].sort((x, y) => x - y);
    t.open = [...open].sort((x, y) => x - y);
  }
  if (a.edges) {
    const all = edgesOf(g).map(([p, q]) => edgeKey(p, q));
    const framed = new Set(cur.framed);
    const soft = new Set(cur.soft ?? []);
    for (const [k, v] of Object.entries(a.edges as Record<string, string>)) {
      const keys = k === 'all' ? all : [k.split('-').map(Number).sort((x, y) => x - y).join('-')];
      for (const e of keys) {
        if (!all.includes(e)) throw new Error(`${cur.name}: no edge ${k} (solid_list with detail lists edge keys)`);
        framed.delete(e);
        soft.delete(e);
        if (v === 'rigid') framed.add(e);
        else if (v === 'smooth') soft.add(e);
        else if (v !== 'weld') throw new Error('edge type: weld, rigid or smooth');
      }
    }
    t.framed = [...framed];
    t.soft = soft.size ? [...soft] : undefined;
  }
  let lines = cur.lines;
  if (Array.isArray(a.remove_lines) && a.remove_lines.length) {
    const drop = new Set((a.remove_lines as number[]).map(Number));
    lines = lines.filter((_, i) => !drop.has(i));
  }
  // Line ends moved (s77, as dragging the white dots): {"0": {a?: [x, y, z], b?: [x, y, z]}}, mm, kept on the line's panel.
  if (a.move_lines) {
    lines = lines.map((ln, i) => {
      const m = (a.move_lines as Record<string, { a?: V3; b?: V3 }>)[String(i)];
      if (!m) return ln;
      const n = faceNormal(g, g.faces[ln.face]);
      const o = g.verts[g.faces[ln.face][0]];
      const onPlane = (p: V3): V3 => {
        const d = (p[0] - o[0]) * n[0] + (p[1] - o[1]) * n[1] + (p[2] - o[2]) * n[2];
        if (Math.abs(d) > 5) notes.push(`line ${i}: an end was ${r1(d)} mm off its panel: moved onto it`);
        return [p[0] - n[0] * d, p[1] - n[1] * d, p[2] - n[2] * d];
      };
      const [wa, wb] = lineWorld(cur, ln);
      const na = m.a ? onPlane(m.a) : wa;
      const nb = m.b ? onPlane(m.b) : wb;
      if (Math.hypot(na[0] - nb[0], na[1] - nb[1], na[2] - nb[2]) < 1) throw new Error(`line ${i}: under 1 mm long is not real`);
      return { ...ln, a: m.a ? toShares(cur, na) : ln.a, b: m.b ? toShares(cur, nb) : ln.b };
    });
  }
  if (a.line_types) {
    lines = lines.map((ln, i) => {
      const v = (a.line_types as Record<string, string>)[String(i)];
      return v ? { ...ln, construction: v === 'construction' || undefined } : ln;
    });
  }
  if (Array.isArray(a.add_lines)) {
    for (const ln of a.add_lines) {
      const face = Number(ln.face);
      if (!(face >= 0 && face < g.faces.length)) throw new Error(`${cur.name}: line face must be a panel 0 to ${g.faces.length - 1}`);
      // Ends dropped onto the panel's plane (an AI's sums are a hair off).
      const n = faceNormal(g, g.faces[face]);
      const o = g.verts[g.faces[face][0]];
      const onPlane = (p: V3): V3 => {
        const d = (p[0] - o[0]) * n[0] + (p[1] - o[1]) * n[1] + (p[2] - o[2]) * n[2];
        if (Math.abs(d) > 5) notes.push(`a line end was ${r1(d)} mm off panel ${face}: moved onto it`);
        return [p[0] - n[0] * d, p[1] - n[1] * d, p[2] - n[2] * d];
      };
      const la = onPlane(ln.a as V3);
      const lb = onPlane(ln.b as V3);
      if (Math.hypot(la[0] - lb[0], la[1] - lb[1], la[2] - lb[2]) < 1) throw new Error('A line under 1 mm long is not real');
      const line: SolidLine = { face, a: toShares(cur, la), b: toShares(cur, lb), ...(ln.type === 'construction' ? { construction: true } : {}) };
      lines = [...lines, line];
    }
  }
  // Names in the tree (s77, as double-click): {"p3": "Lid", "e0-4": "Front seam", "l1": "Stiffener"}; "" puts the plain name back.
  if (a.part_names) {
    const names = { ...(cur.partNames ?? {}) };
    const edgeKeys = new Set(edgesOf(g).map(([p, q]) => edgeKey(p, q)));
    for (const [k, v] of Object.entries(a.part_names as Record<string, string>)) {
      const nm = String(v ?? '').trim();
      const ref = k.slice(1);
      if (k[0] === 'l') {
        const i = Number(ref);
        if (!(i >= 0 && i < lines.length)) throw new Error(`${cur.name}: no line ${ref}`);
        lines = lines.map((ln, j) => (j === i ? { ...ln, name: nm || undefined } : ln));
        continue;
      }
      let id: string;
      if (k[0] === 'p') {
        const f = Number(ref);
        if (!(f >= 0 && f < g.faces.length)) throw new Error(`${cur.name}: panels are 0 to ${g.faces.length - 1}`);
        id = `p:${f}`;
      } else if (k[0] === 'e') {
        const e = ref.split('-').map(Number).sort((x, y) => x - y).join('-');
        if (!edgeKeys.has(e)) throw new Error(`${cur.name}: no edge ${ref}`);
        id = `e:${e}`;
      } else throw new Error('part_names keys: p<panel>, e<a-b> or l<line>');
      if (nm) names[id] = nm;
      else delete names[id];
    }
    t.partNames = Object.keys(names).length ? names : undefined;
  }
  if (lines !== cur.lines) t.lines = lines;
  if (Object.keys(t).length) api.update(s.id, t);
  // Stiffness of rigid items (s71): {"p0": 2, "e4-5": 3.5, "l1": 9, "all": "rigid"}; 1 to 10, 10 or "rigid" = held.
  if (a.stiff) {
    cur = solidById(s.id);
    for (const [k, v] of Object.entries(a.stiff as Record<string, number | string>)) {
      const x = v === 'rigid' ? undefined : Number(v);
      if (x !== undefined && !(x >= 1 && x <= 10)) throw new Error('stiffness: 1 to 10 (10 or "rigid" = held)');
      const g2 = solidGeom(cur);
      const keys =
        k === 'all'
          ? [...g2.faces.map((_, i) => i).filter((i) => cur.rigid.includes(i)).map((i) => pickKey(cur.id, 'p', i)), ...cur.framed.map((e) => pickKey(cur.id, 'e', e)), ...cur.lines.map((ln, i) => ({ ln, i })).filter(({ ln }) => !ln.construction).map(({ i }) => pickKey(cur.id, 'l', i))]
          : [pickKey(cur.id, k[0] as 'p' | 'e' | 'l', k.slice(1))];
      if (!['p', 'e', 'l', 'a'].includes(k[0])) throw new Error('stiff keys: p<panel>, e<a-b>, l<line> or all');
      api.setStiff(keys, x);
    }
  }
  if (a.type && a.type !== 'inflate') {
    const why = api.setItemRole([s.id], a.type === 'clamp' ? 'rigid' : 'construction');
    notes.push(...why);
  }
  return notes;
}

export const SOLID_TOOLS: Tool[] = [
  {
    kind: 'read',
    name: 'solid_list',
    title: 'List the 3D drawing',
    description:
      '3D Draw (Simflate 2.0): every item with its id. Steel solids (type inflate: they inflate) with kind, place (at = base centre, mm, Z up, floor z 0), size [L, W, H], turn, box, panel / edge counts and lines; Clamps (rigid, the steel stops on them) and Construction items (for drawing on, ignored). detail: true (or ids) also lists each panel (index, name, type inflate / rigid / open, outward normal) and each edge (key "a-b", type weld / rigid / smooth): needed before solid_edit changes panels or edges. Also the 2D / 3D switch, vacuum, and the check the Inflate button runs.',
    input: { type: 'object', properties: { detail: bool('List every panel and edge'), ids: ids('Only these items (always with detail)') } },
    run: async ({ detail, ids: only }) => {
      const st = useSolids.getState();
      const want = only?.length ? new Set<string>(only) : null;
      const ck = checkSolids(st.solids, st.bodies);
      return {
        dim: st.dim,
        vacuum: st.vacuum,
        steel: st.solids.filter((s) => !want || want.has(s.id)).map((s) => describeSolid(s, !!detail || !!want)),
        clamps_and_construction: st.bodies.filter((b) => !want || want.has(b.id)).map(describeBody),
        check: { ok: ck.ok, message: ck.message, inflating_panels: ck.inflating, faces: ck.faces },
        picked: st.picked,
      };
    },
  },
  {
    name: 'solid_add',
    title: 'Draw 3D solids',
    description: `Add to 3D Draw, as the board's shape tools do (switches the Draw tab to 3D). mm, Z up, the floor is z 0. kind: box (l, w, h); prism / pyramid (sides 3 to 64, l, w, h; pyramid top = top size as a share of the base, 0 a point to 0.95); cylinder / cone (smooth round sides, sides ${MIN_ROUND_SIDES} to 64, diameter or l and w, h); polyhedron (faces 4, 6, 8, 12 or 20, size); ball (method ${BALL_IDS.join(', ')}; diameter or size: the blank's box; rows: rings / rows per gore, geodesic 0 = 20 or 1 = 60 triangles; sides: round or gores); extrude (outline [[x, y], …] around 0, 0, h); plane (a flat rectangle, l, w: on the floor at x, y, z, or on: {id, face, offset} off an item's face, offset mm along its outward normal). x, y place the base centre (default: right of the others), z lifts it, rot turns it about the vertical (deg). type: inflate (default, steel), clamp (the steel stops on it) or construction (for drawing on); a plane is clamp or construction (default clamp). Many in one call: items [{kind, …}, …]. Returns each new item with its id. Then solid_list {detail} for panel / edge numbers, solid_edit to set them, and inflate as usual.`,
    input: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: [...KINDS] },
        name: str('Its name in the tree'),
        l: num('Length (x), mm'),
        w: num('Width (y), mm'),
        h: num('Height (z), mm'),
        size: num('l = w = h'),
        diameter: num('cylinder, cone, ball: l = w'),
        sides: num('prism / pyramid 3 to 64; cylinder / cone 12 to 64; ball: round or gores'),
        top: num('pyramid / cone: top size as a share of the base (0 … 0.95)'),
        faces: num('polyhedron: 4, 6, 8, 12 or 20'),
        method: { type: 'string', enum: BALL_IDS },
        rows: num('ball: rings or rows; geodesic 0 or 1'),
        chamfer: num('ball drum: chamfer share 0.05 … 0.5'),
        outline: { type: 'array', items: { type: 'array', items: { type: 'number' } }, description: 'extrude: corners [[x, y], …], mm' },
        x: num('Base centre x, mm'),
        y: num('Base centre y, mm'),
        z: num('Base height, mm (0 = on the floor)'),
        rot: num('Turn about the vertical, degrees'),
        type: { type: 'string', enum: ['inflate', 'clamp', 'construction'] },
        on: { type: 'object', description: 'plane: {id, face, offset} off an item\'s face' },
        items: { type: 'array', items: { type: 'object' }, description: 'Several items, each with the options above' },
      },
    },
    run: async (a) => {
      mayChangeView('Drawing in 3D');
      await show3d();
      const list = Array.isArray(a.items) && a.items.length ? a.items : [a];
      if (!list[0].kind) throw new Error('kind is needed (or items: [{kind, …}])');
      const made = list.map(addOne);
      api.fit();
      return list.length > 1 ? { items: made } : made[0];
    },
  },
  {
    name: 'solid_edit',
    title: 'Change a 3D item',
    description:
      'Change one 3D item by id (solid_list gives ids, and with detail the panel and edge numbers). Steel solid: name, size (l, w, h), place (x, y = base centre, z), rot (deg about the vertical) or q (a full turn as a quaternion [x, y, z, w] about the base centre), sides, top, faces, method, rows, hidden; panels {"3": "rigid", "0": "open", "all": "inflate"} (inflate / rigid / open: open = no steel, the mat seals it); edges {"0-4": "rigid", "all": "weld"} (weld / rigid / smooth: smooth bends the panels either side as one sheet); add_lines [{face, a: [x, y, z], b: [x, y, z], type: rigid | construction}] (mm, ends on that panel); remove_lines [index]; move_lines {"0": {a: [x, y, z]}} moves the ends of a line (as dragging its dots; kept on its panel); part_names {"p3": "Lid", "e0-4": "Front seam", "l1": "Stiffener"} names panels, edges and lines in the tree ("" = plain name); outline [[x, y], …] gives an extrude a new outline (size follows, panels renumbered); line_types {"0": "construction"}; stiff {"p0": 2, "e4-5": 3.5, "l1": 9, "all": "rigid"} makes rigid items partly rigid (1 to 10: x moves about 1/x as far as plain sheet; 10 or "rigid" = held; listed as stiff); type: inflate / clamp / construction moves it between steel and the other kinds. A new number of sides, faces, method or rows renumbers panels: their types reset. Clamp / Construction item: name, hidden, type (inflate turns a closed one into steel), move [dx, dy, dz]. Each change is one undo step (undo tool undoes 3D too).',
    input: {
      type: 'object',
      properties: {
        id: str('Item id'),
        name: str('New name'),
        l: num('Length, mm'),
        w: num('Width, mm'),
        h: num('Height, mm'),
        x: num('Base centre x'),
        y: num('Base centre y'),
        z: num('Base height'),
        rot: num('Turn about the vertical, deg'),
        q: { type: 'array', items: { type: 'number' }, description: 'Full turn quaternion [x, y, z, w]' },
        sides: num('Sides'),
        top: num('Pyramid / cone top share'),
        faces: num('Polyhedron faces'),
        method: str('Ball method'),
        rows: num('Ball rows'),
        hidden: bool('Hidden (left out when inflating)'),
        panels: { type: 'object', description: 'Panel index (or "all") to inflate / rigid / open' },
        edges: { type: 'object', description: 'Edge key "a-b" (or "all") to weld / rigid / smooth' },
        add_lines: { type: 'array', items: { type: 'object' }, description: 'Lines to add: {face, a, b, type}' },
        remove_lines: { type: 'array', items: { type: 'number' } },
        move_lines: { type: 'object', description: 'Line index to {a?: [x, y, z], b?: [x, y, z]}: move its ends, mm (kept on its panel)' },
        part_names: { type: 'object', description: 'Names in the tree: {"p3": "Lid", "e0-4": "Front seam", "l1": "Stiffener"}; "" = plain name' },
        outline: { type: 'array', items: { type: 'array', items: { type: 'number' } }, description: 'Extrude: new outline [[x, y], …] mm around its base centre' },
        line_types: { type: 'object', description: 'Line index to rigid / construction' },
        stiff: { type: 'object', description: 'Rigid items partly rigid: {"p0": 2, "e4-5": 3.5, "l1": 9, "all": "rigid"}; 1 to 10, 10 or "rigid" = held' },
        type: { type: 'string', enum: ['inflate', 'clamp', 'construction'] },
        move: v3('Clamp / Construction item: move by [dx, dy, dz], mm'),
      },
      required: ['id'],
    },
    run: async (a) => {
      mayChangeView('Changing the 3D drawing');
      await show3d();
      const { solid, body } = anyItem(a.id);
      let notes: string[] = [];
      if (solid) notes = editSolid(solid, a);
      else {
        const patch: Partial<Body> = {};
        if (a.name !== undefined) patch.name = String(a.name);
        if (a.hidden !== undefined) patch.hidden = !!a.hidden || undefined;
        if (Object.keys(patch).length) api.updateBody(body!.id, patch);
        if (a.move) api.moveBody(body!.id, a.move as V3);
        if (a.type) notes = api.setItemRole([body!.id], a.type === 'clamp' ? 'rigid' : a.type);
      }
      const st = useSolids.getState();
      const s = st.solids.find((q) => q.id === a.id);
      const b = st.bodies.find((q) => q.id === a.id);
      return { item: s ? describeSolid(s, !!(a.panels || a.edges)) : b ? describeBody(b) : null, ...(notes.length ? { notes } : {}) };
    },
  },
  {
    name: 'solid_arrange',
    title: 'Move, turn, align or scale 3D items',
    description:
      'Several 3D items together (groups go along), each one undo step, in this order when given together: move [dx, dy, dz] mm; turn {axis: [x, y, z], deg, about?: [x, y, z]} (about defaults to the middle of their shared box; right hand rule); align {axis: x | y | z | all, at: low | middle | high} (needs 2 or more items or groups); scale (a factor about their shared middle, e.g. 1.5); snap_to_ground: each item or group dropped or lifted so its lowest point sits on the floor.',
    input: {
      type: 'object',
      properties: {
        ids: ids('Item ids'),
        move: v3('Move by, mm'),
        turn: { type: 'object', description: '{axis: [x, y, z], deg, about?: [x, y, z]}' },
        align: { type: 'object', description: '{axis: "x" | "y" | "z" | "all", at: "low" | "middle" | "high"}' },
        scale: num('Scale factor'),
        snap_to_ground: bool('Lowest point onto the floor'),
      },
      required: ['ids'],
    },
    run: async ({ ids: list, move, turn, align, scale, snap_to_ground }) => {
      if (!Array.isArray(list) || !list.length) throw new Error('ids: one or more item ids');
      for (const id of list) anyItem(id);
      mayChangeView('Arranging 3D items');
      await show3d();
      const done: string[] = [];
      if (move) { api.moveMany(list, move as V3); done.push('moved'); }
      if (turn) {
        const q = axisQuat(turn.axis as V3, Number(turn.deg));
        const c = (turn.about as V3) ?? boxMiddle(list);
        const rc = quatRot(q, c);
        api.transformMany(list, { q, t: [c[0] - rc[0], c[1] - rc[1], c[2] - rc[2]] });
        done.push('turned');
      }
      if (align) {
        const axis = align.axis === 'all' ? 'all' : (({ x: 0, y: 1, z: 2 } as const)[align.axis as 'x' | 'y' | 'z'] ?? 0);
        const at = align.at === 'low' ? -1 : align.at === 'high' ? 1 : 0;
        api.alignMany(list, axis, at);
        done.push('aligned');
      }
      if (typeof scale === 'number') { api.scaleMany(list, scale); done.push('scaled'); }
      if (snap_to_ground) done.push(api.snapToGround(list) ? 'snapped to ground' : 'already on the ground');
      const st = useSolids.getState();
      const all = withGroups(list);
      return {
        done,
        items: [...st.solids.filter((s) => all.has(s.id)).map((s) => describeSolid(s, false)), ...st.bodies.filter((b) => all.has(b.id)).map(describeBody)],
      };
    },
  },
  {
    name: 'solid_delete',
    title: 'Delete 3D items',
    description: 'Delete whole 3D items by id (one undo step). To delete lines on a solid use solid_edit remove_lines.',
    input: { type: 'object', properties: { ids: ids('Item ids') }, required: ['ids'] },
    run: async ({ ids: list }) => {
      mayChangeView('Deleting 3D items');
      for (const id of list) anyItem(id);
      api.deleteSolids(list);
      return { deleted: list.length, left: useSolids.getState().solids.length + useSolids.getState().bodies.length };
    },
  },
  {
    name: 'solid_group',
    title: 'Group or ungroup 3D items',
    description: 'Group 3D items (picked and moved together, never joined; like Ctrl+G), or ungroup: every group the given items are in is broken up.',
    input: { type: 'object', properties: { ids: ids('Item ids'), ungroup: bool('Ungroup instead') }, required: ['ids'] },
    run: async ({ ids: list, ungroup }) => {
      mayChangeView('Grouping 3D items');
      for (const id of list) anyItem(id);
      api.pick(list);
      const ok = ungroup ? api.ungroupPicked() : api.groupPicked();
      const g = list.map((id: string) => groupOf(id));
      return { ok, ...(ok ? {} : { note: ungroup ? 'Not in a group' : 'Needs 2 or more items' }), groups: g };
    },
  },
  {
    name: 'draw_3d',
    title: '3D Draw switches',
    description: 'Switch the Draw tab between 2D and 3D (each keeps its own drawing; inflate runs whichever is on), inflate or vacuum for the 3D drawing (vacuum: outside pressure pulls the panels in, 100 = 1 bar), X-ray (panels see-through, edges behind show) and size tags (the picked item\'s sizes on the board), fit the 3D view, or undo / redo in 3D.',
    input: {
      type: 'object',
      properties: { dim: { type: 'string', enum: ['2d', '3d'] }, vacuum: bool('Vacuum instead of inflating'), xray: bool('X-ray on / off'), size_tags: bool('Size tags on / off'), fit: bool('Fit the view'), undo: bool('Undo the last 3D change'), redo: bool('Redo') },
    },
    run: async ({ dim, vacuum, xray, size_tags, fit, undo, redo }) => {
      mayChangeView('Changing 3D Draw');
      if (dim) api.setDim(dim);
      if (vacuum !== undefined) api.setVacuum(!!vacuum);
      if (xray !== undefined) useView3d.getState().setXray(!!xray);
      if (size_tags !== undefined) useView3d.getState().setDims(!!size_tags);
      if (undo) api.undo();
      if (redo) api.redo();
      if (fit) api.fit();
      const st = useSolids.getState();
      const v = useView3d.getState();
      return { dim: st.dim, vacuum: st.vacuum, xray: v.xray, size_tags: v.dims, items: st.solids.length + st.bodies.length };
    },
  },
  {
    name: 'solid_export',
    title: 'Export 3D drawn solids',
    description:
      'Write drawn 3D solids to a file (no dialog): format step, stl or skp (SketchUp, Windows) of the steel solids as drawn (ids, default all shown), or flat_dxf / flat_svg: the laser-cut flat pattern of ONE solid (id). flat_settings sets its choices as the wizard does (thickness, bend radius, K-factor, kerf, relief, seams, sheet size, copies, what the file carries) and keeps them on the pattern; a new pattern starts from the last ones used. For a flat pattern it uses the solid\'s pattern named pattern (or its first); if it has none, one is made the way Collect all bends does it, starting from base_face (default: its largest steel panel), with more pieces until every steel panel is placed, and kept on the solid (the person sees it in the tree). path: a full file path, or a folder.',
    input: {
      type: 'object',
      properties: {
        format: { type: 'string', enum: ['step', 'stl', 'skp', 'flat_dxf', 'flat_svg'] },
        path: str('File or folder'),
        ids: ids('Steel solids (step / stl / skp)'),
        id: str('The solid (flat_dxf / flat_svg)'),
        pattern: str('Flat pattern name'),
        base_face: num('Flat pattern: panel to start from'),
        flat_settings: { type: 'object', description: 'Flat pattern choices, as the wizard: thickness, bend_radius, k_factor, drawn (outside / inside), relief, relief_diameter, weld_gap, kerf, seams (over / under / mitre), rigid_lines, sheet_w, sheet_h, part_gap, copies, export_bends, export_bend_notes, export_sheets' },
      },
      required: ['format', 'path'],
    },
    run: async ({ format, path, ids: list, id, pattern, base_face, flat_settings }) => {
      const { writeFilesTo } = await import('../io/files');
      const st = useSolids.getState();
      const p = useApp.getState().project;
      if (format === 'flat_dxf' || format === 'flat_svg') {
        const s = solidById(id ?? (st.solids.length === 1 ? st.solids[0].id : ''));
        const pat = await flatPatternFor(s, pattern, base_face, flatSettingsFrom(flat_settings));
        const { buildFlatDxf, buildFlatSvg, illustratorWarning } = await import('../io/flatDxf');
        const job = [{ solid: solidById(s.id), pattern: pat }];
        const ext = format === 'flat_dxf' ? 'dxf' : 'svg';
        const data = format === 'flat_dxf' ? buildFlatDxf(job) : buildFlatSvg(job);
        const { unfold } = await import('../model/unfold');
        const res = unfold(job[0].solid, pat);
        const written = await writeFilesTo(path, [{ name: `${p.name} ${s.name} ${pat.name}.${ext}`, data }]);
        const warn = illustratorWarning(job);
        return { written, pattern: pat.name, settings: flatSettingsView(pat.settings), pieces: res.pieces.map((q) => q.name), ...(res.warnings.length ? { warnings: res.warnings } : {}), ...(warn ? { note: warn } : {}) };
      }
      const want = list?.length ? new Set<string>(list) : null;
      const pick = st.solids.filter((s) => (want ? want.has(s.id) : !s.hidden));
      if (!pick.length) throw new Error('No steel solids to export (solid_list shows them)');
      const name = `${p.name} Rev ${p.rev}`;
      const io = await import('../io/solidExport');
      const data: BlobPart =
        format === 'step' ? io.solidsStep(pick, name) : format === 'stl' ? io.solidsStl(pick) : ((await io.solidsSkp(pick, name, want ? [] : st.bodies.filter((b) => !b.hidden))) as unknown as BlobPart);
      const written = await writeFilesTo(path, [{ name: `${name}.${format}`, data }]);
      return { written, solids: pick.map((s) => s.name) };
    },
  },
];

/** The wizard's choices from the AI's names (s77). */
const FLAT_KEYS: Record<string, keyof FlatSettings> = {
  thickness: 'thickness', bend_radius: 'radius', k_factor: 'kFactor', drawn: 'drawn', relief: 'relief', relief_diameter: 'reliefD',
  weld_gap: 'weldGap', kerf: 'kerf', seams: 'seamDefault', rigid_lines: 'rigidLines', sheet_w: 'sheetW', sheet_h: 'sheetH',
  part_gap: 'partGap', copies: 'copies', export_bends: 'exportBends', export_bend_notes: 'exportBendNotes', export_sheets: 'exportSheets',
};
function flatSettingsFrom(a: Record<string, unknown> | undefined): Partial<FlatSettings> | undefined {
  if (!a) return undefined;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(a)) {
    const key = FLAT_KEYS[k];
    if (!key) throw new Error(`flat_settings: no choice "${k}" (${Object.keys(FLAT_KEYS).join(', ')})`);
    if (key === 'drawn' && v !== 'outside' && v !== 'inside') throw new Error('drawn: outside or inside');
    if (key === 'seamDefault' && v !== 'over' && v !== 'under' && v !== 'mitre') throw new Error('seams: over, under or mitre');
    if (typeof v === 'number' && !(v >= 0)) throw new Error(`${k}: 0 or more`);
    out[key] = v;
  }
  return out as Partial<FlatSettings>;
}
function flatSettingsView(s: FlatSettings) {
  return Object.fromEntries(Object.entries(FLAT_KEYS).map(([k, key]) => [k, s[key] ?? true]));
}
function rememberFlat(s: FlatSettings) {
  try {
    localStorage.setItem('simflate.flat.settings', JSON.stringify(s));
  } catch {
    /* storage full */
  }
}

/** The solid's flat pattern by name (or its first), or a new one made like
 *  Collect all bends from the largest steel panel, piece after piece. */
async function flatPatternFor(s: Solid, name?: string, base?: number, settings?: Partial<FlatSettings>) {
  const have = s.patterns ?? [];
  const found = name ? have.find((q) => q.name === name) : have[0];
  if (name && !found) throw new Error(`${s.name} has no flat pattern "${name}" (it has: ${have.map((q) => q.name).join(', ') || 'none'})`);
  if (found) {
    if (!settings || !Object.keys(settings).length) return found;
    // As the wizard: kept on the pattern, the last used for new ones; another seam rule clears hand-set seams.
    const next = { ...found, settings: { ...found.settings, ...settings }, ...(settings.seamDefault && settings.seamDefault !== found.settings.seamDefault ? { seams: {} } : {}) };
    rememberFlat(next.settings);
    api.update(s.id, { patterns: have.map((q) => (q.id === found.id ? next : q)) });
    return next;
  }
  const { newPattern, collectAllBends, faceOwners, resolvePieces, isSteel } = await import('../model/unfold');
  const g = solidGeom(s);
  const area = (f: number[]) => {
    const n: V3 = [0, 0, 0];
    for (let i = 0; i < f.length; i++) {
      const a = g.verts[f[i]], b = g.verts[f[(i + 1) % f.length]];
      n[0] += a[1] * b[2] - a[2] * b[1];
      n[1] += a[2] * b[0] - a[0] * b[2];
      n[2] += a[0] * b[1] - a[1] * b[0];
    }
    return Math.hypot(...n) / 2;
  };
  const steel = g.faces.map((_, i) => i).filter((i) => isSteel(s, i));
  if (!steel.length) throw new Error(`${s.name} has no steel panels`);
  if (base !== undefined && !steel.includes(base)) throw new Error(`base_face ${base} is not a steel panel of ${s.name}`);
  const start = { ...lastSettings(), ...(settings ?? {}) };
  if (settings && Object.keys(settings).length) rememberFlat(start);
  let pat = newPattern(s, newId(), start);
  let pieces: { base: number; bends: string[] }[] = [];
  for (let guard = 0; guard < g.faces.length; guard++) {
    // resolvePieces makes every panel left over a piece of its own: those
    // (a lone panel, not a roll, not started here) are still free.
    const res = resolvePieces(s, { pieces });
    const own = faceOwners(s, res);
    const mine = new Set(pieces.map((q) => q.base));
    const free = steel.filter((f) => {
      const r = res[own[f]];
      return !r || (r.base === f && !r.bends.length && !r.roll && !mine.has(f));
    });
    if (!free.length) break;
    const start = pieces.length === 0 && base !== undefined ? base : free.reduce((a, b) => (area(g.faces[b]) > area(g.faces[a]) ? b : a));
    pieces = [...pieces, { base: start, bends: [] }];
    pat = { ...pat, pieces };
    const bends = collectAllBends(s, pat, pieces.length - 1);
    pieces = pieces.map((q, i) => (i === pieces.length - 1 ? { ...q, bends } : q));
  }
  pat = { ...pat, pieces };
  api.update(s.id, { patterns: [...have, pat] });
  return pat;
}
