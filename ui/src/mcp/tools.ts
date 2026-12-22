// The AI connection's tools (session 31, Rev H feature 8). Each works on the
// app's own state (the zustand stores) or presses the app's own buttons, so
// what an AI does is what a person would do, and the window shows it.
// The JSON-RPC side is in ./bridge.ts.

import { openForm } from '../state/formFinish';
import { KNOWS_AREAS, solverLabel } from '../ui/SolverPicker';
import { useApp, POSITION_PRESETS, type Mode, type PositionPreset } from '../state/store';
import { LOOKS, type Look } from '../viewer/materials';
import { useSim, sim } from '../sim/simStore';
import { useLibrary, fileSnapshots, library } from '../library/library';
import { isAiWindow } from '../windowScope';
import { bringIn, drawingAlreadyHere, formFileText, formStatus, importProjectParts, readProjectParts } from '../io/simfiles';
import { useSplit, splitIndex, splitField, spanOf, spotText, isSolidMesh } from '../sim/splitRisk';
import { checkSolids, solidSpec, volumeGainPct } from '../model/solids';
import { SOLID_TOOLS } from './solidTools';
import { useSolids } from '../state/solids';
import { buildPieces } from '../model/pieces';
import { boxCenter, boxOf, type Vec2 } from '../model/geometry';
import {
  checkShapes,
  clampHeld,
  displayName,
  isClosed,
  makeLine,
  makeShape,
  groupShapes,
  ungroupShapes,
  roleOf,
  setDimension,
  setPosition,
  setRotation,
  shapeBox,
  withClampHeld,
  withRole,
  worldContours,
  type LineRole,
  type Shape,
} from '../model/shapes';
import { moveShapes, type TreeTarget } from '../model/treeMove';
import { COLLISION_MAX_MM, COLLISION_MIN_MM, DEFAULT_SETTINGS, PRESETS, SOLVERS, toSolverSettings, type InflateSettings } from '../model/presets';
import { solidsWeightKg, weightKg } from '../model/weight';
import { readOutlineText } from '../io/files';
import { shapesFromSvg } from '../io/flatExport';
import { guessChoices } from '../io/lineTypes';
import { applyChoices } from '../ui/LineTypesDialog';
import { fileName, isProjectName, loadProject, newProject, nextRev, saveProjectTo } from '../io/project';
import { applySettings, restoreAll } from '../ui/SnapshotsPanel';
import { BODY_PRESETS, type BodyParams } from '../model/body';
import { STAR_PRESETS, type StarParams } from '../model/star';
import { listFonts, pickFace, textOutlineByLetter } from '../io/fonts';
import { spaceLetters } from '../model/text';
import { alignSelection, type Align } from '../model/transform';
import { multiply, translate } from '../model/geometry';
import { newId } from '../model/shapes';
import { DEFAULT_FINISH_OPTS, METALS } from '../viewer/materials';
import { PATTERNS } from '../viewer/patterns';
import { EXPORT_TOOLS } from './exportTools';
import { appHooks, mayChangeView, personActive, useAiControl } from './hooks';

const MODE_NAME: Record<string, string> = { shape: 'Draw', inflate: 'Inflate', snapshots: 'Forms', render: 'Scenes' };
import { board } from '../editor/Editor2D';
import { lastRunInputs, startInflate } from '../ui/InflatePanel';
import { SCENE_TOOLS } from './sceneTools';
import { setAiPaused } from './bridge';
import { DEV_TOOLS } from './devTools';
import { endDrawIn, noteRunStopped, startDrawIn, stopDrawIn } from '../sim/drawInRun';
import { meshCheck, meshCheckView, strokeAdvice, strokeHeights, type MeshCheck, type StrokeResult } from './meshJudge';
import { viewBridge } from '../viewer/viewBridge';
import { scenes, useScenes } from '../state/scenes';

export type ToolOut = unknown;

export interface Tool {
  /** read: changes nothing; change: changes the drawing / settings / view (undo or set back);
   *  destructive: replaces the open project or writes over files. */
  kind?: 'read' | 'change' | 'destructive';
  /** Testing aids, listed only in development builds or with the debug switch. */
  debug?: boolean;
  name: string;
  title: string;
  description: string;
  input: { type: 'object'; properties: Record<string, unknown>; required?: string[]; additionalProperties?: boolean };
  run: (args: any) => Promise<ToolOut>;
}

// ── Helpers ──────────────────────────────────────────────────────────────

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor(pred: () => boolean, timeoutMs: number, stepMs = 100): Promise<boolean> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (pred()) return true;
    await sleep(stepMs);
  }
  return pred();
}

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

const r1 = (v: number) => Math.round(v * 10) / 10;
const r2 = (v: number) => Math.round(v * 100) / 100;
const LAYERS: LineRole[] = ['outline', 'weld', 'clamp', 'construction'];

function shapeById(id: string): Shape {
  const s = useApp.getState().shapes.find((x) => x.id === id);
  if (!s) throw new Error(`No shape with id ${id}. Call get_state for the ids.`);
  return s;
}

function describe(s: Shape) {
  const b = shapeBox(s);
  const layer = roleOf(s);
  const closed = isClosed(s);
  return {
    id: s.id,
    name: displayName(s),
    kind: s.kind,
    layer,
    closed,
    ...(layer === 'weld' && closed ? { inflate: !s.flat } : {}),
    ...(layer === 'clamp' ? { top: clampHeld(s).top, bottom: clampHeld(s).bottom, hole: !!s.clampHole } : {}),
    ...(s.hidden ? { hidden: true } : {}),
    ...(s.group ? { group: s.group } : {}),
    centre: boxCenter(b).map(r1),
    size: [r1(b.maxX - b.minX), r1(b.maxY - b.minY)],
    rotation: r1(s.rotation),
  };
}

/** The tree's order: each layer, newest first (as the Shapes list shows it). */
function treeOrder() {
  const shapes = useApp.getState().shapes;
  return Object.fromEntries(LAYERS.map((l) => [l, [...shapes].reverse().filter((s) => roleOf(s) === l).map((s) => s.id)]));
}

function report() {
  const st = useApp.getState();
  return buildPieces(st.shapes, st.hiddenRoles);
}

async function setMode(mode: Mode) {
  if (useApp.getState().mode === mode) return;
  mayChangeView(`Switching to the ${MODE_NAME[mode] ?? mode} tab`);
  useApp.getState().setMode(mode);
  await sleep(150);
}

/** Show a tab only to keep the person in the picture: skipped (not refused) while they're using the window. */
async function showMode(mode: Mode) {
  if (useApp.getState().mode === mode || personActive()) return;
  useApp.getState().setMode(mode);
  await sleep(150);
}

/** Apply the per-shape options given to add_shape / set_shape. */
function applyOptions(s: Shape, a: any): Shape {
  let out = s;
  if (a.layer) {
    if (!LAYERS.includes(a.layer)) throw new Error(`layer must be one of ${LAYERS.join(', ')}.`);
    if ((a.layer === 'outline' || a.layer === 'clamp') && !isClosed(out)) throw new Error(`An open line can't be on the ${a.layer} layer.`);
    out = withRole(out, a.layer);
  }
  if (typeof a.name === 'string') out = { ...out, name: a.name };
  if (typeof a.inflate === 'boolean') out = { ...out, flat: !a.inflate || undefined };
  if (typeof a.top === 'boolean' || typeof a.bottom === 'boolean') {
    const h = clampHeld(out);
    const top = a.top ?? h.top;
    const bottom = a.bottom ?? h.bottom;
    if (!top && !bottom) throw new Error('A clamp needs at least one of top / bottom.');
    out = withClampHeld(withClampHeld(out, 'top', true), 'bottom', true);
    if (!top) out = withClampHeld(out, 'top', false);
    if (!bottom) out = withClampHeld(out, 'bottom', false);
  }
  if (typeof a.hole === 'boolean') out = { ...out, clampHole: a.hole || undefined };
  if (typeof a.hidden === 'boolean') out = { ...out, hidden: a.hidden || undefined };
  if (typeof a.width === 'number') out = setDimension(out, 'x', a.width, false);
  if (typeof a.height === 'number') out = setDimension(out, 'y', a.height, false);
  if (typeof a.rotation === 'number') out = setRotation(out, a.rotation);
  if (typeof a.x === 'number') out = setPosition(out, 'x', a.x);
  if (typeof a.y === 'number') out = setPosition(out, 'y', a.y);
  return out;
}

/** A new shape from add_shape's arguments. */
function newShape(a: any): Shape {
  const at: Vec2 = [a.x ?? 0, a.y ?? 0];
  const w = a.width ?? a.diameter ?? 100;
  const h = a.height ?? a.diameter ?? w;
  const kind: string = a.kind;
  let s: Shape;
  switch (kind) {
    case 'rect':
    case 'ellipse':
    case 'diamond':
    case 'triangle':
      s = makeShape(kind, at, { w, h });
      break;
    case 'circle':
      s = makeShape('circle', at, { w: a.diameter ?? w, h: a.diameter ?? w });
      break;
    case 'pill':
      s = makeShape('pill', at, { w, h, radius: a.corner_radius ?? Math.min(w, h) / 2 });
      break;
    case 'polygon':
      s = makeShape('polygon', at, { sides: a.sides ?? 6, radius: a.radius ?? w / 2 });
      break;
    case 'line': {
      const p = a.points as Vec2[] | undefined;
      if (!p || p.length !== 2) throw new Error('A line needs points: [[x1,y1],[x2,y2]].');
      s = makeLine(p[0], p[1]);
      break;
    }
    case 'path': {
      const p = a.points as Vec2[] | undefined;
      if (!p || p.length < 2 || !p.every((q) => Array.isArray(q) && q.length === 2 && q.every(Number.isFinite))) throw new Error('A path needs points: [[x,y], …] (2 or more).');
      const c = boxCenter(boxOf(p));
      s = makeShape('path', c, { contours: [{ closed: a.closed !== false, pts: p.map(([x, y]) => [x - c[0], y - c[1]] as Vec2) }], name: 'Path' });
      break;
    }
    case 'egg': {
      const pre = BODY_PRESETS.find((b) => b.name.toLowerCase() === String(a.preset ?? 'egg').toLowerCase());
      if (!pre) throw new Error(`egg preset must be one of ${BODY_PRESETS.map((b) => b.name).join(', ')}.`);
      const body: BodyParams = structuredClone(pre.params);
      if (body.segs.length === 1) {
        if (typeof a.height === 'number') body.segs[0].len = a.height;
        if (typeof a.width === 'number') body.segs[0].width = a.width;
        if (typeof a.egg === 'number') body.segs[0].egg = Math.max(-1, Math.min(1, a.egg));
      }
      s = makeShape('body', [0, 0], { body, name: body.segs.length === 1 ? 'Egg' : `Body (${body.segs.length} parts)` });
      s = setPosition(setPosition(s, 'x', at[0]), 'y', at[1]);
      return applyOptions(s, { ...a, width: undefined, height: undefined, x: undefined, y: undefined });
    }
    case 'star': {
      const pre = STAR_PRESETS.find((b) => b.name.toLowerCase() === String(a.preset ?? 'pebble').toLowerCase());
      if (!pre) throw new Error(`star preset must be one of ${STAR_PRESETS.map((b) => b.name).join(', ')}.`);
      const st: StarParams = { ...pre };
      const o = (a.star ?? {}) as Record<string, unknown>;
      const keys: Record<string, keyof StarParams> = { points: 'points', inner: 'inner', edge: 'edge', curvature: 'curvature', tip_round: 'tipRound', valley_round: 'valleyRound', variation: 'variation', seed: 'seed' };
      for (const [k, v] of Object.entries(o)) {
        if (!keys[k]) throw new Error(`star options: ${Object.keys(keys).join(', ')}.`);
        (st as any)[keys[k]] = v;
      }
      if (typeof a.diameter === 'number') st.size = a.diameter;
      s = makeShape('star', at, { star: st, name: st.name });
      return applyOptions(s, { ...a, x: undefined, y: undefined });
    }
    default:
      throw new Error('kind must be rect, circle, ellipse, polygon, triangle, diamond, pill, egg, star, text, line or path.');
  }
  // Size and place came from makeShape; the rest (line type, ticks, turn) here.
  const { width: _w, height: _h, x: _x, y: _y, ...rest } = a;
  return applyOptions(s, rest);
}

/** add_shape kind text: the Text tool's outline from a font on this computer. */
async function textShape(a: any): Promise<Shape> {
  const text = String(a.text ?? '').trim();
  if (!text) throw new Error('kind text needs text.');
  const fonts = await listFonts();
  const want = String(a.font ?? 'Arial').toLowerCase();
  const fam = fonts.find((f) => f.name.toLowerCase() === want) ?? fonts.find((f) => f.name.toLowerCase().startsWith(want));
  if (!fam) throw new Error(`No font “${a.font}” on this computer. Some: ${fonts.slice(0, 20).map((f) => f.name).join(', ')}.`);
  const bold = a.bold !== false;
  const face = pickFace(fam, bold) ?? pickFace(fam, false);
  if (!face) throw new Error(`The font ${fam.name} has no usable face.`);
  const cap = typeof a.height === 'number' ? a.height : 300;
  const outline = await textOutlineByLetter(face, text, cap);
  if (!outline.contours.flat().length) throw new Error('That text made no outline.');
  const raw = outline.contours.map((pts) => ({ closed: true, pts }));
  const spacing = outline.letters && typeof a.spacing === 'number' ? a.spacing : 0;
  const contours = spaceLetters(raw, outline.letters ?? raw.map(() => 0), spacing);
  const s = makeShape('text', [a.x ?? 0, a.y ?? 0], { contours, text: { text, family: fam.name, bold: !!pickFace(fam, bold) && bold, cap, spacing, letters: outline.letters }, name: `Text “${text}”` });
  return applyOptions(s, { ...a, width: undefined, height: undefined, x: undefined, y: undefined });
}

