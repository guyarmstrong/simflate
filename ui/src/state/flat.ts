// Flat pattern wizard and viewing (session 57, FLAT-PATTERN-2026-12-07.md).
// The patterns themselves live on their solid (Solid.patterns: saved, undone
// and resized with it); this store is only what the wizard and tree show.

import { create } from 'zustand';
import { newId } from '../model/shapes';
import { autoCorner, collectAllBends, edgeFaces, FLAT_DEFAULTS, faceOwners, isSteel, newPattern, resolvePieces, type FlatPattern, type FlatSettings, type SeamCorner } from '../model/unfold';
import { solidGeom, type Solid } from '../model/solids';
import { solids, useSolids } from './solids';
import { useApp } from './store';

/** What clicking an edge does in the wizard. */
export type EdgeMode = 'bend' | 'corner';

/** Edit overlaps' draft: the Seam corners rule and the seams set by hand. */
export interface CornerDraft {
  rule: FlatSettings['seamDefault'];
  seams: Record<string, SeamCorner>;
}

interface FlatState {
  /** The wizard: open with no solid yet (pick a face on any), or editing a pattern. */
  editing: { solid: string | null; pattern: string | null } | null;
  /** Clicking a face starts a new piece (else it picks the piece to grow). */
  newPiece: boolean;
  /** The piece clicked edges grow from (index into the pattern's pieces). */
  active: number;
  edgeMode: EdgeMode;
  /** Patterns shown on the board in flat pattern colours: "solidId/patternId". */
  viewing: string[];
  /** Edit overlaps (Guy, s57): the seam corners being changed in the wrapped
   *  view, kept apart until Save. Null when not in that view. */
  corners: CornerDraft | null;
  /** Show sheets (Guy, s58): each piece on its own sheet outline, turned to fit. */
  sheets: boolean;
}

export const useFlat = create<FlatState>(() => ({ editing: null, newPiece: true, active: 0, edgeMode: 'bend', viewing: [], corners: null, sheets: false }));

const SETTINGS_KEY = 'simflate.flat.settings';
/** The last settings used (a new pattern starts from them), with the
 *  drawing's own sheet thickness: the pattern is cut from that steel, so a
 *  remembered 1 mm must not win over a 0.5 mm drawing (Guy, s80). */
