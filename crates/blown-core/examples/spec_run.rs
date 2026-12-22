//! Inflate a solid spec (JSON, as the app sends it) with Fast and report how
//! it went: frames, seconds, volume, and how round it came out (s66 balls).
//!   cargo run --release -p blown-core --example spec_run -- <spec.json> [quality: draft|medium|final]
use blown_core::solid::SolidSpec;
use blown_core::{MeshQuality, SimSettings, Status};

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let spec: SolidSpec = serde_json::from_str(&std::fs::read_to_string(&args[1]).expect("read spec")).expect("parse spec");
    let quality = match args.get(2).map(|s| s.as_str()) {
        Some("draft") => MeshQuality::Draft,
        Some("final") => MeshQuality::Final,
        _ => MeshQuality::Medium,
    };
    let settings = SimSettings { quality, pressure: 100.0, thickness_mm: 1.0, rev: 1, ..SimSettings::default() };
    let t0 = std::time::Instant::now();
    let mut sim = match blown_core::solid::sim_for(&spec, settings) {
        Ok(s) => s,
        Err(e) => {
            println!("REFUSED: {e}");
            return;
        }
    };
    let setup = t0.elapsed().as_secs_f64();
    let mut last = f64::MAX;
    let mut frames = 0;
    let mut vol = 0.0;
    let mut status = String::new();
    for _ in 0..1500 {
        let info = sim.step_frame();
        frames = info.frame;
        vol = info.volume_ml;
        if info.status != Status::Running {
            status = format!("{:?}", info.status);
            break;
        }
        if info.frame > 40 && (info.volume_ml - last).abs() < 0.005 * last.max(1.0) / 1000.0 {
            status = "steady".into();
            break;
        }
        last = info.volume_ml;
    }
    let pos = sim.positions_f64_mm();
    let n = pos.len() as f64;
    let c = pos.iter().fold([0.0; 3], |a, p| [a[0] + p[0] / n, a[1] + p[1] / n, a[2] + p[2] / n]);
    let rs: Vec<f64> = pos.iter().map(|p| ((p[0] - c[0]).powi(2) + (p[1] - c[1]).powi(2) + (p[2] - c[2]).powi(2)).sqrt()).collect();
    let mean = rs.iter().sum::<f64>() / n;
    let (lo, hi) = (rs.iter().cloned().fold(f64::MAX, f64::min), rs.iter().cloned().fold(0.0, f64::max));
    let finite = pos.iter().all(|p| p.iter().all(|x| x.is_finite()));
    println!(
        "points {} setup {:.1}s run {:.1}s frames {} ({status}) volume {:.1} L radius mean {:.0} min {:.0} max {:.0} (spread {:.1}%) finite {finite}",
        pos.len(),
        setup,
        t0.elapsed().as_secs_f64() - setup,
        frames,
        vol / 1000.0,
        mean,
        lo,
        hi,
        100.0 * (hi - lo) / mean.max(1e-9)
    );
}
