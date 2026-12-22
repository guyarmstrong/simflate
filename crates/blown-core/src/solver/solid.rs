//! Setting up the solver for a solid (Simflate 2.0): a closed surface of flat
//! panels welded along their edges, inflated or vacuumed. Same constraints and
//! step as the 2D two-sheet piece; differences:
//! - lengths and areas are measured in 3D (the 2D setup measures them flat);
//! - no weld plane: the seams are free in space; held points (rigid panels,
//!   framed edges, rigid lines) stay put;
//! - across a seam the hinge rests at the angle the two panels meet (the 2D
//!   seam rests closed, like a book);
//! - vacuum pulls the panels in (the same push with its sign flipped).

use std::collections::BTreeMap;

use glam::DVec3;

use super::{dihedral, par, Anchor, Bend, Field, Sim, Status, Stretch, TriYield};
use crate::config::Tuning;
use crate::mesh::{SheetMesh, VertexKind};
use crate::rng::Rng;
use crate::settings::SimSettings;
use crate::solid::SolidMesh;

/// Stainless yield stress the vacuum scale uses (MPa).
const VACUUM_YIELD_MPA: f64 = 215.0;

impl Sim {
    /// Clamps (mm, in place): faces and bars the steel stops on, `gap_mm` off them.
    pub fn set_stops(&mut self, tris: &[[[f64; 3]; 3]], segs: &[[[f64; 3]; 2]], spacing_mm: f64) {
        let (c, s) = (self.center, self.scale);
        let gap = (0.5 * self.settings.thickness_mm.max(0.1)).max(0.5) / s;
        self.stops = super::stops::Stops::new(tris, segs, |p| DVec3::new((p[0] - c[0]) / s, (p[1] - c[1]) / s, p[2] / s), gap, spacing_mm / s, &self.pos, &self.mesh.tris);
    }

    /// Put the steel back off the clamps (after each step).
    pub(super) fn hold_on_stops(&mut self) {
        let Some(st) = &mut self.stops else { return };
        let w = &self.w;
        self.contact.iter_mut().for_each(|c| *c = false);
        st.project(&mut self.pos, |i| w[i] > 0.0, &mut self.contact);
    }

