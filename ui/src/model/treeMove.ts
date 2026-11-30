// Moving lines in the Shapes tree (session 30): within a layer to reorder,
// or into another layer to change their type. Shared by the tree's drag and
// drop and the AI connection's move_shape (session 31), so both do the same.

import { isClosed, roleOf, withRole, type LineRole, type Shape } from './shapes';

/** Where the lines go: above or below a row, or into a layer (as its top row). */
export type TreeTarget = { id: string; pos: 'before' | 'after' } | { layer: LineRole };

/** Outline and Clamp need closed loops. */
export const needsClosed = (r: LineRole) => r === 'outline' || r === 'clamp';

/** Can these lines go into this layer? (An open line can't be an Outline or a Clamp.) */
export function canMoveTo(shapes: Shape[], ids: string[], layer: LineRole): boolean {
  return ids.length > 0 && !(needsClosed(layer) && shapes.some((s) => ids.includes(s.id) && !isClosed(s)));
}

/** The drawing after the move, or null if it can't be done. "before" is
 *  above the row in the list; the list shows the newest (last drawn) first,
 *  so above a row is after it in the drawing order. */
export function moveShapes(shapes: Shape[], ids: string[], target: TreeTarget): { shapes: Shape[]; moved: string[] } | null {
  const ref = 'layer' in target ? null : shapes.find((s) => s.id === target.id);
  if (!('layer' in target) && (!ref || ids.includes(ref.id))) return null;
  const layer = 'layer' in target ? target.layer : roleOf(ref!);
  if (!canMoveTo(shapes, ids, layer)) return null;
  const moving = shapes.filter((s) => ids.includes(s.id)).map((s) => (roleOf(s) === layer ? s : withRole(s, layer)));
  if (!moving.length) return null;
  const rest = shapes.filter((s) => !ids.includes(s.id));
  let at: number;
  if ('layer' in target) {
    const last = rest.map((s, i) => (roleOf(s) === layer ? i : -1)).filter((i) => i >= 0).pop();
    at = last === undefined ? rest.length : last + 1;
  } else {
    const i = rest.findIndex((s) => s.id === target.id);
    if (i < 0) return null;
    at = target.pos === 'before' ? i + 1 : i;
  }
  return { shapes: [...rest.slice(0, at), ...moving, ...rest.slice(at)], moved: moving.map((s) => s.id) };
}
