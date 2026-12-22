// AI connection (Rev H feature 8, session 31): the window's half of the MCP
// server. The desktop shell (src-tauri/src/mcp.rs) listens on 127.0.0.1 and
// hands each JSON-RPC message here as an `mcp-request` event; this answers
// it from the tools (./tools.ts) and sends the answer back (`mcp_reply`).
// Off until switched on in About & diagnostics; remembered per computer.

import { isAiWindow, windowLabel } from '../windowScope';
import { create } from 'zustand';
import { isDesktop } from '../io/files';
import { TOOLS, type Tool, type ToolOut } from './tools';
import { aiClient, noteAiHello, appHooks, aiActivityEvent, lastHumanAt, useAiActivity, useAiControl, type AiJob } from './hooks';
import { useScenes } from '../state/scenes';
import { useStudio } from '../state/studio';
import { useApp } from '../state/store';
import { historyHooks } from '../state/historyHooks';
import { sceneHistory } from '../state/sceneHistory';

/** Tools that only look: they never start or split an undo step. */
const LOOK_ONLY = /^(get_|guide|inspect|screenshot|view_stats|item_bounds|list_folder|console_log|window_list|measure_heights|check_drawing|wait_until_settled|frame_history|model_recipe|record)/;
import { sim, useSim } from '../sim/simStore';

const KEY = 'simflate.mcp';
export const DEFAULT_PORT = 47830;

interface McpState {
  on: boolean;
  port: number;
  url: string;
  error: string | null;
  /** Calls answered this session, and the last tool used. */
  calls: number;
  last: string | null;
}

export const useMcp = create<McpState>(() => ({ on: false, port: DEFAULT_PORT, url: `http://127.0.0.1:${DEFAULT_PORT}/mcp`, error: null, calls: 0, last: null }));

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

function remember(on: boolean, port: number) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ on, port }));
  } catch {
    /* not remembered */
  }
}

/** Switch the connection on or off. */
export async function setMcp(on: boolean, port = useMcp.getState().port) {
  if (!isDesktop) {
    useMcp.setState({ error: 'The AI connection is in the desktop app only.' });
    return;
  }
  try {
    const st = await invoke<{ on: boolean; port: number; url: string }>('mcp_set', { on, port });
    useMcp.setState({ on: st.on, port: st.port, url: st.url, error: null });
    remember(st.on, st.port);
  } catch (e) {
    useMcp.setState({ on: false, error: String(e) });
    remember(false, port);
  }
}

const SUPPORTED = ['2025-06-18', '2025-03-26', '2024-11-05'];

const INSTRUCTIONS = `Simflate inflates flat drawings of two welded stainless sheets into 3D forms, and places them in 3D scenes for pictures and exports. Units mm; the Draw board's Y points up; scenes are Z up, floor at z 0.
Tool descriptions here are short: guide {tool:"name"} gives a tool's full text and schema; guide {topic} gives worked examples (start, scenes, finishes, exports, windows, files). New here: call guide {topic:"start"} first.
Flow: get_state → add_shape / import_file → check_drawing → inflate {settings:{quality:"draft"}} (waits; refuses a drawing with weld problems) → screenshot → save_form {name} → scene_new → scene_add_items (hundreds in one call, groups via ref / parent); CAD parts: make_model (box, cylinder, extrude, revolve …) or import_model text → set_lighting / set_camera → render_picture {path}.
Lines live in layers: outline (closed loops = pieces; one inside another = cut-out), weld (lines inside a piece), clamp (areas the plates hold), construction (ignored). Many pieces with the same settings: draw them apart and inflate ONCE (one run, one form).
Replies are compact JSON. get_scene is a summary by default (items / under / full for items, lists: "hdris" / "materials" for names). Every tool takes window: "ai-1" to work in an AI window for that one call.
One Simflate window and project, shared with the person at the computer: "Note: the person changed …" means re-read; tools that change their view are refused while they use it (work in your own window: window_open). "Paused": stop until they say carry on in chat, then resume_control.
Files go to paths you give, never dialogs. Ask the person only for artistic calls (finish, lighting, the shot).`;

