//! The stainless ball (Guy, s65): a cylinder with steep chamfers top and
//! bottom inflates toward a ball. Faceted (every edge a weld seam, as before)
//! v smooth (the facets of each ring joined by smooth edges, s65). Writes one
//! SVG: the middle slice (top view) and the side profile of each.
//!   cargo run --release -p blown-core --example ball_pics -- <out.svg> [sides]
use blown_core::solid::{SolidDef, SolidSpec};
use blown_core::{MeshQuality, SimSettings, Status};

type V = [f64; 3];

fn ball(n: usize, smooth: bool) -> SolidDef {
    let (r0, r, h1, h) = (60.0, 200.0, 120.0, 240.0);
    let rings = [(r0, 0.0), (r, h1), (r, h1 + h), (r0, 2.0 * h1 + h)];
    let mut verts: Vec<V> = Vec::new();
    for (rr, z) in rings {
        for k in 0..n {
            let a = std::f64::consts::TAU * k as f64 / n as f64;
            verts.push([rr * a.cos(), rr * a.sin(), z]);
        }
    }
    let at = |ring: usize, k: usize| (ring * n + k % n) as u32;
    let mut faces: Vec<Vec<u32>> = Vec::new();
    // Bottom cap faces down (outward): corners clockwise seen from above.
    faces.push((0..n).rev().map(|k| at(0, k)).collect());
    for ring in 0..3 {
        for k in 0..n {
            faces.push(vec![at(ring, k), at(ring, k + 1), at(ring + 1, k + 1), at(ring + 1, k)]);
        }
    }
    faces.push((0..n).map(|k| at(3, k)).collect());
    // Smooth: the edges running up each ring (not the ring seams, not the caps).
    let soft = if smooth { (0..3).flat_map(|ring| (0..n).map(move |k| [at(ring, k), at(ring + 1, k)])).collect() } else { vec![] };
    SolidDef { verts, faces, soft, ..Default::default() }
}

fn run(n: usize, smooth: bool) -> Vec<V> {
    let spec = SolidSpec { solids: vec![ball(n, smooth)], vacuum: false, stops: None };
    let settings = SimSettings { quality: MeshQuality::Medium, pressure: 100.0, thickness_mm: 1.0, rev: 1, ..SimSettings::default() };
    let mut sim = blown_core::solid::sim_for(&spec, settings).expect("sim");
    let mut last = f64::MAX;
    let t0 = std::time::Instant::now();
    for _ in 0..800 {
        let info = sim.step_frame();
        if info.status != Status::Running || (info.frame > 40 && (info.volume_ml - last).abs() < 0.005 * last.max(1.0) / 1000.0) {
            eprintln!("{}: frame {} volume {:.0} ml, {:.0} s", if smooth { "smooth" } else { "faceted" }, info.frame, info.volume_ml, t0.elapsed().as_secs_f64());
            break;
        }
        last = info.volume_ml;
    }
    sim.positions_f64_mm()
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let out = args.get(1).cloned().unwrap_or("ball.svg".into());
    let n: usize = args.get(2).and_then(|s| s.parse().ok()).unwrap_or(16);
    let zmid = 240.0;
    let mut svg = String::from("<svg xmlns='http://www.w3.org/2000/svg' width='1000' height='560' style='background:#08090b;font:14px sans-serif'>\n");
    svg += &format!("<text x='20' y='26' fill='#e6e8eb'>Cylinder with chamfered ends, {n} sides, inflated (Fast). Left: middle slice from above. Right: side profile.</text>\n");
    for (k, (smooth, n, col)) in [(false, 7, "#9aa3ad"), (true, 7, "#ff9d3c"), (true, n, "#7cc4ff")].into_iter().enumerate() {
        let pos = run(n, smooth);
        // Middle slice: points within 6 mm of mid height, by angle.
        let mut ring: Vec<(f64, f64, f64)> = pos.iter().filter(|p| (p[2] - zmid).abs() < 6.0).map(|p| (p[1].atan2(p[0]), p[0], p[1])).collect();
        ring.sort_by(|a, b| a.0.total_cmp(&b.0));
        let rs: Vec<f64> = ring.iter().map(|(_, x, y)| x.hypot(*y)).collect();
        let (rmin, rmax) = (rs.iter().cloned().fold(f64::MAX, f64::min), rs.iter().cloned().fold(0.0, f64::max));
        let pts: Vec<String> = ring.iter().map(|(_, x, y)| format!("{:.1},{:.1}", 250.0 + x * 0.9, 300.0 - y * 0.9)).collect();
        svg += &format!("<polygon points='{}' fill='none' stroke='{col}' stroke-width='2'/>\n", pts.join(" "));
        // Side profile: points near the y = 0 plane, x > 0, by height.
        let mut prof: Vec<(f64, f64)> = pos.iter().filter(|p| p[1].abs() < 6.0 && p[0] > 0.0).map(|p| (p[2], p[0])).collect();
        prof.sort_by(|a, b| a.0.total_cmp(&b.0));
        let pp: Vec<String> = prof.iter().map(|(z, x)| format!("{:.1},{:.1}", 600.0 + x * 0.9, 520.0 - z * 0.9)).collect();
        svg += &format!("<polyline points='{}' fill='none' stroke='{col}' stroke-width='2'/>\n", pp.join(" "));
        let label = if smooth { format!("{n} sides, smooth (new)") } else { format!("{n} sides, every edge a seam (before; 8 or more sides can't run)") };
        svg += &format!("<text x='20' y='{}' fill='{col}'>{label}: middle radius {rmin:.0} to {rmax:.0} mm (out of round {:.1} mm)</text>\n", 50 + 20 * k, rmax - rmin);
        eprintln!("{label}: radius {rmin:.1} to {rmax:.1}");
    }
    svg += "</svg>\n";
    std::fs::write(&out, svg).unwrap();
}