export function lastSettings(): FlatSettings {
  let s: FlatSettings;
  try {
    s = { ...FLAT_DEFAULTS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') };
  } catch {
    s = { ...FLAT_DEFAULTS };
  }
  const t = useApp.getState().settings?.thicknessMm;
  return t && t > 0 ? { ...s, thickness: t } : s;
}

/** "solid/pattern" for a whole pattern, "solid/pattern/i" for one of its pieces. */
export const viewKey = (solid: string, pattern: string, piece?: number) => (piece === undefined ? `${solid}/${pattern}` : `${solid}/${pattern}/${piece}`);

const solidOf = (id: string | null | undefined) => (id ? useSolids.getState().solids.find((s) => s.id === id) : undefined);

/** The pattern being edited, and its solid. */
export function editingPattern(): { solid: Solid; pattern: FlatPattern } | null {
  const e = useFlat.getState().editing;
  const s = solidOf(e?.solid);
  const p = s?.patterns?.find((q) => q.id === e?.pattern);
  return s && p ? { solid: s, pattern: p } : null;
}

function savePattern(s: Solid, p: FlatPattern) {
  const list = s.patterns ?? [];
  const next = list.some((q) => q.id === p.id) ? list.map((q) => (q.id === p.id ? p : q)) : [...list, p];
  solids.update(s.id, { patterns: next });
}

/** The explicit pieces only (leftover one-face pieces are not stored). */
function tidy(s: Solid, pieces: FlatPattern['pieces']): FlatPattern['pieces'] {
  return resolvePieces(s, { pieces }).slice(0, pieces.length);
}

export const flat = {
  /** Open the wizard: a pattern to edit, or none (pick a face to start). */
  open(solid?: string, pattern?: string) {
    useFlat.setState({ editing: { solid: solid ?? null, pattern: pattern ?? null }, newPiece: !pattern, active: 0, edgeMode: 'bend', viewing: [], corners: null });
    useSolids.setState({ picked: [], tool: 'select' });
  },
  close() {
    useFlat.setState({ editing: null, corners: null });
  },
  /** A face clicked in the wizard. */
  face(solidId: string, face: number) {
    const st = useFlat.getState();
    if (!st.editing || st.corners) return; // Edit overlaps: only seams click
    const s = solidOf(solidId);
    if (!s || face < 0 || face >= solidGeom(s).faces.length || !isSteel(s, face)) return;
    if (st.editing.solid && st.editing.solid !== solidId) return; // other solids are hidden
    let p = editingPattern()?.pattern;
    if (!p) {
      p = newPattern(s, newId(), lastSettings());
      useFlat.setState({ editing: { solid: s.id, pattern: p.id } });
    }
    const own = faceOwners(s, p.pieces.length ? p.pieces : []);
    const explicit = p.pieces.length;
    const inPiece = own[face] >= 0 && own[face] < explicit ? own[face] : -1;
    if (st.newPiece) {
      if (inPiece >= 0) {
        // A face of a piece: it becomes that piece's base (same bends, laid from here).
        const pieces = p.pieces.map((q, i) => (i === inPiece ? { ...q, base: face } : q));
        savePattern(s, { ...p, pieces: tidy(s, pieces) });
        useFlat.setState({ newPiece: false, active: inPiece });
        return;
      }
      const pieces = [...p.pieces, { base: face, bends: [] }];
      savePattern(s, { ...p, pieces: tidy(s, pieces) });
      useFlat.setState({ newPiece: false, active: pieces.length - 1 });
      return;
    }
    if (inPiece >= 0) useFlat.setState({ active: inPiece });
  },
  /** An edge clicked in the wizard: bend / unbend, or the seam's corner. */
  edge(solidId: string, key: string) {
    const st = useFlat.getState();
    const cur = editingPattern();
    if (!cur || cur.solid.id !== solidId) return;
    const { solid: s, pattern: p } = cur;
    const g = solidGeom(s);
    const fs = edgeFaces(g).get(key);
    if (!fs || fs.length !== 2 || !fs.every((f) => isSteel(s, f))) return;
    const pieces = p.pieces;
    const bentIn = pieces.findIndex((q) => q.bends.includes(key));
    if (st.corners) {
      // Edit overlaps: a seam steps over → under → mitre from how it is now.
      if (bentIn >= 0) return;
      const [f1, f2] = [Math.min(...fs), Math.max(...fs)];
      const d = withDraft(p, st.corners);
      const now = d.seams[key] ?? autoCorner(s, g, resolvePieces(s, d), d.settings, f1, f2);
      const order: SeamCorner[] = [f1, f2, 'mitre'];
      const i = order.indexOf(now);
      useFlat.setState({ corners: { ...st.corners, seams: { ...st.corners.seams, [key]: order[(i + 1) % order.length] } } });
      return;
    }
    // One kind of click (Guy, s57: the Bend / Seam corner switch was not
    // clear): a fold folds back, an edge to an unplaced panel bends it, and
    // a seam between two placed panels cycles its corner.
    {
      if (bentIn >= 0) {
        // Unbend: that panel (and anything grown beyond it) folds back up.
        const next = pieces.map((q, i) => (i === bentIn ? { ...q, bends: q.bends.filter((k) => k !== key) } : q));
        savePattern(s, { ...p, pieces: tidy(s, next) });
        return;
      }
      const own = faceOwners(s, pieces);
      const a = st.active;
      const [f1, f2] = fs;
      const placedAt = (f: number) => own[f] >= 0 && own[f] < pieces.length;
      // Seams are only changed in the Edit overlaps view (Guy, s57).
      if (placedAt(f1) && placedAt(f2)) return;
      if (!pieces[a]) return;
      const mine = own[f1] === a ? f1 : own[f2] === a ? f2 : -1;
      if (mine < 0) return; // not on this piece
      const next = pieces.map((q, i) => (i === a ? { ...q, bends: [...q.bends, key] } : q));
      savePattern(s, { ...p, pieces: tidy(s, next) });
      return;
    }
  },
  setEdgeMode(edgeMode: EdgeMode) {
    useFlat.setState({ edgeMode });
  },
  /** Edit overlaps: the wrapped view, seams changed in a draft until Save. */
  editCorners() {
    const cur = editingPattern();
    if (cur) useFlat.setState({ corners: { rule: cur.pattern.settings.seamDefault ?? 'over', seams: { ...cur.pattern.seams } } });
  },
  saveCorners() {
    const cur = editingPattern();
    const c = useFlat.getState().corners;
    if (cur && c) {
      const d = withDraft(cur.pattern, c);
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(d.settings));
      } catch {
        /* storage full */
      }
      savePattern(cur.solid, { ...d, seams: handSet(cur.solid, d, c.seams) });
    }
    useFlat.setState({ corners: null });
  },
  /** The Seam corners switch (Guy, s57): one rule for every seam, clearing
   *  the ones set by hand. In Edit overlaps it changes the draft (Save keeps
   *  it, Cancel drops it); otherwise it saves at once, one undo step.
   *  Returns how many hand-set seams it cleared. */
  seamRule(rule: FlatSettings['seamDefault']): number {
    const cur = editingPattern();
    if (!cur) return 0;
    const st = useFlat.getState();
    if (st.corners) {
      const n = Object.keys(handSet(cur.solid, withDraft(cur.pattern, st.corners), st.corners.seams)).length;
      useFlat.setState({ corners: { rule, seams: {} } });
      return n;
    }
    const { solid: s, pattern: p } = cur;
    const n = Object.keys(handSet(s, p, p.seams)).length;
    const settings = { ...p.settings, seamDefault: rule };
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      /* storage full */
    }
    savePattern(s, { ...p, settings, seams: {} });
    return n;
  },
  cancelCorners() {
    useFlat.setState({ corners: null });
  },
  startNewPiece() {
    useFlat.setState({ newPiece: true, edgeMode: 'bend' });
  },
  /** Every bend the active piece can take, least weld and fitting the sheet. */
  collectAll() {
    const cur = editingPattern();
    const st = useFlat.getState();
    if (!cur || st.newPiece || !cur.pattern.pieces[st.active]) return;
    const bends = collectAllBends(cur.solid, cur.pattern, st.active);
    const pieces = cur.pattern.pieces.map((q, i) => (i === st.active ? { ...q, bends } : q));
    savePattern(cur.solid, { ...cur.pattern, pieces: tidy(cur.solid, pieces) });
  },
  removePiece(i: number) {
    const cur = editingPattern();
    if (!cur) return;
    const pieces = cur.pattern.pieces.filter((_, k) => k !== i);
    savePattern(cur.solid, { ...cur.pattern, pieces: tidy(cur.solid, pieces) });
    useFlat.setState({ active: 0 });
  },
  settings(patch: Partial<FlatSettings>) {
    const cur = editingPattern();
    if (!cur) return;
    const settings = { ...cur.pattern.settings, ...patch };
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      /* storage full */
    }
    savePattern(cur.solid, { ...cur.pattern, settings });
  },
  rename(name: string) {
    const cur = editingPattern();
    if (cur && name.trim()) savePattern(cur.solid, { ...cur.pattern, name: name.trim() });
  },
  /** Start the pattern again on the solid as it is now (after its panels changed). */
  redo() {
    const cur = editingPattern();
    if (!cur) return;
    savePattern(cur.solid, { ...cur.pattern, pieces: [], seams: {}, faceCount: solidGeom(cur.solid).faces.length });
    useFlat.setState({ newPiece: true, active: 0 });
  },
  /** Tree: click shows a pattern (Ctrl adds or removes), anything else leaves. */
  view(solid: string, pattern: string, add: boolean, piece?: number) {
    const k = viewKey(solid, pattern, piece);
    // One pattern per solid at a time (Guy, s57): two ways of making the same
    // shape would lie on top of each other. Ctrl+click adds other solids'
    // patterns, or more pieces of the same pattern.
    const mine = viewKey(solid, pattern);
    const otherRun = (q: string) => q.startsWith(`${solid}/`) && q !== mine && !q.startsWith(`${mine}/`);
    useFlat.setState((s) => ({
      viewing: add ? (s.viewing.includes(k) ? s.viewing.filter((q) => q !== k) : [...s.viewing.filter((q) => !otherRun(q)), k]) : [k],
    }));
    useSolids.setState({ picked: [] });
  },
  stopViewing() {
    if (useFlat.getState().viewing.length) useFlat.setState({ viewing: [] });
  },
  /** Delete the patterns being viewed (the tree's bin). */
  deleteViewed() {
    const v = useFlat.getState().viewing;
    if (!v.length) return false;
    for (const s of useSolids.getState().solids) {
      // Whole patterns only (a piece row is part of its pattern, not deleted alone).
      const drop = new Set(v.filter((k) => k.startsWith(`${s.id}/`) && k.split('/').length === 2).map((k) => k.slice(s.id.length + 1)));
      if (drop.size) solids.update(s.id, { patterns: (s.patterns ?? []).filter((p) => !drop.has(p.id)) });
    }
    useFlat.setState({ viewing: [] });
    return true;
  },
};

