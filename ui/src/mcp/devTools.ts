// AI connection, checking aids (session 37, Guy: "the more control the AI
// has through the connection, the faster we can test and validate"):
// the window's recent console messages and errors, real frame times of the
// 3D view, and (development builds only) running a line of code in the window.

import type { Tool } from './tools';
import { viewStats } from '../viewer/Viewport3D';
import { useApp } from '../state/store';
import { useScenes } from '../state/scenes';
import { useStudio } from '../state/studio';
import { useModels } from '../state/models';
import { useSim } from '../sim/simStore';
import { fileSnapshots } from '../library/library';
import { aiClient, useAiActivity, useAiControl, useDevAccess } from './hooks';
import { windowLabel } from '../windowScope';

/** What inspect can read: each a plain read of the app's own state (nothing runs, nothing changes). */
const SOURCES: Record<string, { what: string; read: () => unknown }> = {
  drawing: { what: 'the shapes on the Draw board', read: () => useApp.getState().shapes },
  settings: { what: 'inflate settings (solver, pressure, thickness…)', read: () => useApp.getState().settings },
  app: { what: 'the whole main store: tab, look, project, selection, view options…', read: () => useApp.getState() },
  scene: {
    what: 'the open scene and its items (place, finish, parent)',
    read: () => {
      const s = useScenes.getState();
      return s.scenes.find((x) => x.id === s.activeId) ?? null;
    },
  },
  scenes: { what: 'every scene, which is open, what is picked', read: () => useScenes.getState() },
  studio: { what: 'environments and cameras, which are in use', read: () => useStudio.getState() },
  models: { what: 'CAD models in the project (size, units, triangles; recipe: how an AI made it, its text via model_recipe)', read: () => useModels.getState().models.map(({ recipe, ...m }) => (recipe ? { ...m, recipe: { note: recipe.note, language: recipe.language, characters: recipe.text.length } } : m)) },
  forms: { what: "the project's forms (settings, sizes; big arrays shown as lengths)", read: () => fileSnapshots() },
  sim: {
    what: 'the solver: status, frames, latest numbers',
    read: () => {
      const s = useSim.getState();
      return { ...s, frames: `[${s.frames.length} frames]`, latest: s.infos[s.infos.length - 1] ?? null };
    },
  },
  view: { what: 'the 3D view: camera, canvas, last frame, placed items and their detail levels', read: () => viewStats.snapshot?.() ?? 'The 3D view is not on screen.' },
  ai: { what: 'the AI connection: this window, paused, what is running', read: () => ({ window: windowLabel, ...useAiControl.getState(), ...useAiActivity.getState() }) },
};

/** "items.12.x" or "items[12].x" into a value. */
function at(v: unknown, path: string): unknown {
  for (const k of path.replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean)) {
    if (v === null || v === undefined) return undefined;
    v = (v as Record<string, unknown>)[k];
  }
  return v;
}

// ── Console: the last 300 messages, kept from start-up ───────────────────

type Line = { t: number; level: 'error' | 'warn' | 'info' | 'log'; text: string };
const lines: Line[] = [];
const MAX = 300;
const keep = (level: Line['level'], parts: unknown[]) => {
  const text = parts
    .map((p) => {
      if (p instanceof Error) return `${p.name}: ${p.message}${p.stack ? `\n${p.stack.split('\n').slice(1, 4).join('\n')}` : ''}`;
      if (typeof p === 'string') return p;
      try {
        return JSON.stringify(p);
      } catch {
        return String(p);
      }
    })
    .join(' ')
    .slice(0, 2000);
  lines.push({ t: Date.now(), level, text });
  if (lines.length > MAX) lines.splice(0, lines.length - MAX);
};
for (const level of ['error', 'warn', 'info', 'log'] as const) {
  const orig = console[level].bind(console);
  console[level] = (...a: unknown[]) => {
    keep(level, a);
    orig(...a);
  };
}
window.addEventListener('error', (e) => keep('error', [e.error ?? e.message]));
window.addEventListener('unhandledrejection', (e) => keep('error', ['Unhandled promise rejection:', e.reason]));

