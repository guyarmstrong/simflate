//! Rigid panel flatness (session 61): box, top inflating, five sides rigid,
//! Draft Fast, stopped once steady. For each rigid side, how far points of
//! the raw solve mesh and of the finished mesh sit off the side's plane
//! (points within EDGE mm of the top seam are left out: that band belongs to
//! the seam rounding). Prints max and RMS in mm per finisher stage.
//!   cargo run --release -p blown-core --example rigid_flat -- [size] [edge_mm]
use blown_core::finish::{FinishParams, RenderMesh};
use blown_core::solid::{SolidDef, SolidSpec};
use blown_core::{MeshQuality, SimSettings, Status};

fn report(name: &str, pos: &[[f64; 3]], hf: f64, h: f64, edge: f64, t: f64) {
    // planes: (axis, value, which side is "in")
    let planes = [(0usize, -hf), (0, hf), (1, -hf), (1, hf), (2, 0.0)];
    let mut line = format!("{name:>12}:");
    let mut worst: f64 = 0.0;
    for (ax, val) in planes {
        let (mut mx, mut ss, mut n) = (0f64, 0f64, 0usize);
        for p in pos {
            let d = p[ax] - val;
            if d.abs() > 4.0 + t { continue; }
            if p[2] > h - edge { continue; }
            // other coords inside the face, away from the side seams too
            let inside = (0..3).filter(|&k| k != ax && k != 2).all(|k| p[k].abs() < hf - edge) && (ax == 2 || p[2] > edge);
            let inside = if ax == 2 { p[0].abs() < hf - edge && p[1].abs() < hf - edge } else { inside };
            if !inside { continue; }
            let off = [0.0, 0.5 * t, -0.5 * t].iter().map(|o| (d - o).abs()).fold(f64::MAX, f64::min);
            mx = mx.max(off); ss += off * off; n += 1;
        }
        worst = worst.max(mx);
        line += &format!("  {}{}{:.0}: max {:.3} rms {:.3} (n {})", ["x", "y", "z"][ax], if val < 0.0 { "-" } else { "+" }, val.abs(), mx, (ss / n.max(1) as f64).sqrt(), n);
    }
    println!("{line}   WORST {worst:.3} mm");
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let size: f64 = args.get(1).map(|s| s.parse().unwrap()).unwrap_or(400.0);
    let edge: f64 = args.get(2).map(|s| s.parse().unwrap()).unwrap_or(15.0);
    let (hf, h) = (0.5 * size, size);
    let verts = vec![[-hf, -hf, 0.0], [hf, -hf, 0.0], [hf, hf, 0.0], [-hf, hf, 0.0], [-hf, -hf, h], [hf, -hf, h], [hf, hf, h], [-hf, hf, h]];
    let faces = vec![vec![4, 5, 6, 7], vec![0, 3, 2, 1], vec![0, 1, 5, 4], vec![2, 3, 7, 6], vec![3, 0, 4, 7], vec![1, 2, 6, 5]];
    let spec = SolidSpec { solids: vec![SolidDef { verts, faces, rigid: vec![false, true, true, true, true, true], ..Default::default() }], vacuum: false, stops: None };
    let quality = match std::env::var("Q").as_deref() { Ok("medium") => MeshQuality::Medium, Ok("final") => MeshQuality::Final, _ => MeshQuality::Draft };
    let settings = SimSettings { quality, thickness_mm: 1.0, ..SimSettings::default() };
    let tuning = blown_core::Tuning::default();
    let target = match quality { MeshQuality::Medium => tuning.medium_vertices, MeshQuality::Final => tuning.final_vertices, _ => tuning.draft_vertices } * 2.0;
    let sp = (2.0 * spec.area() / target / 3f64.sqrt()).sqrt().max(0.5);
    let m = spec.mesh_rows(sp, blown_core::solid::EDGE_ROWS).expect("mesh");
    let mut sim = blown_core::Sim::from_solid(&m, settings, tuning, false).expect("sim");
    let mut infos = Vec::new();
    loop {
        let info = sim.step_frame();
        infos.push(info.clone());
        let n = infos.len();
        let mut done = info.status != Status::Running || !info.stable || n >= 600;
        if n > 31 && info.pressure > 0.0 {
            let (a, b) = (&infos[n - 31], &infos[n - 1]);
            let ch = |x: f64, y: f64| (y - x).abs() / y.abs().max(1e-9) * 100.0;
            if (infos[n - 2].pressure - b.pressure).abs() < 1e-9 && ch(a.height_mm, b.height_mm) < 0.1 && ch(a.volume_ml, b.volume_ml) < 0.1 { done = true; }
        }
        if done { eprintln!("frame {} height {:.1} mm", info.frame, info.height_mm); break; }
    }
    let pos = sim.positions_f64_mm();
    let raw = RenderMesh::from_sim(&sim.mesh, &pos);
    report("raw", &raw.pos, hf, h, edge, 0.0);
    let levels = if quality == MeshQuality::Final { 2 } else { 1 };
    let params = sim.finish_params(FinishParams { levels, smooth_iterations: 4, crease_angle_deg: 50.0, ..FinishParams::default() });
    eprintln!("finish params: thickness {} corner {:?} ripple {} fillet {} ridge {}", params.thickness_mm, params.corner_radius_mm, params.ripple_strength, params.fillet_radius_mm, params.ridge_sharpness);
    let mut thin = params.clone(); thin.thickness_mm = 0.0;
    report("finished", &raw.finish(&thin).pos, hf, h, edge, 0.0);
    report("fin+thick", &raw.finish(&params).pos, hf, h, edge, params.thickness_mm);
    let mut nr = thin.clone(); nr.ripple_strength = 0.0;
    report("no ripple", &raw.finish(&nr).pos, hf, h, edge, 0.0);
    let mut nf = nr.clone(); nf.fillet_radius_mm = 0.0;
    report("no rip/fil", &raw.finish(&nf).pos, hf, h, edge, 0.0);
    let mut only = thin.clone(); only.levels = 0; only.pre_smooth_iterations = 0; only.smooth_iterations = 0; only.fillet_radius_mm = 0.0;
    report("ripple only", &raw.finish(&only).pos, hf, h, edge, 0.0);
    for (name, l, pre, sm) in [("pre only", 0, 8, 0), ("subd only", 1, 0, 0), ("smth only", 0, 0, 4)] {
        let mut q = nf.clone(); q.levels = l; q.pre_smooth_iterations = pre; q.smooth_iterations = sm;
        report(name, &raw.finish(&q).pos, hf, h, edge, 0.0);
    }
}