/** guide: the long texts, so tools/list stays short (s51: 95.7k characters, ~24k tokens). */
const GUIDE_TOPICS: Record<string, string> = {
  models3d: `3D models into 3D Draw (each line one call):
1. import_3d {path, dry_run:true}: the items, their guessed types and why any can not inflate.
2. import_3d {path, types:{"Plate":"rigid","Guide":"construction"}, default:"inflate"}: brings them in. Inflate = steel (closed, at most 64 faces); Rigid not joined to steel = a Clamp the steel stops on (touches, slides, lifts off); Construction = for drawing on only; leave = not brought in.
3. A clamp may not cross steel at the start: the run is refused. Move it clear or make it Construction.
4. inflate with solver Fast or Static (Reference refuses clamps for now); screenshot to judge.
SketchUp: each group / component is one item; tags Simflate Inflate / Rigid / Construction (Simflate's own .skp export) come back the same; soft edges become smooth edges (a cylinder is one curved sheet).`,
  start: `A first job, end to end (each line one call):
1. get_state (what is open; mode shape = Draw, inflate, snapshots = Forms, render = Scenes).
2. add_shape {kind:"rect", width:420, height:680} (or import_file {path} for SVG / DXF; import_svg_text {svg} for SVG you write: px at 96 dpi).
3. check_drawing: ready, problems, mesh_check ("too coarse": raise quality).
4. inflate {settings:{quality:"draft", heightMm:100}} (heightMm makes height the target: inflateBy "height"; pressure instead inflates by pressure): waits up to 45 s; if not finished, wait_until_settled. Then quality "medium" / "final" for keeps.
5. screenshot (no view: what is on screen) and get_results. Small pieces (under ~200 mm wide), more so with a weld inside, stay flat on the default 1 mm sheet: thicknessMm 0.5 or 0.3.
   Pieces needing different settings (thickness, height): one run and save_form each, delete_shapes {all:true} between (many: inflate_queue, guide windows). Same settings: draw them apart and inflate once; scenes can still place each piece (scene_update_items piece).
6. save_form {name:"Panel A"}; save_project {path:"D:/…/Job.simflate"}.
7. Wall pieces, plates and plinths: guide {topic:"scenes"}. scene_new {name}, then scene_add_items {items:[{kind:"form", form:"Panel A", x:0, y:0, finish:{look:"mirror"}}]}.
8. set_lighting {hdri:"city-plaza", background:"hdri"} (get_scene {lists:"hdris"}; HDRIs include city-plaza, studio …), set_camera {position:[…], target:[…], lens_mm:35}, camera {action:"save", name}.
9. render_picture {path:"D:/…/shot.jpg", format:"jpeg", long_side:2048}, or render_batch for scenes × environments × cameras.
Solvers (set_settings solver / solverRev): fast "Fast · Game engine" (B = V2, C = V2 + collisions), steel "Balanced · Static analysis" (B, C), geometric "Instant", reference "Real world" (minutes). geometric and reference refuse flat or clamp areas. With inflateBy height the height is a target, so it matches across solvers by design.`,
  scenes: `Big scenes from few forms: one form placed many times. Groups carry the shared turns: give each item a ref and hang children with parent: ref; place (x, y, z, rx, ry, rz, scale) is relative to the parent; rotations in degrees, XYZ order.
Example, a torus of panels (R 3500, tube 508, 36 segments × 8 panels): {kind:"group", ref:"ring", z:3770, rx:70}; per segment k {kind:"group", ref:"s"+k, parent:"ring", rz:k*10}; per panel j at angle t = j*45 {kind:"form", form:(outer, side or inner by cos t), parent:"s"+k, x:3500+508*cos t, z:508*sin t, ry:90-t}. 325 items, one call, under 1 s.
The reply gives ids by ref; ids of items without a ref only when 100 or fewer (return_ids: true for all). get_scene {under:"Ring"} reads a branch; item_bounds gives where things really are (Scenes tab open).
A wall piece (forms on a plate): make_model {kind:"box", width:1200, depth:10, height:800, finish:{look:"brushed"}} stands the plate on the floor (no z: its middle is at z 400; x, y, z place an item's middle) in the XZ plane, its face towards -Y (standard_view "front" looks from -Y). A form placed with rx:90 stands up with its drawing's top up and faces -Y too. A form's middle is its weld plane and it bulges height_mm / 2 each way (get_results), so on the plate's front: y = plate y - plate depth / 2 - height_mm / 2; x, z as drawn (+ the plate's middle z). After rx:90, rz turns a form within the plate (fanning leaves). item_bounds checks the gap.
Simple CAD parts: make_model (box, cylinder, sphere, extrude, revolve; with UVs). Anything else: import_model {text, file_name:"box.obj", up:"z", units:"mm", material:"paving-city", x, y, recipe} writes a model from text (OBJ, STL, PLY, glTF JSON) and places it; scene_add_items {kind:"model", model:"name"} places it again.
scene_undo undoes the last step; each tool call is its own step (6 import_model calls = 6 steps; steps: 6 undoes them all). scene_copy_items copies from the open scene; scene_merge brings whole scenes in.`,
  finishes: `finish (scene_add_items, scene_update_items, import_model): {look: polished | mirror | brushed | bead (default polished), metal (stainless default, brass, bronze, copper, gold, titanium …), coat (pvd, iridescent, heat, powder, candy), pvd_colour "#rrggbb", weather 0 … 1}. "own" (scene_update_items) puts the form's own finish back.
material instead: a library id (get_scene {lists:"materials"}: stone, concrete, brick, paving-city, wood, glass, patinas …) or {id, color, roughness, size_mm, rotation, mapping: box | uv}.
material_create makes your own: color, metalness, roughness, size_mm, blotches, maps {color, normal, rough, metal}, each a file path, data URL or SVG text you write (e.g. a tile grid); apply_to: item ids or names.
set_view finish is the Inflate / Forms view's finish, with its own keys (coat, metal, pvd_colour, pattern …; the look is set_view look).
label {action:"add", item, text:"the words" (font, default Arial; bold; colour, default dark) or image:(file, data URL or SVG text), side, finish: print | gloss | foil | etched | engraved | embossed, size_mm (its width)}: text makes the SVG for you, sized to the words.`,
  exports: `Every export writes to the path you give (a folder: files go inside, named after the piece or scene) and returns the files and sizes. export_mesh {form, format: glb | obj | dae | 3dm | step | stl | 3mf}; export_scene {format: keyshot | dae | 3dm | obj | step | stl | 3mf}; export_animation (the live run: inflate first); export_web_preview (one .html; says fits_email); export_picture {view: draw | inflate | forms}; export_outline (dxf, svg); export_sim_file (.simform, .simscene); model_export.
Big scenes of repeated forms: KeyShot GLB, DAE and Rhino 3dm (each repeated form once, as a block; every copy a block instance) stay small; obj, step, stl and 3mf write every copy in full and refuse above 3 million triangles, saying how big the scene is.`,
  windows: `window_open {title} opens your own Simflate window (ai-1, ai-2 …; numbers keep counting, read the name from the reply) with an empty project; your calls go there unless use: false; any tool takes window: "ai-N" or "main" for one call. Forms are per window: save_form there, export_sim_file {form, path}, then import_sim_file {path, window:"main"}. Many drawings to inflate: inflate_queue {jobs:[{name, shapes | svg | file, settings}], out_folder} in your window runs them one after another (quicker than windows side by side) and saves each as a form; then import_sim_file {folder: out_folder, window:"main"} brings them all to the person's file. window_close when done. ai_status {text, done, total} shows your job in the person's top bar.`,
  files: `Paths on this computer, never dialogs. list_folder {path, ext, recursive}; open_project {path, force} (.simflate, or a .simform / .simscene as a new project); import_project {path} lists a .simflate's parts, then {forms, scenes, drawing} picks; import_sim_file adds a .simform / .simscene (an imported .simform is named after the file); save_project {path} (rev: true = the next revision beside it); write_file for notes. new_drawing {force} starts an empty project (unsaved changes are lost).`,
};