    /// A solid, inflated (`vacuum` false) or vacuumed. Uses `settings.pressure`
    /// (0 to 100) and the thickness and character; 2D-only settings are ignored.
    pub fn from_solid(solid: &SolidMesh, mut settings: SimSettings, mut tuning: Tuning, vacuum: bool) -> Result<Sim, String> {
        if solid.tris.is_empty() {
            return Err("Nothing to inflate: the solid has no panels".into());
        }
        if !solid.panel_rigid.iter().any(|r| !r) {
            return Err("Every panel is rigid: make at least one panel inflate".into());
        }
        // Static analysis: the same switch as 2D (Sim::with_tuning).
        if settings.steel_solver {
            tuning.core = 1.0;
            tuning.elastic_strain_at_yield = 0.0011;
            tuning.min_bending_mesh_factor = 1.0;
        }
        // Fast: enough passes for real steel's stiffness (see `solid_stretch_passes`,
        // `solid_vacuum_passes`) and steel's own bending (`solid_bending_mesh_factor`).
        if !settings.steel_solver {
            let passes = if vacuum { tuning.solid_vacuum_passes } else { tuning.solid_stretch_passes };
            // Vacuum (s70): a flaw big enough to buckle on, damping low enough
            // to collapse (see the tuning notes).
            if vacuum {
                tuning.imperfection_amplitude = tuning.imperfection_amplitude.max(tuning.solid_vacuum_imperfection);
                tuning.damping = tuning.solid_vacuum_damping;
            }
            // Set at Draft; a finer mesh needs more passes for the same
            // stiffness (one pass reaches a fixed number of points): they grow
            // with the point count to the power `solid_passes_growth`
            // (inflate) / `solid_vacuum_passes_growth`.
            let target = match settings.quality {
                crate::MeshQuality::Draft => tuning.draft_vertices,
                crate::MeshQuality::Medium => tuning.medium_vertices,
                crate::MeshQuality::Final => tuning.final_vertices,
                crate::MeshQuality::XFine => tuning.xfine_vertices,
            };
            let growth = if vacuum { tuning.solid_vacuum_passes_growth } else { tuning.solid_passes_growth };
            let passes = (passes as f64 * (target / tuning.draft_vertices).max(1.0).powf(growth)).round() as u32;
            tuning.stretch_passes = tuning.stretch_passes.max(passes);
            if tuning.solid_bending_mesh_factor >= 0.0 {
                tuning.min_bending_mesh_factor = tuning.solid_bending_mesh_factor;
            }
        }
        // 2D-only parts off: weld plane, plates, height mode, fixed outline, geometric.
        tuning.weld_free_z = 0.0;
        settings.plates = None;
        // Stop at a bulge / dish depth (mm) instead of a pressure: the height steer, on the solid's measure.
        let target_rise = settings.target_height_mm.filter(|h| *h > 0.0);
        settings.target_height_mm = None;
        settings.fix_outline = false;
        settings.geometric = false;
        settings.symmetric = false;
        // Collisions (V3, rev 2) work for solids too: far apart along the panels.

        let n = solid.num_vertices();
        // Scale: the equivalent radius of the largest inflating panel, so the
        // 0 to 100 pressure means for a panel what it means for a 2D piece.
        // Smooth groups (a cylinder's sides) are one panel here.
        let areas = solid.group_areas();
        let a_max = areas.iter().zip(&solid.panel_rigid).filter(|(_, r)| !**r).map(|(a, _)| *a).fold(0.0, f64::max);
        let scale = (a_max / std::f64::consts::PI).sqrt().max(1e-6);
        let (mut cx, mut cy) = (0.0, 0.0);
        for v in &solid.verts {
            cx += v[0];
            cy += v[1];
        }
        let center = [cx / n as f64, cy / n as f64];
        let spacing = solid.spacing / scale;

        // Edges → (triangle, opposite vertex).
        let mut edges: BTreeMap<(u32, u32), Vec<(usize, u32)>> = BTreeMap::new();
        for (ti, t) in solid.tris.iter().enumerate() {
            for k in 0..3 {
                let (a, b, c) = (t[k], t[(k + 1) % 3], t[(k + 2) % 3]);
                edges.entry(if a < b { (a, b) } else { (b, a) }).or_default().push((ti, c));
            }
        }
        // Seam points: on an edge between two panels.
        let mut seam = vec![false; n];
        let mut creases = solid.creases.clone();
        for (&(a, b), adj) in &edges {
            if adj.len() != 2 {
                return Err("The solid isn't closed: an edge has one panel only".into());
            }
            if solid.group(solid.tri_panel[adj[0].0]) != solid.group(solid.tri_panel[adj[1].0]) {
                seam[a as usize] = true;
                seam[b as usize] = true;
                creases.push([a, b]);
            }
        }
        let mesh = SheetMesh {
            flat: solid.verts.iter().map(|v| [v[0], v[1]]).collect(),
            kind: (0..n).map(|i| if seam[i] { VertexKind::Weld } else { VertexKind::Top }).collect(),
            tris: solid.tris.clone(),
            tri_sheet: vec![0; solid.tris.len()],
            spacing: solid.spacing,
            warnings: Vec::new(),
            pressed: Vec::new(),
            hidden: solid.tri_panel.iter().map(|&p| solid.panel_open.get(p as usize).copied().unwrap_or(false)).collect(),
            creases,
            rest3: solid.verts.clone(),
            fixed: solid.fixed.clone(),
            ..Default::default()
        };
        let soap = false;

        // Start shape: as drawn, plus a small smooth bump on the inflating
        // panels (outward to inflate, inward for vacuum) that fades to nothing
        // at seams and held points, so the panels don't start dead flat.
        let mut rng = Rng::new(settings.seed);
        let randomness = settings.crease_randomness.clamp(0.0, 1.0);
        let amp = tuning.imperfection_amplitude * (0.3 + randomness);
        let field = Field::new(&mut rng, 6);
        let mut nbrs: Vec<Vec<u32>> = vec![Vec::new(); n];
        for &(a, b) in edges.keys() {
            nbrs[a as usize].push(b);
            nbrs[b as usize].push(a);
        }
        let mut hops = vec![u32::MAX; n];
        let mut queue: std::collections::VecDeque<usize> = (0..n).filter(|&i| seam[i] || solid.fixed[i]).collect();
        for &i in &queue {
            hops[i] = 0;
        }
        while let Some(i) = queue.pop_front() {
            for &j in &nbrs[i] {
                if hops[j as usize] == u32::MAX {
                    hops[j as usize] = hops[i] + 1;
                    queue.push_back(j as usize);
                }
            }
        }
        let mut normal = vec![DVec3::ZERO; n];
        for t in &solid.tris {
            let p = |k: usize| DVec3::from_array(solid.verts[t[k] as usize]);
            let nn = (p(1) - p(0)).cross(p(2) - p(0));
            for &v in t {
                normal[v as usize] += nn;
            }
        }
        let sign = if vacuum { -1.0 } else { 1.0 };
        let rest: Vec<(DVec3, DVec3)> = (0..n)
            .map(|i| {
                let v = solid.verts[i];
                (DVec3::new((v[0] - center[0]) / scale, (v[1] - center[1]) / scale, v[2] / scale), normal[i].normalize_or_zero())
            })
            .collect();
        let mut pos = Vec::with_capacity(n);
        for i in 0..n {
            let v = solid.verts[i];
            let p = DVec3::new((v[0] - center[0]) / scale, (v[1] - center[1]) / scale, v[2] / scale);
            let bump = if solid.fixed[i] || seam[i] {
                0.0
            } else {
                let t = (hops[i] as f64 * spacing / tuning.imperfection_taper).min(1.0);
                let taper = t * t * (3.0 - 2.0 * t);
                sign * amp * taper * (1.0 + 0.6 * field.at(p.x + 0.7 * p.z, p.y - 0.5 * p.z))
            };
            pos.push(p + normal[i].normalize_or_zero() * bump);
        }

        // Masses from the drawn (3D) triangle areas.
        let tri_area: Vec<f64> = solid
            .tris
            .iter()
            .map(|t| {
                let (a, b, c) = (pos[t[0] as usize], pos[t[1] as usize], pos[t[2] as usize]);
                0.5 * (b - a).cross(c - a).length()
            })
            .collect();
        let mut mass = vec![0.0; n];
        for (t, ar) in solid.tris.iter().zip(&tri_area) {
            for &v in t {
                mass[v as usize] += ar / 3.0;
            }
        }
        let w: Vec<f64> = (0..n).map(|i| if solid.fixed[i] || mass[i] <= 0.0 { 0.0 } else { 1.0 / mass[i] }).collect();
        let wz = w.clone();

        // Material (one thickness for the whole solid).
        let t_sheet = tuning.thickness_ratio(settings.thickness_mm.max(0.01) / scale, settings.character);
        let bend_floor = tuning.min_bending_mesh_factor * spacing * spacing;
        let d_phys = tuning.bending_stiffness(t_sheet);
        let dd = d_phys.max(bend_floor);
        let kappa_y = tuning.yield_curvature(t_sheet);
        let m_scale = if tuning.fold_moment_real > 0.0 { (settings.thickness_mm.max(0.01) / scale / t_sheet).powi(2) } else { 1.0 };
        let seam_k = if settings.seam_stiffness > 0.0 {
            settings.seam_stiffness
        } else if tuning.seam_hinge > 0.0 {
            tuning.seam_hinge
        } else {
            1.0
        };

        // Stiffness from the solid's own strain at yield; the plasticity
        // threshold (`elastic_strain_at_yield`, read per link as ey · rest / alpha)
        // scaled by `solid_yield_scale`, so links yield where steel does.
        let ey = if tuning.solid_strain_at_yield > 0.0 { tuning.solid_strain_at_yield } else { tuning.elastic_strain_at_yield };
        tuning.elastic_strain_at_yield = ey * tuning.solid_yield_scale;
        let weld_k = if tuning.solid_weld_stiffness > 0.0 { tuning.solid_weld_stiffness } else { tuning.weld_stiffness_factor };
        let seam_yield = if tuning.solid_seam_yield > 0.0 { tuning.solid_seam_yield } else { tuning.seam_hinge_yield };
        let noise = tuning.rest_length_noise * randomness;
        let mut stretch = Vec::with_capacity(edges.len());
        let mut bend = Vec::new();
        for (&(a, b), adj) in &edges {
            let l = (pos[a as usize] - pos[b as usize]).length();
            if l < 1e-12 {
                continue;
            }
            let weld = solid.group(solid.tri_panel[adj[0].0]) != solid.group(solid.tri_panel[adj[1].0]);
            // A smooth edge (two panels of one group): plain sheet, but it rests at the drawn angle.
            let smooth = !weld && solid.tri_panel[adj[0].0] != solid.tri_panel[adj[1].0];
            let fy: f64 = adj.iter().map(|&(ti, _)| tri_area[ti]).sum::<f64>() / l;
            let mut alpha = ey * l / fy.max(1e-12);
            if weld {
                alpha /= weld_k;
            }
            let mut rest = l * (1.0 + noise * rng.signed());
            if weld {
                rest *= 1.0 - tuning.weld_shrink;
            }
            stretch.push(Stretch {
                a,
                b,
                rest,
                rest0: rest,
                rest_max: rest * (1.0 + tuning.max_plastic_strain),
                rest_min: rest * (1.0 - tuning.max_plastic_strain).max(0.05),
                alpha,
                weld,
            });

            // Hinge across the edge: in a panel it rests flat; across a seam
            // it rests at the angle the panels meet, and the welded corner
            // yields at `solid_seam_yield` × the sheet's moment.
            let (t1, c) = adj[0];
            let (t2, d) = adj[1];
            let tri = solid.tris[t1];
            let runs_ab = (0..3).any(|k| tri[k] == a && tri[(k + 1) % 3] == b);
            let (ea, eb) = if runs_ab { (a, b) } else { (b, a) };
            let Some((th0, _)) = dihedral(pos[ea as usize], pos[eb as usize], pos[c as usize], pos[d as usize]) else { continue };
            let a12 = tri_area[t1] + tri_area[t2];
            let geom = 3.0 * l * l / a12;
            let h_e = (2.0 / 3.0) * a12 / l;
            let (k_b, m_y, rest_angle) = if weld {
                let k_b = dd * geom * seam_k;
                (k_b, d_phys * geom * kappa_y * h_e * m_scale * seam_yield, th0)
            } else if smooth {
                // Smooth edge (s65): the sheet goes on round the corner as drawn.
                (dd * geom, d_phys * geom * kappa_y * h_e * m_scale, th0)
            } else {
                // The start bump bends the panel slightly: still rest flat.
                (dd * geom, d_phys * geom * kappa_y * h_e * m_scale, 0.0)
            };
            bend.push(Bend { v: [ea, eb, c, d], rest: rest_angle, set: 0.0, alpha: 1.0 / k_b, theta_y: m_y / k_b });
        }

        // Inflate: the same 0-100 scale as 2D. Vacuum is real: 100 is full
        // vacuum, 1 bar (0.1 MPa), on a straight scale. Normalised pressure is
        // p·R / yield tension, yield tension = 215 MPa × the real thickness.
        let (p_full, p_of) = if vacuum {
            let full = 0.1 * scale / (VACUUM_YIELD_MPA * settings.thickness_mm.max(0.01));
            tuning.pressure_curve = 1.0;
            (full, Box::new(move |p: f64| full * (p.abs() / 100.0).min(1.0)) as Box<dyn Fn(f64) -> f64>)
        } else {
            let t = tuning.clone();
            let c = settings.character;
            (tuning.normalised_pressure(100.0, c), Box::new(move |p: f64| t.normalised_pressure(p.abs(), c)) as Box<dyn Fn(f64) -> f64>)
        };
        let (p_target, target_height) = match target_rise {
            Some(h) => (0.0, Some(h / scale)),
            None => (p_of(settings.pressure), None),
        };

        let colour_s = par::colour(&mut stretch, n, |s| [s.a, s.b, s.a, s.b]);
        // Fast: the sheet yields per triangle (after colouring: link order is final).
        let tri_yield = if !settings.steel_solver && tuning.solid_tri_yield > 0.0 {
            let index: BTreeMap<(u32, u32), usize> = stretch.iter().enumerate().map(|(k, s)| ((s.a.min(s.b), s.a.max(s.b)), k)).collect();
            let mut link_area = vec![0.0; stretch.len()];
            let mut tris = Vec::with_capacity(solid.tris.len());
            for (t, &ar) in solid.tris.iter().zip(&tri_area) {
                let key = |i: usize| (t[i].min(t[(i + 1) % 3]), t[i].max(t[(i + 1) % 3]));
                let (Some(&k0), Some(&k1), Some(&k2)) = (index.get(&key(0)), index.get(&key(1)), index.get(&key(2))) else { continue };
                for k in [k0, k1, k2] {
                    link_area[k] += ar;
                }
                tris.push(([k0, k1, k2], ar));
            }
            Some(TriYield { tris, link_area, ey, acc: vec![0.0; stretch.len()], bends: Vec::new() })
        } else {
            None
        };
        let colour_b = par::colour(&mut bend, n, |b| b.v);
        // Each triangle's bends (after colouring: bend order is final).
        let mut tri_yield = tri_yield;
        if let Some(ty) = tri_yield.as_mut() {
            let by_edge: BTreeMap<(u32, u32), usize> = bend.iter().enumerate().map(|(k, b)| ((b.v[0].min(b.v[1]), b.v[0].max(b.v[1])), k)).collect();
            ty.bends = ty.tris.iter().map(|(links, _)| links.map(|li| { let s = &stretch[li]; by_edge.get(&(s.a.min(s.b), s.a.max(s.b))).copied().unwrap_or(usize::MAX) })).collect();
        }
        // Partly rigid panels, edges and lines (s71): a spring holds each of
        // their points to its drawn place. None drawn: the list is empty.
        let anchors = if solid.has_stiff() { anchor_springs(solid, &rest, &mass, spacing, &tuning) } else { Vec::new() };
        let weld_links: Vec<usize> = stretch.iter().enumerate().filter(|(_, s)| s.weld).map(|(i, _)| i).collect();
        let (ns, nb) = (stretch.len(), bend.len());
        let hold_off = settings.crease_hold <= 0.0;
        Ok(Sim {
            mesh,
            tuning,
            settings,
            scale,
            center,
            prev: pos.clone(),
            vel: vec![DVec3::ZERO; n],
            pos,
            w,
            wz,
            force: vec![DVec3::ZERO; n],
            stretch,
            bend,
            lambda_s: vec![0.0; ns],
            lambda_b: vec![0.0; nb],
            colour_s,
            colour_b,
            contact: vec![false; n],
            soap,
            p_full,
            p_target,
            p_now: 0.0,
            pressure_sign: sign,
            solid_rest: Some(rest),
            target_height,
            height_reached: false,
            height_probe: None,
            plates: None,
            plate_lim: vec![],
            touch: None,
            self_touch: None,
            static_armed: std::collections::HashSet::default(),
            static_pairs: Vec::new(),
            static_active: Vec::new(),
            static_near: None,
            touch_checked: false,
            stops: None,
            substeps_done: 0,
            time: 0.0,
            frame: 0,
            settled_count: 0,
            status: Status::Running,
            last_motion: 0.0,
            stable: true,
            warp: vec![[0.0; 2]; n],
            warp_nbrs: Vec::new(),
            lambda_w: Vec::new(),
            weld_links,
            weld_bend: Vec::new(),
            hold_released: hold_off,
            statics: None,
            geo: None,
            tri_yield,
            lambda_a: vec![DVec3::ZERO; anchors.len()],
            anchors,
            limit_vols: Vec::new(),
            limit_frame: None,
            limit_ease: false,
            limit_held: 0,
            at_limit: false,
            limit_peaked: false,
        })
    }
}

