// Who made each undo step, and a name for it (session 37, Guy): the History
// panel shows the person's steps and the AI's side by side, with the AI's
// many quick calls folded into one row per job. The undo stacks keep whole
// copies (the drawing's shapes, the Scenes steps); each copy pushed onto a
// stack is the state *before* a change, so the change is described by that
// copy and the next one.

import { useApp } from './store';
import { useSceneHistory, captureScene, type SceneStep } from './sceneHistory';
import type { Shape } from '../model/shapes';
import { historyHooks } from './historyHooks';
export { historyHooks };

export interface StepMeta {
  by: 'ai' | 'person';
  at: number;
  /** The AI's tool (its title) and named job, when the AI made it. */
  tool?: string;
  job?: string;
}


const meta = new WeakMap<object, StepMeta>();
export const metaOf = (o: object): StepMeta | undefined => meta.get(o);

function stamp(o: object) {
  if (meta.has(o)) return;
  const ai = historyHooks.aiActing();
  meta.set(o, ai ? { by: 'ai', at: Date.now(), tool: historyHooks.aiTool(), job: historyHooks.aiJob() || undefined } : { by: 'person', at: Date.now() });
}

useApp.subscribe((a, prev) => {
  if (a.past !== prev.past && a.past.length && a.past[a.past.length - 1] === prev.shapes) stamp(prev.shapes);
});
useSceneHistory.subscribe((h, prev) => {
  if (h.past !== prev.past && h.past.length > prev.past.length - (prev.past.length >= 100 ? 1 : 0)) {
    const last = h.past[h.past.length - 1];
    if (last && !prev.past.includes(last)) stamp(last);
  }
});

// ── Plain names for the person's steps, from what changed ────────────────

const nameOf = (s: Shape) => (s as { name?: string }).name || 'shape';
const many = (n: number, one: string, verb: string, what: string) => (n === 1 ? `${verb} ${one}` : `${verb} ${n} ${what}`);

export function drawingLabel(before: Shape[], after: Shape[]): string {
  const was = new Map(before.map((s) => [s.id, s]));
  const now = new Map(after.map((s) => [s.id, s]));
  const added = after.filter((s) => !was.has(s.id));
  const gone = before.filter((s) => !now.has(s.id));
  const changed = after.filter((s) => was.has(s.id) && was.get(s.id) !== s);
  const parts: string[] = [];
  if (added.length) parts.push(many(added.length, nameOf(added[0]), 'Added', 'shapes'));
  if (gone.length) parts.push(many(gone.length, nameOf(gone[0]), 'Deleted', 'shapes'));
  if (changed.length) parts.push(many(changed.length, nameOf(changed[0]), 'Changed', 'shapes'));
  return parts.join(', ') || 'Changed the drawing';
}

export function sceneLabel(a: SceneStep, b: SceneStep): string {
  if (a.activeId !== b.activeId) return `Opened ${b.scenes.find((s) => s.id === b.activeId)?.name ?? 'a scene'}`;
  if (a.scenes.length !== b.scenes.length) return b.scenes.length > a.scenes.length ? `Added scene ${b.scenes[b.scenes.length - 1]?.name ?? ''}`.trim() : 'Deleted a scene';
  const sa = a.scenes.find((s) => s.id === a.activeId);
  const sb = b.scenes.find((s) => s.id === b.activeId);
  if (sa && sb && sa !== sb) {
    if (sa.name !== sb.name) return `Renamed scene to ${sb.name}`;
    const was = new Map(sa.items.map((i) => [i.id, i]));
    const now = new Map(sb.items.map((i) => [i.id, i]));
    const label = (i: { name?: string; kind: string }) => i.name ?? (i.kind === 'group' ? 'group' : i.kind === 'model' ? 'model' : 'form');
    const added = sb.items.filter((i) => !was.has(i.id));
    const gone = sa.items.filter((i) => !now.has(i.id));
    const changed = sb.items.filter((i) => was.has(i.id) && was.get(i.id) !== i);
    if (added.length) return many(added.length, label(added[0]), 'Placed', 'items');
    if (gone.length) return many(gone.length, label(gone[0]), 'Removed', 'items');
    if (changed.length === 1) {
      const p = was.get(changed[0].id)!;
      const c = changed[0];
      const moved = p.x !== c.x || p.y !== c.y || p.z !== c.z;
      const turned = p.rx !== c.rx || p.ry !== c.ry || p.rz !== c.rz;
      return `${moved ? 'Moved' : turned ? 'Turned' : p.scale !== c.scale ? 'Sized' : p.finish !== c.finish ? 'Changed the finish of' : 'Changed'} ${label(c)}`;
    }
    if (changed.length) return `Changed ${changed.length} items`;
  }
  if (a.environments !== b.environments || a.envId !== b.envId) return 'Changed environments';
  if (a.cameras !== b.cameras) return 'Changed cameras';
  return 'Changed the lighting';
}

/** The steps of the history on screen (drawing or Scenes), oldest first, each with its name. */
export interface Entry {
  /** Index in `past` of the state before this step. */
  index: number;
  meta: StepMeta;
  label: string;
}

export function drawingEntries(): Entry[] {
  const { past, shapes } = useApp.getState();
  return past.map((p, i) => {
    const m = meta.get(p) ?? { by: 'person' as const, at: 0 };
    return { index: i, meta: m, label: m.by === 'ai' ? m.tool || 'AI change' : drawingLabel(p, past[i + 1] ?? shapes) };
  });
}

export function sceneEntries(): Entry[] {
  const { past } = useSceneHistory.getState();
  const now = captureScene();
  return past.map((p, i) => {
    const m = meta.get(p) ?? { by: 'person' as const, at: 0 };
    return { index: i, meta: m, label: m.by === 'ai' ? m.tool || 'AI change' : sceneLabel(p, past[i + 1] ?? now) };
  });
}

/** The history list for the AI (s77, as the undo list): newest first, at most `max`.
 *  `step` counts back from now (1 = the last change); going back to before a step undoes it and every later one. */
export function historyView(entries: Entry[], max = 40) {
  const n = entries.length;
  return {
    steps: n,
    list: entries
      .slice(-max)
      .reverse()
      .map((e) => ({ step: n - e.index, by: e.meta.by, label: e.meta.by === 'ai' && e.meta.job ? `${e.meta.job}: ${e.label}` : e.label })),
  };
}