/** What each tool may do, for the client's ask-before-running (MCP tool annotations). */
const KIND: Record<string, NonNullable<Tool['kind']>> = {
  get_state: 'read', check_drawing: 'read', get_settings: 'read', get_results: 'read', measure_heights: 'read',
  frame_history: 'read', list_folder: 'read', screenshot: 'read',
  new_drawing: 'destructive', delete_shapes: 'destructive', open_project: 'destructive', save_project: 'destructive',
  write_file: 'destructive', export_mesh: 'destructive',
};
/** Allowed while a draw-in correction runs: looking, and stopping it. */
const DRAW_IN_OK = new Set(['stop', 'screenshot', 'camera', 'set_camera', 'console_log', 'view_stats', 'inspect', 'wait_until_settled', 'window_open', 'window_use', 'window_close', 'window_list', 'ai_status', 'guide']);
const kindOf = (t: Tool) => t.kind ?? KIND[t.name] ?? 'change';
/** Testing aids: only in development builds, or with localStorage simflate.mcp.debug = 1. */
const DEBUG_TOOLS = new Set(['ui_drag_row']);
/** Set from SIMFLATE_MCP_DEBUG=1 when the app starts (mcp_status). */
let debugFromShell = false;
const debugOn = () => {
  try {
    return import.meta.env.DEV || debugFromShell || localStorage.getItem('simflate.mcp.debug') === '1';
  } catch {
    return import.meta.env.DEV;
  }
};
const listed = (): Tool[] => [...TOOLS.filter((t) => !(t.debug || DEBUG_TOOLS.has(t.name)) || debugOn()), GUIDE];

/** Only the hints that change what a client does (s51: five hints and the title again on
 *  every tool were 10k characters of the list). destructiveHint stays: its default is true. */
