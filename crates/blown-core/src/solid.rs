//! Solids (Simflate 2.0): closed 3D shapes made of flat panels welded along
//! their edges. One surface mesh; panels share their points along each edge,
//! so every edge is a weld seam (the 2D piece is the special case of two
//! panels, top and bottom, sharing one outline).
//!
//! Types (see docs/private/3d-inflator/SOLIDS-AND-VACUUM-2026-12-06.md):
//! panel Inflates / Rigid, edge Welded / Framed, rigid lines on a face.
//! First version: rigid panels, framed edges and rigid lines hold their
//! points fixed in place.

use std::collections::HashMap;

use serde::Deserialize;
use spade::{ConstrainedDelaunayTriangulation, Point2, Triangulation};

/// A meshed solid, mm. Triangles face outward.
#[derive(Clone, Debug, Default)]
pub struct SolidMesh {
    pub verts: Vec<[f64; 3]>,
    pub tris: Vec<[u32; 3]>,
    /// Panel of each triangle.
    pub tri_panel: Vec<u32>,
    /// Per panel: true = rigid (dead flat, held).
    pub panel_rigid: Vec<bool>,
    /// Per panel: an open side (held, never shown). Missing = steel.
    pub panel_open: Vec<bool>,
    /// Per panel: a name for lists and messages.
    pub panel_name: Vec<String>,
    /// Per vertex: held fixed (rigid panel, framed edge or rigid line).
    pub fixed: Vec<bool>,
    /// Mesh spacing, mm.
    pub spacing: f64,
    /// Edges along rigid lines: kept crisp by the finisher.
    pub creases: Vec<[u32; 2]>,
    /// Per vertex: stiffness multiple from a partly rigid edge or line (s71).
    /// Missing or 1 = plain sheet. Held points use `fixed` instead.
    pub vert_stiff: Vec<f64>,
    /// Per panel: stiffness multiple of a partly rigid panel (s71). Missing = 1.
    pub panel_stiff: Vec<f64>,
    /// Per panel: its smooth group (s65): panels joined by smooth edges bend
    /// as one sheet (no seam between them). Missing = each panel its own.
    pub panel_group: Vec<u32>,
}

impl SolidMesh {
    pub fn num_vertices(&self) -> usize {
        self.verts.len()
    }

    /// Each triangle's stiffness multiple (s71): its panel's, or the most of
    /// any partly rigid edge or line it touches (a band one row each side).
    pub fn tri_stiff(&self) -> Vec<f64> {
        self.tris
            .iter()
            .zip(&self.tri_panel)
            .map(|(t, &p)| {
                let ps = self.panel_stiff.get(p as usize).copied().unwrap_or(1.0);
                t.iter().map(|&v| self.vert_stiff.get(v as usize).copied().unwrap_or(1.0)).fold(ps, f64::max)
            })
            .collect()
    }

    /// Any partly rigid panel, edge or line (s71).
    pub fn has_stiff(&self) -> bool {
        self.vert_stiff.iter().chain(&self.panel_stiff).any(|&k| k > 1.0)
    }

    /// A point on a partly rigid edge or line: stiffer by `k` (the most wins).
    fn stiffen(&mut self, id: u32, k: f64) {
        if self.vert_stiff.len() < self.verts.len() {
            self.vert_stiff.resize(self.verts.len(), 1.0);
        }
        let v = &mut self.vert_stiff[id as usize];
        *v = v.max(k);
    }

    /// The smooth group of a panel (itself unless joined by smooth edges).
    pub fn group(&self, panel: u32) -> u32 {
        self.panel_group.get(panel as usize).copied().unwrap_or(panel)
    }

    /// Area of each smooth group (indexed as the panels; 0 for panels that aren't a group's first).
    pub fn group_areas(&self) -> Vec<f64> {
        let a = self.panel_areas();
        let mut g = vec![0.0; a.len()];
        for (p, &ar) in a.iter().enumerate() {
            g[self.group(p as u32) as usize] += ar;
        }
        g
    }

    /// Area of each panel, mm².
    pub fn panel_areas(&self) -> Vec<f64> {
        let mut a = vec![0.0; self.panel_rigid.len()];
        for (t, &p) in self.tris.iter().zip(&self.tri_panel) {
            a[p as usize] += tri_area(self.verts[t[0] as usize], self.verts[t[1] as usize], self.verts[t[2] as usize]);
        }
        a
    }

    /// Hold every point lying on the segment a–b (within a tenth of the spacing).
    pub fn hold_line(&mut self, a: [f64; 3], b: [f64; 3]) -> usize {
        let tol = 0.1 * self.spacing;
        let d = sub(b, a);
        let l2 = dot(d, d).max(1e-12);
        let mut n = 0;
        for (i, p) in self.verts.iter().enumerate() {
            let t = (dot(sub(*p, a), d) / l2).clamp(0.0, 1.0);
            let q = [a[0] + d[0] * t, a[1] + d[1] * t, a[2] + d[2] * t];
            let e = sub(*p, q);
            if dot(e, e).sqrt() <= tol {
                self.fixed[i] = true;
                n += 1;
            }
        }
        n
    }

    /// Wavefront OBJ (positions given, mm), for a quick look.
    pub fn to_obj(&self, pos: &[[f64; 3]]) -> String {
        let mut s = String::new();
        for p in pos {
            s.push_str(&format!("v {:.4} {:.4} {:.4}\n", p[0], p[1], p[2]));
        }
        for t in &self.tris {
            s.push_str(&format!("f {} {} {}\n", t[0] + 1, t[1] + 1, t[2] + 1));
        }
        s
    }
}

/// One flat panel to mesh: a parallelogram `o + s·u + t·v` (s, t in 0..1),
/// with u × v pointing out of the solid.
struct Quad {
    o: [f64; 3],
    u: [f64; 3],
    v: [f64; 3],
    name: &'static str,
}