// ── Finish of the piece (the Inflate left palette) ───────────────────────

/** set_view finish: the options the left palette sets, by their own names. */
function applyFinish(f: Record<string, unknown>) {
  const st = useApp.getState();
  const patch: Record<string, unknown> = {};
  const known = new Set([...Object.keys(DEFAULT_FINISH_OPTS), 'metal', 'weather', 'weldMethod']);
  for (const [k, v] of Object.entries(f)) {
    if (k === 'pvd_colour') {
      if (typeof v !== 'string' || !/^#[0-9a-f]{6}$/i.test(v)) throw new Error('pvd_colour must be #rrggbb.');
      st.setPvdColor(v);
    } else if (k === 'two_tone') {
      const t = v as { face?: string; edge?: string };
      st.setBeetle(t.face ?? st.beetleFace, t.edge ?? st.beetleEdge);
    } else if (known.has(k)) patch[k] = v;
    else throw new Error(`Unknown finish option ${k}. Known: pvd_colour, two_tone {face, edge}, ${[...known].join(', ')}.`);
  }
  if (patch.metal !== undefined && !METALS.some((m) => m.id === patch.metal)) throw new Error(`metal must be one of ${METALS.map((m) => m.id).join(', ')}.`);
  if (patch.coat !== undefined && patch.coat !== null && !['pvd', 'iridescent', 'heat', 'powder', 'candy'].includes(String(patch.coat))) throw new Error('coat is pvd, iridescent, heat, powder, candy or null (bare).');
  if (patch.pattern !== undefined && patch.pattern !== null) {
    const pat = PATTERNS.find((x) => x.id === patch.pattern);
    if (!pat) throw new Error(`pattern must be one of ${PATTERNS.map((x) => x.id).join(', ')} or null.`);
    if (patch.patternSize === undefined) patch.patternSize = pat.size;
  }
  if (patch.weldRev !== undefined && !['A', 'B', 'C', 'D'].includes(String(patch.weldRev))) throw new Error('weldRev (weld style) is A, B, C or D.');
  if (patch.weldMethod === 'original') patch.weldMethod = 'shading';
  if (patch.weldMethod !== undefined && !['shading', 'wrapped'].includes(String(patch.weldMethod))) throw new Error('weldMethod (how 3D forms draw the weld, saved with each form) is shading (the original) or wrapped.');
  if (Object.keys(patch).length) st.setFinishOpts(patch as any);
}

// ── Pictures ─────────────────────────────────────────────────────────────

const STYLE_PROPS = ['fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-opacity', 'stroke-linecap', 'stroke-linejoin', 'opacity', 'display', 'visibility', 'font-family', 'font-size', 'font-weight', 'paint-order', 'vector-effect', 'filter'];

function backgroundOf(el: Element | null): string {
  for (let e = el; e; e = e.parentElement) {
    const c = getComputedStyle(e).backgroundColor;
    if (c && c !== 'transparent' && !/rgba\(.*,\s*0\)$/.test(c)) return c;
  }
  return '#060708';
}

async function canvasFromSvg(svg: SVGSVGElement): Promise<HTMLCanvasElement> {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  const src = [svg, ...Array.from(svg.querySelectorAll('*'))];
  const dst = [clone, ...Array.from(clone.querySelectorAll('*'))];
  src.forEach((el, i) => {
    const cs = getComputedStyle(el);
    const style = STYLE_PROPS.map((p) => {
      const v = cs.getPropertyValue(p);
      return v && p !== 'filter' ? `${p}:${v}` : '';
    })
      .filter(Boolean)
      .join(';');
    (dst[i] as Element).setAttribute('style', style);
  });
  const w = svg.clientWidth || Number(svg.getAttribute('width'));
  const h = svg.clientHeight || Number(svg.getAttribute('height'));
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', String(w));
  clone.setAttribute('height', String(h));
  const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  bg.setAttribute('width', '100%');
  bg.setAttribute('height', '100%');
  bg.setAttribute('fill', backgroundOf(svg));
  clone.insertBefore(bg, clone.firstChild);
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    c.getContext('2d')!.drawImage(img, 0, 0);
    return c;
  } finally {
    URL.revokeObjectURL(url);
  }
}

type Format = 'png' | 'jpeg';

function shrink(c: HTMLCanvasElement, longSide: number, format: Format): string {
  const k = Math.min(1, longSide / Math.max(c.width, c.height, 1));
  const t = document.createElement('canvas');
  t.width = Math.max(1, Math.round(c.width * k));
  t.height = Math.max(1, Math.round(c.height * k));
  const g = t.getContext('2d')!;
  // The 3D canvas is see-through where there's no piece: give it the view's background.
  g.fillStyle = backgroundOf(c);
  g.fillRect(0, 0, t.width, t.height);
  g.drawImage(c, 0, 0, t.width, t.height);
  return t.toDataURL(`image/${format}`, 0.85).split(',')[1];
}

/** What the last 3D picture showed (the full-quality still frame, or the quick preview). */
let pictureNote = '';

/** Scenes and Forms: the full-quality still frame (lighting at double sharpness,
 *  shadows and depth), once the view has made it; null if it isn't made in time
 *  (session 47: the AI's pictures showed only the quick preview, never the shadows). */
async function stillFrame(timeoutMs: number): Promise<HTMLCanvasElement | null> {
  const badge = document.querySelector('.viewport3d .hq-badge') as HTMLElement | null;
  if (!badge) return null;
  const ready = () => badge.style.display !== 'none' && badge.textContent === 'Full quality';
  const t0 = performance.now();
  while (!ready() && performance.now() - t0 < timeoutMs) await sleep(100);
  if (!ready()) return null;
  const shot = document.querySelector('.viewport3d .dof-shot') as HTMLElement | null;
  if (shot && shot.style.display !== 'none') {
    const c = shot.querySelector('canvas');
    if (c) return c;
    const img = shot.querySelector('img') as HTMLImageElement | null;
    if (img?.src && img.style.display !== 'none') {
      await img.decode().catch(() => undefined);
      const c2 = document.createElement('canvas');
      c2.width = img.naturalWidth;
      c2.height = img.naturalHeight;
      c2.getContext('2d')!.drawImage(img, 0, 0);
      return c2;
    }
  }
  // No layers over it (shadows off): the full-quality frame is on the view itself.
  return document.querySelector('.viewport3d canvas') as HTMLCanvasElement | null;
}

async function picture(view: 'board' | '3d' | 'window', longSide: number, format: Format, quality: 'full' | 'quick' = 'full'): Promise<string> {
  pictureNote = '';
  if (view === 'window') {
    // The whole app window as Windows draws it (dialogs, panels, everything).
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    await sleep(150);
    const buf = new Uint8Array(await invoke<ArrayBuffer>('mcp_grab_window'));
    const dv = new DataView(buf.buffer, buf.byteOffset);
    const w = dv.getUint32(0, true);
    const h = dv.getUint32(4, true);
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(buf.buffer, buf.byteOffset + 8, w * h * 4), w, h), 0, 0);
    return shrink(c, longSide, format);
  }
  if (view === 'board') {
    await setMode('shape');
    await sleep(200);
    const svg = document.querySelector('[data-testid=editor2d] svg') as SVGSVGElement | null;
    if (!svg) throw new Error('The Draw board is not on screen.');
    return shrink(await canvasFromSvg(svg), longSide, format);
  }
  if (useApp.getState().mode === 'shape') await setMode('inflate');
  // Two frames so the 3D view has drawn what's current.
  // A moment for the 3D view to catch up (a new position re-frames over a few frames).
  await sleep(500);
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const mode = useApp.getState().mode;
  if (quality === 'full' && (mode === 'render' || mode === 'snapshots')) {
    const still = await stillFrame(15000);
    if (still) {
      pictureNote = 'The full-quality frame: lighting at double sharpness with shadows and depth (as Render, without its supersampling).';
      return shrink(still, longSide, format);
    }
    pictureNote = 'The quick preview: the full-quality frame was not made within 15 s (the view kept changing, or it is paused).';
  } else if (mode === 'render' || mode === 'snapshots') pictureNote = 'The quick preview (no shadows between items): quality "full" waits for the full-quality frame.';
  const c = document.querySelector('.viewport3d canvas') as HTMLCanvasElement | null;
  if (!c) throw new Error('The 3D view is not on screen.');
  return shrink(c, longSide, format);
}

// ── Results ──────────────────────────────────────────────────────────────

function results() {
  const s = useSim.getState();
  const st = useApp.getState();
  const info = s.infos[s.current] ?? s.infos[s.infos.length - 1] ?? null;
  const rep = report();
  const out: Record<string, unknown> = {
    status: s.status,
    solver: `${solverLabel(st.settings.solver, st.settings.solverRev)} (${st.settings.solver}${st.settings.solver === 'fast' || st.settings.solver === 'steel' ? ` Rev ${st.settings.solverRev}` : ''})`,
    frames: s.frames.length,
    weight_kg: r2(useSolids.getState().dim === '3d' ? solidsWeightKg(useSolids.getState().solids, st.settings.thicknessMm) : weightKg(rep.pieces, st.settings.thicknessMm)),
  };
  if (s.error) out.error = s.error;
  if (s.refMessage) out.reference_message = s.refMessage;
  if (info) {
    Object.assign(out, {
      frame: info.frame,
      pressure: r1(info.pressure),
      height_mm: r1(info.heightMm),
      volume_l: r2(info.volumeMl / 1000),
      on_plates_pct: r1(info.contactFraction * 100),
      max_stretch_pct: r1(info.maxStretchPct),
      settled: info.status === 'settled',
    });
    // s67: the form passed its limit (solids on Fast).
    const last = s.infos[s.infos.length - 1];
    if (last?.limitFrame != null)
      out.limit = last.limitPeak != null
        ? `Stopped at the limit: would not hold ${st.settings.pressure}; the pressure peaked at ${r1(last.limitPeak)} (frame ${last.limitFrame}), then fell while the form kept swelling. Real steel would split there.`
        : last.atLimit
        ? `Stopped at the limit: would not hold ${st.settings.pressure}, eased to ${r1(last.pressure)} (the most this form holds; from frame ${last.limitFrame}).`
        : `Passed its limit at frame ${last.limitFrame} and ran on: real steel would likely split there (stopAtLimit off).`;
    // s52 newcomer: a 40 mm target gave 14.4 mm with no word why (pressure already at its top).
    const set = st.settings;
    if (set.inflateBy === 'height' && info.status === 'settled' && info.heightMm < 0.9 * set.heightMm && info.pressure >= 99.5)
      out.height_note = `Target ${set.heightMm} mm not reached: the pressure is at its top (100). A thinner sheet (thicknessMm) or a bigger piece rises more.`;
  }
  const frame = s.frames[s.current] ?? s.frames[s.frames.length - 1];
  if (s.mesh && frame && s.frames[0]) {
    try {
      const ix = splitIndex(s.mesh, spanOf(s.frames[0]), s.frames[0]);
      const f = splitField(ix, frame);
      out.split_risk = {
        max: r2(f.max),
        verdict: f.max >= 1 ? 'red: likely to split' : f.max >= 0.66 ? 'amber: working hard' : 'green',
        ...(f.worst ? { worst: spotText(f.worst, st.settings.thicknessMm) } : {}),
      };
    } catch {
      /* no field yet */
    }
  }
  // Solids (2.0): Volume gain over the solids as drawn, as the bottom bar shows it.
  if (s.mesh && info && isSolidMesh(s.mesh)) {
    const gain = volumeGainPct(useSolids.getState().runVolumeMm3, info.volumeMl);
    if (gain != null) out.volume_gain_pct = r1(gain);
  }
  const alert = useSplit.getState().live;
  if (alert) out.split_alert = spotText(alert.spot, st.settings.thicknessMm);
  const changed = changedSinceRun();
  if (changed.length) out.changed_since_run = changed;
  try {
    const strokes = strokeView();
    if (strokes) {
      const why = strokeAdvice(strokes);
      out.narrow_strokes = { pieces: strokes, note: 'roundness 1 = a fully round section (a strip w wide rises w/π per sheet); tips at sharp corners left out.', ...(why ? { advice: why } : {}) };
    }
  } catch {
    /* no judgement this time */
  }
  if (s.status === 'running' || s.status === 'meshing') out.progress = progress();
  return out;
}

/** When the current run started (its mesh arrived). */
let runStart = Date.now();
useSim.subscribe((s, prev) => {
  if (s.meshVersion !== prev.meshVersion) runStart = Date.now();
});

/** How fast the run is going and how much it still changes. */
function progress() {
  const infos = useSim.getState().infos;
  const elapsed = (Date.now() - runStart) / 1000;
  const last = infos[infos.length - 1];
  const back = infos[Math.max(0, infos.length - 11)];
  const pct = (a: number, b: number) => (Math.abs(b) > 1e-9 ? r2((100 * (a - b)) / Math.abs(b)) : 0);
  return {
    elapsed_s: r1(elapsed),
    frames_per_s: r2(infos.length / Math.max(elapsed, 0.1)),
    ...(last && back && last !== back ? { volume_change_last_10_frames_pct: pct(last.volumeMl, back.volumeMl), height_change_last_10_frames_pct: pct(last.heightMm, back.heightMm) } : {}),
  };
}

/** What differs from the inputs of the piece on screen (settings, drawing). */
function changedSinceRun(): string[] {
  const last = lastRunInputs();
  if (!last || useSim.getState().source !== 'live' || !useSim.getState().frames.length) return [];
  const out: string[] = [];
  const a = toSolverSettings(last.settings) as Record<string, unknown>;
  const b = toSolverSettings(useApp.getState().settings) as Record<string, unknown>;
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) out.push(`setting ${k}`);
  if (last.piecesKey !== JSON.stringify(report().pieces)) out.push('drawing');
  return out;
}

