// Cut pattern (Simflate 2.0): every panel of the solids laid flat as DXF, for
// cutting. Each panel carries its name and size; each seam the same letter on
// both panels it joins; identical panels sit together and say so. Rigid lines
// are drawn on their panel. AutoCAD R12, mm.

import { edgeKey, faceNormal, lineWorld, solidGeom, type Solid, type V3 } from '../model/solids';

const num = (v: number) => (Math.abs(v) < 1e-9 ? '0' : String(Math.round(v * 1000) / 1000));

function letters(i: number): string {
  let s = '';
  i += 1;
  while (i > 0) {
    const r = (i - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    i = Math.floor((i - 1) / 26);
  }
  return s;
}

interface FlatPanel {
  title: string;
  pts: [number, number][];
  edgeLetters: string[];
  framed: boolean[];
  lines: [[number, number], [number, number]][];
  key: string;
  w: number;
  h: number;
}

export function cutPanels(solids: Solid[]): FlatPanel[] {
  const out: FlatPanel[] = [];
  for (const s of solids) {
    const g = solidGeom(s);
    // One letter per seam, shared by both panels.
    const seam = new Map<string, string>();
    for (const f of g.faces)
      for (let i = 0; i < f.length; i++) {
        const k = edgeKey(f[i], f[(i + 1) % f.length]);
        if (!seam.has(k)) seam.set(k, letters(seam.size));
      }
    g.faces.forEach((f, fi) => {
      if (s.open?.includes(fi)) return; // no steel there
      const n = faceNormal(g, f);
      const o = g.verts[f[0]];
      const e1 = g.verts[f[1]];
      const ul = Math.hypot(e1[0] - o[0], e1[1] - o[1], e1[2] - o[2]) || 1;
      const u: V3 = [(e1[0] - o[0]) / ul, (e1[1] - o[1]) / ul, (e1[2] - o[2]) / ul];
      const v: V3 = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
      const flat = (p: V3): [number, number] => {
        const d: V3 = [p[0] - o[0], p[1] - o[1], p[2] - o[2]];
        return [d[0] * u[0] + d[1] * u[1] + d[2] * u[2], d[0] * v[0] + d[1] * v[1] + d[2] * v[2]];
      };
      let pts = f.map((i) => flat(g.verts[i]));
      const lines = s.lines.filter((ln) => ln.face === fi && !ln.construction).map((ln) => lineWorld(s, ln).map(flat) as [[number, number], [number, number]]);
      const minX = Math.min(...pts.map((p) => p[0]));
      const minY = Math.min(...pts.map((p) => p[1]));
      const shift = (p: [number, number]): [number, number] => [p[0] - minX, p[1] - minY];
      pts = pts.map(shift);
      const w = Math.max(...pts.map((p) => p[0]));
      const h = Math.max(...pts.map((p) => p[1]));
      const sides = pts.map((p, i) => Math.round(Math.hypot(pts[(i + 1) % pts.length][0] - p[0], pts[(i + 1) % pts.length][1] - p[1]) * 10) / 10);
      const edgeKeys = f.map((a, i) => edgeKey(a, f[(i + 1) % f.length]));
      out.push({
        title: `${s.name} · ${g.names[fi]}${s.rigid.includes(fi) ? ' (rigid)' : ''}`,
        pts,
        edgeLetters: edgeKeys.map((k) => seam.get(k)!),
        framed: edgeKeys.map((k) => s.framed.includes(k)),
        lines: lines.map(([a, b]) => [shift(a), shift(b)]),
        key: [...sides].sort((a, b) => a - b).join(',') + `|${Math.round(w)}x${Math.round(h)}`,
        w,
        h,
      });
    });
  }
  return out;
}

/** The cut pattern as DXF text. */
export function buildCutPattern(solids: Solid[]): string {
  const panels = cutPanels(solids);
  // Identical panels together (same sides and size), biggest groups first.
  const groups = new Map<string, FlatPanel[]>();
  for (const p of panels) groups.set(p.key, [...(groups.get(p.key) ?? []), p]);
  const ordered = [...groups.values()].sort((a, b) => b.length - a.length || b[0].w * b[0].h - a[0].w * a[0].h);

  const L: string[] = [];
  const g = (code: number, value: string | number) => L.push(String(code), typeof value === 'number' ? num(value) : value);
  g(0, 'SECTION'); g(2, 'HEADER'); g(9, '$ACADVER'); g(1, 'AC1009'); g(9, '$INSUNITS'); g(70, 4); g(0, 'ENDSEC');
  const layers: [string, number][] = [['CUT', 7], ['SEAM', 1], ['LABEL', 3], ['RIGID LINE', 30], ['FRAMED', 40]];
  g(0, 'SECTION'); g(2, 'TABLES');
  g(0, 'TABLE'); g(2, 'LTYPE'); g(70, 1); g(0, 'LTYPE'); g(2, 'CONTINUOUS'); g(70, 0); g(3, 'Solid line'); g(72, 65); g(73, 0); g(40, 0); g(0, 'ENDTAB');
  g(0, 'TABLE'); g(2, 'LAYER'); g(70, layers.length);
  for (const [name, aci] of layers) {
    g(0, 'LAYER'); g(2, name); g(70, 0); g(62, aci); g(6, 'CONTINUOUS');
  }
  g(0, 'ENDTAB'); g(0, 'ENDSEC');
  g(0, 'SECTION'); g(2, 'ENTITIES');
  const text = (layer: string, x: number, y: number, h: number, t: string) => {
    g(0, 'TEXT'); g(8, layer); g(10, x); g(20, y); g(30, 0); g(40, h); g(1, t); g(72, 1); g(73, 2); g(11, x); g(21, y); g(31, 0);
  };
  const line = (layer: string, a: [number, number], b: [number, number]) => {
    g(0, 'LINE'); g(8, layer); g(10, a[0]); g(20, a[1]); g(30, 0); g(11, b[0]); g(21, b[1]); g(31, 0);
  };
  const gap = 60;
  const rowMax = 2400;
  let x = 0;
  let y = 0;
  let rowH = 0;
  for (const group of ordered) {
    group.forEach((p, k) => {
      if (x > 0 && x + p.w > rowMax) {
        x = 0;
        y -= rowH + gap + 40;
        rowH = 0;
      }
      const at = (q: [number, number]): [number, number] => [q[0] + x, q[1] + y - p.h];
      g(0, 'POLYLINE'); g(8, 'CUT'); g(66, 1); g(10, 0); g(20, 0); g(30, 0); g(70, 1);
      for (const q of p.pts) {
        const [qx, qy] = at(q);
        g(0, 'VERTEX'); g(8, 'CUT'); g(10, qx); g(20, qy); g(30, 0);
      }
      g(0, 'SEQEND'); g(8, 'CUT');
      // Seam letters just inside each edge's middle.
      const cx = p.pts.reduce((s, q) => s + q[0], 0) / p.pts.length;
      const cy = p.pts.reduce((s, q) => s + q[1], 0) / p.pts.length;
      const th = Math.max(6, Math.min(20, Math.min(p.w, p.h) * 0.06));
      p.pts.forEach((q, i) => {
        const r = p.pts[(i + 1) % p.pts.length];
        const mx = (q[0] + r[0]) / 2;
        const my = (q[1] + r[1]) / 2;
        const k2 = Math.min(1, (th * 1.6) / Math.max(1, Math.hypot(cx - mx, cy - my)));
        const [lx, ly] = at([mx + (cx - mx) * k2, my + (cy - my) * k2]);
        text(p.framed[i] ? 'FRAMED' : 'SEAM', lx, ly, th, p.edgeLetters[i] + (p.framed[i] ? ' rigid' : ''));
      });
      for (const [a, b] of p.lines) line('RIGID LINE', at(a), at(b));
      const [tx, ty] = at([cx, cy]);
      text('LABEL', tx, ty + th * 0.8, th, p.title);
      text('LABEL', tx, ty - th * 0.8, th * 0.8, `${Math.round(p.w)} x ${Math.round(p.h)} mm${group.length > 1 ? ` · ${k + 1} of ${group.length} the same` : ''}`);
      x += p.w + gap;
      rowH = Math.max(rowH, p.h);
    });
  }
  g(0, 'ENDSEC');
  g(0, 'EOF');
  return L.join('\n') + '\n';
}