/// A box L × W × H mm standing on z = 0, centred on x = y = 0. Panels in the
/// order Top, Bottom, Front (−y), Back (+y), Left (−x), Right (+x);
/// `rigid[k]` makes panel k rigid.
pub fn box_mesh(l: f64, w: f64, h: f64, spacing: f64, rigid: [bool; 6]) -> SolidMesh {
    let (x0, y0) = (-0.5 * l, -0.5 * w);
    let (ex, ey, ez) = ([l, 0.0, 0.0], [0.0, w, 0.0], [0.0, 0.0, h]);
    let quads = [
        Quad { o: [x0, y0, h], u: ex, v: ey, name: "Top" },
        Quad { o: [x0, y0, 0.0], u: ey, v: ex, name: "Bottom" },
        Quad { o: [x0, y0, 0.0], u: ex, v: ez, name: "Front" },
        Quad { o: [x0, -y0, 0.0], u: ez, v: ex, name: "Back" },
        Quad { o: [x0, y0, 0.0], u: ez, v: ey, name: "Left" },
        Quad { o: [-x0, y0, 0.0], u: ey, v: ez, name: "Right" },
    ];
    mesh_quads(&quads, spacing, &rigid)
}

fn mesh_quads(quads: &[Quad], spacing: f64, rigid: &[bool]) -> SolidMesh {
    let mut m = SolidMesh { spacing, ..Default::default() };
    // Points on a shared edge land on the same spot from both panels: weld
    // them by position (rounded to a micron).
    let mut index: HashMap<(i64, i64, i64), u32> = HashMap::new();
    let mut point = |m: &mut SolidMesh, p: [f64; 3]| -> u32 {
        let k = ((p[0] * 1000.0).round() as i64, (p[1] * 1000.0).round() as i64, (p[2] * 1000.0).round() as i64);
        *index.entry(k).or_insert_with(|| {
            m.verts.push(p);
            (m.verts.len() - 1) as u32
        })
    };
    for (pi, q) in quads.iter().enumerate() {
        let nu = (len(q.u) / spacing).round().max(1.0) as usize;
        let nv = (len(q.v) / spacing).round().max(1.0) as usize;
        let mut ids = vec![0u32; (nu + 1) * (nv + 1)];
        for j in 0..=nv {
            for i in 0..=nu {
                let (s, t) = (i as f64 / nu as f64, j as f64 / nv as f64);
                let p = [q.o[0] + q.u[0] * s + q.v[0] * t, q.o[1] + q.u[1] * s + q.v[1] * t, q.o[2] + q.u[2] * s + q.v[2] * t];
                ids[j * (nu + 1) + i] = point(&mut m, p);
            }
        }
        for j in 0..nv {
            for i in 0..nu {
                let a = ids[j * (nu + 1) + i];
                let b = ids[j * (nu + 1) + i + 1];
                let c = ids[(j + 1) * (nu + 1) + i + 1];
                let d = ids[(j + 1) * (nu + 1) + i];
                // Alternate the diagonal so the panel has no grain.
                if (i + j) % 2 == 0 {
                    m.tris.push([a, b, c]);
                    m.tris.push([a, c, d]);
                } else {
                    m.tris.push([a, b, d]);
                    m.tris.push([b, c, d]);
                }
                m.tri_panel.push(pi as u32);
                m.tri_panel.push(pi as u32);
            }
        }
        m.panel_rigid.push(rigid.get(pi).copied().unwrap_or(false));
        m.panel_name.push(q.name.to_string());
    }
    m.fixed = vec![false; m.verts.len()];
    for (t, &p) in m.tris.iter().zip(&m.tri_panel) {
        if m.panel_rigid[p as usize] {
            for &v in t {
                m.fixed[v as usize] = true;
            }
        }
    }
    m
}


/// One solid as the app draws it: corner points (mm) and flat faces, each a
/// list of corner indices running anticlockwise seen from outside.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct SolidDef {
    pub verts: Vec<[f64; 3]>,
    pub faces: Vec<Vec<u32>>,
    /// Per face: rigid (held). Missing = inflates.
    pub rigid: Vec<bool>,
    /// Per face: how stiff a rigid face is, x the sheet (s71): 1 to under 10
    /// bends a little; missing, 0 or 10 and over = held (as before).
    pub rigid_stiff: Vec<f64>,
    /// Per face: open (no steel; the mat holds its rim). Missing = steel.
    pub open: Vec<bool>,
    /// Framed edges, as corner index pairs: held.
    pub framed: Vec<[u32; 2]>,
    /// Per framed edge (same order): its stiffness, as `rigid_stiff`.
    pub framed_stiff: Vec<f64>,
    /// Rigid lines on faces: held.
    pub lines: Vec<RigidLine>,
    pub names: Vec<String>,
    /// Smooth edges (s65), as corner index pairs: the faces either side bend
    /// as one curved sheet (a cylinder's sides), no weld seam between them.
    pub soft: Vec<[u32; 2]>,
}

/// A stiffness multiple that means held (s71): missing (0), or 10 and over.
pub fn is_held(k: f64) -> bool {
    !(k >= 1.0 && k < STIFF_HELD)
}
/// From here up a rigid item is held still (Guy s71: 1 to 10, 10 = rigid).
pub const STIFF_HELD: f64 = 10.0;