/** Only the seams that differ from their rule (the rest follow it, so a rule
 *  change moves them too). */
function handSet(s: Solid, p: FlatPattern, seams: Record<string, SeamCorner>): Record<string, SeamCorner> {
  const g = solidGeom(s);
  const ef = edgeFaces(g);
  const pieces = resolvePieces(s, p);
  const out: Record<string, SeamCorner> = {};
  for (const [k, c] of Object.entries(seams)) {
    const fs = ef.get(k);
    if (!fs || fs.length !== 2) continue;
    const auto = autoCorner(s, g, pieces, p.settings, Math.min(fs[0], fs[1]), Math.max(fs[0], fs[1]));
    if (c !== auto) out[k] = c;
  }
  return out;
}

/** A pattern as Edit overlaps' draft has it (its rule and hand-set seams). */
export function withDraft(p: FlatPattern, c: CornerDraft | null): FlatPattern {
  return c ? { ...p, seams: c.seams, settings: { ...p.settings, seamDefault: c.rule } } : p;
}

/** How many seams differ from the rule (the switch shows Custom). */
export function customSeams(s: Solid, p: FlatPattern): number {
  return Object.keys(handSet(s, p, p.seams)).length;
}

/** Picking parts on the board leaves the flat pattern view. */
useSolids.subscribe((s, prev) => {
  if (s.picked !== prev.picked && s.picked.length) flat.stopViewing();
});