/** Point-in-polygon (even-odd). */
function inside(p: Vec2, poly: Vec2[]): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

/** Distance from a point to a loop's edge. */
function edgeDist(p: Vec2, poly: Vec2[]): number {
  let d = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[j];
    const [bx, by] = poly[i];
    const vx = bx - ax, vy = by - ay;
    const t = Math.max(0, Math.min(1, ((p[0] - ax) * vx + (p[1] - ay) * vy) / (vx * vx + vy * vy || 1)));
    d = Math.min(d, Math.hypot(p[0] - ax - t * vx, p[1] - ay - t * vy));
  }
  return d;
}

function loopsOf(id: string): Vec2[][] {
  return worldContours(shapeById(id))
    .filter((c) => c.closed)
    .map((c) => c.pts);
}

/** Heights of the sheet inside a shape (less some), per sheet, on the shown frame. */
function measure(id: string, exclude: string[], inset: number) {
  const s = useSim.getState();
  const frame = s.frames[s.current] ?? s.frames[s.frames.length - 1];
  if (!s.mesh || !frame || !s.frames[0]) throw new Error('Nothing inflated yet: run inflate first.');
  const flat = s.frames[0];
  const n = s.mesh.vertexCount;
  // The mesh is in drawing millimetres, or shifted: line its box up with the pieces'.
  const pieces = report().pieces;
  const pb = boxOf(pieces.flatMap((p) => p.outer));
  let fx0 = Infinity, fy0 = Infinity, fx1 = -Infinity, fy1 = -Infinity;
  for (let i = 0; i < n; i++) {
    fx0 = Math.min(fx0, flat[3 * i]);
    fx1 = Math.max(fx1, flat[3 * i]);
    fy0 = Math.min(fy0, flat[3 * i + 1]);
    fy1 = Math.max(fy1, flat[3 * i + 1]);
  }
  const dx = (pb.minX + pb.maxX) / 2 - (fx0 + fx1) / 2;
  const dy = (pb.minY + pb.maxY) / 2 - (fy0 + fy1) / 2;
  const top = new Uint8Array(n);
  for (let t = 0; t < s.mesh.topTriangles; t++) for (let k = 0; k < 3; k++) top[s.mesh.indices[3 * t + k]] = 1;
  const inLoops = loopsOf(id);
  const outLoops = exclude.flatMap(loopsOf);
  const acc = { top: [] as number[], bottom: [] as number[] };
  for (let i = 0; i < n; i++) {
    if (s.mesh.weld[i]) continue;
    const p: Vec2 = [flat[3 * i] + dx, flat[3 * i + 1] + dy];
    if (!inLoops.some((l) => inside(p, l)) || outLoops.some((l) => inside(p, l))) continue;
    if (inset > 0 && [...inLoops, ...outLoops].some((l) => edgeDist(p, l) < inset)) continue;
    (top[i] ? acc.top : acc.bottom).push(frame[3 * i + 2]);
  }
  const stats = (z: number[]) =>
    z.length ? { points: z.length, min_z: r2(Math.min(...z)), max_z: r2(Math.max(...z)), mean_z: r2(z.reduce((a, b) => a + b, 0) / z.length) } : { points: 0 };
  return { shape: displayName(shapeById(id)), excluded: exclude.length, inset_mm: inset, top_sheet: stats(acc.top), bottom_sheet: stats(acc.bottom), note: 'z in mm from the weld plane (top sheet up, bottom sheet down)' };
}

// ── Settings ─────────────────────────────────────────────────────────────

function settingsView() {
  const st = useApp.getState();
  const s = st.settings;
  return {
    preset: PRESETS.find((p) => p.id === st.presetId)?.name ?? 'Custom',
    solver: s.solver,
    // Only Fast and Steel have revisions; another solver's leftover Rev means nothing.
    ...(s.solver === 'steel' || s.solver === 'fast' ? { solverRev: s.solverRev } : {}),
    ...((s.solver === 'fast' || s.solver === 'steel') && s.solverRev === 'C' ? { collisionLimitMm: s.collisionLimitMm } : {}),
    ...(s.solver === 'fast' || s.solver === 'steel' || s.solver === 'reference' ? { stopAtLimit: s.stopAtLimit !== false } : {}),
    quality: s.quality,
    inflateBy: s.inflateBy,
    pressure: s.pressure,
    heightMm: s.heightMm,
    thicknessMm: s.thicknessMm,
    character: s.character,
    platesOn: s.platesOn,
    plateThicknessMm: s.plateThicknessMm,
    plateOffsetMm: s.plateOffsetMm,
    clampTopRadiusMm: s.clampTopRadiusMm,
    clampBottomRadiusMm: s.clampBottomRadiusMm,
    material: s.material,
    seed: s.seed,
  };
}

function setSettings(patch: Record<string, unknown>) {
  const clean: Partial<InflateSettings> = {};
  const bad: string[] = [];
  for (const [k, v] of Object.entries(patch)) {
    if (!(k in DEFAULT_SETTINGS) || k === 'pressureCurve') {
      bad.push(k);
      continue;
    }
    const want = typeof (DEFAULT_SETTINGS as any)[k];
    if (typeof v !== want) throw new Error(`${k} should be a ${want}.`);
    (clean as any)[k] = v;
  }
  // s52 newcomer: heightMm alone did nothing (inflateBy stayed pressure). Giving one picks the mode.
  if (clean.inflateBy === undefined) {
    if (clean.heightMm !== undefined && clean.pressure === undefined) clean.inflateBy = 'height';
    else if (clean.pressure !== undefined && clean.heightMm === undefined) clean.inflateBy = 'pressure';
  }
  if (bad.length) throw new Error(`Unknown settings: ${bad.join(', ')}. Known: ${Object.keys(DEFAULT_SETTINGS).filter((k) => k !== 'pressureCurve').join(', ')}.`);
  if (clean.solver && !SOLVERS.some((o) => o.id === clean.solver && o.ready)) throw new Error(`solver must be one of ${SOLVERS.map((o) => o.id).join(', ')}.`);
  if (clean.solverRev && !['B', 'C'].includes(clean.solverRev)) throw new Error('solverRev must be B (V2) or C (V2 + collisions). A (V1) was removed in session 43.');
  // As the solver list: flat or clamp areas only on Fast and Steel (the app
  // would otherwise switch back to Fast without saying).
  if (clean.solver && !KNOWS_AREAS.includes(clean.solver) && report().pieces.some((p) => (p.flats?.length ?? 0) > 0 || (p.clamps?.length ?? 0) > 0))
    throw new Error(`${clean.solver} can't solve flat or clamp areas yet (drawn here): use fast or steel, or remove those areas first.`);
  if (clean.pressure !== undefined) clean.pressure = Math.max(0, Math.min(100, clean.pressure));
  if (clean.plateThicknessMm !== undefined) clean.plateThicknessMm = Math.max(0, clean.plateThicknessMm);
  if (clean.collisionLimitMm !== undefined) clean.collisionLimitMm = Math.max(COLLISION_MIN_MM, Math.min(COLLISION_MAX_MM, clean.collisionLimitMm));
  // A fillet given by number is the AI's own (no longer follows the thickness); weldFilletSet: false links it again.
  if (clean.weldFilletMm !== undefined && clean.weldFilletSet === undefined) clean.weldFilletSet = true;
  useApp.getState().updateSettings(clean);
}

// ── Inflating ────────────────────────────────────────────────────────────

export interface WaitOpts {
  /** Treat the run as done once volume and height change less than this (%) over `steady_frames`. */
  steady_pct?: number;
  steady_frames?: number;
  /** Stop the run when it is steady (default true), so it shows as settled. */
  stop_when_steady?: boolean;
}

/** Steady: the last `n` frames changed volume and height by less than `pct` %,
 *  and the pressure has stopped rising. */
function isSteady(pct: number, n: number): boolean {
  const infos = useSim.getState().infos;
  if (infos.length < n + 5) return false;
  const a = infos[infos.length - 1 - n];
  const b = infos[infos.length - 1];
  const rel = (x: number, y: number) => (Math.abs(y - x) / Math.max(Math.abs(y), 1e-6)) * 100;
  return rel(a.volumeMl, b.volumeMl) < pct && rel(a.heightMm, b.heightMm) < pct && rel(a.pressure, b.pressure) < pct;
}

export async function waitSettled(seconds: number, o: WaitOpts = {}) {
  const t0 = Date.now();
  const pct = o.steady_pct ?? 0.5;
  const n = Math.max(5, Math.round(o.steady_frames ?? 30));
  let by: 'solver' | 'steady' | null = null;
  const done = () => {
    if (useAiControl.getState().paused) return true;
    const st = useSim.getState().status;
    if (st === 'settled' || st === 'error' || st === 'idle' || st === 'paused') {
      by ??= 'solver';
      return true;
    }
    if (pct > 0 && st === 'running' && isSteady(pct, n)) {
      by = 'steady';
      return true;
    }
    return false;
  };
  const ok = await waitFor(done, Math.max(0, seconds) * 1000, 250);
  if (by === 'steady' && o.stop_when_steady !== false) sim.stop();
  // Give the finisher a moment so a form saved next keeps the smooth mesh.
  if (ok) await sleep(400);
  if (useAiControl.getState().paused) {
    return { waited_s: r1((Date.now() - t0) / 1000), finished: false, paused: 'The person switched Pause on (the run is paused too): stop here and wait until they carry on (they switch it back, or tell you in chat: then resume_control). Then call wait_until_settled to let the run finish before using it.', ...results() };
  }
  return {
    waited_s: r1((Date.now() - t0) / 1000),
    finished: ok,
    ...(ok
      ? { finished_by: by === 'steady' ? `steady: volume and height changed under ${pct}% over ${n} frames${o.stop_when_steady !== false ? ' (run stopped there)' : ''}` : 'solver settled' }
      : { next: 'Still running: call wait_until_settled to keep waiting, or stop.' }),
    ...results(),
  };
}

/** Press Inflate / Re-run in the app and wait for the new run to begin. */
export async function startRun(patch?: Record<string, unknown>, force?: boolean) {
  const rep = report();
  // 3D Draw on (s67): the solids run, checked as the Inflate button checks them.
  const solids3d = useSolids.getState().dim === '3d';
  if (solids3d) {
    const st = useSolids.getState();
    const ck = checkSolids(st.solids, st.bodies);
    if (!ck.ok) throw new Error(`The 3D drawing can't inflate: ${ck.message} (solid_list shows the items).`);
  } else if (!rep.pieces.length) throw new Error('No closed outline to inflate: check_drawing says why.');
  // s51: a drawing with crossing welds ran anyway and came out 13.6 mm high for 70, silently.
  if (!solids3d && rep.problems.length && !force)
    throw new Error(`The drawing isn't ready (weld check): ${rep.problems.slice(0, 5).map((p) => `${p.message} [${p.shapeId}]`).join('; ')}${rep.problems.length > 5 ? ` and ${rep.problems.length - 5} more` : ''}. Fix it (check_drawing shows where) or pass force: true to run anyway.`);
  // Hold the panel's own re-run while settings and tab change, so this is the one run.
  appHooks.holdRerunUntil = Date.now() + 5000;
  try {
    if (patch) setSettings(patch);
    // Shown in Inflate if the person isn't using the window; otherwise it runs
    // in the background and they stay where they are (session 37, Guy).
    await showMode('inflate');
    const st = useSim.getState().status;
    if (st === 'running' || st === 'paused' || st === 'meshing') sim.stop();
    const meshBefore = useSim.getState().meshVersion;
    startInflate(report().pieces, useApp.getState().settings, true);
    await waitFor(() => useSim.getState().meshVersion !== meshBefore || useSim.getState().status === 'error', 60000, 100);
  } finally {
    appHooks.holdRerunUntil = 0;
  }
}

const waitProps = {
  steady_pct: { type: 'number', description: 'Count it done once volume and height change less than this % over steady_frames (default 0.5; 0 = wait for the solver itself)' },
  steady_frames: { type: 'number', description: 'Frames for the steady test (default 30)' },
  stop_when_steady: { type: 'boolean', description: 'Stop the run once steady (default true)' },
};

// ── Files ────────────────────────────────────────────────────────────────

/** Line types from layer names in an imported file: "Weld", "Clamp top", "Construction"… */
function rolesFromLabels(shapes: Shape[]): Shape[] {
  return shapes.map((s) => {
    const label = (s.srcLabel ?? '').toLowerCase();
    if (!/clamp/.test(label) || !isClosed(s)) return s;
    let c = withRole(s, 'clamp');
    if (/top/.test(label) && !/bot/.test(label)) c = withClampHeld(c, 'bottom', false);
    else if (/bot/.test(label) && !/top/.test(label)) c = withClampHeld(c, 'top', false);
    if (/hole/.test(label)) c = { ...c, clampHole: true };
    return c;
  });
}

function importText(name: string, text: string, replace: boolean) {
  const st = useApp.getState();
  let added: Shape[];
  // Simflate's own SVG carries the exact shapes (clamps, holes, flats included).
  const own = name.toLowerCase().endsWith('.svg') ? shapesFromSvg(text) : null;
  if (own) {
    added = checkShapes(own).shapes;
  } else {
    const imp = readOutlineText(name, text);
    added = rolesFromLabels(imp.sources.length > 1 ? applyChoices(imp.shapes, guessChoices(imp.sources)) : imp.shapes);
  }
  if (!added.length) throw new Error('Every line was left out: nothing imported.');
  st.commit(replace ? added : [...st.shapes, ...added]);
  st.select(added.map((s) => s.id));
  setTimeout(() => useApp.getState().requestFit(), 0);
  return { imported: added.length, shapes: added.map(describe), check: checkView() };
}