function annotations(t: Tool) {
  const k = kindOf(t);
  return { readOnlyHint: k === 'read', destructiveHint: k === 'destructive' };
}

// ── A short tools/list (s51: 95.7k characters, ~24k tokens before any work) ──
/** Cut at a sentence (or clause) end at most max long; the rest is in guide {tool}. */
function shortText(s: string, max: number, more = ' (more: guide)'): string {
  if (s.length <= max) return s;
  const head = s.slice(0, max);
  const cut = Math.max(head.lastIndexOf('. '), head.lastIndexOf('; '), head.lastIndexOf('! '), head.lastIndexOf('? '));
  return (cut > max * 0.4 ? head.slice(0, cut + 1) : head.slice(0, head.lastIndexOf(' ')) + ' …') + more;
}
/** Option objects listed by their key names only (their full shape: guide {tool}). */
const OPTION_OBJECTS = new Set(['finish', 'material', 'maps', 'blotches', 'star', 'depth_of_field', 'finish_opts']);
function optionObject(name: string, p: unknown): unknown {
  const s = (p ?? {}) as { type?: unknown; description?: string; properties?: Record<string, unknown> };
  const keys = s.properties ? Object.keys(s.properties) : [];
  const desc = `${s.description ? shortText(s.description, 80, '') : name}${keys.length ? ` Keys: ${keys.join(', ')}.` : ''}`;
  return { ...(s.type ? { type: s.type } : {}), description: desc };
}
/** The schema as listed: long property notes cut, long enum lists left to guide (the
 *  arguments are still checked against the full schema). */
