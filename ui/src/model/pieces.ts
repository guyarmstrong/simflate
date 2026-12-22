// Turn the drawing into weldable pieces. Every contour is a weld unless it is
// construction:
//   outermost closed outline → perimeter of a piece
//   closed outline inside it → welded cut-out (hole)
//   closed outline inside a hole → a new, separate piece
//   weld line (open, or a closed weld loop) inside a piece → weld seam
// Outlines that touch are tidied first (see heal.ts). Anything that would leak
// (open perimeter, crossing welds) is reported, with where it is.

import { distToSegment, pointInPolygon, polylinesCrossing, selfCrossing, signedArea, type Vec2 } from './geometry';
import { heal, insidePoint, TOUCH_TOL, type Tidied } from './heal';
import { clampSideOf, roleOf, worldContours, type ClampSide, type LineRole, type Shape } from './shapes';

export interface Piece {
  outer: Vec2[];
  holes: Vec2[][];
  seams: Vec2[][];
  /** Closed weld loops (also in `seams`) whose inside isn't inflated. */
  flats?: Vec2[][];
  /** Clamp areas (the plates take these shapes). Not tied to this piece:
   *  every piece's are used together; kept on the piece holding them (or the
   *  first) so they travel with the pieces to the solver. */
  clamps?: Clamp[];
}

export interface Clamp {
  pts: Vec2[];
  side: ClampSide;
  /** Cut out of the plates it's on (areas without it join together). */
  hole?: boolean;
}

export interface Problem {
  shapeId: string;
  message: string;
  /** Where on the drawing (world mm), for the mark on the board. */
  at?: Vec2;
}

export interface PieceReport {
  pieces: Piece[];
  problems: Problem[];
  /** What was cleaned up on the way in. */
  tidied: Tidied;
}

interface Loop {
  shapeId: string;
  pts: Vec2[];
  area: number;
  depth: number;
  parent: number;
  piece: number;
}

/** One line for the Weld check: "Tidied: 6 touching points · 3 duplicates", or null. */
export function tidiedText(t: Tidied): string | null {
  const parts = [
    t.touches && `${t.touches} touching point${t.touches > 1 ? 's' : ''}`,
    t.duplicates && `${t.duplicates} duplicate${t.duplicates > 1 ? 's' : ''}`,
    t.scraps && `${t.scraps} stray line${t.scraps > 1 ? 's' : ''}`,
    t.onEdge && `${t.onEdge} weld line${t.onEdge > 1 ? 's' : ''} on an outline`,
  ].filter(Boolean);
  return parts.length ? `Tidied: ${parts.join(' · ')}` : null;
}

/** Hidden lines (eye off) and lines on a hidden layer are left out, like
 *  Construction (Guy, s65: what you see is what inflates). */