/** Copies JSON-safely (cycles, three.js objects, big arrays cut short). */
function safe(v: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (v === null || typeof v !== 'object') return typeof v === 'function' ? `[function ${(v as { name?: string }).name ?? ''}]` : typeof v === 'bigint' ? String(v) : v;
  if (seen.has(v)) return '[seen]';
  seen.add(v);
  if (depth > 5) return Array.isArray(v) ? `[array ${v.length}]` : '[object]';
  if (ArrayBuffer.isView(v)) return `[${v.constructor.name} ${(v as unknown as ArrayLike<number>).length}]`;
  if (Array.isArray(v)) return v.slice(0, 200).map((x) => safe(x, depth + 1, seen)).concat(v.length > 200 ? [`… ${v.length - 200} more`] : []);
  if (v instanceof Map) return safe(Object.fromEntries([...v.entries()].slice(0, 200)), depth, seen);
  if (v instanceof Set) return safe([...v].slice(0, 200), depth, seen);
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(v).slice(0, 200)) out[k] = safe((v as Record<string, unknown>)[k], depth + 1, seen);
  return out;
}

export const DEV_TOOLS: Tool[] = [
  {
    name: 'console_log',
    title: 'Window messages and errors',
    kind: 'read',
    description: 'The window\'s recent console messages (newest last, up to 300 kept since it started): errors, warnings and (with level: all) everything. Use it after something looks wrong, or after a change, to see what the app complained about.',
    input: {
      type: 'object',
      properties: {
        level: { type: 'string', enum: ['errors', 'warnings', 'all'], description: 'errors: errors only; warnings (default): errors and warnings; all' },
        last: { type: 'number', description: 'How many (default 50)' },
        contains: { type: 'string', description: 'Only lines containing this text' },
        since_s: { type: 'number', description: 'Only the last this many seconds' },
      },
    },
    run: async ({ level = 'warnings', last = 50, contains, since_s }) => {
      const ok = level === 'all' ? () => true : level === 'errors' ? (l: Line) => l.level === 'error' : (l: Line) => l.level === 'error' || l.level === 'warn';
      const from = typeof since_s === 'number' ? Date.now() - since_s * 1000 : 0;
      const pick = lines.filter((l) => ok(l) && l.t >= from && (!contains || l.text.includes(contains)));
      const t0 = performance.timeOrigin;
      return {
        count: pick.length,
        lines: pick.slice(-Math.max(1, Math.min(MAX, last))).map((l) => ({ s_ago: Math.round((Date.now() - l.t) / 100) / 10, level: l.level, text: l.text })),
        window_up_s: Math.round((Date.now() - t0) / 1000),
      };
    },
  },
  {
    name: 'view_stats',
    title: 'Measure the 3D view',
    kind: 'read',
    description: 'How fast the 3D view draws what is on screen now, measured on this computer: frames turned round the target (the view is put back), median and worst milliseconds per frame, triangles and draw calls per frame, canvas size, graphics chip, memory (geometries, textures), and for scenes how many placed forms show each detail level. shadow: "cached" (default: as when orbiting) or "each" (shadow redrawn every frame, as when dragging an item).',
    input: {
      type: 'object',
      properties: {
        frames: { type: 'number', description: 'Frames to time (default 30, 5 to 200)' },
        orbit_deg: { type: 'number', description: 'Turn the camera this far in all while timing (default 360; 0 = still)' },
        shadow: { type: 'string', enum: ['cached', 'each'] },
      },
    },
    run: async ({ frames = 30, orbit_deg = 360, shadow = 'cached' }) => {
      if (!viewStats.measure) throw new Error('The 3D view is not on screen (open Inflate, Forms or Scenes first).');
      return viewStats.measure(Math.max(5, Math.min(200, Math.round(frames))), orbit_deg, shadow === 'each');
    },
  },
  {
    name: 'inspect',
    title: 'Look inside Simflate (read only)',
    kind: 'read',
    description: `Read Simflate's own state as data, to check your work by numbers rather than from a picture (e.g. a form at z -40 is under the floor). Nothing runs and nothing changes. For a bug this can't explain there is a deeper tool, dev_eval (runs code inside Simflate): it needs the person's approval, asked for with request_dev_access. what: ${Object.entries(SOURCES)
      .map(([k, v]) => `${k} (${v.what})`)
      .join('; ')}. path narrows it: "items.12" or "items[12].z" or "camera.position". Big arrays come back as their length.`,
    input: {
      type: 'object',
      properties: {
        what: { type: 'string', enum: Object.keys(SOURCES) },
        path: { type: 'string', description: 'Dotted path into it, e.g. items.3.finish' },
      },
      required: ['what'],
    },
    run: async ({ what, path }) => {
      const v = SOURCES[what].read();
      const got = path ? at(v, String(path)) : v;
      if (got === undefined) throw new Error(`Nothing at ${path} in ${what}.`);
      const out = JSON.stringify(safe(got), null, 1) ?? 'null';
      return out.length > 30000 ? `${out.slice(0, 30000)} … (${out.length} characters: narrow it with path)` : JSON.parse(out);
    },
  },
  {
    name: 'request_dev_access',
    title: 'Ask for developer access',
    kind: 'change',
    description:
      "Ask the person for developer access (dev_eval: running code inside Simflate) to dig into a bug that inspect, console_log, screenshot and record can't explain. Simflate shows them a pop-up with your reason and the risks; only their click on Allow there grants it (until Simflate closes or they switch it off). Waits up to 5 minutes for their answer. Don't ask for routine work.",
    input: { type: 'object', properties: { reason: { type: 'string', description: 'What you are trying to find out, in plain words (shown to the person)' } }, required: ['reason'] },
    run: async ({ reason }) => {
      const d = useDevAccess.getState();
      if (d.allowed) return { allowed: true, note: 'Already allowed.' };
      if (d.ask) throw new Error('A request is already waiting for the person.');
      const ok = await new Promise<boolean>((resolve) => {
        const t = setTimeout(() => {
          useDevAccess.setState({ ask: null });
          resolve(false);
        }, 5 * 60 * 1000);
        useDevAccess.setState({
          ask: {
            reason: String(reason).slice(0, 400),
            client: aiClient.name,
            resolve: (v) => {
              clearTimeout(t);
              resolve(v);
            },
          },
        });
      });
      return ok
        ? { allowed: true, note: 'The person allowed developer access until Simflate closes (they can switch it off at any time). dev_eval works now. Change nothing you were not asked to; say what you find.' }
        : { allowed: false, note: "The person didn't allow it (or didn't answer). Carry on with inspect / console_log / screenshot, or describe the bug for them." };
    },
  },
  {
    name: 'dev_eval',
    title: 'Run code inside Simflate (needs developer access)',
    kind: 'change',
    description:
      'Developer access only (ask with request_dev_access; the person approves in Simflate): run JavaScript in this window and get the result back as JSON (cycles and big arrays cut short). An expression or statements with return; await is fine. Globals in development builds: __app (main store), __sim, __view3d (the 3D view), __detail, __mcp. For finding bugs, not for doing the job: prefer the proper tools.',
    input: { type: 'object', properties: { code: { type: 'string', description: 'An expression, or statements with return' } }, required: ['code'] },
    run: async ({ code }) => {
      if (!import.meta.env.DEV && !useDevAccess.getState().allowed) throw new Error("Developer access hasn't been allowed. Call request_dev_access with your reason: the person must click Allow in Simflate's pop-up.");
      const src = String(code);
      const body = /\breturn\b|;\s*\S/.test(src) ? src : `return (${src});`;
      // eslint-disable-next-line @typescript-eslint/no-implied-eval
      const fn = new Function(`return (async () => { ${body} })();`) as () => Promise<unknown>;
      const t = performance.now();
      const value = await fn();
      const out = JSON.stringify(safe(value), null, 1) ?? 'undefined';
      return { ms: Math.round(performance.now() - t), result: out.length > 20000 ? `${out.slice(0, 20000)} … (${out.length} characters, cut)` : JSON.parse(out === 'undefined' ? 'null' : out) };
    },
  },
];
