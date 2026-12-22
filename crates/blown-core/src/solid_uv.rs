//! Texture layout for solids (s67, Guy: a box in PVD gold streaked down its
//! sides, mapped as a top view). Every panel is laid flat in its own patch of
//! the texture, as the flat pattern lays it out; panels joined by smooth edges
//! unfold together (one wrapped sheet, no seam in the texture). The patches
//! are packed side by side, a gap between them for baking.
//!
//! UVs run 0-1 across the layout's longer side (`UvLayout::span` mm), as a
//! two-sheet piece's run 0-1 across its flat pattern; the app is told the
//! span, so finishes keep their real size.

use std::collections::HashMap;

use crate::solid::SolidSpec;

/// One panel's place in the layout: a point on the panel maps to
/// `o + [(p - p0)·a, (p - p0)·b]` (mm in the layout).
#[derive(Clone, Debug)]
pub struct PanelUv {
    pub p0: [f64; 3],
    pub a: [f64; 3],
    pub b: [f64; 3],
    pub o: [f64; 2],
    /// Unit normal (outward).
    pub n: [f64; 3],
    /// The panel's outline in the layout (mm).
    pub poly: Vec<[f64; 2]>,
    /// Smooth group (panels unfolded together), numbered across all solids.
    pub group: u32,
}

#[derive(Clone, Debug, Default)]
pub struct UvLayout {
    /// Indexed as the solid mesh's panels: every face of every solid in order.
    pub panels: Vec<PanelUv>,
    /// Size of the packed layout, mm.
    pub size: [f64; 2],
}