function shortSchema(o: unknown): unknown {
  if (Array.isArray(o)) return o.map(shortSchema);
  if (!o || typeof o !== 'object') return o;
  const src = o as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  const longEnum = Array.isArray(src.enum) && src.enum.length > 8;
  for (const [k, v] of Object.entries(src)) {
    if (k === 'enum' && longEnum) continue;
    if (k === 'properties' && v && typeof v === 'object') {
      const props: Record<string, unknown> = {};
      for (const [name, p] of Object.entries(v as Record<string, unknown>)) props[name] = OPTION_OBJECTS.has(name) ? optionObject(name, p) : shortSchema(p);
      out[k] = props;
      continue;
    }
    out[k] = k === 'description' && typeof v === 'string' ? shortText(v, 80, '') : shortSchema(v);
  }
  if (longEnum) out.description = `${typeof out.description === 'string' ? `${out.description} ` : ''}One of: ${(src.enum as unknown[]).slice(0, 4).join(', ')} … (${(src.enum as unknown[]).length}; a wrong one is answered with the list)`;
  return out;
}
const DESC_MAX = 300;
/** Hand-written short descriptions where cutting the full one would lose a rule that matters. */
const BRIEF: Record<string, string> = {
  inflate:
    'Run the drawing (settings applied first, e.g. {quality:"draft"}, then "medium" / "final") and wait up to wait_s (default 45). Refuses a drawing with weld problems (force: true runs anyway). Not finished: call wait_until_settled. Many pieces with the same settings: draw them all apart and inflate ONCE (one form). Then screenshot and get_results.',
  scene_add_items:
    'Place forms, groups and CAD models in the open scene, up to 5000 in one call. Each item: kind, form or model (id or name), ref (your name, for parent: ref later in the list), parent, name, x y z (mm) rx ry rz (degrees, XYZ) scale relative to the parent, finish or material. A top-level item without z rests on the floor. One undo step. Example: guide {topic:"scenes"}.',
  scene_update_items:
    'Change placed items: place, parent (re-hang), name, hidden, finish / material / welds, material_link; piece (from 1) changes one piece of a form or one CAD part. Only what you give changes. One undo step.',
  add_shape:
    'Add a shape to the drawing (mm, Y up), centred at x, y. kind: rect / ellipse / diamond / triangle / pill (width, height), circle (diameter), polygon (sides, radius), egg, star, text (text, font, height), line (points: an open weld), path (points, closed). Closed shapes go to outline, open lines to weld. shapes: [{kind, …}, …] draws many in one call. Returns ids and the weld check.',
  import_model:
    'Bring in a 3D model (glb, obj, stl, step, fbx, 3mf, dae …) from path or as text (OBJ / STL / PLY / glTF you write: text + file_name), and place it in the open scene (x, y, z, turns, finish or material). units / up override the guess (OBJ: mm, Y up). recipe keeps the script you made it from. Returns the model and item id.',
  material_create:
    'Make a material for this project (Scenes → materials, "AI made"): color, metalness, roughness, size_mm (real size of one repeat), blotches, maps (file path, data URL or SVG text). apply_to: item ids or names. Returns its id for material in scene tools. Details: guide {topic:"finishes"}.',
  make_model:
    'Make a simple CAD part and place it (mm, Z up): box (width, depth, height), cylinder (diameter, height), sphere (diameter), extrude (points in plan, height), revolve (profile [[radius, z], …], angle). With UVs, so brushed / wood / stone show. finish or material, x y z rx ry rz as import_model.',
  inflate_queue:
    'Inflate many drawings one after another in your own window (window_open first) and save each as a form: jobs [{name, shapes | svg | file, settings}], settings for all, out_folder (each form as a .simform; import_sim_file {folder} in main brings them in). Answers after wait_s with rows; inflate_queue {} waits on; cancel: true.',
  material_edit: 'Change an AI-made material (any material_create setting; only those given change), apply_to more items, or delete: true.',
  set_camera:
    'Move the Scenes camera: position / target ([x, y, z] mm), lens_mm, or distance / rotation / height / twist about the target, standard_view, fit (whole scene), frame (items), depth_of_field. camera {action:"save"} keeps it.',
  set_lighting:
    'Scenes lighting (shared by every scene): hdri (get_scene {lists:"hdris"} lists them), rotation, brightness (stops), background (studio, hdri, black, white, colour, transparent), floor, shadows 0 … 1, warmth, reflections. environment {action:"save"} keeps it.',
  label: 'Add, change or remove a label (words: text, font, bold, colour; or a picture: file, data URL or SVG text) on an item’s side (add needs side or aim), with a finish (print, gloss, foil, etched, engraved, embossed) and size_mm.',
  set_view: 'The Inflate / Forms view: look, finish options (coat, metal, pvd_colour, pattern …), position (flat, wall, standing), smooth, welds, plates, spin, tilt, fit.',
  inspect: 'Read app internals for debugging (drawing, settings, app, scene, scenes, studio, models, forms, sim, view, ai).',
  material_group: 'Big scenes: items wearing the same material as one (find_same, find_linked, select_same, select_linked, link_same, find_same_form, link_same_form).',
  set_settings: 'Change inflate settings by name without running, e.g. {solver:"steel", solverRev:"C", quality:"medium", pressure:89, heightMm:100, thicknessMm:1, platesOn:true, plateThicknessMm:20}. get_settings {all:true} lists every name. Then inflate once.',
  check_drawing: 'The weld check: ready, pieces, cut-outs, flat loops, clamp areas, problems (with where), and mesh_check per piece ("too coarse": raise quality).',
  screenshot: 'A picture of what is on screen (or view: board, 3d, window), 800 px unless long_side. In Scenes / Forms waits for the full-quality frame (quality: "quick" for the live one). save_to writes it too.',
  record: 'A contact sheet of the 3D view over time or while the camera turns (orbit_deg): frames, interval_ms, long_side, save_to.',
  sweep: 'Run the piece once per value of one setting (values) and get a row of results each (height, volume, stretch, split risk, seconds).',
  item_bounds: 'Where placed items really are in the room (mm, Z up): origin and box per item, pieces: true per piece; to_room / to_item turn points between spaces. Scenes tab open.',
  import_project: 'Add parts of another .simflate: without picks it lists forms, scenes and the drawing; then give forms, scenes and / or drawing.',
  model_recipe: 'Read, set or delete the script a model was made from (kept with the project).',
  export_mesh: 'Write a piece (the live run or a saved form) as glb (KeyShot), obj, dae, 3dm, step, stl or 3mf to path (a folder or a file). Returns files and sizes.',
  export_animation: 'Write the live run (inflate first) as Alembic (abc) or animated GLB to path: frames, fps, units, up.',
  get_scene: 'The scenes and a summary of the open one (top-level items, groups with how many inside, forms, models, environments, cameras, lighting). Items in full: items (ids or names), under (a group), full: true. lists: "hdris" / "looks" / "metals" / "materials" (or true) adds the names.',
};

const GUIDE: Tool = {
  name: 'guide',
  title: 'How to use Simflate',
  kind: 'read',
  description: `Worked examples and the full text of any tool. topic: ${Object.keys(GUIDE_TOPICS).join(', ')} (start first when new). tool: a tool's full description and input schema (the list shows them cut short).`,
  input: { type: 'object', properties: { topic: { type: 'string', enum: Object.keys(GUIDE_TOPICS) }, tool: { type: 'string', description: 'A tool name' } } },
  run: async ({ topic, tool }) => {
    if (tool) {
      const t = listed().find((x) => x.name === tool);
      if (!t) throw new Error(`No tool ${tool}.`);
      return { name: t.name, description: t.description, input: t.input };
    }
    if (topic) return GUIDE_TOPICS[topic];
    return `Topics: ${Object.keys(GUIDE_TOPICS).join(', ')}. Or tool: a name, for its full text.\n\n${GUIDE_TOPICS.start}`;
  },
};