impl SolidDef {
    /// A face held still: open, or rigid and not partly rigid.
    pub fn face_held(&self, f: usize) -> bool {
        self.open.get(f).copied().unwrap_or(false) || (self.rigid.get(f).copied().unwrap_or(false) && is_held(self.rigid_stiff.get(f).copied().unwrap_or(0.0)))
    }
    /// A partly rigid face's stiffness multiple, else 1.
    pub fn face_stiff(&self, f: usize) -> f64 {
        if self.rigid.get(f).copied().unwrap_or(false) && !self.face_held(f) {
            self.rigid_stiff[f]
        } else {
            1.0
        }
    }
    /// Each face's smooth group: the lowest face index it is joined to by smooth edges.
    pub fn soft_groups(&self) -> Vec<usize> {
        let n = self.faces.len();
        let mut parent: Vec<usize> = (0..n).collect();
        fn find(p: &mut [usize], mut i: usize) -> usize {
            while p[i] != i {
                p[i] = p[p[i]];
                i = p[i];
            }
            i
        }
        if self.soft.is_empty() {
            return parent;
        }
        let soft: std::collections::HashSet<(u32, u32)> = self.soft.iter().map(|e| (e[0].min(e[1]), e[0].max(e[1]))).collect();
        let mut by_edge: HashMap<(u32, u32), usize> = HashMap::new();
        for (fi, f) in self.faces.iter().enumerate() {
            for k in 0..f.len() {
                let (a, b) = (f[k], f[(k + 1) % f.len()]);
                let e = (a.min(b), a.max(b));
                if !soft.contains(&e) {
                    continue;
                }
                if let Some(&o) = by_edge.get(&e) {
                    let (ra, rb) = (find(&mut parent, fi), find(&mut parent, o));
                    if ra != rb {
                        parent[ra.max(rb)] = ra.min(rb);
                    }
                } else {
                    by_edge.insert(e, fi);
                }
            }
        }
        (0..n).map(|i| find(&mut parent, i)).collect()
    }
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct RigidLine {
    pub face: u32,
    pub a: [f64; 3],
    pub b: [f64; 3],
    /// Stiffness, x the sheet (s71): 1 to under 10 bends a little; 0 / missing / 10+ = held.
    pub stiff: f64,
}

/// What a run of solids is given: the solids and Inflate or Vacuum.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct SolidSpec {
    pub solids: Vec<SolidDef>,
    pub vacuum: bool,
    /// Clamps (s65): Rigid items not part of the steel, mm in place. The steel stops on them.
    pub stops: Option<Stops>,
}

/// What the steel stops on: faces as triangles and bars as segments (mm).
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct Stops {
    pub tris: Vec<[[f64; 3]; 3]>,
    pub segs: Vec<[[f64; 3]; 2]>,
}

/// Caps (Guy, session 56): at most this many inflating panels per solid, faces in all.
/// Raised from 24 for footballs and geodesic balls (Guy, s66).
pub const MAX_INFLATING: usize = 64;
pub const MAX_FACES: usize = 64;
/// Facets in all (s66): a smooth group counts once against MAX_FACES; every facet costs mesh.
pub const MAX_FACETS: usize = 512;
/// Rows of points the mesher lays along every edge and rigid line before the
/// even lattice inside (s60, zebra sawtooth; was 1).
pub const EDGE_ROWS: usize = 4;

impl SolidSpec {
    /// Problems that stop a run, in words.
    pub fn check(&self) -> Result<(), String> {
        if self.solids.is_empty() {
            return Err("Nothing to inflate: draw a solid first".into());
        }
        // A smooth group (a cylinder's sides) is one face here.
        let faces: usize = self.solids.iter().map(|s| s.soft_groups().iter().enumerate().filter(|(i, g)| *i == **g).count()).sum();
        if faces > MAX_FACES {
            return Err(format!("{faces} faces: at most {MAX_FACES}"));
        }
        let facets: usize = self.solids.iter().map(|s| s.faces.len()).sum();
        if facets > MAX_FACETS {
            return Err(format!("{facets} flat facets: at most {MAX_FACETS}"));
        }
        for (k, s) in self.solids.iter().enumerate() {
            let held = |f: usize| s.face_held(f);
            // A smooth group (a cylinder's sides) counts as one panel.
            let groups = s.soft_groups();
            let infl = (0..s.faces.len()).filter(|&f| !held(f) && groups[f] == f).count();
            if infl > MAX_INFLATING {
                return Err(format!("Solid {}: {infl} inflating panels, at most {MAX_INFLATING}", k + 1));
            }
            for f in &s.faces {
                if f.len() < 3 || f.iter().any(|&i| i as usize >= s.verts.len()) {
                    return Err(format!("Solid {}: a face is broken", k + 1));
                }
            }
        }
        Ok(())
    }

    /// Mesh every solid at about `spacing` mm.
    pub fn mesh(&self, spacing: f64) -> Result<SolidMesh, String> {
        self.mesh_rows(spacing, EDGE_ROWS)
    }

    /// The same with `rows` rows of points along every edge and rigid line.
    pub fn mesh_rows(&self, spacing: f64, rows: usize) -> Result<SolidMesh, String> {
        self.check()?;
        let mut m = SolidMesh { spacing, ..Default::default() };
        for s in &self.solids {
            mesh_solid(s, spacing, rows.max(1), &mut m)?;
        }
        Ok(m)
    }

    /// Area of every inflating face (not rigid, not open), mm², all solids.
    pub fn inflating_areas(&self) -> Vec<f64> {
        let mut out = Vec::new();
        for s in &self.solids {
            for (fi, f) in s.faces.iter().enumerate() {
                if s.face_held(fi) {
                    continue;
                }
                let p0 = s.verts[f[0] as usize];
                // Newell: right for faces that aren't convex too.
                let mut nrm = [0.0; 3];
                for k in 1..f.len().saturating_sub(1) {
                    let c = cross(sub(s.verts[f[k] as usize], p0), sub(s.verts[f[k + 1] as usize], p0));
                    nrm = add3(nrm, c);
                }
                out.push(0.5 * len(nrm));
            }
        }
        out
    }