/** The mesh check for the drawing at the chosen mesh (session 41), kept while nothing changes. */
let meshCache: { key: string; check: MeshCheck } | null = null;
function meshNow(): MeshCheck | null {
  const pieces = report().pieces;
  if (!pieces.length) return null;
  const s = useApp.getState().settings;
  const key = JSON.stringify([pieces, s.quality, s.solver]);
  if (meshCache?.key !== key) {
    // X fine is a Steel / Specified geometric mesh; the others run it as Final.
    const eff = (q: typeof s.quality) => q;
    meshCache = { key, check: meshCheck(pieces, s.quality, eff) };
  }
  return meshCache.check;
}

/** After a run: narrow strokes that came out flat (only when the check flagged some). */
function strokeView(): StrokeResult[] | undefined {
  const c = meshNow();
  const s = useSim.getState();
  const frame = s.frames[s.current] ?? s.frames[s.frames.length - 1];
  if (!c || !c.pieces.some((p) => p.verdict === 'too coarse') || !s.mesh || !frame || !s.frames[0]) return undefined;
  const flat = s.frames[0];
  const n = s.mesh.vertexCount;
  const pieces = report().pieces;
  const pb = boxOf(pieces.flatMap((p) => p.outer));
  let fx0 = Infinity, fy0 = Infinity, fx1 = -Infinity, fy1 = -Infinity;
  for (let i = 0; i < n; i++) {
    fx0 = Math.min(fx0, flat[3 * i]);
    fx1 = Math.max(fx1, flat[3 * i]);
    fy0 = Math.min(fy0, flat[3 * i + 1]);
    fy1 = Math.max(fy1, flat[3 * i + 1]);
  }
  const dx = (pb.minX + pb.maxX) / 2 - (fx0 + fx1) / 2;
  const dy = (pb.minY + pb.maxY) / 2 - (fy0 + fy1) / 2;
  const pts = [];
  for (let i = 0; i < n; i++) if (!s.mesh.weld[i]) pts.push({ x: flat[3 * i] + dx, y: flat[3 * i + 1] + dy, z: Math.abs(frame[3 * i + 2]) });
  const rows = strokeHeights(c, pieces, pts);
  return rows.length ? rows : undefined;
}

function checkView() {
  const rep = report();
  const flats = rep.pieces.reduce((a, p) => a + (p.flats?.length ?? 0), 0);
  const clamps = rep.pieces.reduce((a, p) => a + (p.clamps?.length ?? 0), 0);
  return {
    ready: rep.problems.length === 0 && rep.pieces.length > 0,
    pieces: rep.pieces.length,
    cut_outs: rep.pieces.reduce((a, p) => a + p.holes.length, 0),
    flat_loops: flats,
    clamp_areas: clamps,
    problems: rep.problems.map((p) => ({ shape: p.shapeId, message: p.message, ...(p.at ? { at: p.at.map(r1) } : {}) })),
  };
}

// ── The tools ────────────────────────────────────────────────────────────

const num = (description: string) => ({ type: 'number', description });
const str = (description: string) => ({ type: 'string', description });
const bool = (description: string) => ({ type: 'boolean', description });
const layerProp = { type: 'string', enum: LAYERS, description: 'Line type: outline, weld, clamp or construction' };
const shapeOpts = {
  layer: layerProp,
  name: str('Name shown in the Shapes list'),
  inflate: bool('Closed weld loops: false keeps the inside flat (not inflated)'),
  top: bool('Clamps: held by the top plate'),
  bottom: bool('Clamps: held by the bottom plate'),
  hole: bool('Clamps: a hole, cut out of the plates it is ticked for'),
  hidden: bool('Hidden: left out when inflating (as Construction), and off the board'),
  rotation: num('Rotation, degrees'),
};

// ── inflate_queue (session 52) ──────────────────────────────────────────
// Jobs one after another in this window (session 51: windows side by side are
// slower than a queue; the native solver uses every core).

interface QueueState {
  jobs: any[];
  rows: Record<string, unknown>[];
  cancel: boolean;
  done: boolean;
  t0: number;
  current?: string;
}
let queue: QueueState | null = null;

function queueView() {
  const q = queue!;
  return {
    done: q.done,
    finished_jobs: q.rows.length,
    jobs: q.jobs.length,
    ...(q.done ? {} : { running: q.current, note: 'Still running: call inflate_queue {} to wait on.' }),
    seconds: r1((Date.now() - q.t0) / 1000),
    rows: q.rows,
  };
}

async function runQueue(q: QueueState, common: Record<string, unknown>, outFolder?: string) {
  const start = { ...useApp.getState().settings };
  const tool = (n: string) => TOOLS.find((t) => t.name === n)!;
  try {
    for (const job of q.jobs) {
      if (q.cancel) {
        q.rows.push({ name: job.name, skipped: 'cancelled' });
        continue;
      }
      q.current = job.name;
      const t1 = Date.now();
      try {
        // No re-run of the panel's own while this job is set up (s52: resetting settings started one 250 ms later, which raced the job's run and stuck it at frame 2).
        appHooks.holdRerunUntil = Date.now() + 15000;
        const st = useApp.getState();
        st.updateSettings(start);
        st.commit([]);
        if (job.shapes) await tool('add_shape').run({ shapes: job.shapes });
        else if (job.svg) await tool('import_svg_text').run({ svg: job.svg });
        else await tool('import_file').run({ path: job.file });
        await startRun({ ...common, ...(job.settings ?? {}) });
        const r: any = await waitSettled(600, { stop_when_steady: true });
        if (!r.finished) sim.stop();
        const saved: any = await tool('save_form').run({ name: job.name, force: true });
        const row: Record<string, unknown> = { name: job.name, form: saved.form, height_mm: r.height_mm, finished: r.finished, seconds: r1((Date.now() - t1) / 1000) };
        if (r.height_note) row.height_note = r.height_note;
        const flat = (r.narrow_strokes?.pieces ?? []).filter((p: any) => p.verdict !== 'fine');
        if (flat.length) row.flat_pieces = flat.map((p: any) => p.piece);
        if (outFolder) {
          const f = fileSnapshots()[fileSnapshots().length - 1];
          if (f) row.file = await invoke<string>('mcp_write_file', { path: `${outFolder.replace(/[\/]+$/, '')}/${f.name.replace(/[\/:*?"<>|]+/g, '-')}.simform`, text: formFileText(f) });
        }
        q.rows.push(row);
      } catch (e) {
        q.rows.push({ name: job.name, error: String((e as Error)?.message ?? e), seconds: r1((Date.now() - t1) / 1000) });
      }
    }
  } finally {
    q.current = undefined;
    q.done = true;
    if (q.rows.some((r) => r.flat_pieces)) q.rows.push({ advice: 'flat_pieces: pieces that stayed flat (see get_results advice: a thinner sheet, or a finer mesh).' });
  }
}

