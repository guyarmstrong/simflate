// The flat folded back up (Guy, s57: "do it properly"). The cut outline the
// DXF carries (seam cut-backs, weld gaps, relief holes, bend strips) is bent
// at each bend line round the real inside radius, and given its thickness.
// So the Edit overlaps view shows what the laser cut will really make.

import * as THREE from 'three';
import pc from 'polygon-clipping';
import type { MultiPolygon, Polygon } from 'polygon-clipping';
import { faceNormal, solidGeom, type Solid, type V3 } from './solids';
import { bendAngle, seamCorners, unfold, type FlatPattern, type P2 } from './unfold';
import { edgeKey } from './solids';

export interface FoldedPiece {
  index: number;
  /** Triangles, three xyz per corner: the outside, the inside and the cut walls. */
  tris: number[];
  /** The cut outline on both faces of the sheet. */
  lines: [V3, V3][];
  /** Shadow on panels that run under a seam: triangles on the steel's own
   *  outside face (same points, nothing lifted), each corner's distance from
   *  the seam (mm); the view fades it out at a width it sets by zoom. */
  shade: { pos: number[]; dist: number[] };
}

const add = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const dot2 = (a: P2, b: P2) => a[0] * b[0] + a[1] * b[1];
const sub2 = (a: P2, b: P2): P2 => [a[0] - b[0], a[1] - b[1]];

function inPoly(p: P2, poly: P2[], eps: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  if (inside) return true;
  return distToPoly(p, poly) <= eps;
}

function distToPoly(p: P2, poly: P2[]): number {
  let d = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const ab = sub2(b, a);
    const l2 = dot2(ab, ab) || 1;
    const t = Math.max(0, Math.min(1, dot2(sub2(p, a), ab) / l2));
    d = Math.min(d, Math.hypot(p[0] - a[0] - ab[0] * t, p[1] - a[1] - ab[1] * t));
  }
  return d;
}

/** Every piece of a pattern folded up, the sheet `T` thick (may be drawn
 *  thicker than real; the bends keep their real radius on the drawn face). */
