//! Clamp pictures (s65): a 400 mm box, top inflating, every other side rigid.
//! Side profiles (a slice through the middle, along X) with no clamp, a plate
//! 8 mm above the top, and a bar across it 8 mm above. One SVG.
//!   cargo run --release -p blown-core --example clamp_pics -- <out.svg> [static]
use blown_core::solid::{SolidDef, SolidSpec, Stops};
use blown_core::{MeshQuality, SimSettings, Status};

type V = [f64; 3];

fn run(stops: Option<Stops>, steel: bool) -> (Vec<V>, Vec<V>) {
    let (s, h) = (400.0, 400.0);
    let hf = 0.5 * s;
    let verts = vec![[-hf, -hf, 0.0], [hf, -hf, 0.0], [hf, hf, 0.0], [-hf, hf, 0.0], [-hf, -hf, h], [hf, -hf, h], [hf, hf, h], [-hf, hf, h]];
    let faces = vec![vec![4, 5, 6, 7], vec![0, 3, 2, 1], vec![0, 1, 5, 4], vec![2, 3, 7, 6], vec![3, 0, 4, 7], vec![1, 2, 6, 5]];
    let spec = SolidSpec { solids: vec![SolidDef { verts, faces, rigid: vec![false, true, true, true, true, true], ..Default::default() }], vacuum: false, stops };
    let settings = SimSettings { quality: if steel { MeshQuality::Draft } else { MeshQuality::Medium }, pressure: 80.0, thickness_mm: 1.0, rev: 1, steel_solver: steel, ..SimSettings::default() };
    let mut sim = blown_core::solid::sim_for(&spec, settings).expect("sim");
    let mut last = f64::MAX;
    for _ in 0..600 {
        let info = sim.step_frame();
        if info.status != Status::Running || (info.frame > 40 && (info.height_mm - last).abs() < 0.002) {
            break;
        }
        last = info.height_mm;
    }
    let pos = sim.positions_f64_mm();
    let rest = sim.mesh.rest3.clone();
    (pos, rest)
}

/// The top's points near y = 0, as (x, z), left to right.
fn profile(pos: &[V], rest: &[V]) -> Vec<(f64, f64)> {
    let mut pts: Vec<(f64, f64)> = rest.iter().zip(pos).filter(|(r, _)| (r[2] - 400.0).abs() < 1e-6 && r[1].abs() < 6.0).map(|(_, p)| (p[0], p[2])).collect();
    pts.sort_by(|a, b| a.0.total_cmp(&b.0));
    pts
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let out = args.get(1).cloned().unwrap_or("clamp_pics.svg".into());
    let steel = args.get(2).is_some_and(|a| a == "static");
    let z = 408.0;
    let plate = Stops { tris: vec![[[-300.0, -300.0, z], [300.0, -300.0, z], [300.0, 300.0, z]], [[-300.0, -300.0, z], [300.0, 300.0, z], [-300.0, 300.0, z]]], segs: vec![] };
    let bar = Stops { tris: vec![], segs: vec![[[60.0, -250.0, z], [60.0, 250.0, z]]] };
    let cases = [("No clamp", None, "#9aa3ad"), ("Plate 8 mm above", Some(plate), "#7cc4ff"), ("Bar 8 mm above, at x = 60", Some(bar), "#ff9d3c")];
    // x from -220 to 220 mm, z from 396 to 424 mm (the rise magnified 12x).
    let (w, hgt) = (1100.0, 560.0);
    let sx = |x: f64| 50.0 + (x + 220.0) / 440.0 * (w - 100.0);
    let sz = |zz: f64| hgt - 90.0 - (zz - 396.0) / 28.0 * (hgt - 140.0);
    let mut svg = format!("<svg xmlns='http://www.w3.org/2000/svg' width='{w}' height='{hgt}' style='background:#08090b;font:14px sans-serif'>\n");
    svg += &format!("<text x='50' y='30' fill='#e6e8eb'>Box top inflating into a clamp ({}), side profile through the middle. Heights magnified.</text>\n", if steel { "Static" } else { "Fast" });
    for zz in [400.0, 408.0, 416.0] {
        svg += &format!("<line x1='50' x2='{}' y1='{2}' y2='{2}' stroke='#2a2f36'/><text x='8' y='{}' fill='#8a929c'>{zz:.0}</text>\n", w - 50.0, sz(zz), sz(zz) + 4.0);
    }
    svg += &format!("<line x1='{}' x2='{}' y1='{2}' y2='{2}' stroke='#f2d43f' stroke-width='3' stroke-dasharray='2 0'/>\n", sx(-220.0), sx(220.0), sz(z));
    svg += &format!("<circle cx='{}' cy='{}' r='6' fill='none' stroke='#f2d43f' stroke-width='3'/>\n", sx(60.0), sz(z));
    for (k, (name, stops, col)) in cases.into_iter().enumerate() {
        let (pos, rest) = run(stops, steel);
        let pr = profile(&pos, &rest);
        let top = pos.iter().map(|p| p[2]).fold(f64::MIN, f64::max);
        let d: Vec<String> = pr.iter().map(|(x, zz)| format!("{:.1},{:.1}", sx(*x), sz(*zz))).collect();
        svg += &format!("<polyline points='{}' fill='none' stroke='{col}' stroke-width='2.5'/>\n", d.join(" "));
        svg += &format!("<text x='50' y='{}' fill='{col}'>{name}: highest {top:.1} mm</text>\n", hgt - 50.0 + 18.0 * k as f64);
        eprintln!("{name}: highest {top:.2} mm");
    }
    svg += "<text x='700' y='60' fill='#f2d43f'>yellow: the clamp (plate line, bar circle)</text>\n</svg>\n";
    std::fs::write(&out, svg).unwrap();
}
