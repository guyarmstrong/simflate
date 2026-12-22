// Copy / paste of solids in 3D Draw (Simflate 2.0). Copy puts two things on
// the clipboard (src-tauri skp_copy.rs): Simflate's own copy, marked text with
// the solids as they are (panel types, framed edges, rigid lines, sizes,
// place), like the 2D board's own copies; and a SketchUp copy of the faces, so
// SketchUp's Paste takes them. Paste here prefers the own copy (nothing lost).

import { isDesktop } from './files';
import { readClipboard } from './clipboard';
import { panelType, solidGeom, type Solid, type V3 } from '../model/solids';
import type { Body } from '../model/bodies';

const MARK = 'Simflate solids v1\n';
/** With Rigid or Construction items too (s65). */
const MARK_ITEMS = 'Simflate items v1\n';

/** SketchUp tags per kind, so a round trip through SketchUp keeps them (s65). */
export const SKP_TAGS = { inflate: 'Simflate Inflate', rigid: 'Simflate Rigid', construction: 'Simflate Construction' } as const;

/** What SketchUp is given (src-tauri skp_copy.rs CopySolid). */
interface SkpItem {
  name: string;
  verts: V3[];
  faces: number[][];
  tag: string;
  holes: [number, number[]][];
  lines: [number, number][];
}

/** Steel and items as SketchUp groups (faces, holes, bars), each on its kind's tag. */
export function skpItems(list: Solid[], bodies: Body[] = []): SkpItem[] {
  const steel = list.map((s): SkpItem => {
    const g = solidGeom(s);
    // Open panels: no steel there, so no face for SketchUp either.
    return { name: s.name, verts: g.verts, faces: g.faces.filter((_, i) => panelType(s, i) !== 'open'), tag: SKP_TAGS.inflate, holes: [], lines: [] };
  });
  const items = bodies.map((b): SkpItem => {
    const verts: V3[] = [];
    const at = (p: V3) => verts.push(p) - 1;
    const faces: number[][] = [];
    const holes: [number, number[]][] = [];
    b.faces.forEach((f) => {
      const fi = faces.push(f.o.map(at)) - 1;
      for (const h of f.h ?? []) holes.push([fi, h.map(at)]);
    });
    const lines = b.lines.map((l): [number, number] => [at(l.a), at(l.b)]);
    return { name: b.name, verts, faces, tag: SKP_TAGS[b.role], holes, lines };
  });
  return [...steel, ...items];
}

/** Copy solids (and items). Answers whether a SketchUp copy went on too. */
export async function copySolids(list: Solid[], bodies: Body[] = []): Promise<boolean> {
  const text = bodies.length ? MARK_ITEMS + JSON.stringify({ solids: list, bodies }) : MARK + JSON.stringify(list);
  if (isDesktop) {
    const solids = skpItems(list, bodies);
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      return await invoke<boolean>('solids_copy', { text, solids });
    } catch {
      /* no native clipboard here: text only, below */
    }
  }
  await navigator.clipboard.writeText(text);
  return false;
}

/** Simflate's own copy on the clipboard (solids, and items with it), or null. */
export async function ownSolids(): Promise<{ solids: Solid[]; bodies: Body[] } | null> {
  let text: string | undefined;
  try {
    text = (await readClipboard())?.text;
  } catch {
    return null;
  }
  // Windows hands text back with \r\n line ends.
  const m = text && /^Simflate (solids|items) v1\r?\n/.exec(text);
  if (!text || !m) return null;
  try {
    const raw = JSON.parse(text.slice(m[0].length));
    const list: unknown[] = Array.isArray(raw) ? raw : Array.isArray(raw?.solids) ? raw.solids : [];
    const bodyList: unknown[] = !Array.isArray(raw) && Array.isArray(raw?.bodies) ? raw.bodies : [];
    const solids = list.filter((s): s is Solid => !!s && typeof s === 'object' && typeof (s as Solid).kind === 'string' && Number.isFinite((s as Solid).x) && Number.isFinite((s as Solid).y));
    const bodies = bodyList.filter((b): b is Body => !!b && typeof b === 'object' && Array.isArray((b as Body).faces) && Array.isArray((b as Body).lines) && ((b as Body).role === 'rigid' || (b as Body).role === 'construction'));
    return solids.length || bodies.length ? { solids, bodies } : null;
  } catch {
    return null;
  }
}