fn sub(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
fn dot(a: [f64; 3], b: [f64; 3]) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn cross(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
fn unit(a: [f64; 3]) -> [f64; 3] {
    let l = dot(a, a).sqrt().max(1e-12);
    [a[0] / l, a[1] / l, a[2] / l]
}
fn lin(x: f64, u: [f64; 3], y: f64, w: [f64; 3]) -> [f64; 3] {
    [x * u[0] + y * w[0], x * u[1] + y * w[1], x * u[2] + y * w[2]]
}

impl PanelUv {
    pub fn map(&self, p: [f64; 3]) -> [f64; 2] {
        let d = sub(p, self.p0);
        [self.o[0] + dot(d, self.a), self.o[1] + dot(d, self.b)]
    }
}

fn inside(p: [f64; 2], poly: &[[f64; 2]]) -> bool {
    let mut c = false;
    let n = poly.len();
    for i in 0..n {
        let (a, b) = (poly[i], poly[(i + 1) % n]);
        if (a[1] > p[1]) != (b[1] > p[1]) && p[0] < a[0] + (p[1] - a[1]) * (b[0] - a[0]) / (b[1] - a[1]) {
            c = !c;
        }
    }
    c
}

fn seg_dist(p: [f64; 2], a: [f64; 2], b: [f64; 2]) -> f64 {
    let (dx, dy) = (b[0] - a[0], b[1] - a[1]);
    let l2 = (dx * dx + dy * dy).max(1e-18);
    let t = (((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2).clamp(0.0, 1.0);
    ((p[0] - a[0] - dx * t).powi(2) + (p[1] - a[1] - dy * t).powi(2)).sqrt()
}

impl SolidSpec {
    /// Lay every panel out flat (see the module notes); `gap` mm between patches.
    pub fn uv_layout(&self, gap: f64) -> UvLayout {
        let mut panels: Vec<PanelUv> = Vec::new();
        // Each group laid out on its own first (at its own origin), then packed.
        let mut groups: Vec<Vec<usize>> = Vec::new();
        for s in &self.solids {
            let base = panels.len();
            let soft = s.soft_groups();
            let soft_edge: std::collections::HashSet<(u32, u32)> = s.soft.iter().map(|e| (e[0].min(e[1]), e[0].max(e[1]))).collect();
            // Unit normal and centroid of each face (Newell).
            let normal = |f: &[u32]| {
                let mut nrm = [0.0; 3];
                for k in 0..f.len() {
                    let (p, q) = (s.verts[f[k] as usize], s.verts[f[(k + 1) % f.len()] as usize]);
                    nrm[0] += (p[1] - q[1]) * (p[2] + q[2]);
                    nrm[1] += (p[2] - q[2]) * (p[0] + q[0]);
                    nrm[2] += (p[0] - q[0]) * (p[1] + q[1]);
                }
                unit(nrm)
            };
            let centroid = |f: &[u32]| {
                let mut c = [0.0; 3];
                for &v in f {
                    let p = s.verts[v as usize];
                    c = [c[0] + p[0], c[1] + p[1], c[2] + p[2]];
                }
                let k = f.len().max(1) as f64;
                [c[0] / k, c[1] / k, c[2] / k]
            };
            let nf = s.faces.len();
            let mut placed: Vec<Option<PanelUv>> = vec![None; nf];
            // Faces either side of each edge, for unfolding across smooth edges.
            let mut by_edge: HashMap<(u32, u32), Vec<usize>> = HashMap::new();
            for (fi, f) in s.faces.iter().enumerate() {
                for k in 0..f.len() {
                    let (a, b) = (f[k], f[(k + 1) % f.len()]);
                    by_edge.entry((a.min(b), a.max(b))).or_default().push(fi);
                }
            }
            for root in 0..nf {
                if placed[root].is_some() || s.faces[root].len() < 3 {
                    continue;
                }
                let f = &s.faces[root];
                let n = normal(f);
                let p0 = s.verts[f[0] as usize];
                let a = unit(sub(s.verts[f[1] as usize], p0));
                let b = cross(n, a);
                placed[root] = Some(PanelUv { p0, a, b, o: [0.0, 0.0], n, poly: Vec::new(), group: 0 });
                let mut members = vec![root];
                let mut queue = vec![root];
                while let Some(fi) = queue.pop() {
                    let f = s.faces[fi].clone();
                    for k in 0..f.len() {
                        let (i, j) = (f[k], f[(k + 1) % f.len()]);
                        let key = (i.min(j), i.max(j));
                        if !soft_edge.contains(&key) {
                            continue;
                        }
                        let Some(others) = by_edge.get(&key) else { continue };
                        for &g in others {
                            if g == fi || placed[g].is_some() || soft[g] != soft[fi] || s.faces[g].len() < 3 {
                                continue;
                            }
                            let pf = placed[fi].clone().unwrap();
                            let (p, q) = (s.verts[i as usize], s.verts[j as usize]);
                            let (tp, tq) = (pf.map(p), pf.map(q));
                            let ng = normal(&s.faces[g]);
                            let u = unit(sub(q, p));
                            let w = cross(ng, u);
                            let l = ((tq[0] - tp[0]).powi(2) + (tq[1] - tp[1]).powi(2)).sqrt().max(1e-12);
                            let uu = [(tq[0] - tp[0]) / l, (tq[1] - tp[1]) / l];
                            let ww = [-uu[1], uu[0]];
                            // g lands on the far side of the hinge from f.
                            let cf = pf.map(centroid(&f));
                            let sf = ((cf[0] - tp[0]) * ww[0] + (cf[1] - tp[1]) * ww[1]).signum();
                            let sg = dot(sub(centroid(&s.faces[g]), p), w).signum();
                            let sigma = if sf * sg > 0.0 { -1.0 } else { 1.0 };
                            let ag = lin(uu[0], u, sigma * ww[0], w);
                            let bg = lin(uu[1], u, sigma * ww[1], w);
                            placed[g] = Some(PanelUv { p0: p, a: ag, b: bg, o: tp, n: ng, poly: Vec::new(), group: 0 });
                            members.push(g);
                            queue.push(g);
                        }
                    }
                }
                groups.push(members.iter().map(|&m| base + m).collect());
            }
            for (fi, pl) in placed.into_iter().enumerate() {
                let mut pl = pl.unwrap_or(PanelUv { p0: [0.0; 3], a: [1.0, 0.0, 0.0], b: [0.0, 1.0, 0.0], o: [0.0, 0.0], n: [0.0, 0.0, 1.0], poly: Vec::new(), group: 0 });
                pl.poly = s.faces[fi].iter().map(|&v| pl.map(s.verts[v as usize])).collect();
                panels.push(pl);
            }
        }
        // Pack the groups in rows (tallest first), about square overall.
        let bounds: Vec<[f64; 4]> = groups
            .iter()
            .map(|g| {
                let mut bb = [f64::MAX, f64::MAX, f64::MIN, f64::MIN];
                for &pi in g {
                    for p in &panels[pi].poly {
                        bb = [bb[0].min(p[0]), bb[1].min(p[1]), bb[2].max(p[0]), bb[3].max(p[1])];
                    }
                }
                bb
            })
            .collect();
        let area: f64 = bounds.iter().map(|b| (b[2] - b[0] + gap) * (b[3] - b[1] + gap)).sum();
        let widest = bounds.iter().map(|b| b[2] - b[0] + gap).fold(0.0, f64::max);
        let row_w = area.sqrt().max(widest);
        let mut order: Vec<usize> = (0..groups.len()).collect();
        order.sort_by(|&i, &j| (bounds[j][3] - bounds[j][1]).total_cmp(&(bounds[i][3] - bounds[i][1])));
        let (mut x, mut y, mut row_h, mut size) = (gap, gap, 0.0f64, [0.0f64, 0.0f64]);
        for (gi, g) in order.into_iter().map(|i| (i, &groups[i])) {
            let b = bounds[gi];
            let (w, h) = (b[2] - b[0], b[3] - b[1]);
            if x > gap && x + w > row_w {
                x = gap;
                y += row_h + gap;
                row_h = 0.0;
            }
            let shift = [x - b[0], y - b[1]];
            for &pi in g {
                let pl = &mut panels[pi];
                pl.o = [pl.o[0] + shift[0], pl.o[1] + shift[1]];
                for p in pl.poly.iter_mut() {
                    *p = [p[0] + shift[0], p[1] + shift[1]];
                }
                pl.group = gi as u32;
            }
            size = [size[0].max(x + w + gap), size[1].max(y + h + gap)];
            x += w + gap;
            row_h = row_h.max(h);
        }
        UvLayout { panels, size }
    }
}

impl UvLayout {
    /// Millimetres one UV unit stands for: the layout's longer side.
    pub fn span(&self) -> f64 {
        self.size[0].max(self.size[1]).max(1e-6)
    }

    /// The panel a point as drawn (mm) lies on: on its plane and inside its
    /// outline, else the nearest.
    pub fn panel_at(&self, p: [f64; 3]) -> usize {
        let mut best = (f64::MAX, 0usize);
        for (i, pl) in self.panels.iter().enumerate() {
            let off = dot(sub(p, pl.p0), pl.n).abs();
            if off > best.0 {
                continue;
            }
            let q = pl.map(p);
            let out = if pl.poly.len() < 3 || inside(q, &pl.poly) {
                0.0
            } else {
                (0..pl.poly.len()).map(|k| seg_dist(q, pl.poly[k], pl.poly[(k + 1) % pl.poly.len()])).fold(f64::MAX, f64::min)
            };
            let score = off + out;
            if score < best.0 {
                best = (score, i);
            }
        }
        best.1
    }

    /// One UV per point (0-1 across `span`) for the solve mesh, which
    /// shares its seam points between panels: each point takes the panel of
    /// the first triangle that uses it (an inflating panel before a rigid one).
    pub fn point_uvs(&self, rest: &[[f64; 3]], tris: &[[u32; 3]], tri_panel: &[u32]) -> Vec<[f64; 2]> {
        let mut panel_of: Vec<Option<u32>> = vec![None; rest.len()];
        for (t, &p) in tris.iter().zip(tri_panel) {
            for &v in t {
                panel_of[v as usize].get_or_insert(p);
            }
        }
        rest.iter()
            .zip(&panel_of)
            .map(|(r, p)| {
                let pl = &self.panels[p.unwrap_or(0) as usize];
                let m = pl.map(*r);
                let k = self.span();
                [m[0] / k, m[1] / k]
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::solid::SolidDef;

    fn cube() -> SolidSpec {
        let v = vec![[0.0, 0.0, 0.0], [100.0, 0.0, 0.0], [100.0, 100.0, 0.0], [0.0, 100.0, 0.0], [0.0, 0.0, 100.0], [100.0, 0.0, 100.0], [100.0, 100.0, 100.0], [0.0, 100.0, 100.0]];
        let faces = vec![vec![0, 3, 2, 1], vec![4, 5, 6, 7], vec![0, 1, 5, 4], vec![1, 2, 6, 5], vec![2, 3, 7, 6], vec![3, 0, 4, 7]];
        SolidSpec { solids: vec![SolidDef { verts: v, faces, ..Default::default() }], ..Default::default() }
    }

    #[test]
    fn cube_panels_lie_apart_at_full_size() {
        let l = cube().uv_layout(5.0);
        assert_eq!(l.panels.len(), 6);
        for pl in &l.panels {
            // Every side 100 mm in the layout too.
            for k in 0..4 {
                let (a, b) = (pl.poly[k], pl.poly[(k + 1) % 4]);
                assert!((((b[0] - a[0]).powi(2) + (b[1] - a[1]).powi(2)).sqrt() - 100.0).abs() < 1e-9);
            }
        }
        // No two patches overlap (centres at least a side apart).
        let c: Vec<[f64; 2]> = l.panels.iter().map(|p| [p.poly.iter().map(|q| q[0]).sum::<f64>() / 4.0, p.poly.iter().map(|q| q[1]).sum::<f64>() / 4.0]).collect();
        for i in 0..6 {
            for j in i + 1..6 {
                assert!(((c[i][0] - c[j][0]).abs()).max((c[i][1] - c[j][1]).abs()) >= 100.0);
            }
        }
        assert_eq!(l.panel_at([50.0, 50.0, 100.0]), 1);
        assert_eq!(l.panel_at([100.0, 40.0, 60.0]), 3);
    }

    #[test]
    fn smooth_box_mesh_uvs_keep_their_size() {
        // A run of the cube, smoothed: every render triangle's texture patch
        // the same size as the triangle as drawn (no streaks down the sides).
        let settings = crate::SimSettings { pressure: 60.0, ..Default::default() };
        let mut sim = crate::solid::sim_for(&cube(), settings).unwrap();
        for _ in 0..5 {
            sim.step_frame();
        }
        let mut pos = Vec::new();
        sim.positions_mm(&mut pos);
        let pos: Vec<[f64; 3]> = pos.chunks(3).map(|c| [c[0] as f64, c[1] as f64, c[2] as f64]).collect();
        let params = sim.finish_params(crate::finish::FinishParams { levels: 1, ..Default::default() });
        let r = crate::finish::RenderMesh::from_sim(&sim.mesh, &pos).finish(&params);
        assert_eq!(r.rest.len(), r.pos.len(), "render mesh keeps points as drawn");
        let (split, origin) = r.split_solid(sim.mesh.uv_layout.as_ref().unwrap());
        assert_eq!(origin.len(), split.pos.len());
        let rest: Vec<[f64; 3]> = origin.iter().map(|&o| r.rest[o as usize]).collect();
        let k = sim.mesh.uv_layout.as_ref().unwrap().span();
        let mut worst = 0.0f64;
        for t in &split.tris {
            let [a, b, c] = t.map(|v| v as usize);
            let a3 = 0.5 * {
                let x = cross(sub(rest[b], rest[a]), sub(rest[c], rest[a]));
                dot(x, x).sqrt()
            };
            if a3 < 1e-3 {
                continue;
            }
            let (p, q, w) = (split.flat[a], split.flat[b], split.flat[c]);
            let a2 = 0.5 * ((q[0] - p[0]) * (w[1] - p[1]) - (q[1] - p[1]) * (w[0] - p[0])).abs() * k * k;
            worst = worst.max((a2 / a3 - 1.0).abs());
        }
        assert!(worst < 0.02, "texture area off by {:.1} %", 100.0 * worst);
    }

    #[test]
    fn smooth_sides_unfold_in_one_strip() {
        let mut s = cube();
        // The four sides joined by smooth vertical edges: one wrapped sheet.
        s.solids[0].soft = vec![[1, 5], [2, 6], [3, 7]];
        let l = s.uv_layout(5.0);
        let sides = [2, 3, 4, 5];
        let g = l.panels[2].group;
        assert!(sides.iter().all(|&i| l.panels[i].group == g));
        // A shared corner maps to the same place from both panels.
        let p = [100.0, 0.0, 100.0];
        let (a, b) = (l.panels[2].map(p), l.panels[3].map(p));
        assert!((a[0] - b[0]).abs() < 1e-9 && (a[1] - b[1]).abs() < 1e-9);
        // And the strip is 400 mm long, not folded back on itself.
        let xs: Vec<f64> = sides.iter().flat_map(|&i| l.panels[i].poly.iter().map(|q| q[0]).collect::<Vec<_>>()).collect();
        let ys: Vec<f64> = sides.iter().flat_map(|&i| l.panels[i].poly.iter().map(|q| q[1]).collect::<Vec<_>>()).collect();
        let span = (xs.iter().cloned().fold(f64::MIN, f64::max) - xs.iter().cloned().fold(f64::MAX, f64::min)).max(ys.iter().cloned().fold(f64::MIN, f64::max) - ys.iter().cloned().fold(f64::MAX, f64::min));
        assert!((span - 400.0).abs() < 1e-6, "strip {span}");
    }
}