    /// Area of each inflating smooth group (faces joined by smooth edges count as one panel,
    /// as the fast solver reads the slider), mm².
    pub fn inflating_group_areas(&self) -> Vec<f64> {
        let faces = self.inflating_areas();
        let mut out = Vec::new();
        let mut k = 0;
        for s in &self.solids {
            let g = s.soft_groups();
            let mut sum = vec![0.0; s.faces.len()];
            for fi in 0..s.faces.len() {
                if s.face_held(fi) {
                    continue;
                }
                sum[g[fi]] += faces[k];
                k += 1;
            }
            out.extend(sum.into_iter().filter(|a| *a > 0.0));
        }
        out
    }

    /// Total face area, mm².
    pub fn area(&self) -> f64 {
        let mut a = 0.0;
        for s in &self.solids {
            for f in &s.faces {
                let p0 = s.verts[f[0] as usize];
                for k in 1..f.len() - 1 {
                    a += tri_area(p0, s.verts[f[k] as usize], s.verts[f[k + 1] as usize]);
                }
            }
        }
        a
    }
}

/// Mesh spacing (mm) for a run of solids at this mesh quality.
pub fn spacing_for(spec: &SolidSpec, quality: crate::MeshQuality) -> f64 {
    let tuning = crate::Tuning::default();
    let target = match quality {
        crate::MeshQuality::Draft => tuning.draft_vertices,
        crate::MeshQuality::Medium => tuning.medium_vertices,
        crate::MeshQuality::Final => tuning.final_vertices,
        crate::MeshQuality::XFine => tuning.xfine_vertices,
    } * 2.0;
    // Equilateral triangles: area per point = (√3/2)·s².
    (2.0 * spec.area() / target / 3f64.sqrt()).sqrt().max(0.5)
}

/// The mesh a run of solids gets at this quality (the same one `sim_for` solves).
pub fn mesh_for(spec: &SolidSpec, quality: crate::MeshQuality) -> Result<SolidMesh, String> {
    spec.mesh(spacing_for(spec, quality))
}

/// Build the solver for a run of solids at the chosen mesh quality.
pub fn sim_for(spec: &SolidSpec, settings: crate::SimSettings) -> Result<crate::Sim, String> {
    sim_for_tuned(spec, settings, crate::Tuning::default())
}

/// As `sim_for` with tuning constants (the CLI's `--tune`).
pub fn sim_for_tuned(spec: &SolidSpec, settings: crate::SimSettings, tuning: crate::Tuning) -> Result<crate::Sim, String> {
    let m = mesh_for(spec, settings.quality)?;
    let mut sim = crate::Sim::from_solid(&m, settings, tuning, spec.vacuum)?;
    // Texture layout (s67): each panel in its own patch, a few points apart.
    let layout = spec.uv_layout(4.0 * m.spacing);
    sim.mesh.solid_uv = layout.point_uvs(&m.verts, &m.tris, &m.tri_panel);
    sim.mesh.uv_layout = Some(std::sync::Arc::new(layout));
    if let Some(st) = &spec.stops {
        sim.set_stops(&st.tris, &st.segs, m.spacing);
    }
    Ok(sim)
}