// ── Checking arguments against each tool's inputSchema (test report: a
// bad value was taken as is, e.g. set_mode {mode:"banana"}). ─────────────
type Schema = { type?: string; enum?: unknown[]; items?: Schema; properties?: Record<string, Schema>; required?: string[]; description?: string };

function typeOk(v: unknown, type: string | undefined): boolean {
  switch (type) {
    case 'number':
      return typeof v === 'number' && Number.isFinite(v);
    case 'integer':
      return Number.isInteger(v);
    case 'string':
      return typeof v === 'string';
    case 'boolean':
      return typeof v === 'boolean';
    case 'array':
      return Array.isArray(v);
    case 'object':
      return !!v && typeof v === 'object' && !Array.isArray(v);
    default:
      return true;
  }
}

/** Numbers and true / false sent as text by a client holding an older tool list, taken as meant (nested too). */
function coerce(sc: Schema | undefined, v: unknown): unknown {
  if (!sc) return v;
  if (typeof v === 'string' && (sc.type === 'number' || sc.type === 'integer') && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  if (typeof v === 'string' && sc.type === 'boolean' && (v === 'true' || v === 'false')) return v === 'true';
  // Lists and objects sent as JSON text (s52: a client that hadn't seen add_shape's shapes sent it as a string).
  if (typeof v === 'string' && (sc.type === 'array' || sc.type === 'object') && /^\s*[[{]/.test(v)) {
    try {
      return coerce(sc, JSON.parse(v));
    } catch {
      return v;
    }
  }
  if (Array.isArray(v) && sc.items) return v.map((x) => coerce(sc.items, x));
  if (v && typeof v === 'object' && !Array.isArray(v) && sc.properties) {
    const o = v as Record<string, unknown>;
    for (const k of Object.keys(o)) o[k] = coerce(sc.properties[k], o[k]);
  }
  return v;
}

function checkValue(path: string, sc: Schema, v: unknown): string | null {
  if (!typeOk(v, sc.type)) return `${path} should be ${sc.type === 'array' ? 'a list' : sc.type === 'object' ? 'an object' : `a ${sc.type}`}${sc.enum ? `: one of ${sc.enum.map((e) => JSON.stringify(e)).join(', ')}` : ''}.`;
  if (sc.enum && !sc.enum.includes(v)) return `${path} must be one of ${sc.enum.map((e) => JSON.stringify(e)).join(', ')} (got ${JSON.stringify(v)}).`;
  if (sc.type === 'array' && sc.items) {
    for (let i = 0; i < (v as unknown[]).length; i++) {
      const e = checkValue(`${path}[${i}]`, sc.items, (v as unknown[])[i]);
      if (e) return e;
    }
  }
  return null;
}

/** null if fine, otherwise what's wrong (with the allowed values). */
export function checkArgs(schema: Schema, args: unknown): string | null {
  if (!typeOk(args, 'object')) return 'arguments must be an object.';
  const a = args as Record<string, unknown>;
  const props = schema.properties ?? {};
  for (const r of schema.required ?? []) if (a[r] === undefined || a[r] === null) return `${r} is required.`;
  for (const [k, v] of Object.entries(a)) {
    if (v === undefined) continue;
    const sc = props[k];
    if (!sc) return `Unknown argument ${k}. This tool takes: ${Object.keys(props).join(', ') || 'nothing'}.`;
    // A client holding an older tool list sends new fields as text ("0.3", "true"): take them as meant.
    a[k] = coerce(sc, v);
    const e = checkValue(k, sc, a[k]);
    if (e) return e;
  }
  return null;
}

type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: any };

function rpcError(id: Rpc['id'], code: number, message: string) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } };
}

function content(out: ToolOut): { content: unknown[]; structuredContent?: unknown; isError?: boolean } {
  if (out && typeof out === 'object' && 'content' in out && Array.isArray((out as any).content)) return out as any;
  if (typeof out === 'string') return { content: [{ type: 'text', text: out }] };
  // Once, as compact JSON text (s51: the same answer also went as structuredContent,
  // doubling every reply, and indented one value per line). No tool declares an
  // outputSchema, so structuredContent isn't required; every client reads text.
  return { content: [{ type: 'text', text: JSON.stringify(out) }] };
}