export function buildPieces(shapes: Shape[], hiddenRoles: readonly LineRole[] = []): PieceReport {
  const problems: Problem[] = [];
  const raw: { shapeId: string; pts: Vec2[] }[] = [];
  const rawLines: { shapeId: string; pts: Vec2[] }[] = [];
  const openOutlines = new Set<string>();
  const flatIds = new Set<string>();
  const clamps: (Clamp & { shapeId: string })[] = [];

  for (const s of shapes) {
    const role = roleOf(s);
    if (role === 'construction' || s.hidden || hiddenRoles.includes(role)) continue;
    for (const c of worldContours(s)) {
      if (c.pts.length < 2) continue;
      if (role === 'clamp') {
        // Clamp areas aren't welds: they only shape the plates.
        if (!c.closed || c.pts.length < 3 || Math.abs(signedArea(c.pts)) < 1e-6) {
          problems.push({ shapeId: s.id, message: `${s.name} is a clamp but isn't a closed area. Close it, or make it a Weld line or Construction`, at: c.pts[c.pts.length - 1] });
          continue;
        }
        const at = selfCrossing(c.pts, true);
        if (at) {
          problems.push({ shapeId: s.id, message: `${s.name} crosses itself: a clamp area must be a simple loop`, at });
          continue;
        }
        clamps.push({ shapeId: s.id, pts: ccw(c.pts), side: clampSideOf(s), ...(s.clampHole ? { hole: true } : {}) });
        continue;
      }
      if (role === 'weld') {
        if (s.flat && c.closed && c.pts.length > 2) flatIds.add(s.id);
        // A closed weld loop goes to the mesher as a seam that comes back to
        // its start: welded round, not cut out.
        rawLines.push({ shapeId: s.id, pts: c.closed && c.pts.length > 2 ? [...c.pts, c.pts[0]] : c.pts });
      } else if (c.closed) {
        if (c.pts.length < 3 || Math.abs(signedArea(c.pts)) < 1e-6) continue;
        raw.push({ shapeId: s.id, pts: c.pts });
      } else {
        openOutlines.add(s.id);
        rawLines.push({ shapeId: s.id, pts: c.pts });
      }
    }
  }

  const { loops: healed, lines, tidied } = heal(raw, rawLines);
  const nameOf = (id: string, fallback: string) => shapes.find((s) => s.id === id)?.name ?? fallback;

  const loops: Loop[] = [];
  for (const l of healed) {
    const at = selfCrossing(l.pts, true);
    if (at) {
      problems.push({ shapeId: l.shapeId, message: `${nameOf(l.shapeId, 'Shape')} crosses itself: the weld would leak`, at });
      continue;
    }
    loops.push({ shapeId: l.shapeId, pts: l.pts, area: Math.abs(signedArea(l.pts)), depth: 0, parent: -1, piece: -1 });
  }

  // Crossing welds can't be meshed — flag both shapes.
  const crossed = new Set<number>();
  for (let i = 0; i < loops.length; i++) {
    for (let j = i + 1; j < loops.length; j++) {
      const at = polylinesCrossing(loops[i].pts, true, loops[j].pts, true);
      if (at) {
        crossed.add(i);
        crossed.add(j);
        const a = nameOf(loops[i].shapeId, 'shape');
        const b = nameOf(loops[j].shapeId, 'shape');
        problems.push({ shapeId: loops[i].shapeId, message: `${a} overlaps ${b}: welds can't cross`, at });
        problems.push({ shapeId: loops[j].shapeId, message: `${b} overlaps ${a}: welds can't cross`, at });
      }
    }
  }
  const usable = loops.filter((_, i) => !crossed.has(i)).sort((a, b) => b.area - a.area);
  // With an outline thrown out, weld lines can't be judged: fix that first.
  const outlineLost = problems.length > 0;

  // Nesting: parent = smallest loop containing this one.
  for (let i = 0; i < usable.length; i++) {
    const probe = insidePoint(usable[i].pts);
    for (let j = i - 1; j >= 0; j--) {
      if (usable[j].area > usable[i].area && pointInPolygon(probe, usable[j].pts)) {
        usable[i].parent = j;
        usable[i].depth = usable[j].depth + 1;
        break;
      }
    }
  }

  const pieces: Piece[] = [];
  for (const l of usable) {
    if (l.depth % 2 === 0) {
      l.piece = pieces.length;
      pieces.push({ outer: ccw(l.pts), holes: [], seams: [] });
    }
  }
  for (const l of usable) {
    if (l.depth % 2 === 1) {
      l.piece = usable[l.parent].piece;
      pieces[l.piece].holes.push(l.pts);
    }
  }

  for (const line of lines) {
    // Test the middle of the first stretch: a weld line usually ends exactly
    // on the outline, where "inside" is a coin toss.
    let probe: Vec2 = [(line.pts[0][0] + line.pts[1][0]) / 2, (line.pts[0][1] + line.pts[1][1]) / 2];
    let host = hostOf(probe, usable);
    // That middle can lie on an outline too (a weld traced along the edge, or
    // running along it for a stretch): then the line's points clear of every
    // edge decide, by vote. Lines whose first stretch is clear are judged as before.
    if (onAnEdge(probe, usable)) {
      const voted = voteHost(line.pts, usable);
      if (voted) [host, probe] = voted;
      else {
        // All along an edge: welded already. Keep it with the piece of that
        // edge (as before, when the toss came out inside), with a note.
        const edge = usable.findIndex((l) => onEdge(probe, l.pts));
        if (edge >= 0) {
          const pc = pieces[usable[edge].piece];
          pc.seams.push(line.pts);
          tidied.onEdge = (tidied.onEdge ?? 0) + 1;
          continue;
        }
      }
    }
    const name = nameOf(line.shapeId, 'Line');
    if (host < 0) {
      if (outlineLost) continue;
      problems.push(
        openOutlines.has(line.shapeId)
          ? { shapeId: line.shapeId, message: `${name} is an open outline: the weld would leak`, at: line.pts[line.pts.length - 1] }
          : { shapeId: line.shapeId, message: `${name} is a weld line outside any outline: it would leak. Move it inside an outline, or make it Outline (if closed) or Construction`, at: probe },
      );
    } else if (usable[host].depth % 2 === 1) {
      problems.push({ shapeId: line.shapeId, message: `${name} sits inside a cut-out and is ignored`, at: probe });
    } else {
      const pc = pieces[usable[host].piece];
      pc.seams.push(line.pts);
      // A closed loop comes back to its start (see above); the flat area is that loop.
      const closed = line.pts.length > 3 && line.pts[0][0] === line.pts[line.pts.length - 1][0] && line.pts[0][1] === line.pts[line.pts.length - 1][1];
      if (flatIds.has(line.shapeId) && closed) (pc.flats ??= []).push(ccw(line.pts.slice(0, -1)));
    }
  }

  // Clamps ride on the piece they sit in (any piece will do: the solver uses them all).
  if (pieces.length) {
    for (const c of clamps) {
      const probe = insidePoint(c.pts);
      const host = pieces.findIndex((p) => pointInPolygon(probe, p.outer));
      (pieces[Math.max(host, 0)].clamps ??= []).push({ pts: c.pts, side: c.side, ...(c.hole ? { hole: true } : {}) });
    }
  }

  return { pieces, problems, tidied };
}

