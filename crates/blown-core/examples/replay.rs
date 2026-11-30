//! Replay a run from the app's solver input (session 31): the JSON the AI
//! connection's export_run_inputs writes, {pieces, settings} in mm.
//!
//!   cargo run --release -p blown-core --example replay -- inputs.json [ring cx cy r_in r_out]
//!
//! Prints the frame count, height, volume and time; with a ring (mm), the
//! top and bottom sheet heights of points inside it (to check a clamp holds).

use blown_core::{Piece, Sim, SimSettings, Status};

#[derive(serde::Deserialize)]
struct Inputs {
    pieces: Vec<Piece>,
    settings: SimSettings,
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let path = args.get(1).expect("inputs.json");
    let inp: Inputs = serde_json::from_str(&std::fs::read_to_string(path).expect("read")).expect("parse");
    let ring: Option<[f64; 4]> = (args.len() >= 6).then(|| [2, 3, 4, 5].map(|i| args[i].parse().expect("number")));
    let t0 = std::time::Instant::now();
    let mut sim = Sim::new(&inp.pieces, inp.settings).expect("sim");
    let flat = sim.positions_f64_mm();
    let mut info = sim.step_frame();
    while info.status == Status::Running && info.stable {
        info = sim.step_frame();
        if info.frame % 100 == 0 {
            eprintln!("  frame {} height {:.1} mm volume {:.2} L", info.frame, info.height_mm, info.volume_ml / 1000.0);
        }
    }
    println!(
        "frames {}  height {:.1} mm  volume {:.2} L  on plates {:.1}%  stable {}  {:.0} s",
        info.frame,
        info.height_mm,
        info.volume_ml / 1000.0,
        info.contact_fraction * 100.0,
        info.stable,
        t0.elapsed().as_secs_f64()
    );
    // Per sheet: z range and mean (top sheet should sit above the bottom one).
    {
        let now = sim.positions_f64_mm();
        let mut sheet_of = vec![255u8; now.len()];
        for (t, tri) in sim.mesh.tris.iter().enumerate() {
            for &v in tri {
                let s = &mut sheet_of[v as usize];
                *s = if *s == 255 || *s == sim.mesh.tri_sheet[t] { sim.mesh.tri_sheet[t] } else { 9 };
            }
        }
        for (label, want) in [("top sheet", 0u8), ("bottom sheet", 1), ("seam", 9)] {
            let z: Vec<f64> = now.iter().zip(&sheet_of).filter(|(_, s)| **s == want).map(|(p, _)| p[2]).collect();
            if z.is_empty() {
                continue;
            }
            let mean = z.iter().sum::<f64>() / z.len() as f64;
            println!("{label:12} {:6} points  z {:8.2} .. {:8.2}  mean {:7.2}", z.len(), z.iter().cloned().fold(f64::MAX, f64::min), z.iter().cloned().fold(f64::MIN, f64::max), mean);
        }
    }
    if let Some([cx, cy, r_in, r_out]) = ring {
        // Flat positions may be centred: line the flat box up with the pieces'.
        let (mut x0, mut x1, mut y0, mut y1) = (f64::MAX, f64::MIN, f64::MAX, f64::MIN);
        for p in &flat {
            x0 = x0.min(p[0]);
            x1 = x1.max(p[0]);
            y0 = y0.min(p[1]);
            y1 = y1.max(p[1]);
        }
        let outer: Vec<[f64; 2]> = inp.pieces.iter().flat_map(|p| p.outer.clone()).collect();
        let (px0, px1) = outer.iter().fold((f64::MAX, f64::MIN), |a, p| (a.0.min(p[0]), a.1.max(p[0])));
        let (py0, py1) = outer.iter().fold((f64::MAX, f64::MIN), |a, p| (a.0.min(p[1]), a.1.max(p[1])));
        let (dx, dy) = ((px0 + px1) / 2.0 - (x0 + x1) / 2.0, (py0 + py1) / 2.0 - (y0 + y1) / 2.0);
        let now = sim.positions_f64_mm();
        let (mut zmin, mut zmax) = (f64::MAX, f64::MIN);
        let mut n = 0;
        for (f, p) in flat.iter().zip(&now) {
            let r = ((f[0] + dx - cx).powi(2) + (f[1] + dy - cy).powi(2)).sqrt();
            if r > r_in && r < r_out {
                zmin = zmin.min(p[2]);
                zmax = zmax.max(p[2]);
                n += 1;
            }
        }
        println!("ring {r_in}..{r_out} mm: {n} points, z {zmin:.2} .. {zmax:.2} (both sheets)");
    }
}