async function one(msg: Rpc): Promise<unknown | null> {
  const id = msg.id;
  const notification = id === undefined || id === null;
  if (!msg.method) return null; // a response or junk: nothing to say
  if (notification) return null;
  switch (msg.method) {
    case 'initialize': {
      aiClient.name = String(msg.params?.clientInfo?.title ?? msg.params?.clientInfo?.name ?? '');
      noteAiHello(String(msg.params?.clientInfo?.name ?? ''), String(msg.params?.clientInfo?.title ?? ''));
      const asked = msg.params?.protocolVersion;
      let version = '1';
      try {
        version = await (await import('@tauri-apps/api/app')).getVersion();
      } catch {
        /* browser */
      }
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: SUPPORTED.includes(asked) ? asked : SUPPORTED[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'simflate', title: 'Simflate', version },
          instructions: INSTRUCTIONS,
        },
      };
    }
    case 'ping':
      return { jsonrpc: '2.0', id, result: {} };
    case 'tools/list':
      return {
        jsonrpc: '2.0',
        id,
        result: { tools: listed().map((t) => ({ name: t.name, title: t.title, description: BRIEF[t.name] ?? shortText(t.description, DESC_MAX), inputSchema: shortSchema(t.input), annotations: annotations(t) })) },
      };
    case 'tools/call': {
      const name = msg.params?.name;
      const tool = listed().find((t) => t.name === name);
      if (!tool) return rpcError(id, -32602, `No tool called ${name}.`);
      const args = msg.params?.arguments ?? {};
      const bad = checkArgs(tool.input as Schema, args);
      if (bad) return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: `${name}: ${bad}` }], isError: true } };
      useMcp.setState((s) => ({ calls: s.calls + 1, last: name }));
      // The person has taken over: the AI may look, not change anything.
      if (useAiControl.getState().paused && kindOf(tool) !== 'read' && name !== 'resume_control') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: `Paused: the person using Simflate switched Pause on in Simflate's top bar, so ${name} was not run. You can still look (get_state, get_results, screenshot). Wait until they tell you in chat to carry on, then call resume_control.` }],
            isError: true,
          },
        };
      }
      // Undo steps: each AI tool call that changes things is its own step (6 import_model
      // calls = 6 Undos), however quick; the person's quick slider drags still join.
      if (!LOOK_ONLY.test(name)) sceneHistory.aiCall();
      useAiControl.setState((s) => ({ last: name, lastAt: Date.now(), busy: s.busy + 1 }));
      // What the person changed by hand since the AI's last call (they win:
      // the AI is told, so it re-reads instead of working from stale ids).
      const byPerson = changedByPerson();
      const note = (r: { content: unknown[]; isError?: boolean }) => {
        if (byPerson.length) r.content.push({ type: 'text', text: `Note: since your last call the person changed ${byPerson.join(', ')} in their Simflate window. Their change stands: re-read (get_state / get_scene) before relying on what you saw earlier.` });
        return r;
      };
      try {
        if (appHooks.drawInBusy && kindOf(tool) !== 'read' && !DRAW_IN_OK.has(name) && !(name === 'correct_draw_in' && args.off)) throw new Error('A draw-in correction is running in this window (it inflates and edits the drawing by itself): wait for it, or stop it with stop, then carry on.');
        if (appHooks.drawInOn && !appHooks.drawInBusy && kindOf(tool) !== 'read' && !DRAW_IN_OK.has(name) && !['correct_draw_in', 'set_mode', 'set_frame', 'set_view', 'dev_eval', 'ui_click'].includes(name)) throw new Error('Correct draw-in is on in this window: the drawing and settings stay as they were run. End it with correct_draw_in {off: true} first.');
        const out = await tool.run(args);
        return { jsonrpc: '2.0', id, result: note(content(out)) };
      } catch (e) {
        return { jsonrpc: '2.0', id, result: note({ content: [{ type: 'text', text: String((e as Error)?.message ?? e) }], isError: true }) };
      } finally {
        useAiControl.setState((s) => ({ busy: Math.max(0, s.busy - 1), lastAt: Date.now() }));
        seen = watched();
        seenAt = Date.now();
      }
    }
    case 'resources/list':
      return { jsonrpc: '2.0', id, result: { resources: [] } };
    case 'prompts/list':
      return { jsonrpc: '2.0', id, result: { prompts: [] } };
    default:
      return rpcError(id, -32601, `Unknown method ${msg.method}.`);
  }
}

// ── What the person changed between the AI's calls ───────────────────────
// The stores replace what changes (never edit in place), so comparing
// references after each call shows what was touched since.
const watched = () => {
  const a = useApp.getState();
  const sc = useScenes.getState();
  const st = useStudio.getState();
  return {
    'the drawing': a.shapes,
    'the inflate settings': a.settings,
    'the tab': a.mode,
    'the open project': a.project.path ?? a.project.name,
    'the scenes': sc.scenes,
    'which scene is open': sc.activeId,
    'the environments': st.environments,
    'the cameras': st.cameras,
  } as Record<string, unknown>;
};
let seen: Record<string, unknown> | null = null;
let seenAt = 0;
function changedByPerson(): string[] {
  if (!seen || lastHumanAt() <= seenAt) return [];
  const now = watched();
  return Object.keys(now).filter((k) => now[k] !== seen![k]);
}