export const TOOLS: Tool[] = [
  {
    name: 'get_state',
    title: 'Read Simflate state',
    description: 'Everything on screen: mode (shape = Draw, inflate, snapshots = Forms, render = Scenes; get_scene for scenes), project, shapes by layer (ids, line type, clamps, holes, eyes, size), hidden layers, selection, the weld check, inflate settings and the run status.',
    input: { type: 'object', properties: {} },
    run: async () => {
      const st = useApp.getState();
      return {
        mode: st.mode,
        draw: useSolids.getState().dim === '3d' ? { dim: '3d', items: useSolids.getState().solids.length + useSolids.getState().bodies.length, note: '3D Draw is on: solid_list shows the 3D drawing; inflate runs it' } : { dim: '2d' },
        project: st.project,
        shapes: st.shapes.map(describe),
        tree: treeOrder(),
        hidden_layers: st.hiddenRoles,
        selected: st.selected,
        check: checkView(),
        settings: settingsView(),
        run: { status: useSim.getState().status, frames: useSim.getState().frames.length },
        forms: fileSnapshots().map((f) => f.name),
        scenes: useScenes.getState().scenes.map((s) => ({ name: s.name, items: s.items.length })),
      };
    },
  },
  {
    name: 'resume_control',
    title: 'Carry on (after Take over)',
    description: 'Hand control back to you after the person switched Pause on in the top bar of Simflate. Call it ONLY when they tell you in chat to carry on or start again; never on your own.',
    input: { type: 'object', properties: {} },
    run: async () => {
      const was = useAiControl.getState().paused;
      await setAiPaused(false);
      return { resumed: was, note: was ? 'You have control again.' : 'You already had control.' };
    },
  },
  {
    name: 'set_mode',
    title: 'Switch tab',
    description: 'Switch the app between Draw (shape), Inflate (inflate), Forms (snapshots) and Scenes (render).',
    input: { type: 'object', properties: { mode: { type: 'string', enum: ['shape', 'inflate', 'snapshots', 'render'] } }, required: ['mode'] },
    run: async ({ mode }) => {
      await setMode(mode);
      return { mode: useApp.getState().mode };
    },
  },
  {
    name: 'new_drawing',
    title: 'New project',
    description: 'Start a fresh, empty, unsaved project (like File → New project). Unsaved changes in the open one are lost unless saved first.',
    input: { type: 'object', properties: { force: bool('Required true if the open project has unsaved changes') } },
    run: async ({ force }) => {
      if (useApp.getState().project.dirty && !force) throw new Error('The open project has unsaved changes. Save it, or call again with force: true.');
      sim.clear();
      await newProject();
      return { ok: true };
    },
  },
  {
    name: 'add_shape',
    title: 'Draw a shape',
    description:
      'Add a shape to the drawing (mm, Y up). rect / ellipse / diamond / triangle / pill: width, height; circle: diameter; polygon: sides, radius; egg: preset (Egg default, Peanut, Ant ...), width, height (its length), egg (-1 … 1 fat end); star (the Pebble / star tool): preset (Pebble default, Starfish, Star), diameter, star {points, inner, edge, curvature, tip_round, valley_round, variation, seed}; text (the Text tool): text, font (a font on this computer, default Arial), bold (default true), height (cap height, mm); line: points [[x1,y1],[x2,y2]] (an open weld line); path: points [[x,y],…], closed (default true; freehand shapes too). x, y place its centre. Closed shapes default to the outline layer, open lines to weld. Several separate closed outlines in one drawing are several pieces inflated together in ONE run (e.g. every letter of a word): faster than one run per piece, and one form instead of many. Many shapes in one call: shapes [{kind, …}, …] (each with the options of one call; one undo step). Returns the new shape with its id (shapes: their ids).',
    input: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['rect', 'circle', 'ellipse', 'polygon', 'triangle', 'diamond', 'pill', 'egg', 'star', 'text', 'line', 'path'] },
        preset: str('egg / star preset name'),
        egg: num('egg: -1 … 1, which end is fatter'),
        star: { type: 'object', description: 'star options: points, inner (%), edge (sharp, rounded, flowing, wavy), curvature, tip_round, valley_round, variation (0 … 100), seed' },
        text: str('text: the letters'),
        spacing: num('text: extra space between letters, mm (letters that touch become one piece)'),
        font: str('text: font family'),
        bold: bool('text: bold (default true)'),
        x: num('Centre x, mm'),
        y: num('Centre y, mm'),
        width: num('mm'),
        height: num('mm'),
        diameter: num('Circle, mm'),
        sides: num('Polygon corners'),
        radius: num('Polygon circumradius, mm'),
        corner_radius: num('Pill corner radius, mm'),
        points: { type: 'array', items: { type: 'array', items: { type: 'number' } }, description: 'line / path points [[x,y],…]' },
        closed: bool('path: a closed loop (default true)'),
        shapes: { type: 'array', items: { type: 'object' }, description: 'Many shapes in one call: each {kind, …} with the options of one call (one undo step)' },
        ...shapeOpts,
      },
    },
    run: async (a) => {
      // s52 newcomer: 10 near-identical add_shape calls for 5 leaves and their midribs.
      const list = (Array.isArray(a.shapes) ? a.shapes : [a]) as Record<string, any>[];
      if (!list.length || list.some((o) => !o || typeof o.kind !== 'string')) throw new Error('Give kind (or shapes: [{kind, …}, …]).');
      const made: Shape[] = [];
      for (const [i, o] of list.entries()) {
        try {
          made.push(o.kind === 'text' ? await textShape(o) : newShape(o));
        } catch (e) {
          throw new Error(list.length > 1 ? `shapes[${i}]: ${(e as Error).message} (nothing added)` : (e as Error).message);
        }
      }
      const st = useApp.getState();
      st.commit([...st.shapes, ...made]);
      st.select(made.map((s) => s.id));
      if (made.length === 1) return { added: describe(made[0]), check: checkView() };
      return { added: made.map((s) => ({ id: s.id, layer: roleOf(s) })), check: checkView() };
    },
  },
  {
    name: 'set_shape',
    title: 'Change a shape',
    description: 'Change one shape: its line type (layer), name, Inflate (weld loops), Top / Bottom / Hole (clamps), eye (hidden), size (width, height), centre (x, y) or rotation. One undo step.',
    input: {
      type: 'object',
      properties: { id: str('Shape id'), x: num('Centre x, mm'), y: num('Centre y, mm'), width: num('mm'), height: num('mm'), ...shapeOpts },
      required: ['id'],
    },
    run: async (a) => {
      const s = shapeById(a.id);
      const next = applyOptions(s, a);
      const st = useApp.getState();
      st.commit(st.shapes.map((x) => (x.id === s.id ? next : x)));
      return { shape: describe(next), check: checkView() };
    },
  },
  {
    name: 'all_to_construction',
    title: 'Set every line to Construction',
    description:
      'Start clean when a drawing has problems from hidden or stacked lines (a messy import): every line becomes Construction (ignored), as the Weld check button does. Then give back the line type of the lines that matter with set_shape layer. One undo step.',
    input: { type: 'object', properties: {} },
    run: async () => {
      const st = useApp.getState();
      const n = st.shapes.filter((s) => roleOf(s) !== 'construction').length;
      st.commit(st.shapes.map((s) => (roleOf(s) === 'construction' ? s : withRole(s, 'construction'))));
      return { changed: n, check: checkView() };
    },
  },
  {
    name: 'delete_shapes',
    title: 'Delete shapes',
    description: 'Delete shapes by id (all of them with all: true).',
    input: { type: 'object', properties: { ids: { type: 'array', items: { type: 'string' } }, all: bool('Delete every shape') } },
    run: async ({ ids, all }) => {
      const st = useApp.getState();
      const gone = all ? st.shapes.map((s) => s.id) : ((ids as string[]) ?? []);
      gone.forEach((id) => all || shapeById(id));
      st.commit(st.shapes.filter((s) => !gone.includes(s.id)));
      st.select([]);
      return { deleted: gone.length, left: useApp.getState().shapes.length };
    },
  },
  {
    name: 'move_shape',
    title: 'Move in the Shapes tree',
    description:
      'What dragging a row in the Shapes tree does: move a line within its layer (reorder) or into another layer (changes its line type). Give layer to drop it on that layer (top of it), or before / after a row id (above / below that row as the list shows it). Open lines cannot go to outline or clamp.',
    input: {
      type: 'object',
      properties: { id: str('Shape id (or ids, comma separated) to move'), layer: layerProp, before: str('Put it above this row'), after: str('Put it below this row') },
      required: ['id'],
    },
    run: async ({ id, layer, before, after }) => {
      const ids = String(id).split(',').map((x) => x.trim());
      ids.forEach(shapeById);
      const target: TreeTarget | null = before ? { id: before, pos: 'before' } : after ? { id: after, pos: 'after' } : layer ? { layer } : null;
      if (!target) throw new Error('Give layer, before or after.');
      const st = useApp.getState();
      const r = moveShapes(st.shapes, ids, target);
      if (!r) throw new Error("That move isn't allowed (an open line can't go to Outline or Clamps, or the target is one of the lines moved).");
      st.commit(r.shapes);
      st.select(r.moved);
      return { moved: r.moved.map((m) => describe(shapeById(m))), tree: treeOrder() };
    },
  },
  {
    name: 'ui_drag_row',
    title: 'Drag a tree row (in the window)',
    description:
      'Fire a real drag and drop inside the app window on the Shapes tree: from the row of shape id onto a layer heading (layer) or onto another row (onto, landing above it with pos before, below with after). Tests the tree itself; move_shape is the direct way. Switches to Draw.',
    input: {
      type: 'object',
      properties: { id: str('Shape id of the row to drag'), layer: layerProp, onto: str('Row (shape id) to drop on'), pos: { type: 'string', enum: ['before', 'after'] } },
      required: ['id'],
    },
    run: async ({ id, layer, onto, pos = 'before' }) => {
      await setMode('shape');
      await sleep(200);
      const q = (sel: string) => document.querySelector(sel) as HTMLElement | null;
      const from = q(`.tree-row[data-shape-id="${id}"]`);
      if (!from) throw new Error('That row is not in the Shapes tree (is its layer collapsed?).');
      if (!layer && !onto) throw new Error('Give layer or onto (a row id).');
      const dt = new DataTransfer();
      const fire = (el: HTMLElement, type: string, y?: number) => {
        const r = el.getBoundingClientRect();
        el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.left + r.width / 2, clientY: y ?? r.top + r.height / 2 }));
      };
      const tick = () => new Promise((r) => setTimeout(r, 60));
      const before = JSON.stringify(treeOrder());
      fire(from, 'dragstart');
      await tick();
      // An empty layer's heading only appears once a drag is under way.
      const dropOn = layer ? q(`.tree-head[data-layer="${layer}"]`) : q(`.tree-row[data-shape-id="${onto}"]`);
      if (!dropOn) {
        fire(from, 'dragend');
        throw new Error('No drop target on screen (is that layer collapsed, or can this line not go there?).');
      }
      const r = dropOn.getBoundingClientRect();
      const y = onto ? (pos === 'before' ? r.top + 2 : r.bottom - 2) : undefined;
      fire(dropOn, 'dragenter', y);
      fire(dropOn, 'dragover', y);
      await tick();
      fire(dropOn, 'dragover', y);
      await tick();
      fire(dropOn, 'drop', y);
      fire(from, 'dragend');
      await tick();
      const after = treeOrder();
      return { changed: JSON.stringify(after) !== before, shape: describe(shapeById(id)), tree: after };
    },
  },
  {
    name: 'ui_click',
    title: 'Click in the window (testing)',
    debug: true,
    description:
      'Click, right-click or hover a control in the app window, found by its test id (data-testid, e.g. "about", "mcp-switch", "run") or by the text it shows (whole text first, then text it starts with, e.g. "Import…" in a menu row "Import… Ctrl+I"). action: click (default), right_click (opens context menus: scene tree items, scene rows), hover (opens submenus such as File → Export ›, Open recent ›). For checking the interface itself; the other tools are the direct way.',
    input: { type: 'object', properties: { testid: str('data-testid of the control'), text: str('Visible text of a button, menu row or label'), action: { type: 'string', enum: ['click', 'right_click', 'hover'] } } },
    run: async ({ testid, text, action = 'click' }) => {
      let el: HTMLElement | null = null;
      if (testid) el = document.querySelector(`[data-testid="${CSS.escape(testid)}"]`);
      else if (text) {
        const want = String(text).trim().toLowerCase();
        const all = (Array.from(document.querySelectorAll('button, label, a, [role=button], [role=option], [role=treeitem], li, .chip')) as HTMLElement[]).filter((e) => e.offsetParent !== null);
        const label = (e: HTMLElement) => (e.textContent ?? '').trim().toLowerCase();
        el = all.find((e) => label(e) === want) ?? all.find((e) => label(e).startsWith(want)) ?? null;
      } else throw new Error('Give testid or text.');
      if (!el) throw new Error('Not found on screen.');
      const r = el.getBoundingClientRect();
      const at = { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
      if (action === 'hover') {
        el.dispatchEvent(new MouseEvent('mouseover', at));
        el.dispatchEvent(new MouseEvent('mouseenter', { ...at, bubbles: false }));
        el.dispatchEvent(new PointerEvent('pointerenter', { ...at, bubbles: false }));
        el.dispatchEvent(new PointerEvent('pointermove', at));
        // CSS :hover submenus: mark the row so its flyout shows until the next click.
        el.closest('.menu-fly')?.classList.add('ai-hover');
      } else if (action === 'right_click') {
        el.dispatchEvent(new PointerEvent('pointerdown', { ...at, button: 2 }));
        el.dispatchEvent(new MouseEvent('contextmenu', { ...at, button: 2 }));
      } else el.click();
      await sleep(300);
      return { [action === 'click' ? 'clicked' : action === 'hover' ? 'hovered' : 'right_clicked']: testid ?? text, tag: el.tagName.toLowerCase() };
    },
  },
  {
    name: 'group_shapes',
    title: 'Group / ungroup',
    description: 'Group lines so they select and move together (Ctrl+G; at least two ids), or ungroup (ungroup: true; Ctrl+Shift+G) every group the given lines are in. As in Illustrator: a click on the board takes the whole group; double-click opens it to pick single lines.',
    input: { type: 'object', properties: { ids: { type: 'array', items: { type: 'string' } }, ungroup: bool('Ungroup instead') }, required: ['ids'] },
    run: async ({ ids, ungroup }) => {
      (ids as string[]).forEach(shapeById);
      const st = useApp.getState();
      const next = ungroup ? ungroupShapes(st.shapes, ids) : groupShapes(st.shapes, ids);
      if (!next) throw new Error(ungroup ? 'None of these lines is grouped.' : 'Give at least two ids to group.');
      st.commit(next);
      return { shapes: useApp.getState().shapes.filter((s) => (ids as string[]).includes(s.id)).map(describe) };
    },
  },
  {
    name: 'arrange_shapes',
    title: 'Duplicate or align shapes',
    description: 'duplicate: copies of the shapes (Ctrl+D), offset by offset [dx, dy] mm (default [20, -20]), selected after. align: line the shapes up as the Shapes panel does (left, right, top, bottom, centre_x, middle_y; grouped lines move as one). One undo step.',
    input: {
      type: 'object',
      properties: {
        ids: { type: 'array', items: { type: 'string' } },
        action: { type: 'string', enum: ['duplicate', 'align'] },
        align: { type: 'string', enum: ['left', 'right', 'top', 'bottom', 'centre_x', 'middle_y'] },
        offset: { type: 'array', items: { type: 'number' }, description: 'duplicate: [dx, dy] mm' },
      },
      required: ['ids', 'action'],
    },
    run: async ({ ids, action, align, offset }) => {
      const list = (ids as string[]).map(shapeById);
      const st = useApp.getState();
      if (action === 'duplicate') {
        const [dx, dy] = Array.isArray(offset) && offset.length === 2 ? offset : [20, -20];
        const copies = list.map((s) => ({ ...s, id: newId(), name: `${s.name} copy`, matrix: multiply(translate(dx, dy), s.matrix) }));
        st.commit([...st.shapes, ...copies]);
        st.select(copies.map((c) => c.id));
        return { added: copies.map(describe), check: checkView() };
      }
      const how: Record<string, Align> = { left: 'left', right: 'right', top: 'top', bottom: 'bottom', centre_x: 'centreX', middle_y: 'middleY' };
      if (!how[align]) throw new Error('align is left, right, top, bottom, centre_x or middle_y.');
      if (list.length < 2) throw new Error('Give at least two ids to align.');
      st.commit(alignSelection(st.shapes, ids, how[align]));
      return { shapes: useApp.getState().shapes.filter((s) => (ids as string[]).includes(s.id)).map(describe) };
    },
  },
  {
    name: 'ui_board_click',
    title: 'Click on the board (testing)',
    debug: true,
    description: 'Fire a real mouse click on the Draw board at a drawing position (mm): left (default) or right button, single or double, with Shift if asked. For checking how the board itself responds (grouping, the right-click menu); the other tools are the direct way. Returns the selection and whether a group is open or the menu is showing.',
    input: {
      type: 'object',
      properties: { x: num('mm'), y: num('mm'), button: { type: 'string', enum: ['left', 'right'] }, double: bool('Double-click'), shift: bool('Hold Shift') },
      required: ['x', 'y'],
    },
    run: async ({ x, y, button = 'left', double, shift }) => {
      await setMode('shape');
      await sleep(150);
      const host = document.querySelector('[data-testid=editor2d]') as HTMLElement | null;
      if (!host || !board.toScreen) throw new Error('The Draw board is not on screen.');
      const [sx, sy] = board.toScreen([x, y]);
      const r = host.getBoundingClientRect();
      const at = { clientX: r.left + sx, clientY: r.top + sy, bubbles: true, cancelable: true, shiftKey: !!shift };
      const b = button === 'right' ? 2 : 0;
      const click = async () => {
        host.dispatchEvent(new PointerEvent('pointerdown', { ...at, button: b, buttons: b === 2 ? 2 : 1, pointerId: 1, isPrimary: true }));
        await sleep(30);
        host.dispatchEvent(new PointerEvent('pointerup', { ...at, button: b, buttons: 0, pointerId: 1, isPrimary: true }));
        await sleep(30);
      };
      await click();
      if (double) {
        await click();
        host.dispatchEvent(new MouseEvent('dblclick', { ...at, button: 0, detail: 2 }));
      }
      await sleep(150);
      const st = useApp.getState();
      return {
        selected: st.selected.map((id) => displayName(shapeById(id))),
        group_open: !!document.querySelector('[data-testid=group-open]'),
        menu: Array.from(document.querySelectorAll('[data-testid=board-menu] button')).map((e) => `${(e as HTMLButtonElement).disabled ? '(off) ' : ''}${e.querySelector('span')?.textContent}`),
      };
    },
  },
  {
    name: 'export_run_inputs',
    title: 'Save the solver input',
    description: 'Write exactly what the Fast / Steel solver is given for the drawing and settings now ({pieces, settings}, mm; a 3D drawing adds solid, the spec blown-cli run --solid takes) to a JSON file: for reproducing a run outside the app (blown-core example replay) or attaching to a bug report.',
    input: { type: 'object', properties: { path: str('Full path ending .json') }, required: ['path'] },
    run: async ({ path }) => {
      const so = useSolids.getState();
      const solid = so.dim === '3d' ? solidSpec(so.solids, so.vacuum, so.bodies) : undefined;
      const body = JSON.stringify({ pieces: solid ? [] : report().pieces, settings: toSolverSettings(useApp.getState().settings), ...(solid ? { solid } : {}) }, null, 1);
      return { written: await invoke<string>('mcp_write_file', { path, text: body }) };
    },
  },
  {
    name: 'set_layer_visible',
    title: 'Layer eye',
    description: 'Show or hide a whole layer on the board (view only: hidden lines still count when inflating).',
    input: { type: 'object', properties: { layer: layerProp, visible: bool('true shows, false hides') }, required: ['layer', 'visible'] },
    run: async ({ layer, visible }) => {
      const st = useApp.getState();
      if (st.hiddenRoles.includes(layer) === visible) st.toggleRole(layer);
      return { hidden_layers: useApp.getState().hiddenRoles };
    },
  },
  {
    name: 'select',
    title: 'Select shapes',
    description: 'Select shapes by id on the board (empty list clears the selection).',
    input: { type: 'object', properties: { ids: { type: 'array', items: { type: 'string' } } }, required: ['ids'] },
    run: async ({ ids }) => {
      (ids as string[]).forEach(shapeById);
      useApp.getState().select(ids);
      return { selected: ids };
    },
  },
  {
    name: 'undo',
    title: 'Undo / redo',
    description: 'Undo (or redo with redo: true) the last drawing change, steps times. list: true shows the named steps, newest first, yours and the AI\'s (as the undo list); back_to: a step from that list goes back to before it (it and every later step undone; redo brings them back). For scenes, lighting and cameras: scene_undo.',
    input: { type: 'object', properties: { redo: bool('Redo instead'), steps: num('How many (default 1)'), list: bool('List the steps instead'), back_to: num('Go back to before this step (from list)') } },
    run: async ({ redo, steps = 1, list, back_to }) => {
      const { drawingEntries, historyView } = await import('../state/historyLog');
      if (list) return historyView(drawingEntries());
      const n = back_to !== undefined ? Math.round(back_to) : Math.max(1, Math.min(100, steps));
      if (back_to !== undefined && !(n >= 1 && n <= useApp.getState().past.length)) throw new Error(`back_to: a step 1 to ${useApp.getState().past.length} (list: true shows them)`);
      for (let i = 0; i < n; i++) (redo ? useApp.getState().redo : useApp.getState().undo)();
      return { shapes: useApp.getState().shapes.length, ...historyView(drawingEntries(), 5) };
    },
  },
  {
    name: 'check_drawing',
    title: 'Weld check',
    description:
      'The weld check: whether the drawing is sealed and ready to inflate, pieces, cut-outs, flat loops, clamp areas, and problems with where they are. Also mesh_check: per piece, whether the mesh (quality) is fine enough for its narrow parts. The mesh has a fixed number of points for the WHOLE drawing, shared by area, so many pieces (a whole word) or a big drawing make each piece coarser. Strokes (bars, bowls, thin arms: a letter B) need about 8 triangles across to inflate round; when they are a real share of a piece the verdict is "too coarse" with the quality to use. Narrow tips at sharp corners (a star’s points) never inflate fully whatever the mesh: they are reported apart and are fine to ignore.',
    input: { type: 'object', properties: {} },
    run: async () => {
      const mc = meshNow();
      return { ...checkView(), ...(mc ? { mesh_check: meshCheckView(mc) } : {}) };
    },
  },
  {
    name: 'get_settings',
    title: 'Read inflate settings',
    description: 'Inflate settings (the main ones; all: true for every one).',
    input: { type: 'object', properties: { all: bool('Every setting, not just the main ones') } },
    run: async ({ all }) => (all ? useApp.getState().settings : settingsView()),
  },
  {
    name: 'set_settings',
    title: 'Change inflate settings',
    description:
      'Change inflate settings by name, e.g. {solver:"steel", solverRev:"C", collisionLimitMm:40, quality:"medium", pressure:89, thicknessMm:1, platesOn:true, plateThicknessMm:20}. solverRev on fast and steel: C = V2 + collisions (parts can\'t pass through; collisionLimitMm: parts further apart than this along the drawing collide), B = V2 without. Smooth mesh: edgeRipples, ridgeSharpness, wavesPerEdge, seamStiffness, fixOutline (get_settings all: true lists every name). With clamps drawn, plateThicknessMm is the Gap between the plates centred on the weld (0 = held flat); clampTopRadiusMm / clampBottomRadiusMm round their edges. quality: draft, medium, final, xfine (every solver). inflateBy: pressure or height (heightMm; giving heightMm alone sets inflateBy height, pressure alone sets pressure). Does not re-run: change what you need, then call inflate once (results say what changed since the run on screen).',
    input: { type: 'object', properties: { settings: { type: 'object', description: 'Setting names and values' } }, required: ['settings'] },
    run: async ({ settings }) => {
      appHooks.holdRerunUntil = Date.now() + 1500;
      setSettings(settings ?? {});
      return settingsView();
    },
  },
  {
    name: 'inflate',
    title: 'Inflate and wait',
    description:
      'Optionally apply settings first (one run, not one per setting: e.g. {quality:"draft"} for a quick look, then "final"), switch to Inflate, press Inflate / Re-run, and wait up to wait_s (default 45, so clients with a 60 s limit get an answer; at most 900). Done when the solver settles or the run is steady (volume and height change < 0.5% over 30 frames). If not done, it returns progress (elapsed, frames per second, recent change): call wait_until_settled to keep waiting. Reference / Symmetric take minutes. Many pieces that share settings (the letters of a word, a set of leaves): draw them all and inflate ONCE: each closed outline inflates as its own piece, the result is one form (its pieces still get their own material and place in Scenes). Keep them apart (pieces must not touch or overlap); use separate runs only for pieces that need different settings (thickness, pressure, solver). The mesh’s points are shared by the whole drawing, so check_drawing first: if mesh_check says "too coarse", raise quality before the run. Afterwards look (screenshot) and read get_results.narrow_strokes: its advice says why strokes came out flat (a stiff sheet over small chambers, or too coarse a mesh); flat tips at sharp corners are normal.',
    input: { type: 'object', properties: { settings: { type: 'object', description: 'Settings to apply before this run (as set_settings)' }, wait_s: num('Seconds to wait (0: return at once)'), force: bool('Run even though the weld check finds problems (refused otherwise)'), ...waitProps } },
    run: async ({ settings, wait_s = 45, force, ...o }) => {
      await startRun(settings, force);
      return waitSettled(Math.min(900, wait_s), o);
    },
  },
  {
    name: 'wait_until_settled',
    title: 'Wait for the run',
    description: 'Keep waiting for the current run (default 45 s, at most 900): done when the solver settles or the run is steady. Returns results, or progress if still running.',
    input: { type: 'object', properties: { wait_s: num('Seconds to wait'), ...waitProps } },
    run: async ({ wait_s = 45, ...o }) => waitSettled(Math.min(900, wait_s), o),
  },
  {
    name: 'correct_draw_in',
    title: 'Draw-in correction',
    kind: 'change',
    description:
      'Correct draw-in (the switch in Draw and Inflate). Inflated pieces pull their edge in (an L folds towards a V, bold strokes go thin). First inflate and stop at the frame you want (set_frame to pick an earlier one) or let it settle. This then turns the mode on at that frame (its height; the settled form if the run settled) and loops: measures how far the seam moved, puts a corrected copy beside the drawing (grouped, with the drawing inside as a dashed construction ghost), re-inflates to the same height, until the edge is within 0.5 mm (at most 10 runs, fewer if it stops getting closer). While on, the drawing, settings and Inflate are locked: off: true ends the mode (the copy stays). sigma: smoothing along the edge in mm (default a 25th of each line, at least 6) so ripples stay.',
    input: { type: 'object', properties: { off: bool('End the mode (the corrected copy stays)'), passes: num('Runs at most (default 10, at most 12)'), sigma: num('Smoothing along the edge, mm'), gain: num('Share of the error corrected per pass (default 1)'), wait_each_s: num('Seconds per run at most (default 120)') } },
    run: async ({ off, passes, sigma, gain, wait_each_s = 120 }) => {
      if (off) {
        endDrawIn();
        return { on: false };
      }
      return startDrawIn({ passes, sigma, gain, waitEachS: wait_each_s });
    },
  },
  {
    name: 'sweep',
    title: 'Try several values',
    description:
      'Run the piece once per value of one setting and return a row of results each (height, volume, on plates, stretch, split risk, seconds). E.g. {setting:"pressure", values:[60,80,100], settings:{quality:"medium"}}. Each run ends when settled or steady (wait_each_s default 120). Stops after total_s (default 600) and returns the rows so far. The last value stays set. Long: a client with a short call limit should use inflate per value instead.',
    input: {
      type: 'object',
      properties: {
        setting: str('Setting name (as set_settings)'),
        values: { type: 'array', description: 'Values to try' },
        settings: { type: 'object', description: 'Other settings for every run' },
        wait_each_s: num('Seconds per run at most'),
        total_s: num('Seconds for the whole sweep at most'),
        force: bool('Run even though the weld check finds problems'),
        ...waitProps,
      },
      required: ['setting', 'values'],
    },
    run: async ({ setting, values, settings, wait_each_s = 120, total_s = 600, force, ...o }) => {
      if (!(setting in DEFAULT_SETTINGS)) throw new Error(`Unknown setting ${setting}.`);
      const t0 = Date.now();
      const rows: unknown[] = [];
      for (const v of values as unknown[]) {
        const left = Math.min(900, total_s) - (Date.now() - t0) / 1000;
        if (left <= 5) return { rows, stopped_early: `total_s reached after ${rows.length} of ${values.length}` };
        const t1 = Date.now();
        await startRun({ ...(settings ?? {}), [setting]: v }, force);
        const r: any = await waitSettled(Math.min(wait_each_s, left), { stop_when_steady: true, ...o });
        if (!r.finished) sim.stop();
        rows.push({
          [setting]: v,
          finished: r.finished,
          height_mm: r.height_mm,
          volume_l: r.volume_l,
          on_plates_pct: r.on_plates_pct,
          max_stretch_pct: r.max_stretch_pct,
          split_risk: r.split_risk?.max,
          split_verdict: r.split_risk?.verdict,
          seconds: r1((Date.now() - t1) / 1000),
        });
      }
      return { rows };
    },
  },
  {
    name: 'stop',
    title: 'Stop the run',
    description: 'Stop the running inflation (keeps the frames so far).',
    input: { type: 'object', properties: {} },
    run: async () => {
      stopDrawIn();
      noteRunStopped();
      sim.stop();
      return results();
    },
  },
  {
    name: 'get_results',
    title: 'Read results',
    description: 'The frame on screen: height (mm), volume (litres), share on the plates, max stretch, split risk (max, verdict, worst spot), weight, status; solids also volume_gain_pct (over the solid as drawn); narrow_strokes when check_drawing found strokes too narrow for the mesh: per piece how round they came out (stroke_roundness, a verdict flat / a little flat / fine, and advice on why: a sheet too stiff for small chambers, or too coarse a mesh). Judge by eye too (screenshot): a stroke that should be round but looks flat is the same problem; a pointy tip that stays flat is not.',
    input: { type: 'object', properties: {} },
    run: async () => results(),
  },
  {
    name: 'measure_heights',
    title: 'Heights inside a shape',
    description: 'Min / max / mean height (z, mm from the weld plane) of the top and bottom sheets inside a closed shape on the frame shown, leaving out points inside the exclude shapes (e.g. a clamp ring less its hole). Weld points are left out.',
    input: {
      type: 'object',
      properties: {
        id: str('Closed shape id'),
        exclude: { type: 'array', items: { type: 'string' }, description: 'Shape ids to leave out' },
        inset_mm: num('Only points at least this far from every edge involved (e.g. a clamp edge radius, to skip the rounded edge)'),
      },
      required: ['id'],
    },
    run: async ({ id, exclude = [], inset_mm = 0 }) => measure(id, exclude, Math.max(0, inset_mm)),
  },
  {
    name: 'screenshot',
    title: 'Picture of a view',
    description: 'A picture of the Draw board (view: board; PNG, line art stays crisp), the 3D view (view: 3d; JPEG, small) or the whole app window with its panels and dialogs (view: window; Windows only) as on screen, 800 px on its long side unless long_side says otherwise. Switches tab if needed. In Scenes and Forms the 3D picture waits (up to 15 s) for the full-quality frame the view makes once untouched (shadows, ambient occlusion, depth of field), as the person sees it; quality: "quick" takes the live preview at once. The reply says which it got. save_to: also write it to this path.',
    input: {
      type: 'object',
      properties: {
        view: { type: 'string', enum: ['board', '3d', 'window'], description: 'Default: what is on screen (board in Draw, 3d in Inflate / Forms / Scenes)' },
        long_side: num('Largest side in pixels (default 800, 200 to 4000)'),
        format: { type: 'string', enum: ['png', 'jpeg'], description: 'Default: png for board, jpeg for 3d and window' },
        quality: { type: 'string', enum: ['full', 'quick'], description: '3D in Scenes / Forms: full (default) waits for the full-quality frame with shadows; quick = the live preview at once' },
        save_to: str('Optional file path'),
      },
    },
    run: async ({ view: asked, long_side = 800, format, save_to, quality }) => {
      // s51: view was required, so the first screenshot of a session always failed.
      const view: 'board' | '3d' | 'window' = asked ?? (useApp.getState().mode === 'shape' ? 'board' : '3d');
      const f: Format = format ?? (view === 'board' ? 'png' : 'jpeg');
      const data = await picture(view, Math.max(200, Math.min(4000, long_side)), f, quality === 'quick' ? 'quick' : 'full');
      const out: unknown[] = [{ type: 'image', data, mimeType: `image/${f}` }];
      if (pictureNote) out.push({ type: 'text', text: pictureNote });
      if (save_to) out.push({ type: 'text', text: `Saved to ${await invoke<string>('mcp_write_base64', { path: save_to, data })}` });
      return { content: out };
    },
  },
  {
    name: 'record',
    title: 'Record the view',
    description:
      'A short recording of the 3D view (view: 3d) or the whole window (view: window): frames taken one after another, returned as ONE contact-sheet image (frames left to right, top to bottom, numbered) so you can judge reflections, highlights and shading as the view turns, or watch something change over time. orbit_deg turns the camera round its target by that many degrees in all over the frames (put back afterwards; in the person\'s window only while they\'re not using it); without it, frames are interval_ms apart (e.g. watch an inflation run). save_to: a folder, also gets every frame as 001.jpg … and sheet.jpg.',
    input: {
      type: 'object',
      properties: {
        view: { type: 'string', enum: ['3d', 'window'] },
        frames: num('How many frames (2 to 36, default 12)'),
        orbit_deg: num('Turn the camera round its target by this much in all (e.g. 90, 360)'),
        interval_ms: num('Time between frames when not orbiting (default 500, 100 to 10000)'),
        long_side: num('Each frame\'s largest side in pixels (default 400, 160 to 1200)'),
        save_to: str('Optional folder for the frames and the sheet'),
      },
    },
    run: async ({ view = '3d', frames = 12, orbit_deg, interval_ms = 500, long_side = 400, save_to }) => {
      const n = Math.max(2, Math.min(36, Math.round(frames)));
      const side = Math.max(160, Math.min(1200, Math.round(long_side)));
      const gap = Math.max(100, Math.min(10000, Math.round(interval_ms)));
      const orbit = typeof orbit_deg === 'number' && orbit_deg !== 0 ? orbit_deg : null;
      const start = orbit !== null ? viewBridge.get() : null;
      if (orbit !== null) {
        mayChangeView('Turning the camera for a recording');
        if (!start) throw new Error('The 3D view is not on screen (open Inflate, Forms or Scenes first).');
      }
      const shots: HTMLImageElement[] = [];
      const saved: string[] = [];
      const t0 = Date.now();
      try {
        for (let i = 0; i < n; i++) {
          if (orbit !== null && start) {
            // Round the target about the up axis (Z), keeping height and distance.
            const a = ((orbit * i) / (n - (Math.abs(orbit) >= 360 ? 0 : 1))) * (Math.PI / 180);
            const [px, py, pz] = start.position;
            const [tx, ty] = start.target;
            const dx = px - tx;
            const dy = py - ty;
            viewBridge.set({ ...start, position: [tx + dx * Math.cos(a) - dy * Math.sin(a), ty + dx * Math.sin(a) + dy * Math.cos(a), pz] });
          } else if (i > 0) await sleep(gap);
          const data = await picture(view, side, 'jpeg', 'quick');
          if (save_to) saved.push(await invoke<string>('mcp_write_base64', { path: `${String(save_to).replace(/[\\/]+$/, '')}/${String(i + 1).padStart(3, '0')}.jpg`, data }));
          const img = new Image();
          img.src = `data:image/jpeg;base64,${data}`;
          await img.decode();
          shots.push(img);
        }
      } finally {
        if (start) viewBridge.set(start);
      }
      // The contact sheet: numbered frames in a grid, at most ~2000 px wide.
      const w = shots[0].naturalWidth;
      const h = shots[0].naturalHeight;
      const cols = Math.min(n, Math.max(1, Math.floor(2000 / w)), Math.ceil(Math.sqrt(n * (h / w) * 1.6)));
      const rows = Math.ceil(n / cols);
      const c = document.createElement('canvas');
      c.width = cols * w;
      c.height = rows * h;
      const g = c.getContext('2d')!;
      g.fillStyle = '#111';
      g.fillRect(0, 0, c.width, c.height);
      g.font = `${Math.max(12, Math.round(h / 14))}px sans-serif`;
      shots.forEach((img, i) => {
        const x = (i % cols) * w;
        const y = Math.floor(i / cols) * h;
        g.drawImage(img, x, y);
        g.fillStyle = 'rgba(0,0,0,.6)';
        g.fillRect(x + 4, y + 4, Math.round(h / 14) * 2.4, Math.round(h / 14) * 1.4);
        g.fillStyle = '#fff';
        g.fillText(String(i + 1), x + 8, y + 4 + Math.round(h / 14) * 1.1);
      });
      const sheet = c.toDataURL('image/jpeg', 0.85).split(',')[1];
      const out: unknown[] = [{ type: 'image', data: sheet, mimeType: 'image/jpeg' }];
      let where = '';
      if (save_to) where = await invoke<string>('mcp_write_base64', { path: `${String(save_to).replace(/[\\/]+$/, '')}/sheet.jpg`, data: sheet });
      out.push({ type: 'text', text: `${n} frames in ${((Date.now() - t0) / 1000).toFixed(1)} s${orbit !== null ? `, camera turned ${orbit}° and put back` : `, ${gap} ms apart`}.${save_to ? ` Saved ${saved.length} frames and ${where}.` : ''}` });
      return { content: out };
    },
  },
  {
    name: 'save_form',
    title: 'Save form',
    description: "Save the piece as on screen to Forms (the Save form button; S), named name if given. It goes in the project; save_project afterwards to keep it on disk. Refuses if the settings or drawing changed since that run (they would be saved with a shape they didn't make) unless force.",
    input: { type: 'object', properties: { name: str('Its name (default: number, preset and size, e.g. "4. Custom · 421×686")'), force: bool('Save even if things changed since the run') } },
    run: async ({ name, force }) => {
      const changed = changedSinceRun();
      if (changed.length && !force) throw new Error(`Changed since the piece on screen was run: ${changed.join(', ')}. Call inflate first, or force: true.`);
      if (!appHooks.snapshot) throw new Error('The app is not ready.');
      if (!useSim.getState().frames.length) throw new Error('Inflate something first.');
      const before = fileSnapshots().length;
      await appHooks.snapshot();
      await waitFor(() => fileSnapshots().length > before, 5000);
      // Named in the same call (s51: every form needed a form_edit rename after).
      const made = fileSnapshots().length > before ? fileSnapshots()[fileSnapshots().length - 1] : undefined;
      if (made && typeof name === 'string' && name.trim()) await library.rename(made.id, name.trim());
      const forms = fileSnapshots();
      return { saved: forms.length > before, form: forms[forms.length - 1]?.name ?? null, forms: forms.length };
    },
  },
  {
    name: 'open_form',
    title: 'Open a form',
    description: 'Open a saved form (by name or 1-based number) in the Forms tab.',
    input: { type: 'object', properties: { name: str('Form name'), number: num('1-based position') } },
    run: async ({ name, number }) => {
      const forms = fileSnapshots();
      const f = name ? forms.find((x) => x.name === name) : forms[(number ?? 0) - 1];
      if (!f) throw new Error(`No such form. Forms: ${forms.map((x) => x.name).join(' | ') || 'none'}.`);
      await setMode('snapshots');
      openForm(f);
      await waitFor(() => !!useLibrary.getState().view, 5000);
      return { open: f.name };
    },
  },
  {
    name: 'save_project',
    title: 'Save project',
    description: 'Save the project (.simflate, with its forms) to a path on this computer, without a dialog. No path: the file it was opened from or last saved to. rev: true saves a copy as the next revision beside it (File, Save as Rev: "Name Rev C.simflate" after Rev B; the old file is kept), and goes on in the new one.',
    input: { type: 'object', properties: { path: str('Full path, ending .simflate'), rev: bool('Save as the next revision') } },
    run: async ({ path, rev }) => {
      if (rev) {
        const pr = useApp.getState().project;
        const from = path ?? pr.path;
        if (!from) throw new Error('This project has never been saved: give a path, or save it once first.');
        const dir = String(from).replace(/[\\/][^\\/]*$/, '');
        const next = `${dir}/${fileName(pr.name, nextRev(pr.rev))}`;
        const there = await invoke<{ name: string }[]>('mcp_list_dir', { path: dir, ext: ['simflate'], recursive: false }).catch(() => []);
        if (there.some((f) => f.name.toLowerCase() === fileName(pr.name, nextRev(pr.rev)).toLowerCase())) throw new Error(`${next} is already there: open it, or save to another path.`);
        const where = await saveProjectTo(next);
        return { saved: where, project: useApp.getState().project };
      }
      const p = path ?? useApp.getState().project.path;
      if (!p) throw new Error('This project has never been saved: give a path.');
      const where = await saveProjectTo(p.toLowerCase().endsWith('.simflate') ? p : `${p}.simflate`);
      return { saved: where, project: useApp.getState().project };
    },
  },
  {
    name: 'open_project',
    title: 'Open project',
    description: 'Open a file from a path as the project (File → Open): a .simflate, or a .simform / .simscene, which opens as a new untitled project holding it. Replaces what is open: refuses while there are unsaved changes unless force (save_project first to keep them). To ADD to the open project use import_project / import_sim_file.',
    input: { type: 'object', properties: { path: str('Full path'), force: bool('Open even if the current project has unsaved changes') }, required: ['path'] },
    run: async ({ path, force }) => {
      const simFile = /\.(simform|simscene)$/i.test(path);
      if (!isProjectName(path) && !simFile) throw new Error('Give a .simflate, .simform or .simscene file (outlines: import_file).');
      if (useApp.getState().project.dirty && !force) throw new Error('The open project has unsaved changes. Save it, or call again with force: true.');
      const text = await invoke<string>('mcp_read_file', { path });
      sim.clear();
      if (simFile) {
        await newProject();
        const r = await bringIn(path, text);
        if (r.scene) scenes.open(r.scene.id);
        await sleep(300);
        return { opened: path, as: 'new project', kind: r.kind, forms: fileSnapshots().map((f) => f.name), scene: r.scene?.name ?? null };
      }
      const dropped = loadProject(text, path);
      await sleep(300);
      return { opened: path, dropped, shapes: useApp.getState().shapes.map(describe), forms: fileSnapshots().map((f) => f.name), settings: settingsView() };
    },
  },
  {
    name: 'import_project',
    title: 'Import from a project',
    description:
      'Bring parts of another .simflate into the OPEN project (File → Import of a .simflate), without opening it. Without forms / scenes it only lists what the file holds (names, which forms are already here as exact copies). forms / scenes: names, or "all"; a scene brings the forms and CAD models it uses and comes in as a new scene (merge it into another with scene_merge). drawing: also add its drawing (only offered when it is not one of its forms). A form with the same name as one here but different comes in as "Name (2)"; exact copies are reported, not doubled.',
    input: {
      type: 'object',
      properties: {
        path: str('Full path of the .simflate'),
        forms: { description: 'Form names to bring in, or "all"', anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }] },
        scenes: { description: 'Scene names to bring in, or "all"', anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }] },
        drawing: bool('Also add its drawing (when it is not already a form)'),
      },
      required: ['path'],
    },
    run: async ({ path, forms, scenes: wantScenes, drawing }) => {
      if (!isProjectName(path)) throw new Error('Give a .simflate file.');
      const parts = readProjectParts(path, await invoke<string>('mcp_read_file', { path }));
      const listing = {
        file: parts.file,
        forms: parts.forms.map((f) => ({ name: f.name, status: formStatus(f) })),
        scenes: parts.scenes.map((s) => ({ name: s.name, items: s.items.length })),
        drawing_offered: parts.shapes.length > 0 && !drawingAlreadyHere(parts.shapes),
        ...(drawingAlreadyHere(parts.shapes) ? { drawing_note: 'Its drawing is already in this drawing: not offered again.' } : {}),
      };
      if (forms === undefined && wantScenes === undefined && !drawing) return { listing, note: 'Nothing imported: give forms, scenes and/or drawing.' };
      const pickNames = <T extends { id: string; name: string }>(list: T[], want: unknown, what: string): Set<string> => {
        if (want === undefined) return new Set();
        if (want === 'all') return new Set(list.map((x) => x.id));
        const names = (Array.isArray(want) ? want : [want]).map(String);
        const missing = names.filter((n) => !list.some((x) => x.name === n));
        if (missing.length) throw new Error(`No ${what} called ${missing.map((n) => `“${n}”`).join(', ')} in ${parts.file}. It has: ${list.map((x) => x.name).join(', ') || 'none'}.`);
        return new Set(list.filter((x) => names.includes(x.name)).map((x) => x.id));
      };
      const msg = await importProjectParts(parts, { forms: pickNames(parts.forms, forms, 'form'), scenes: pickNames(parts.scenes, wantScenes, 'scene'), drawing: !!drawing });
      return { imported: msg, forms: fileSnapshots().map((f) => f.name), scenes: useScenes.getState().scenes.map((s) => s.name) };
    },
  },
  {
    name: 'form_edit',
    title: 'Rename, delete or reuse a form',
    description: 'Rename a form of this project (name), or take it out of the project (delete: true; it goes for good when the project is next saved). use: "settings" copies its inflate settings onto the drawing (Forms, Apply settings); "shape_and_settings" puts its drawing and settings back on the board (Restore; undo brings the old drawing back); both go to Inflate without running: call inflate next. form: name or 1-based number.',
    input: { type: 'object', properties: { form: str('Form name or number'), name: str('New name'), delete: bool('Take it out of this project'), use: { type: 'string', enum: ['settings', 'shape_and_settings'] } }, required: ['form'] },
    run: async ({ form, name, delete: del, use }) => {
      const list = fileSnapshots();
      const f = list.find((x) => x.name === form) ?? (/^\d+$/.test(String(form)) ? list[Number(form) - 1] : undefined);
      if (!f) throw new Error(`No form “${form}”. Forms: ${list.map((x) => x.name).join(', ') || 'none'}.`);
      if (use) {
        if (use !== 'settings' && use !== 'shape_and_settings') throw new Error('use is settings or shape_and_settings.');
        mayChangeView('Going to the Inflate tab');
        appHooks.holdRerunUntil = Date.now() + 1500;
        if (use === 'settings') applySettings(f);
        else restoreAll(f);
        useApp.getState().showToast(null);
        return { used: f.name, what: use, settings: settingsView(), ...(use === 'shape_and_settings' ? { shapes: useApp.getState().shapes.length, check: checkView() } : {}) };
      }
      if (del) {
        const used = useScenes.getState().scenes.filter((s) => s.items.some((it) => it.formId === f.id)).map((s) => s.name);
        await library.remove(f.id);
        useApp.getState().setProject({ dirty: true });
        return { deleted: f.name, note: used.length ? `Scenes that placed it now show it missing: ${used.join(', ')}.` : undefined };
      }
      if (!name) throw new Error('Give name to rename it, or delete: true.');
      await library.rename(f.id, String(name));
      useApp.getState().setProject({ dirty: true });
      return { renamed: f.name, to: name };
    },
  },
  {
    name: 'import_file',
    title: 'Import an outline file',
    description:
      'Import an SVG, DXF, DWG or .ai from a path into the drawing (replace: true clears it first). Layer names set the line types: Outline, Weld, Construction, and Clamp (with top / bottom / hole in the layer name). Simflate\'s own SVG exports come back exactly.',
    input: { type: 'object', properties: { path: str('Full path'), replace: bool('Clear the drawing first') }, required: ['path'] },
    run: async ({ path, replace }) => {
      const text = await invoke<string>('mcp_read_file', { path });
      await showMode('shape');
      return importText(path, text, !!replace);
    },
  },
  {
    name: 'import_svg_text',
    title: 'Import SVG text',
    description:
      'Draw from SVG text you write (1 user unit = 1 mm unless the svg gives mm sizes; Y down as in any SVG). Put lines in groups <g id="Outline">, <g id="Weld">, <g id="Clamp top">, <g id="Clamp bottom">, <g id="Clamp hole"> to set their line types.',
    input: { type: 'object', properties: { svg: str('The SVG document'), replace: bool('Clear the drawing first') }, required: ['svg'] },
    run: async ({ svg, replace }) => {
      await showMode('shape');
      return importText('drawing.svg', svg, !!replace);
    },
  },
  {
    name: 'import_3d',
    title: 'Import a 3D model as items',
    description:
      'Bring a 3D model into 3D Draw: SketchUp .skp (desktop app), STEP, STL, OBJ, glTF and the other model files. Each SketchUp group or component, or each separate part, is one item, typed as the import dialog would: closed shapes Inflate (steel), others Rigid; tags named Inflate / Rigid / Construction (or remembered from earlier imports) pre-set it. Rigid items not joined to steel are Clamps: the steel stops on them (Fast and Static; Reference refuses clamps). Construction is only for drawing on. Leave out: not brought in. types: by item name, e.g. {"Plate 1": "rigid", "Guide": "construction", "Dims": "leave"}; default: the type for every item not named. dry_run: only list the items and their guesses. Lists every item with its type and why any can not inflate (over 64 faces, open, a hole).',
    input: {
      type: 'object',
      properties: {
        path: str('Full path of the model file'),
        types: { type: 'object', additionalProperties: { type: 'string', enum: ['inflate', 'rigid', 'construction', 'leave'] }, description: 'Type by item name' },
        default: { type: 'string', enum: ['inflate', 'rigid', 'construction', 'leave'], description: 'Type for items not in types (default: the guess)' },
        dry_run: bool('Only list the items'),
      },
      required: ['path'],
    },
    run: async ({ path, types, default: dflt, dry_run }) => {
      const { importSetFromFile } = await import('../model/import3d');
      const { applyImport3d } = await import('../ui/Import3DDialog');
      const data = await invoke<ArrayBuffer>('mcp_read_bytes', { path });
      const name = String(path).split(/[\\/]/).pop() ?? 'model';
      const set = await importSetFromFile(name, data);
      const named = (types ?? {}) as Record<string, 'inflate' | 'rigid' | 'construction' | 'leave'>;
      const choices = Object.fromEntries(set.items.map((it) => [it.key, named[it.name] ?? dflt ?? it.guess]));
      // Steel that can't be: kept as Rigid, said why.
      for (const it of set.items) if (choices[it.key] === 'inflate' && !it.poly) choices[it.key] = 'rigid';
      const list = set.items.map((it) => ({ name: it.name, tag: it.tag || undefined, faces: it.faces.length, lines: it.lines.length, type: choices[it.key], guess: it.guess, cant_inflate: it.why ?? undefined }));
      if (dry_run) return { items: list, hidden_in_file: set.hidden };
      const { solids: api } = await import('../state/solids');
      api.setDim('3d');
      await showMode('shape');
      applyImport3d(set, choices);
      return { items: list, hidden_in_file: set.hidden, note: 'Change types later in the tree (Inflate / Rigid / Construction switch with whole items picked).' };
    },
  },
  {
    name: 'list_folder',
    title: 'List a folder',
    description: 'List a folder on this computer: sub-folders and files with the given endings (e.g. ["svg","dxf"]), optionally through sub-folders. For batch work: import each, inflate, save_project next to it.',
    input: { type: 'object', properties: { path: str('Folder'), ext: { type: 'array', items: { type: 'string' } }, recursive: bool('Include sub-folders') }, required: ['path'] },
    run: async ({ path, ext = [], recursive = false }) => invoke('mcp_list_dir', { path, ext, recursive }),
  },
  {
    name: 'write_file',
    title: 'Write a text file',
    description: 'Write a text file (an SVG, notes, a results table). Makes the folder if needed.',
    input: { type: 'object', properties: { path: str('Full path'), text: str('Contents') }, required: ['path', 'text'] },
    run: async ({ path, text }) => ({ written: await invoke<string>('mcp_write_file', { path, text }) }),
  },
  {
    name: 'set_view',
    title: 'Look and view',
    description: `How the piece is shown in 3D: look (finishes ${LOOKS.filter((l) => l.group === 'finish').map((l) => l.value).join(', ')}; analysis ${LOOKS.filter((l) => l.group === 'analysis').map((l) => l.value).join(', ')}), smooth (render mesh), show_welds, show_plates, position (flat, wall, standing) or tilt / spin in degrees (how a form stands when placed in Scenes; Inflate always shows it lying flat), fit (re-frame the Draw board). finish: the Inflate left palette's options for the piece on screen (and the next saved form), by name: metal (${METALS.map((m) => m.id).slice(0, 6).join(', ')} ...), coat (pvd, iridescent, heat, powder, candy, or null = bare), pvd_colour (#rrggbb), weldRev (weld style A to D), weldMethod (3D forms, saved with each form: shading = the original, or wrapped), pattern (${PATTERNS.map((x) => x.id).join(', ')} or null), patternSize (mm), patternDepth (0 … 1), patternAngle, patternNegative, patternTops (polished tops), patternInvert, patternLevel (two-tone), two_tone {face, edge} (#rrggbb), powderColor, powderGloss, powderTexture (smooth, fine, hammer = hammertone), powderMetallic, candyColor, candyDepth, brushAngle, brushGrain, heatRange, heatSize, pvdAmount, pvdSize, iridescentShift, weather (0 … 1). Looks only: nothing is re-run.`,
    input: {
      type: 'object',
      properties: {
        look: str('Look name'),
        smooth: bool('Smooth render mesh'),
        show_welds: bool('TIG welds'),
        show_plates: bool('Plates in the 3D view'),
        position: { type: 'string', enum: ['flat', 'wall', 'standing'] },
        tilt: num('0 lying on its back … 90 upright'),
        spin: num('Turn in its own plane, degrees'),
        fit: bool('Fit the drawing on the Draw board'),
        finish: { type: 'object', description: 'Finish options by name (see above), e.g. {metal:"brass", coat:"pvd", pvd_colour:"#2a3f6b", pattern:"dots", patternTops:true}' },
      },
    },
    run: async (a) => {
      const st = useApp.getState();
      if (a.finish && typeof a.finish === 'object') applyFinish(a.finish);
      if (a.look !== undefined) {
        if (!LOOKS.some((l) => l.value === a.look)) throw new Error(`look must be one of ${LOOKS.map((l) => l.value).join(', ')}.`);
        st.setLook(a.look as Look);
      }
      if (typeof a.smooth === 'boolean') st.setSmooth(a.smooth);
      if (typeof a.show_welds === 'boolean') st.setShowWelds(a.show_welds);
      if (typeof a.show_plates === 'boolean') st.setShowPlates(a.show_plates);
      if (a.position) st.setPosition({ ...POSITION_PRESETS[a.position as PositionPreset] }, true);
      if (typeof a.tilt === 'number' || typeof a.spin === 'number') st.setPosition({ ...(typeof a.tilt === 'number' ? { tilt: a.tilt } : {}), ...(typeof a.spin === 'number' ? { spin: a.spin } : {}) }, true);
      if (a.fit) st.requestFit();
      const n = useApp.getState();
      const fo = n.finishOpts;
      const finish = { metal: fo.metal ?? 'stainless', coat: fo.coat, ...(fo.coat === 'pvd' ? { pvd_colour: n.pvdColor } : {}), weldRev: fo.weldRev, ...(fo.pattern ? { pattern: fo.pattern, patternSize: fo.patternSize, patternTops: fo.patternTops } : {}), ...(fo.weather ? { weather: fo.weather } : {}) };
      return { look: n.look, finish, smooth: n.smooth, show_welds: n.showWelds, show_plates: n.showPlates, position: n.position };
    },
  },
  {
    name: 'apply_preset',
    title: 'Apply a preset',
    description: `Apply an inflate preset: ${PRESETS.map((p) => `${p.id} (${p.look})`).join('; ')}.`,
    input: { type: 'object', properties: { id: { type: 'string', enum: PRESETS.map((p) => p.id) } }, required: ['id'] },
    run: async ({ id }) => {
      const p = PRESETS.find((x) => x.id === id);
      if (!p) throw new Error('No such preset.');
      const st = useApp.getState();
      appHooks.holdRerunUntil = Date.now() + 1500;
      st.updateSettings(p.apply(st.settings), p.id);
      return settingsView();
    },
  },
  {
    name: 'set_frame',
    title: 'Go to a frame',
    description: 'Show one frame of the live run (0 = flat; last: true = the newest), as the timeline does. get_results / measure_heights / screenshot then use it.',
    input: { type: 'object', properties: { index: num('Frame number'), last: bool('The newest frame') } },
    run: async ({ index, last }) => {
      const s = useSim.getState();
      if (!s.frames.length) throw new Error('Nothing inflated yet.');
      s.setPlaying(false);
      s.setCurrent(last ? s.frames.length - 1 : (index ?? 0));
      await sleep(100);
      return results();
    },
  },
  {
    name: 'frame_history',
    title: 'How the run went',
    description: 'Pressure, height, volume and share on the plates through the live run, about samples rows (default 20).',
    input: { type: 'object', properties: { samples: num('Rows wanted') } },
    run: async ({ samples = 20 }) => {
      const infos = useSim.getState().infos;
      if (!infos.length) throw new Error('Nothing inflated yet.');
      const step = Math.max(1, Math.floor(infos.length / Math.max(2, samples)));
      const rows = infos.filter((_, i) => i % step === 0 || i === infos.length - 1);
      return rows.map((i) => ({ frame: i.frame, pressure: r1(i.pressure), height_mm: r1(i.heightMm), volume_l: r2(i.volumeMl / 1000), on_plates_pct: r1(i.contactFraction * 100), status: i.status }));
    },
  },
  {
    name: 'inflate_queue',
    title: 'Inflate a list of drawings',
    description:
      'Inflate many drawings one after another and save each as a form, in this window (open your own with window_open first: each job clears the drawing, so the main window refuses it). jobs: [{name, shapes (add_shape options, as its shapes list) | svg (SVG text, as import_svg_text) | file (an SVG / DXF path), settings (as set_settings; over the queue\'s settings; anything not given is as when the queue started)}]. One after another is quicker than windows side by side (the solver uses every core). Returns after wait_s (default 40) with the rows so far; call inflate_queue {} again to wait on, {cancel: true} stops the job running and skips the rest. out_folder: each form also written there as a .simform; then import_sim_file {folder: out_folder, window: "main"} brings them all into the person\'s file in one call.',
    input: {
      type: 'object',
      properties: {
        jobs: { type: 'array', items: { type: 'object' }, description: 'Each {name, shapes | svg | file, settings}' },
        settings: { type: 'object', description: 'Settings for every job (as set_settings), e.g. {quality:"medium"}' },
        out_folder: str('Also write each form here as <name>.simform'),
        wait_s: num('Seconds to wait before answering (default 40, at most 600)'),
        cancel: bool('Stop after the job running now'),
      },
    },
    run: async ({ jobs, settings, out_folder, wait_s = 40, cancel }) => {
      if (cancel) {
        if (queue && !queue.done) {
          queue.cancel = true;
          sim.stop(); // the job running ends now (kept as it stands)
        }
        return queue ? { cancelling: true, ...queueView() } : { running: false };
      }
      if (Array.isArray(jobs) && jobs.length) {
        if (queue && !queue.done) throw new Error(`A queue is running (${queue.rows.length} of ${queue.jobs.length} done): wait for it (inflate_queue {}) or cancel it.`);
        if (!isAiWindow) throw new Error('Each job clears the drawing, so run the queue in your own window: window_open, then inflate_queue there (out_folder + import_sim_file {folder, window:"main"} brings the forms to the person\'s file).');
        jobs.forEach((j: any, i: number) => {
          if (!j || typeof j.name !== 'string' || !j.name.trim()) throw new Error(`jobs[${i}]: give name.`);
          if (!j.shapes && !j.svg && !j.file) throw new Error(`jobs[${i}] (${j.name}): give shapes, svg or file.`);
        });
        queue = { jobs, rows: [], cancel: false, done: false, t0: Date.now() };
        void runQueue(queue, (settings ?? {}) as Record<string, unknown>, typeof out_folder === 'string' && out_folder ? out_folder : undefined);
      }
      if (!queue) return { running: false, note: 'No queue: give jobs.' };
      const q = queue;
      await waitFor(() => q.done, Math.min(600, Math.max(0, wait_s)) * 1000, 250);
      return queueView();
    },
  },
  ...SOLID_TOOLS,
  ...EXPORT_TOOLS,
  ...SCENE_TOOLS,
  ...DEV_TOOLS,
];