/// Springs for partly rigid items (s71): (point, drawn place, compliance).
/// Stiffness `x` (1 to under 10) maps to a spring that leaves the point
/// moving about 1/x as far as plain sheet: k = solid_hold_k x (x - 1)^solid_hold_pow,
/// per unit of the point's share (area for a panel, length for an edge or line).
fn anchor_springs(solid: &SolidMesh, rest: &[(DVec3, DVec3)], mass: &[f64], spacing: f64, tuning: &Tuning) -> Vec<Anchor> {
    let n = solid.num_vertices();
    // Each point's own value: the most of its line / edge and its panels.
    let mut on_line = vec![1.0_f64; n];
    for (i, &k) in solid.vert_stiff.iter().enumerate() {
        on_line[i] = k;
    }
    let mut on_panel = vec![1.0_f64; n];
    for (t, &p) in solid.tris.iter().zip(&solid.tri_panel) {
        let k = solid.panel_stiff.get(p as usize).copied().unwrap_or(1.0);
        for &v in t {
            on_panel[v as usize] = on_panel[v as usize].max(k);
        }
    }
    let spring = |c: f64, x: f64| c * (x - 1.0).max(0.0).powf(tuning.solid_hold_pow);
    let mut out = Vec::new();
    for i in 0..n {
        if solid.fixed[i] || mass[i] <= 0.0 {
            continue;
        }
        // A panel point carries its area; a line point its length along the line.
        let k = (spring(tuning.solid_hold_k_panel, on_panel[i]) * mass[i]).max(spring(tuning.solid_hold_k, on_line[i]) * mass[i] / spacing.max(1e-9));
        if k > 0.0 {
            out.push(Anchor { v: i as u32, at: rest[i].0, alpha: 1.0 / k });
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use crate::config::Tuning;
    use crate::settings::SimSettings;
    use crate::solid::box_mesh;
    use crate::Sim;

    /// Run to settled (or a frame cap); return (frames, positions mm).
    fn run(sim: &mut Sim, cap: u32) -> (u32, Vec<[f64; 3]>) {
        while sim.status() == super::Status::Running && sim.frame() < cap {
            sim.step_frame();
        }
        (sim.frame(), sim.positions_f64_mm())
    }

    fn top_dip(pos: &[[f64; 3]], m: &crate::solid::SolidMesh, h: f64) -> (f64, f64) {
        // (deepest below the top, highest above it) of the top panel's points.
        let mut lo: f64 = 0.0;
        let mut hi: f64 = 0.0;
        for (i, v) in m.verts.iter().enumerate() {
            if (v[2] - h).abs() < 1e-6 {
                lo = lo.max(h - pos[i][2]);
                hi = hi.max(pos[i][2] - h);
            }
        }
        (lo, hi)
    }

    fn out(name: &str, m: &crate::solid::SolidMesh, pos: &[[f64; 3]]) {
        if let Ok(dir) = std::env::var("SOLID_OUT") {
            std::fs::write(format!("{dir}/{name}.obj"), m.to_obj(pos)).unwrap();
        }
    }

    /// Steve's piece: a box with every side rigid but the top; vacuum dishes
    /// the top in, and a rigid bar across it makes two dips.
    #[test]
    #[ignore = "slow: cargo test --release -p blown-core solid -- --ignored --nocapture"]
    fn vacuum_box_top() {
        let (l, w, h) = (300.0, 200.0, 200.0);
        let mut m = box_mesh(l, w, h, 6.0, [false, true, true, true, true, true]);
        let settings = SimSettings { pressure: 60.0, rev: 1, ..Default::default() };
        let t0 = std::time::Instant::now();
        let mut sim = Sim::from_solid(&m, settings.clone(), Tuning::default(), true).unwrap();
        let (frames, pos) = run(&mut sim, 600);
        let (dip, up) = top_dip(&pos, &m, h);
        let info = sim.info();
        eprintln!("vacuum, plain top: {} pts, {frames} frames, {:.1} s, dip {dip:.1} mm, up {up:.1} mm, volume {:.0} ml (box {:.0})", m.num_vertices(), t0.elapsed().as_secs_f64(), info.volume_ml, l * w * h / 1000.0);
        out("vacuum_plain", &m, &pos);
        assert!(dip > 2.0 && up < 0.5 * dip, "top should dish in");
        assert!(info.volume_ml < l * w * h / 1000.0);

        let held = m.hold_line([0.0, -0.5 * w, h], [0.0, 0.5 * w, h]);
        let t0 = std::time::Instant::now();
        let mut sim = Sim::from_solid(&m, settings, Tuning::default(), true).unwrap();
        let (frames, pos) = run(&mut sim, 600);
        let (dip2, _) = top_dip(&pos, &m, h);
        let line_z = m.verts.iter().zip(&pos).filter(|(v, _)| v[0].abs() < 1e-6 && (v[2] - h).abs() < 1e-6).map(|(_, p)| (p[2] - h).abs()).fold(0.0, f64::max);
        eprintln!("vacuum, rigid line ({held} pts): {frames} frames, {:.1} s, dip {dip2:.1} mm, line moved {line_z:.3} mm", t0.elapsed().as_secs_f64());
        out("vacuum_line", &m, &pos);
        assert!(line_z < 1e-6, "the rigid line stays put");
        assert!(dip2 > 0.3 * dip && dip2 < dip, "two smaller dips");
    }

    /// The vacuumed planter: a box open at the bottom on the mat, the mat vacuumed.
    #[test]
    #[ignore = "slow"]
    fn open_bottom_planter() {
        use crate::solid::{SolidDef, SolidSpec};
        let (l, w, h) = (300.0, 300.0, 400.0);
        let (x, y) = (l / 2.0, w / 2.0);
        let verts = vec![[-x, -y, 0.0], [x, -y, 0.0], [x, y, 0.0], [-x, y, 0.0], [-x, -y, h], [x, -y, h], [x, y, h], [-x, y, h]];
        let faces = vec![vec![4, 5, 6, 7], vec![0, 3, 2, 1], vec![0, 1, 5, 4], vec![2, 3, 7, 6], vec![3, 0, 4, 7], vec![1, 2, 6, 5]];
        let spec = SolidSpec {
            solids: vec![SolidDef { verts, faces, open: vec![false, true], ..Default::default() }],
            vacuum: true,
            stops: None,
        };
        let settings = SimSettings { pressure: 100.0, thickness_mm: 0.8, rev: 1, quality: crate::MeshQuality::Draft, ..Default::default() };
        let mut sim = crate::solid::sim_for(&spec, settings).unwrap();
        let shown = sim.mesh.shown_tris().len();
        let (frames, _pos) = run(&mut sim, 600);
        let info = sim.info();
        eprintln!("planter: {} of {} triangles shown, {frames} frames, dish {:.1} mm, volume {:.1} L (box {:.1})", shown, sim.mesh.tris.len(), info.height_mm, info.volume_ml / 1000.0, l * w * h / 1e6);
        assert!(shown < sim.mesh.tris.len());
        assert!(info.height_mm > 1.0);
        // Final form: the open bottom is left out and the steel shows its
        // thickness round the opening (outside, inside, cut edge), closed.
        let pos = sim.positions_f64_mm();
        let params = sim.finish_params(crate::finish::FinishParams { levels: 1, ..Default::default() });
        assert!(params.thickness_mm > 0.0);
        let f = crate::finish::RenderMesh::from_sim(&sim.mesh, &pos).finish(&params);
        let bottom = f.tris.iter().flatten().map(|&v| f.pos[v as usize][2]).fold(f64::MAX, f64::min);
        assert!(bottom > -1.0, "nothing under the open bottom ({bottom})");
        let mut by_pos: std::collections::HashMap<(i64, i64, i64), u32> = Default::default();
        let id: Vec<u32> = f.pos.iter().map(|p| { let k = (p[0] * 1e4).round() as i64; let q = ((p[1] * 1e4).round() as i64, (p[2] * 1e4).round() as i64); let n = by_pos.len() as u32; *by_pos.entry((k, q.0, q.1)).or_insert(n) }).collect();
        let mut uses: std::collections::HashMap<(u32, u32), i32> = Default::default();
        for t in &f.tris {
            for k in 0..3 {
                let (a, b) = (id[t[k] as usize], id[t[(k + 1) % 3] as usize]);
                *uses.entry((a.min(b), a.max(b))).or_default() += 1;
            }
        }
        let loose = uses.values().filter(|&&c| c != 2).count();
        let rim_z: Vec<f64> = f.tris.iter().flatten().map(|&v| f.pos[v as usize][2]).filter(|z| z.abs() < 0.5 * params.thickness_mm + 1e-6).collect();
        eprintln!("finished planter: {} tris, {loose} loose edges, {} rim points, t {}", f.tris.len(), rim_z.len(), params.thickness_mm);
        assert_eq!(loose, 0);
    }

    /// A flat box at full vacuum: top and bottom are pulled together. With
    /// collisions (rev 2, "+ collisions") they must stop at each other; the
    /// plain run (rev 1) shows how far they pass through without.
    /// REV=1|2 STEEL=1 (Static analysis) QUALITY=draft|medium.
    #[test]
    #[ignore = "slow: collision runs"]
    fn vacuum_panels_touch() {
        use crate::solid::{SolidDef, SolidSpec};
        let (l, w, h) = (400.0, 400.0, 30.0);
        let (x, y) = (l / 2.0, w / 2.0);
        let verts = vec![[-x, -y, 0.0], [x, -y, 0.0], [x, y, 0.0], [-x, y, 0.0], [-x, -y, h], [x, -y, h], [x, y, h], [-x, y, h]];
        let faces = vec![vec![4, 5, 6, 7], vec![0, 3, 2, 1], vec![0, 1, 5, 4], vec![2, 3, 7, 6], vec![3, 0, 4, 7], vec![1, 2, 6, 5]];
        let spec = SolidSpec { solids: vec![SolidDef { verts, faces, ..Default::default() }], vacuum: true, stops: None };
        let rev: u32 = std::env::var("REV").ok().and_then(|v| v.parse().ok()).unwrap_or(2);
        let steel = std::env::var("STEEL").is_ok_and(|v| v == "1");
        let quality = match std::env::var("QUALITY").as_deref() {
            Ok("medium") => crate::MeshQuality::Medium,
            _ => crate::MeshQuality::Draft,
        };
        let settings = SimSettings { pressure: 100.0, thickness_mm: 0.5, rev, steel_solver: steel, quality, ..Default::default() };
        let mut sim = crate::solid::sim_for(&spec, settings).unwrap();
        let t0 = std::time::Instant::now();
        let (frames, pos) = run(&mut sim, 400);
        let p: Vec<glam::DVec3> = pos.iter().map(|q| glam::DVec3::new(q[0], q[1], q[2])).collect();
        let crossings = crate::contact::self_crossings(&p, &sim.mesh.tris).len();
        // Closest the top's middle came to the bottom's.
        let mid = |z0: f64| pos.iter().enumerate().filter(|(i, q)| (sim.mesh.flat[*i][0].abs() < 40.0 && sim.mesh.flat[*i][1].abs() < 40.0) && (q[2] - z0).abs() < h).map(|(_, q)| q[2]).collect::<Vec<_>>();
        let _ = mid;
        let zs: Vec<f64> = pos.iter().map(|q| q[2]).collect();
        let (zmin, zmax) = (zs.iter().cloned().fold(f64::MAX, f64::min), zs.iter().cloned().fold(f64::MIN, f64::max));
        eprintln!("rev {rev} steel {steel} {quality:?}: {frames} frames {:.1} s, {} points, crossing pairs {crossings}, z {zmin:.1}..{zmax:.1}, status {:?}", t0.elapsed().as_secs_f64(), sim.num_vertices(), sim.status());
        if rev >= 2 {
            assert_eq!(crossings, 0, "panels passed through each other");
        }
    }

    /// Rigid panels must come out of the finisher dead flat (Guy: wavy in
    /// Polished). A box, sides and bottom rigid, top inflated: how far the
    /// +x side's points stray from its plane, in the run and after finishing.
    #[test]
    #[ignore = "slow: finisher check"]
    fn rigid_panels_stay_flat() {
        use crate::solid::{SolidDef, SolidSpec};
        let (x, y, h) = (200.0, 150.0, 200.0);
        let verts = vec![[-x, -y, 0.0], [x, -y, 0.0], [x, y, 0.0], [-x, y, 0.0], [-x, -y, h], [x, -y, h], [x, y, h], [-x, y, h]];
        let faces = vec![vec![4, 5, 6, 7], vec![0, 3, 2, 1], vec![0, 1, 5, 4], vec![2, 3, 7, 6], vec![3, 0, 4, 7], vec![1, 2, 6, 5]];
        let spec = SolidSpec { solids: vec![SolidDef { verts, faces, rigid: vec![false, true, true, true, true, true], ..Default::default() }], vacuum: false, stops: None };
        let settings = SimSettings { pressure: 60.0, thickness_mm: 1.0, quality: crate::MeshQuality::Draft, ..Default::default() };
        let mut sim = crate::solid::sim_for(&spec, settings).unwrap();
        let (_frames, pos) = run(&mut sim, 400);
        let spread = |pts: &mut dyn Iterator<Item = [f64; 3]>| {
            let xs: Vec<f64> = pts.filter(|p| (p[0] - x).abs() < 15.0 && p[1].abs() < y - 30.0 && p[2] > 30.0 && p[2] < h - 30.0).map(|p| p[0]).collect();
            let (lo, hi) = xs.iter().fold((f64::MAX, f64::MIN), |(l, u), &v| (l.min(v), u.max(v)));
            (xs.len(), hi - lo)
        };
        eprintln!("run: +x side {:?}", spread(&mut pos.iter().copied()));
        let base = crate::finish::RenderMesh::from_sim(&sim.mesh, &pos);
        for (name, fp) in [
            ("levels 2", crate::finish::FinishParams { levels: 2, ..Default::default() }),
            ("levels 2 + corners 3", crate::finish::FinishParams { levels: 2, corner_radius_mm: Some(3.0), ..Default::default() }),
        ] {
            let mut params = sim.finish_params(fp);
            let t = params.thickness_mm;
            params.thickness_mm = 0.0;
            let f = base.finish(&params);
            eprintln!("{name}: +x side (no thickness) {:?}", spread(&mut f.pos.iter().copied()));
            params.thickness_mm = t;
            let f = base.finish(&params);
            // Outer skin only: the steel's outside face is at x + t/2.
            let xs: Vec<f64> = f.pos.iter().filter(|p| (p[0] - x - 0.5 * t).abs() < 5.0 && p[1].abs() < y - 30.0 && p[2] > 30.0 && p[2] < h - 30.0).map(|p| p[0]).collect();
            let (lo, hi) = xs.iter().fold((f64::MAX, f64::MIN), |(l, u), &v| (l.min(v), u.max(v)));
            eprintln!("{name}: +x side with thickness {} pts, spread {:.4}", xs.len(), hi - lo);
        }
    }

    /// SPEC=file.json: build the run the app would, at every quality.
    #[test]
    #[ignore = "needs SPEC"]
    fn spec_from_file() {
        let spec: crate::solid::SolidSpec = serde_json::from_str(&std::fs::read_to_string(std::env::var("SPEC").unwrap()).unwrap()).unwrap();
        {
            let m = spec.mesh(40.0).unwrap();
            let mut e: std::collections::BTreeMap<(u32, u32), Vec<u32>> = Default::default();
            for (ti, t) in m.tris.iter().enumerate() {
                for k in 0..3 {
                    let (a, b) = (t[k], t[(k + 1) % 3]);
                    e.entry((a.min(b), a.max(b))).or_default().push(m.tri_panel[ti]);
                }
            }
            for ((a, b), ps) in e.iter().filter(|(_, p)| p.len() != 2).take(8) {
                eprintln!("edge {a}-{b} panels {ps:?}  {:?} {:?}", m.verts[*a as usize], m.verts[*b as usize]);
            }
            let per: Vec<usize> = (0..5).map(|p| m.tri_panel.iter().filter(|&&q| q == p).count()).collect();
            eprintln!("tris per panel {per:?}");
        }
        for q in [crate::MeshQuality::Draft, crate::MeshQuality::Medium, crate::MeshQuality::Final] {
            let settings = SimSettings { quality: q, rev: 1, ..Default::default() };
            match crate::solid::sim_for(&spec, settings) {
                Ok(sim) => eprintln!("{q:?}: ok, {} points", sim.num_vertices()),
                Err(e) => eprintln!("{q:?}: {e}"),
            }
        }
    }

    /// Full vacuum (100 = 1 bar) on a 300 x 200 top at a few thicknesses.
    #[test]
    #[ignore = "slow"]
    fn full_vacuum_by_thickness() {
        let (l, w, h) = (300.0, 200.0, 200.0);
        let m = box_mesh(l, w, h, 6.0, [false, true, true, true, true, true]);
        for t in [0.5, 1.0, 1.5, 2.0] {
            for p in [50.0, 100.0] {
                let settings = SimSettings { pressure: p, thickness_mm: t, rev: 1, ..Default::default() };
                let mut sim = Sim::from_solid(&m, settings, Tuning::default(), true).unwrap();
                let (frames, pos) = run(&mut sim, 600);
                let (dip, _) = top_dip(&pos, &m, h);
                eprintln!("{t} mm, vacuum {p}: dish {dip:.1} mm, shows {:.0} ({frames} frames)", sim.info().pressure);
            }
        }
    }

    /// Inflate vs vacuum on the top alone, at a few pressures: depth out vs in.
    #[test]
    #[ignore = "slow"]
    fn top_in_and_out() {
        let (l, w, h) = (300.0, 200.0, 200.0);
        let m = box_mesh(l, w, h, 6.0, [false, true, true, true, true, true]);
        for p in [30.0, 60.0, 100.0] {
            for vac in [false, true] {
                let settings = SimSettings { pressure: p, rev: 1, ..Default::default() };
                let mut sim = Sim::from_solid(&m, settings, Tuning::default(), vac).unwrap();
                let (frames, pos) = run(&mut sim, 600);
                let (dip, up) = top_dip(&pos, &m, h);
                eprintln!("pressure {p:>5}: {} {:.1} mm ({frames} frames)", if vac { "vacuum in " } else { "inflate out" }, if vac { dip } else { up });
                if p == 100.0 {
                    out(if vac { "top_vac100" } else { "top_inf100" }, &m, &pos);
                }
            }
        }
    }

    /// Does the held top stop early? Same run with settling made 5x stricter.
    #[test]
    #[ignore = "slow"]
    fn top_settle_check() {
        let m = box_mesh(300.0, 200.0, 200.0, 6.0, [false, true, true, true, true, true]);
        let mut tn = Tuning::default();
        tn.settle_frames *= 5;
        tn.settle_displacement /= 5.0;
        let settings = SimSettings { pressure: 100.0, rev: 1, ..Default::default() };
        let mut sim = Sim::from_solid(&m, settings, tn, true).unwrap();
        let (frames, pos) = run(&mut sim, 1500);
        eprintln!("strict settle, vacuum 100: dip {:.1} mm, {frames} frames, max stretch {:.2} %", top_dip(&pos, &m, 200.0).0, sim.info().max_stretch_pct);
    }

    /// Stop at a dish depth: the run steers the vacuum to reach it (Fast and
    /// Static). Full vacuum (1 bar) dishes this 1 mm top about 3.4 mm, so
    /// the target must sit below that (it was 8 mm before session 61's
    /// real-steel stiffness: unreachable).
    #[test]
    #[ignore = "slow"]
    fn vacuum_to_depth() {
        let m = box_mesh(300.0, 200.0, 200.0, 6.0, [false, true, true, true, true, true]);
        for steel in [false, true] {
            let settings = SimSettings { pressure: 100.0, target_height_mm: Some(2.5), rev: 1, steel_solver: steel, ..Default::default() };
            let mut sim = Sim::from_solid(&m, settings, Tuning::default(), true).unwrap();
            let (frames, pos) = run(&mut sim, 600);
            let dip = top_dip(&pos, &m, 200.0).0;
            eprintln!("steel {steel}: dish depth target 2.5 mm: got {dip:.2} mm (read-out {:.2}), {frames} frames, vacuum {:.0}", sim.info().height_mm, sim.info().pressure);
            assert!((dip - 2.5).abs() < 0.3);
            assert!((sim.info().height_mm - dip).abs() < 0.3);
            assert!(sim.info().pressure < 99.0, "reached below full vacuum");
        }
    }

    /// Static analysis under vacuum dishes the panel in (session 61: it used
    /// to push out, the pressure's sign was left out of its energy).
    #[test]
    fn static_vacuum_dishes_in() {
        let m = box_mesh(200.0, 200.0, 100.0, 12.0, [false, true, true, true, true, true]);
        let settings = SimSettings { pressure: 100.0, thickness_mm: 0.8, rev: 1, steel_solver: true, ..Default::default() };
        let mut sim = Sim::from_solid(&m, settings, Tuning::default(), true).unwrap();
        let (_, pos) = run(&mut sim, 150);
        let (dip, up) = top_dip(&pos, &m, 100.0);
        assert!(dip > 1.0 && up < 0.1, "dip {dip:.2} mm, up {up:.2} mm");
        assert!(sim.info().volume_ml < 200.0 * 200.0 * 100.0 / 1000.0);
    }

    /// Creases on a solid (session 62): the field the Creases view shows is
    /// one value per point, and the seams' own corners (resting at the angle
    /// the panels meet, about 90 degrees here) don't read as creases; the
    /// panels' own folds (corners pucker at full pressure) do.
    #[test]
    fn solid_crease_field_leaves_seams_out() {
        let m = box_mesh(200.0, 200.0, 100.0, 12.0, [false, true, false, true, true, true]);
        let settings = SimSettings { pressure: 100.0, thickness_mm: 0.5, rev: 2, ..Default::default() };
        let mut sim = Sim::from_solid(&m, settings, Tuning::default(), false).unwrap();
        run(&mut sim, 120);
        let c = sim.crease_field();
        assert_eq!(c.len(), m.num_vertices());
        let max = c.iter().copied().fold(0f32, f32::max);
        assert!(c.iter().all(|v| v.is_finite() && *v >= 0.0));
        // Seams rest near 1.57 rad here; real folds (the corners pucker) stay well under.
        assert!(max > 0.0 && max < 1.0, "largest crease {max:.3} rad: a seam's own corner is counted");
        eprintln!("solid crease field: largest {max:.4} rad, {} of {} points above 0.01", c.iter().filter(|v| **v > 0.01).count(), c.len());
    }

    /// For scale: the 2D pillow of the top panel's size (two sheets, free seam drawing in).
    #[test]
    #[ignore = "slow"]
    fn pillow_2d_for_scale() {
        for p in [60.0, 100.0] {
            let settings = SimSettings { pressure: p, rev: 1, quality: crate::settings::MeshQuality::Medium, ..Default::default() };
            let mut sim = Sim::with_tuning(&[crate::shapes::rect(300.0, 200.0)], settings, Tuning::default()).unwrap();
            let (frames, _) = run(&mut sim, 600);
            eprintln!("2D pillow 300 x 200, pressure {p}: height {:.1} mm (each sheet about half), {frames} frames", sim.info().height_mm);
        }
    }

    /// A box with every panel inflating floats free and puffs out.
    #[test]
    #[ignore = "slow"]
    fn inflate_box_all() {
        let (l, w, h) = (300.0, 200.0, 200.0);
        let m = box_mesh(l, w, h, 6.0, [false; 6]);
        let settings = SimSettings { pressure: 60.0, rev: 1, ..Default::default() };
        let t0 = std::time::Instant::now();
        let mut sim = Sim::from_solid(&m, settings, Tuning::default(), false).unwrap();
        let (frames, pos) = run(&mut sim, 600);
        let (_, up) = top_dip(&pos, &m, h);
        let info = sim.info();
        eprintln!("inflate, all panels: {} pts, {frames} frames, {:.1} s, top up {up:.1} mm, volume {:.0} ml (box {:.0}), stable {}", m.num_vertices(), t0.elapsed().as_secs_f64(), info.volume_ml, l * w * h / 1000.0, info.stable);
        out("inflate_all", &m, &pos);
        assert!(info.volume_ml > l * w * h / 1000.0, "it should gain volume");
    }

    /// Clamps (s65): the top inflates up into a plate 20 mm above it (it
    /// stops there), into a bar across it (it stops under the bar only), and
    /// with Static too. SOLID_OUT=dir writes the shapes.
    fn top_with(stops: Option<(&[[[f64; 3]; 3]], &[[[f64; 3]; 2]])>, steel: bool) -> (Vec<[f64; 3]>, crate::solid::SolidMesh) {
        let (l, w, h) = (300.0, 200.0, 200.0);
        let m = box_mesh(l, w, h, 10.0, [false, true, true, true, true, true]);
        let settings = SimSettings { pressure: 80.0, rev: 1, steel_solver: steel, ..Default::default() };
        let mut sim = Sim::from_solid(&m, settings, Tuning::default(), false).unwrap();
        if let Some((t, s)) = stops {
            sim.set_stops(t, s, 10.0);
        }
        let (frames, pos) = run(&mut sim, 400);
        eprintln!("  {frames} frames, status {:?}", sim.status());
        (pos, m)
    }

    #[test]
    fn clamp_plate_stops_the_top() {
        let z = 205.0;
        let plate = [[[-400.0, -400.0, z], [400.0, -400.0, z], [400.0, 400.0, z]], [[-400.0, -400.0, z], [400.0, 400.0, z], [-400.0, 400.0, z]]];
        let (free, m) = top_with(None, false);
        let (_, up_free) = top_dip(&free, &m, 200.0);
        let (held, _) = top_with(Some((&plate, &[])), false);
        let (_, up) = top_dip(&held, &m, 200.0);
        let top = held.iter().map(|p| p[2]).fold(f64::MIN, f64::max);
        eprintln!("free top up {up_free:.1} mm; with a plate 5 mm above: up {up:.1} mm, highest {top:.2}");
        out("clamp_free", &m, &free);
        out("clamp_plate", &m, &held);
        assert!(up_free > 8.0, "the free top should rise past the plate: {up_free}");
        assert!(top <= z + 0.01, "through the plate: {top}");
        assert!(up > 4.0, "it should reach the plate: {up}");
    }

    #[test]
    fn clamp_bar_stops_the_top() {
        let z = 205.0;
        let bar = [[[0.0, -150.0, z], [0.0, 150.0, z]]];
        let (held, m) = top_with(Some((&[], &bar)), false);
        out("clamp_bar", &m, &held);
        // Under the bar: held down; away from it: free to rise.
        let mut under: f64 = 0.0;
        let mut away: f64 = 0.0;
        for (i, v) in m.verts.iter().enumerate() {
            if (v[2] - 200.0).abs() > 1e-6 {
                continue;
            }
            if v[0].abs() < 3.0 && v[1].abs() < 60.0 {
                under = under.max(held[i][2]);
            }
            if (v[0] - 75.0).abs() < 6.0 && v[1].abs() < 20.0 {
                away = away.max(held[i][2]);
            }
        }
        eprintln!("bar at {z}: steel under it {under:.1}, beside it {away:.1}");
        assert!(under < z, "through the bar: {under}");
        assert!(away > under + 1.5, "beside the bar it should rise higher: {away} v {under}");
    }

    #[test]
    #[ignore = "slow: Static"]
    fn clamp_plate_static() {
        let z = 205.0;
        let plate = [[[-400.0, -400.0, z], [400.0, -400.0, z], [400.0, 400.0, z]], [[-400.0, -400.0, z], [400.0, 400.0, z], [-400.0, 400.0, z]]];
        let (held, m) = top_with(Some((&plate, &[])), true);
        let top = held.iter().map(|p| p[2]).fold(f64::MIN, f64::max);
        eprintln!("Static with a plate 5 mm above: highest {top:.2}");
        out("clamp_plate_static", &m, &held);
        assert!(top <= z + 0.01, "through the plate: {top}");
    }

    #[test]
    #[ignore = "slow: Static"]
    fn clamp_bar_static() {
        let z = 205.0;
        let bar = [[[0.0, -150.0, z], [0.0, 150.0, z]]];
        let t0 = std::time::Instant::now();
        let (held, m) = top_with(Some((&[], &bar)), true);
        let top = held.iter().map(|p| p[2]).fold(f64::MIN, f64::max);
        let mut under: f64 = 0.0;
        for (i, v) in m.verts.iter().enumerate() {
            if (v[2] - 200.0).abs() < 1e-6 && v[0].abs() < 3.0 && v[1].abs() < 60.0 {
                under = under.max(held[i][2]);
            }
        }
        eprintln!("Static, bar at {z}: under it {under:.1}, highest {top:.1}, {:.1} s", t0.elapsed().as_secs_f64());
        out("clamp_bar_static", &m, &held);
        assert!(under < z, "through the bar: {under}");
        assert!(top < 215.0, "blew up: {top}");
    }
}