export function foldPattern(s: Solid, pat: FlatPattern, T: number, shadowW = 0): FoldedPiece[] {
  const g = solidGeom(s);
  const st = pat.settings;
  const res = unfold(s, pat);
  // The steel runs inward from an outside drawing, outward from an inside one.
  const sg = st.drawn === 'outside' ? -1 : 1;
  const frameOf = (f: number) => {
    const fv = g.faces[f];
    const n = faceNormal(g, fv);
    const o = g.verts[fv[0]];
    const e: V3 = [g.verts[fv[1]][0] - o[0], g.verts[fv[1]][1] - o[1], g.verts[fv[1]][2] - o[2]];
    const l = Math.hypot(...e) || 1;
    const u: V3 = [e[0] / l, e[1] / l, e[2] / l];
    const v: V3 = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
    return { n, o, u, v };
  };
  const corners = seamCorners(s, pat);
  const out: FoldedPiece[] = [];
  for (const piece of res.pieces) {
    const frames = new Map<number, ReturnType<typeof frameOf>>();
    const fr = (f: number) => {
      if (!frames.has(f)) frames.set(f, frameOf(f));
      return frames.get(f)!;
    };
    // A point of the flat on face f's panel, at depth t into the steel.
    const flange = (f: number, p: P2, t: number): V3 => {
      const pl = piece.frames.get(f)!;
      const dx = p[0] - pl.t[0];
      const dy = p[1] - pl.t[1];
      const x = pl.cos * dx + pl.sin * dy;
      const y = -pl.sin * dx + pl.cos * dy;
      const { n, o, u, v } = fr(f);
      return add(add(add(o, u, x), v, y), n, sg * t);
    };
    // Bend strips: the drawn face rolls round a cylinder from the parent's
    // flange end to the child's, at the bend's real radius.
    const strips = piece.strips.map((q, i) => {
      const [pf, cf] = piece.stripFaces[i];
      const { theta, convex } = bendAngle(g, pf, cf);
      const e = sub2(q[1], q[0]);
      const el = Math.hypot(e[0], e[1]) || 1;
      const eDir: P2 = [e[0] / el, e[1] / el];
      let w: P2 = [-eDir[1], eDir[0]];
      if (dot2(sub2(q[3], q[0]), w) < 0) w = [-w[0], -w[1]];
      const width = Math.max(dot2(sub2(q[3], q[0]), w), 1e-6);
      const drawnOutsideOfBend = (st.drawn === 'outside') === convex;
      const rD = st.radius + (drawnOutsideOfBend ? st.thickness : 0);
      const sc = convex ? -1 : 1; // which side of the parent the bend's centre is
      const nP = fr(pf).n;
      const nC = fr(cf).n;
      const d0 = new THREE.Vector3(...nP).multiplyScalar(-sc);
      const d1 = new THREE.Vector3(...nC).multiplyScalar(-sc);
      const steps = Math.max(2, Math.ceil(theta / (Math.PI / 18)));
      const map = (p: P2, t: number): V3 => {
        const rel = sub2(p, q[0]);
        const sAcross = Math.max(0, Math.min(width, dot2(rel, w)));
        const along: P2 = [q[0][0] + eDir[0] * dot2(rel, eDir), q[0][1] + eDir[1] * dot2(rel, eDir)];
        const E = flange(pf, along, 0);
        const C = add(E, nP, sc * rD);
        const phi = (theta * sAcross) / width;
        // Turn d0 toward d1 by phi (they are theta apart).
        const axis = new THREE.Vector3().crossVectors(d0, d1);
        const dir = axis.lengthSq() < 1e-12 ? d0.clone() : d0.clone().applyAxisAngle(axis.normalize(), phi);
        const r = Math.max(0, sg === sc ? rD - t : rD + t);
        return add(C, [dir.x, dir.y, dir.z], r);
      };
      return { q, steps, w, width, map, theta };
    });
    type Cell = { poly: P2[]; map: (p: P2, t: number) => V3 };
    const cells: Cell[] = [];
    for (const sp of strips) {
      const lerp = (a: P2, b: P2, k: number): P2 => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
      for (let k = 0; k < sp.steps; k++) {
        const a = k / sp.steps;
        const b = (k + 1) / sp.steps;
        cells.push({ poly: [lerp(sp.q[0], sp.q[3], a), lerp(sp.q[1], sp.q[2], a), lerp(sp.q[1], sp.q[2], b), lerp(sp.q[0], sp.q[3], b)], map: sp.map });
      }
    }
    for (const { face, pts } of piece.facePolys) cells.push({ poly: pts, map: (p, t) => flange(face, p, t) });
    const cellAt = (p: P2): Cell => {
      for (const c of cells) if (inPoly(p, c.poly, 1e-4)) return c;
      let best = cells[0];
      let bd = Infinity;
      for (const c of cells) {
        const d = distToPoly(p, c.poly);
        if (d < bd) {
          bd = d;
          best = c;
        }
      }
      return best;
    };

    // The cut shape (outer ring and holes, either way round).
    // Snapped to a 0.1 µm grid, as the flat's own outline is (polygon-clipping
    // trips over points equal but for rounding).
    const snap = (x: number) => Math.round(x * 1e4) / 1e4;
    const ring = (r: P2[]) => [...r.map((p) => [snap(p[0]), snap(p[1])] as [number, number]), [snap(r[0][0]), snap(r[0][1])] as [number, number]];
    let shape: MultiPolygon = [];
    try {
      shape = piece.outline.length ? (pc.xor([[ring(piece.outline[0])]], ...piece.outline.slice(1).map((r) => [[ring(r)]] as Polygon[])) as MultiPolygon) : [];
    } catch {
      shape = piece.outline.length ? [[ring(piece.outline[0])]] : [];
    }
    const tris: number[] = [];
    const pushTri = (a: V3, b: V3, c: V3) => tris.push(...a, ...b, ...c);
    for (const c of cells) {
      let part: MultiPolygon = [];
      try {
        part = pc.intersection(shape, [ring(c.poly)]);
      } catch {
        // Clipping can trip on near-equal points; the cell as it stands is
        // the steel there (it only misses holes and kerf), never nothing
        // (Guy, s57: a panel went missing and showed a hole).
        part = [[ring(c.poly)]];
      }
      for (const poly of part) {
        const rings = poly.map((r) => r.slice(0, -1).map(([x, y]) => new THREE.Vector2(x, y)));
        if (!rings[0] || rings[0].length < 3) continue;
        const flat = rings.flat();
        let idx: number[][] = [];
        try {
          idx = THREE.ShapeUtils.triangulateShape(rings[0], rings.slice(1));
        } catch {
          continue;
        }
        const top = flat.map((p) => c.map([p.x, p.y], 0));
        const bot = flat.map((p) => c.map([p.x, p.y], T));
        for (const [i, j, k] of idx) {
          pushTri(top[i], top[j], top[k]);
          pushTri(bot[i], bot[k], bot[j]);
        }
      }
    }

    // The cut walls and the cut line on both faces, the outline finely split
    // where it crosses a bend so it follows the curve.
    const lines: [V3, V3][] = [];
    for (const r of piece.outline) {
      const dense: P2[] = [];
      for (let i = 0; i < r.length; i++) {
        const p = r[i];
        const q = r[(i + 1) % r.length];
        dense.push(p);
        const ts: number[] = [];
        for (const sp of strips) {
          const sp0 = dot2(sub2(p, sp.q[0]), sp.w);
          const sq0 = dot2(sub2(q, sp.q[0]), sp.w);
          if (Math.abs(sq0 - sp0) < 1e-9) continue;
          for (let k = 0; k <= sp.steps; k++) {
            const tt = ((sp.width * k) / sp.steps - sp0) / (sq0 - sp0);
            if (tt <= 1e-6 || tt >= 1 - 1e-6) continue;
            const m: P2 = [p[0] + (q[0] - p[0]) * tt, p[1] + (q[1] - p[1]) * tt];
            if (inPoly(m, sp.q, Math.max(0.5, st.reliefD))) ts.push(tt);
          }
        }
        ts.sort((a, b) => a - b);
        for (const tt of ts) dense.push([p[0] + (q[0] - p[0]) * tt, p[1] + (q[1] - p[1]) * tt]);
      }
      const top = dense.map((p) => cellAt(p).map(p, 0));
      const bot = dense.map((p) => cellAt(p).map(p, T));
      for (let i = 0; i < dense.length; i++) {
        const j = (i + 1) % dense.length;
        pushTri(top[i], top[j], bot[j]);
        pushTri(top[i], bot[j], bot[i]);
        lines.push([top[i], top[j]], [bot[i], bot[j]]);
      }
    }
    // Shadows: each panel running under a seam, out to shadowW from it (the
    // widest it is ever drawn), cut to the steel as cut (bend lines and
    // neighbours stop it).
    const shade = { pos: [] as number[], dist: [] as number[] };
    if (shadowW > 0)
      for (const { face, pts } of piece.facePolys) {
        const fv = g.faces[face];
        const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length;
        const cy = pts.reduce((a, p) => a + p[1], 0) / pts.length;
        for (let i = 0; i < fv.length; i++) {
          const k = edgeKey(fv[i], fv[(i + 1) % fv.length]);
          const sc = corners.get(k);
          if (!sc || sc.corner === 'mitre' || sc.corner === face) continue;
          // From the panel's own cut edge (it stops short of the shape's edge
          // where it runs under), so the shadow starts on the steel.
          const a = pts[i];
          const b = pts[(i + 1) % pts.length];
          const e = sub2(b, a);
          const el = Math.hypot(e[0], e[1]) || 1;
          const ed: P2 = [e[0] / el, e[1] / el];
          let nIn: P2 = [-ed[1], ed[0]];
          if (dot2([cx - a[0], cy - a[1]], nIn) < 0) nIn = [-nIn[0], -nIn[1]];
          const far = el + shadowW * 4;
          const q0: P2 = [a[0] - ed[0] * far - nIn[0] * shadowW, a[1] - ed[1] * far - nIn[1] * shadowW];
          const q1: P2 = [b[0] + ed[0] * far - nIn[0] * shadowW, b[1] + ed[1] * far - nIn[1] * shadowW];
          const q2: P2 = [q1[0] + nIn[0] * 2 * shadowW, q1[1] + nIn[1] * 2 * shadowW];
          const q3: P2 = [q0[0] + nIn[0] * 2 * shadowW, q0[1] + nIn[1] * 2 * shadowW];
          let part: MultiPolygon = [];
          try {
            part = pc.intersection(shape, [ring(pts)], [ring([q0, q1, q2, q3])]);
          } catch {
            continue;
          }
          for (const poly of part) {
            const rings = poly.map((r) => r.slice(0, -1).map(([x, y]) => new THREE.Vector2(x, y)));
            if (!rings[0] || rings[0].length < 3) continue;
            const flat = rings.flat();
            let idx: number[][] = [];
            try {
              idx = THREE.ShapeUtils.triangulateShape(rings[0], rings.slice(1));
            } catch {
              continue;
            }
            for (const tri of idx)
              for (const j of tri) {
                const p: P2 = [flat[j].x, flat[j].y];
                shade.pos.push(...flange(face, p, 0));
                shade.dist.push(Math.max(0, dot2(sub2(p, a), nIn)));
              }
          }
        }
      }
    out.push({ index: piece.index, tris, lines, shade });
  }
  return out;
}