/** The smallest loop holding p (loops are sorted largest first), or -1. */
function hostOf(p: Vec2, loops: Loop[]): number {
  for (let j = loops.length - 1; j >= 0; j--) if (pointInPolygon(p, loops[j].pts)) return j;
  return -1;
}

/** p lies on this closed loop's edge (within the tidy-up distance). */
function onEdge(p: Vec2, loop: Vec2[]): boolean {
  for (let i = 0; i < loop.length; i++) if (distToSegment(p, loop[i], loop[(i + 1) % loop.length]) <= TOUCH_TOL) return true;
  return false;
}

const onAnEdge = (p: Vec2, loops: Loop[]) => loops.some((l) => onEdge(p, l.pts));

/** Where a weld line sits, judged by its points (corners and the middles of
 *  its stretches) that are clear of every edge: the loop most of them are in,
 *  and one of them for the mark on the board. Null if all lie on edges. */
function voteHost(pts: Vec2[], loops: Loop[]): [number, Vec2] | null {
  const votes = new Map<number, { n: number; at: Vec2 }>();
  const count = (p: Vec2) => {
    if (onAnEdge(p, loops)) return;
    const h = hostOf(p, loops);
    const v = votes.get(h);
    if (v) v.n += 1;
    else votes.set(h, { n: 1, at: p });
  };
  for (let i = 0; i < pts.length; i++) {
    count(pts[i]);
    if (i > 0) count([(pts[i - 1][0] + pts[i][0]) / 2, (pts[i - 1][1] + pts[i][1]) / 2]);
  }
  let best: [number, Vec2] | null = null;
  let most = 0;
  for (const [h, v] of votes) if (v.n > most) [best, most] = [[h, v.at], v.n];
  return best;
}

function ccw(pts: Vec2[]): Vec2[] {
  return signedArea(pts) < 0 ? [...pts].reverse() : pts;
}