/** Answer one HTTP body (a message or a batch). Empty string: no answer. */
export async function handleMcp(body: string): Promise<string> {
  let msg: Rpc | Rpc[];
  try {
    msg = JSON.parse(body);
  } catch {
    return JSON.stringify(rpcError(null, -32700, 'Not valid JSON.'));
  }
  if (Array.isArray(msg)) {
    const outs = (await Promise.all(msg.map(one))).filter((x) => x !== null);
    return outs.length ? JSON.stringify(outs) : '';
  }
  const out = await one(msg);
  return out === null ? '' : JSON.stringify(out);
}

let listening = false;

/** Called once at start-up: listen for requests, and switch back on if it was on. */
export async function initMcp() {
  if (import.meta.env.DEV) Object.assign(window, { __mcp: handleMcp });
  if (!isDesktop || listening) return;
  listening = true;
  // Each window answers only what the shell sends to it (Guy's "main", or an AI's own "ai-N").
  const { getCurrentWebviewWindow } = await import('@tauri-apps/api/webviewWindow');
  await getCurrentWebviewWindow().listen<{ id: number; body: string; window?: string }>('mcp-request', (ev) => {
    if (ev.payload.window && ev.payload.window !== windowLabel) return;
    void handleMcp(ev.payload.body).then(
      (body) => invoke('mcp_reply', { id: ev.payload.id, body }),
      (e) => invoke('mcp_reply', { id: ev.payload.id, body: JSON.stringify(rpcError(null, -32603, String(e))) }),
    );
  });
  // Listening now: the shell may pass requests on (until this, it says "still starting").
  void invoke('mcp_ready').catch(() => {});
  // Alive every 2 s: the shell answers a call itself if this page goes quiet (crashed).
  setInterval(() => void invoke('mcp_alive').catch(() => {}), 2000);
  // The AI's activity in every window, and pause for all (session 37).
  const { listen } = await import('@tauri-apps/api/event');
  await listen<Parameters<typeof aiActivityEvent>[0]>('ai-activity', (ev) => aiActivityEvent(ev.payload));
  await listen<boolean>('ai-pause', (ev) => useAiControl.setState({ paused: ev.payload }));
  try {
    const st = await invoke<{ paused: boolean; job: AiJob | null }>('ai_state');
    useAiControl.setState({ paused: st.paused });
    useAiActivity.setState({ job: st.job });
  } catch {
    /* an older shell */
  }
  // An AI's own window: the connection belongs to Guy's window (its switch, its port).
  if (isAiWindow) {
    useMcp.setState({ on: true });
    return;
  }
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (saved?.port) useMcp.setState({ port: saved.port, url: `http://127.0.0.1:${saved.port}/mcp` });
    // The shell may already be serving (the window was reloaded): just show it.
    const st = await invoke<{ on: boolean; port: number; url: string; debug?: boolean }>('mcp_status');
    debugFromShell = !!st.debug;
    if (st.on) useMcp.setState({ on: true, port: st.port, url: st.url });
    else if (saved?.on) await setMcp(true, saved.port ?? DEFAULT_PORT);
  } catch {
    /* off */
  }
}

// The History panel: which steps the AI made, and as what.
historyHooks.aiActing = () => useAiControl.getState().busy > 0 && Date.now() - lastHumanAt() > 400;
historyHooks.aiTool = () => {
  const n = useAiControl.getState().last;
  return TOOLS.find((t) => t.name === n)?.title ?? n ?? '';
};
historyHooks.aiJob = () => {
  const j = useAiActivity.getState().job;
  return j && (j.window ?? 'main') === windowLabel ? j.text : '';
};

// Pause pauses a run the AI started too, and carrying on carries it on.
useAiControl.subscribe((s, prev) => {
  if (s.paused === prev.paused) return;
  const st = useSim.getState().status;
  if (s.paused && appHooks.aiRun && (st === 'running' || st === 'meshing')) {
    sim.pause();
    appHooks.pausedRun = true;
  } else if (!s.paused && appHooks.pausedRun) {
    appHooks.pausedRun = false;
    if (useSim.getState().status === 'paused') sim.resume();
  }
});

/** Pause the AI (or let it carry on) in every window. */
export async function setAiPaused(paused: boolean) {
  useAiControl.setState({ paused });
  if (isDesktop) await invoke('ai_pause', { paused }).catch(() => {});
}