fn cross(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
fn scale3(a: [f64; 3], k: f64) -> [f64; 3] {
    [a[0] * k, a[1] * k, a[2] * k]
}
fn add3(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

fn seg_dist2(p: [f64; 2], a: [f64; 2], b: [f64; 2]) -> f64 {
    let (dx, dy) = (b[0] - a[0], b[1] - a[1]);
    let l2 = (dx * dx + dy * dy).max(1e-18);
    let t = (((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2).clamp(0.0, 1.0);
    let (ex, ey) = (p[0] - a[0] - dx * t, p[1] - a[1] - dy * t);
    ex * ex + ey * ey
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

fn mesh_solid(s: &SolidDef, spacing: f64, rows: usize, m: &mut SolidMesh) -> Result<(), String> {
    let base_panel = m.panel_rigid.len() as u32;
    // Corners and edge points are shared by the faces that meet there.
    let mut corner: Vec<u32> = Vec::with_capacity(s.verts.len());
    for v in &s.verts {
        m.verts.push(*v);
        m.fixed.push(false);
        corner.push((m.verts.len() - 1) as u32);
    }
    let mut edge_pts: HashMap<(u32, u32), Vec<u32>> = HashMap::new();
    let mut edge = |m: &mut SolidMesh, a: u32, b: u32| -> Vec<u32> {
        let (lo, hi) = if a < b { (a, b) } else { (b, a) };
        let pts = edge_pts
            .entry((lo, hi))
            .or_insert_with(|| {
                let (p, q) = (s.verts[lo as usize], s.verts[hi as usize]);
                let n = (len(sub(q, p)) / spacing).round().max(1.0) as usize;
                let mut v = vec![corner[lo as usize]];
                for k in 1..n {
                    m.verts.push(add3(p, scale3(sub(q, p), k as f64 / n as f64)));
                    m.fixed.push(false);
                    v.push((m.verts.len() - 1) as u32);
                }
                v.push(corner[hi as usize]);
                v
            })
            .clone();
        if a == lo {
            pts
        } else {
            pts.into_iter().rev().collect()
        }
    };

    for (fi, f) in s.faces.iter().enumerate() {
        let pv: Vec<[f64; 3]> = f.iter().map(|&i| s.verts[i as usize]).collect();
        // Newell normal; a frame in the face's plane.
        let mut nrm = [0.0; 3];
        for k in 0..pv.len() {
            let (a, b) = (pv[k], pv[(k + 1) % pv.len()]);
            nrm[0] += (a[1] - b[1]) * (a[2] + b[2]);
            nrm[1] += (a[2] - b[2]) * (a[0] + b[0]);
            nrm[2] += (a[0] - b[0]) * (a[1] + b[1]);
        }
        let nl = len(nrm);
        if nl < 1e-9 {
            return Err(format!("Face {} has no area", fi + 1));
        }
        let nrm = scale3(nrm, 1.0 / nl);
        let u = {
            let e = sub(pv[1], pv[0]);
            scale3(e, 1.0 / len(e).max(1e-12))
        };
        let v = cross(nrm, u);
        let o = pv[0];
        // Snap rounding dust to 0: the mesher refuses coordinates that are
        // tiny but not zero (TooSmall), which a football's faces can give.
        let dust = |x: f64| if x.abs() < 1e-9 { 0.0 } else { x };
        let to2 = |p: [f64; 3]| [dust(dot(sub(p, o), u)), dust(dot(sub(p, o), v))];

        // Boundary: every edge's points, in order round the face.
        let mut ring: Vec<u32> = Vec::new();
        for k in 0..f.len() {
            let pts = edge(m, f[k], f[(k + 1) % f.len()]);
            ring.extend_from_slice(&pts[..pts.len() - 1]);
        }
        let poly: Vec<[f64; 2]> = f.iter().map(|&i| to2(s.verts[i as usize])).collect();

        let mut cdt: ConstrainedDelaunayTriangulation<Point2<f64>> = ConstrainedDelaunayTriangulation::new();
        let mut ids: HashMap<usize, u32> = HashMap::new();
        let mut put = |cdt: &mut ConstrainedDelaunayTriangulation<Point2<f64>>, q: [f64; 2], id: u32| -> Result<spade::handles::FixedVertexHandle, String> {
            let h = cdt.insert(Point2::new(q[0], q[1])).map_err(|e| format!("Could not mesh a face: {e:?}"))?;
            ids.entry(h.index()).or_insert(id);
            Ok(h)
        };
        let mut hs = Vec::with_capacity(ring.len());
        for &id in &ring {
            hs.push(put(&mut cdt, to2(m.verts[id as usize]), id)?);
        }
        for k in 0..hs.len() {
            let (a, b) = (hs[k], hs[(k + 1) % hs.len()]);
            if a != b && cdt.can_add_constraint(a, b) {
                cdt.add_constraint(a, b);
            }
        }
        // Rigid lines on this face: points along them, held.
        let mut line_segs: Vec<([f64; 2], [f64; 2])> = Vec::new();
        let mut line_pts: Vec<Vec<[f64; 2]>> = Vec::new();
        for ln in s.lines.iter().filter(|l| l.face as usize == fi) {
            let (a2, b2) = (to2(ln.a), to2(ln.b));
            line_segs.push((a2, b2));
            let n = ((b2[0] - a2[0]).hypot(b2[1] - a2[1]) / spacing).round().max(1.0) as usize;
            let mut prev: Option<(spade::handles::FixedVertexHandle, u32)> = None;
            let mut along: Vec<[f64; 2]> = Vec::with_capacity(n + 1);
            for k in 0..=n {
                let t = k as f64 / n as f64;
                let q = [a2[0] + (b2[0] - a2[0]) * t, a2[1] + (b2[1] - a2[1]) * t];
                // Ends on the face's edge snap to its nearest point.
                let near = ring.iter().copied().map(|id| (id, to2(m.verts[id as usize]))).map(|(id, r)| (id, (r[0] - q[0]).hypot(r[1] - q[1]))).min_by(|x, y| x.1.total_cmp(&y.1));
                let id = match near {
                    Some((id, d)) if d < 0.6 * spacing => id,
                    _ => {
                        m.verts.push(add3(o, add3(scale3(u, q[0]), scale3(v, q[1]))));
                        m.fixed.push(false);
                        (m.verts.len() - 1) as u32
                    }
                };
                if is_held(ln.stiff) {
                    m.fixed[id as usize] = true;
                } else {
                    m.stiffen(id, ln.stiff);
                }
                along.push(to2(m.verts[id as usize]));
                let h = put(&mut cdt, to2(m.verts[id as usize]), id)?;
                if let Some((p, pid)) = prev {
                    if p != h && cdt.can_add_constraint(p, h) {
                        cdt.add_constraint(p, h);
                        m.creases.push([pid, id]);
                    }
                }
                prev = Some((h, id));
            }
            line_pts.push(along);
        }
        // A row of points alongside every edge and rigid line, set in by an
        // equilateral height from between each pair of its points: bends at
        // seams and lines then follow a straight line of triangle edges
        // instead of zigzagging through the lattice (Guy, s56: steps along
        // the edges and the rigid line).
        let row_h = 0.866 * spacing;
        let near2 = (0.6 * spacing).powi(2);
        let cell = |q: [f64; 2]| ((q[0] / spacing).floor() as i64, (q[1] / spacing).floor() as i64);
        let mut grid: HashMap<(i64, i64), Vec<[f64; 2]>> = HashMap::new();
        let crowded = |grid: &HashMap<(i64, i64), Vec<[f64; 2]>>, q: [f64; 2], r2: f64| {
            let (ci, cj) = cell(q);
            (-1..=1).any(|di| (-1..=1).any(|dj| grid.get(&(ci + di, cj + dj)).is_some_and(|v| v.iter().any(|p| (p[0] - q[0]).powi(2) + (p[1] - q[1]).powi(2) < r2))))
        };
        let signed2: f64 = (0..poly.len()).map(|k| {
            let (a, b) = (poly[k], poly[(k + 1) % poly.len()]);
            a[0] * b[1] - b[0] * a[1]
        }).sum();
        let left = if signed2 >= 0.0 { 1.0 } else { -1.0 };

        // Rows 1, 3, .. sit opposite the gaps between an edge's points, rows
        // 2, 4, .. opposite the points themselves: equilateral strips running
        // along the edge. With one row only, the lattice behind it met the row
        // at a gap that came and went (the lattice's own rows run along the
        // face's first edge, not the others), and the inflated band beside a
        // seam showed it as a sawtooth in the zebra view (s60).
        let corners: std::collections::HashSet<u32> = f.iter().map(|&i| corner[i as usize]).collect();
        let mut cands: Vec<[f64; 2]> = Vec::new();
        let offset = |a: [f64; 2], b: [f64; 2], side: f64, k: usize| {
            let (dx, dy) = (b[0] - a[0], b[1] - a[1]);
            let l = dx.hypot(dy).max(1e-12);
            let h = k as f64 * row_h;
            let c = if k % 2 == 1 { [(a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0] } else { a };
            [c[0] - side * dy / l * h, c[1] + side * dx / l * h]
        };
        for k in 1..=rows {
            for e in 0..ring.len() {
                let (ia, ib) = (ring[e], ring[(e + 1) % ring.len()]);
                if k % 2 == 0 && corners.contains(&ia) {
                    continue;
                }
                cands.push(offset(to2(m.verts[ia as usize]), to2(m.verts[ib as usize]), left, k));
            }
            for pts in &line_pts {
                for (j, w) in pts.windows(2).enumerate() {
                    if k % 2 == 0 && j == 0 {
                        continue;
                    }
                    cands.push(offset(w[0], w[1], 1.0, k));
                    cands.push(offset(w[0], w[1], -1.0, k));
                }
            }
        }

        for q in cands {
            let ok = inside(q, &poly)
                && (0..poly.len()).all(|k| seg_dist2(q, poly[k], poly[(k + 1) % poly.len()]) > near2)
                && line_segs.iter().all(|(a, b)| seg_dist2(q, *a, *b) > near2)
                && !crowded(&grid, q, near2);
            if ok {
                grid.entry(cell(q)).or_default().push(q);
                m.verts.push(add3(o, add3(scale3(u, q[0]), scale3(v, q[1]))));
                m.fixed.push(false);
                let id = (m.verts.len() - 1) as u32;
                put(&mut cdt, q, id)?;
            }
        }
        // Inside: an even (equilateral) lattice, kept half a spacing clear of
        // the edges and lines.
        let (mut lo, mut hi) = ([f64::INFINITY; 2], [f64::NEG_INFINITY; 2]);
        for q in &poly {
            lo = [lo[0].min(q[0]), lo[1].min(q[1])];
            hi = [hi[0].max(q[0]), hi[1].max(q[1])];
        }
        let dy = spacing * 3f64.sqrt() / 2.0;
        // Clear of the edges and lines by their first row plus a bit, and of
        // every row point (so the lattice also fills where rows could not
        // go: round a concave corner, past the end of a rigid line).
        let clear2 = (row_h + 0.5 * spacing).powi(2);
        let mut j = 0;
        let mut y = lo[1] + 0.5 * dy;
        while y < hi[1] {
            let mut x = lo[0] + if j % 2 == 1 { 0.5 * spacing } else { 0.0 } + 0.25 * spacing;
            while x < hi[0] {
                let q = [x, y];
                let clear = inside(q, &poly)
                    && (0..poly.len()).all(|k| seg_dist2(q, poly[k], poly[(k + 1) % poly.len()]) > clear2)
                    && line_segs.iter().all(|(a, b)| seg_dist2(q, *a, *b) > clear2)
                    && !crowded(&grid, q, (0.7 * spacing).powi(2));
                if clear {
                    m.verts.push(add3(o, add3(scale3(u, q[0]), scale3(v, q[1]))));
                    m.fixed.push(false);
                    let id = (m.verts.len() - 1) as u32;
                    put(&mut cdt, q, id)?;
                }
                x += spacing;
            }
            y += dy;
            j += 1;
        }
        let panel = base_panel + fi as u32;
        // Which triangles are inside the face: walk in from the hull's open
        // edges and stop at the face's own edges (the ring). A test of each
        // triangle's centre fails on hair-thin slivers when edge points sit a
        // float's width off the straight edge (Guy's big triangle, s56).
        let all: Vec<([u32; 3], f64)> = cdt
            .inner_faces()
            .map(|t| {
                let vs = t.vertices();
                let p: Vec<[f64; 2]> = vs.iter().map(|h| [h.position().x, h.position().y]).collect();
                let area2 = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[1][1] - p[0][1]) * (p[2][0] - p[0][0]);
                ([ids[&vs[0].fix().index()], ids[&vs[1].fix().index()], ids[&vs[2].fix().index()]], area2)
            })
            .collect();
        let key = |a: u32, b: u32| if a < b { (a, b) } else { (b, a) };
        let wall: std::collections::HashSet<(u32, u32)> = (0..ring.len()).map(|k| key(ring[k], ring[(k + 1) % ring.len()])).collect();
        let mut by_edge: HashMap<(u32, u32), Vec<usize>> = HashMap::new();
        for (ti, (t, _)) in all.iter().enumerate() {
            for k in 0..3 {
                by_edge.entry(key(t[k], t[(k + 1) % 3])).or_default().push(ti);
            }
        }
        let mut outside = vec![false; all.len()];
        let mut stack: Vec<usize> = Vec::new();
        for (e, ts) in &by_edge {
            if ts.len() == 1 && !wall.contains(e) && !outside[ts[0]] {
                outside[ts[0]] = true;
                stack.push(ts[0]);
            }
        }
        while let Some(ti) = stack.pop() {
            let t = all[ti].0;
            for k in 0..3 {
                let e = key(t[k], t[(k + 1) % 3]);
                if wall.contains(&e) {
                    continue;
                }
                for &o in &by_edge[&e] {
                    if !outside[o] {
                        outside[o] = true;
                        stack.push(o);
                    }
                }
            }
        }
        for (ti, (mut tri, area2)) in all.into_iter().enumerate() {
            if outside[ti] || area2 == 0.0 {
                continue;
            }
            if area2 < 0.0 {
                tri.swap(1, 2);
            }
            m.tris.push(tri);
            m.tri_panel.push(panel);
        }
        let open = s.open.get(fi).copied().unwrap_or(false);
        let rigid = s.face_held(fi);
        m.panel_rigid.push(rigid);
        m.panel_stiff.resize(m.panel_rigid.len() - 1, 1.0);
        m.panel_stiff.push(s.face_stiff(fi));
        m.panel_open.resize(m.panel_rigid.len() - 1, false);
        m.panel_open.push(open);
        m.panel_name.push(s.names.get(fi).cloned().unwrap_or_else(|| format!("Panel {}", fi + 1)));
        if rigid {
            for &id in &ring {
                m.fixed[id as usize] = true;
            }
        }
    }
    // Smooth groups (s65): panels joined by smooth edges.
    let have = m.panel_group.len() as u32;
    m.panel_group.extend(have..base_panel);
    m.panel_group.extend(s.soft_groups().into_iter().map(|g| base_panel + g as u32));
    // Rigid panels hold all their points; framed edges hold theirs.
    let first_tri = m.tris.len() - m.tri_panel.iter().filter(|&&p| p >= base_panel).count();
    for k in first_tri..m.tris.len() {
        if m.panel_rigid[m.tri_panel[k] as usize] {
            for &id in &m.tris[k] {
                m.fixed[id as usize] = true;
            }
        }
    }
    for (k, e) in s.framed.iter().enumerate() {
        let st = s.framed_stiff.get(k).copied().unwrap_or(0.0);
        for id in edge(m, e[0], e[1]) {
            if is_held(st) {
                m.fixed[id as usize] = true;
            } else {
                m.stiffen(id, st);
            }
        }
    }
    Ok(())
}

fn sub(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
fn dot(a: [f64; 3], b: [f64; 3]) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn len(a: [f64; 3]) -> f64 {
    dot(a, a).sqrt()
}
fn tri_area(a: [f64; 3], b: [f64; 3], c: [f64; 3]) -> f64 {
    let (u, v) = (sub(b, a), sub(c, a));
    let x = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    0.5 * len(x)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn closed_and_volume(m: &SolidMesh) -> f64 {
        let mut edges: HashMap<(u32, u32), i32> = HashMap::new();
        for t in &m.tris {
            for k in 0..3 {
                *edges.entry((t[k], t[(k + 1) % 3])).or_default() += 1;
            }
        }
        for (&(a, b), &n) in &edges {
            assert_eq!(n, 1, "edge {a}-{b} used twice the same way");
            assert_eq!(edges.get(&(b, a)), Some(&1), "edge {a}-{b} open");
        }
        let mut vol = 0.0;
        for t in &m.tris {
            let (a, b, c) = (m.verts[t[0] as usize], m.verts[t[1] as usize], m.verts[t[2] as usize]);
            vol += dot(a, cross(b, c)) / 6.0;
        }
        vol
    }

    #[test]
    fn spec_box_and_pyramid_mesh_closed() {
        // Box 300 x 200 x 200 from corners and faces (as the app sends it).
        let v = vec![[-150.0, -100.0, 0.0], [150.0, -100.0, 0.0], [150.0, 100.0, 0.0], [-150.0, 100.0, 0.0], [-150.0, -100.0, 200.0], [150.0, -100.0, 200.0], [150.0, 100.0, 200.0], [-150.0, 100.0, 200.0]];
        let faces = vec![vec![4, 5, 6, 7], vec![0, 3, 2, 1], vec![0, 1, 5, 4], vec![2, 3, 7, 6], vec![0, 4, 7, 3], vec![1, 2, 6, 5]];
        let mut def = SolidDef { verts: v, faces, rigid: vec![false, true, true, true, true, true], ..Default::default() };
        def.lines.push(RigidLine { face: 0, a: [0.0, -100.0, 200.0], b: [0.0, 100.0, 200.0], ..Default::default() });
        let spec = SolidSpec { solids: vec![def], vacuum: true, stops: None };
        let m = spec.mesh(10.0).unwrap();
        let vol = closed_and_volume(&m);
        assert!((vol - 12_000_000.0).abs() < 10.0, "volume {vol}");
        let top_free = m.verts.iter().zip(&m.fixed).filter(|(p, f)| (p[2] - 200.0).abs() < 1e-9 && !**f).count();
        assert!(top_free > 300, "top points free: {top_free}");
        // Square pyramid, 4 sides.
        let v = vec![[-100.0, -100.0, 0.0], [100.0, -100.0, 0.0], [100.0, 100.0, 0.0], [-100.0, 100.0, 0.0], [0.0, 0.0, 150.0]];
        let faces = vec![vec![0, 3, 2, 1], vec![0, 1, 4], vec![1, 2, 4], vec![2, 3, 4], vec![3, 0, 4]];
        let spec = SolidSpec { solids: vec![SolidDef { verts: v, faces, ..Default::default() }], vacuum: false, stops: None };
        let m = spec.mesh(8.0).unwrap();
        let vol = closed_and_volume(&m);
        assert!((vol - 200.0 * 200.0 * 150.0 / 3.0).abs() < 10.0, "volume {vol}");
    }

    /// Longest edge (in spacings) and smallest angle (degrees) of the mesh.
    fn quality(m: &SolidMesh) -> (f64, f64) {
        let (mut long, mut small) = (0.0f64, 180.0f64);
        for t in &m.tris {
            let p = t.map(|v| m.verts[v as usize]);
            for k in 0..3 {
                let (a, b, c) = (p[k], p[(k + 1) % 3], p[(k + 2) % 3]);
                long = long.max(len(sub(b, a)) / m.spacing);
                let (u, w) = (sub(b, a), sub(c, a));
                small = small.min((dot(u, w) / (len(u) * len(w))).clamp(-1.0, 1.0).acos().to_degrees());
            }
        }
        (long, small)
    }

    #[test]
    fn edge_rows_run_straight_and_fill_concave_corners() {
        // L-section prism: two concave faces (a corner turning in), a rigid
        // line ending in the middle of the top, 400 mm box top.
        let l = [[0.0, 0.0], [300.0, 0.0], [300.0, 100.0], [100.0, 100.0], [100.0, 300.0], [0.0, 300.0]];
        let mut v: Vec<[f64; 3]> = l.iter().map(|p| [p[0], p[1], 0.0]).collect();
        v.extend(l.iter().map(|p| [p[0], p[1], 150.0]));
        let mut faces = vec![(0..6).rev().collect::<Vec<u32>>(), (6..12).collect()];
        for k in 0..6u32 {
            faces.push(vec![k, (k + 1) % 6, (k + 1) % 6 + 6, k + 6]);
        }
        let mut def = SolidDef { verts: v, faces, ..Default::default() };
        def.lines.push(RigidLine { face: 1, a: [50.0, 50.0, 150.0], b: [50.0, 200.0, 150.0], ..Default::default() });
        let spec = SolidSpec { solids: vec![def], vacuum: false, stops: None };
        let area_l = 300.0 * 100.0 + 100.0 * 200.0;
        for rows in [1, EDGE_ROWS] {
            let m = spec.mesh_rows(12.0, rows).unwrap();
            let vol = closed_and_volume(&m);
            assert!((vol - area_l * 150.0).abs() < 10.0, "volume {vol}");
            let (long, small) = quality(&m);
            assert!(long < 2.1 && small > 20.0, "{rows} rows: longest edge {long:.2} spacings, smallest angle {small:.1}");
        }
        // Box top: the rows lie on straight lines along every edge.
        let v = vec![[-200.0, -200.0, 0.0], [200.0, -200.0, 0.0], [200.0, 200.0, 0.0], [-200.0, 200.0, 0.0], [-200.0, -200.0, 400.0], [200.0, -200.0, 400.0], [200.0, 200.0, 400.0], [-200.0, 200.0, 400.0]];
        let faces = vec![vec![4, 5, 6, 7], vec![0, 3, 2, 1], vec![0, 1, 5, 4], vec![2, 3, 7, 6], vec![0, 4, 7, 3], vec![1, 2, 6, 5]];
        let spec = SolidSpec { solids: vec![SolidDef { verts: v, faces, ..Default::default() }], vacuum: false, stops: None };
        let m = spec.mesh(18.0).unwrap();
        for side in 0..2 {
            let mut at: Vec<f64> = m.verts.iter().filter(|p| (p[2] - 400.0).abs() < 1e-9 && p[1 - side].abs() < 100.0).map(|p| p[side] + 200.0).filter(|d| *d < 4.2 * 0.866 * 18.0).collect();
            at.sort_by(f64::total_cmp);
            at.dedup_by(|a, b| (*a - *b).abs() < 1e-6);
            assert_eq!(at.len(), EDGE_ROWS + 1, "side {side}: lines of points at {at:?}");
        }
    }

    #[test]
    fn box_is_closed_and_faces_out() {
        let m = box_mesh(300.0, 200.0, 200.0, 20.0, [false; 6]);
        // Closed: every edge has exactly two triangles, running opposite ways.
        let mut edges: HashMap<(u32, u32), i32> = HashMap::new();
        for t in &m.tris {
            for k in 0..3 {
                *edges.entry((t[k], t[(k + 1) % 3])).or_default() += 1;
            }
        }
        for (&(a, b), &n) in &edges {
            assert_eq!(n, 1, "edge {a}-{b} used twice the same way");
            assert_eq!(edges.get(&(b, a)), Some(&1), "edge {a}-{b} open");
        }
        // Outward: positive volume = L·W·H.
        let mut vol = 0.0;
        for t in &m.tris {
            let (a, b, c) = (m.verts[t[0] as usize], m.verts[t[1] as usize], m.verts[t[2] as usize]);
            vol += dot(a, [b[1] * c[2] - b[2] * c[1], b[2] * c[0] - b[0] * c[2], b[0] * c[1] - b[1] * c[0]]) / 6.0;
        }
        assert!((vol - 300.0 * 200.0 * 200.0).abs() < 1.0, "volume {vol}");
    }

    /// A 64 sided cylinder: its sides joined by smooth edges count as one
    /// inflating panel (s65); every edge a seam, it has too many.
    #[test]
    fn smooth_sides_count_once() {
        let n = 64u32;
        let mut verts = Vec::new();
        for z in [0.0, 300.0] {
            for k in 0..n {
                let a = std::f64::consts::TAU * k as f64 / n as f64;
                verts.push([200.0 * a.cos(), 200.0 * a.sin(), z]);
            }
        }
        let mut faces: Vec<Vec<u32>> = vec![(0..n).rev().collect(), (n..2 * n).collect()];
        for k in 0..n {
            faces.push(vec![k, (k + 1) % n, n + (k + 1) % n, n + k]);
        }
        let soft: Vec<[u32; 2]> = (0..n).map(|k| [k, n + k]).collect();
        let faceted = SolidSpec { solids: vec![SolidDef { verts: verts.clone(), faces: faces.clone(), ..Default::default() }], vacuum: false, stops: None };
        assert!(faceted.check().is_err(), "66 inflating panels");
        let smooth = SolidSpec { solids: vec![SolidDef { verts, faces, soft, ..Default::default() }], vacuum: false, stops: None };
        smooth.check().expect("3 panels");
        let m = smooth.mesh(20.0).unwrap();
        let groups: std::collections::HashSet<u32> = (0..m.panel_rigid.len() as u32).map(|p| m.group(p)).collect();
        assert_eq!(groups.len(), 3, "top, bottom and the sides");
    }
}
