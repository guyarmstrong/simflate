//! Before / after pictures for the rigid-panel ripple fix (session 61).
//! One run, finished twice: "before" = edge ripple on every point (old),
//! "after" = no ripple on held points (rigid panels). Shiny steel under strip
//! lights so any waviness bends the reflections.
//!   cargo run --release -p blown-core --example rigid_render -- <out_dir> <case: box|vac|pyr>
use blown_core::finish::{FinishParams, RenderMesh};
use blown_core::solid::{SolidDef, SolidSpec};
use blown_core::{MeshQuality, SimSettings, Status};
use std::io::Write;

type V = [f64; 3];
fn sub(a: V, b: V) -> V { [a[0] - b[0], a[1] - b[1], a[2] - b[2]] }
fn add(a: V, b: V) -> V { [a[0] + b[0], a[1] + b[1], a[2] + b[2]] }
fn mul(a: V, s: f64) -> V { [a[0] * s, a[1] * s, a[2] * s] }
fn dot(a: V, b: V) -> f64 { a[0] * b[0] + a[1] * b[1] + a[2] * b[2] }
fn cross(a: V, b: V) -> V { [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]] }
fn unit(a: V) -> V { let l = dot(a, a).sqrt().max(1e-30); mul(a, 1.0 / l) }

/// Studio: dark floor, soft grey sky, bright strip lights (horizontal and
/// vertical) so flat panels show straight reflections.
fn env(r: V) -> f64 {
    let el = r[2].clamp(-1.0, 1.0).asin();
    let az = r[1].atan2(r[0]);
    let mut c = if r[2] < 0.0 { 0.06 + 0.04 * (1.0 + r[2]) } else { 0.18 + 0.12 * r[2] };
    let soft = |x: f64, w: f64| { let t = (1.0 - x.abs() / w).clamp(0.0, 1.0); t * t * (3.0 - 2.0 * t) };
    // horizontal strips at several heights, all round
    for k in 0..24 { let e0 = -0.6 + 0.06 * k as f64; c += 0.9 * soft(el - e0, 0.012); }
    // vertical strips round the horizon
    for k in 0..36 { let a0 = -std::f64::consts::PI + k as f64 * std::f64::consts::PI / 18.0; let d = ((az - a0 + 3.0 * std::f64::consts::PI) % (2.0 * std::f64::consts::PI)) - std::f64::consts::PI; c += 0.6 * soft(d, 0.012) * soft(el, 0.9); }
    c.min(1.2)
}

fn corner_normals(pos: &[V], tris: &[[u32; 3]]) -> Vec<[V; 3]> {
    let fnorm: Vec<V> = tris.iter().map(|t| unit(cross(sub(pos[t[1] as usize], pos[t[0] as usize]), sub(pos[t[2] as usize], pos[t[0] as usize])))).collect();
    let farea: Vec<V> = tris.iter().map(|t| cross(sub(pos[t[1] as usize], pos[t[0] as usize]), sub(pos[t[2] as usize], pos[t[0] as usize]))).collect();
    let mut vt: Vec<Vec<usize>> = vec![Vec::new(); pos.len()];
    for (i, t) in tris.iter().enumerate() { for &v in t { vt[v as usize].push(i); } }
    tris.iter().enumerate().map(|(i, t)| t.map(|v| {
        let mut n = [0.0; 3];
        for &j in &vt[v as usize] { if dot(fnorm[i], fnorm[j]) > 0.7 { n = add(n, farea[j]); } }
        unit(n)
    })).collect()
}

fn render(path: &str, pos: &[V], tris: &[[u32; 3]], eye: V, at: V, fov_deg: f64, w: usize, h: usize) {
    let fwd = unit(sub(at, eye));
    let right = unit(cross(fwd, [0.0, 0.0, 1.0]));
    let up = cross(right, fwd);
    let f = 0.5 * h as f64 / (0.5 * fov_deg.to_radians()).tan();
    let ss = 2usize; let (sw, sh) = (w * ss, h * ss); let fs = f * ss as f64;
    let proj = |p: V| { let d = sub(p, eye); let z = dot(d, fwd); [0.5 * sw as f64 + fs * dot(d, right) / z, 0.5 * sh as f64 - fs * dot(d, up) / z, z] };
    let cn = corner_normals(pos, tris);
    let mut zb = vec![f64::INFINITY; sw * sh];
    let mut col = vec![0.0f64; sw * sh];
    for (ti, t) in tris.iter().enumerate() {
        let p = t.map(|v| proj(pos[v as usize]));
        if p.iter().any(|q| q[2] <= 1.0) { continue; }
        let (x0, x1) = (p.iter().map(|q| q[0]).fold(f64::MAX, f64::min).floor().max(0.0) as i64, p.iter().map(|q| q[0]).fold(f64::MIN, f64::max).ceil().min(sw as f64 - 1.0) as i64);
        let (y0, y1) = (p.iter().map(|q| q[1]).fold(f64::MAX, f64::min).floor().max(0.0) as i64, p.iter().map(|q| q[1]).fold(f64::MIN, f64::max).ceil().min(sh as f64 - 1.0) as i64);
        let area = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[1][1] - p[0][1]) * (p[2][0] - p[0][0]);
        if area.abs() < 1e-12 { continue; }
        for y in y0..=y1 { for x in x0..=x1 {
            let (px, py) = (x as f64 + 0.5, y as f64 + 0.5);
            let w0 = ((p[1][0] - px) * (p[2][1] - py) - (p[1][1] - py) * (p[2][0] - px)) / area;
            let w1 = ((p[2][0] - px) * (p[0][1] - py) - (p[2][1] - py) * (p[0][0] - px)) / area;
            let w2 = 1.0 - w0 - w1;
            if w0 < 0.0 || w1 < 0.0 || w2 < 0.0 { continue; }
            // perspective-correct depth
            let iz = w0 / p[0][2] + w1 / p[1][2] + w2 / p[2][2];
            let z = 1.0 / iz;
            let i = y as usize * sw + x as usize;
            if z >= zb[i] { continue; }
            zb[i] = z;
            let (a, b, c) = (w0 / p[0][2] * z, w1 / p[1][2] * z, w2 / p[2][2] * z);
            let wp = add(add(mul(pos[t[0] as usize], a), mul(pos[t[1] as usize], b)), mul(pos[t[2] as usize], c));
            let mut n = unit(add(add(mul(cn[ti][0], a), mul(cn[ti][1], b)), mul(cn[ti][2], c)));
            let v = unit(sub(wp, eye));
            if dot(n, v) > 0.0 { n = mul(n, -1.0); }
            let r = sub(v, mul(n, 2.0 * dot(v, n)));
            let diffuse = 0.5 + 0.5 * dot(n, unit([0.3, -0.5, 0.8]));
            col[i] = 0.12 * diffuse + 0.88 * env(r);
        }}
    }
    // downsample, write BMP (24-bit)
    let mut f = std::fs::File::create(path).unwrap();
    let row = (w * 3 + 3) & !3;
    let size = 54 + row * h;
    let mut hdr = vec![b'B', b'M'];
    for v in [size as u32, 0, 54, 40] { hdr.extend_from_slice(&v.to_le_bytes()); }
    hdr.extend_from_slice(&(w as i32).to_le_bytes()); hdr.extend_from_slice(&(h as i32).to_le_bytes());
    hdr.extend_from_slice(&1u16.to_le_bytes()); hdr.extend_from_slice(&24u16.to_le_bytes());
    for v in [0u32, (row * h) as u32, 2835, 2835, 0, 0] { hdr.extend_from_slice(&v.to_le_bytes()); }
    f.write_all(&hdr).unwrap();
    for y in (0..h).rev() {
        let mut line = Vec::with_capacity(row);
        for x in 0..w {
            let (mut s, mut bg) = (0.0, 0usize);
            for dy in 0..ss { for dx in 0..ss { let i = (y * ss + dy) * sw + x * ss + dx; if zb[i].is_finite() { s += col[i]; } else { bg += 1; s += 0.93; } } }
            let _ = bg;
            let g = (s / (ss * ss) as f64).clamp(0.0, 1.0).powf(1.0 / 2.2);
            let b = (g * 255.0).round() as u8;
            line.extend_from_slice(&[b, b, b]);
        }
        line.resize(row, 0);
        f.write_all(&line).unwrap();
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let out = args.get(1).cloned().unwrap_or(".".into());
    let case = args.get(2).cloned().unwrap_or("box".into());
    let s = 400.0; let hf = 0.5 * s;
    let (verts, faces, rigid, vacuum, h): (Vec<V>, Vec<Vec<u32>>, Vec<bool>, bool, f64) = match case.as_str() {
        "pyr" => (vec![[-hf, -hf, 0.0], [hf, -hf, 0.0], [hf, hf, 0.0], [-hf, hf, 0.0], [0.0, 0.0, 300.0]],
                  vec![vec![0, 3, 2, 1], vec![0, 1, 4], vec![1, 2, 4], vec![2, 3, 4], vec![3, 0, 4]],
                  vec![true, false, true, true, true], false, 300.0),
        "vac" => { let hh = 150.0; (vec![[-hf, -hf, 0.0], [hf, -hf, 0.0], [hf, hf, 0.0], [-hf, hf, 0.0], [-hf, -hf, hh], [hf, -hf, hh], [hf, hf, hh], [-hf, hf, hh]],
                  vec![vec![4, 5, 6, 7], vec![0, 3, 2, 1], vec![0, 1, 5, 4], vec![2, 3, 7, 6], vec![3, 0, 4, 7], vec![1, 2, 6, 5]],
                  vec![false, true, true, true, true, true], true, hh) }
        "box2" => (vec![[-hf, -hf, 0.0], [hf, -hf, 0.0], [hf, hf, 0.0], [-hf, hf, 0.0], [-hf, -hf, s], [hf, -hf, s], [hf, hf, s], [-hf, hf, s]],
              vec![vec![4, 5, 6, 7], vec![0, 3, 2, 1], vec![0, 1, 5, 4], vec![2, 3, 7, 6], vec![3, 0, 4, 7], vec![1, 2, 6, 5]],
              vec![false, true, false, true, true, true], false, s),
        _ => (vec![[-hf, -hf, 0.0], [hf, -hf, 0.0], [hf, hf, 0.0], [-hf, hf, 0.0], [-hf, -hf, s], [hf, -hf, s], [hf, hf, s], [-hf, hf, s]],
              vec![vec![4, 5, 6, 7], vec![0, 3, 2, 1], vec![0, 1, 5, 4], vec![2, 3, 7, 6], vec![3, 0, 4, 7], vec![1, 2, 6, 5]],
              vec![false, true, true, true, true, true], false, s),
    };
    let spec = SolidSpec { solids: vec![SolidDef { verts, faces, rigid, ..Default::default() }], vacuum, stops: None };
    let settings = SimSettings { quality: MeshQuality::Draft, thickness_mm: 1.0, ..SimSettings::default() };
    let tuning = blown_core::Tuning::default();
    let sp = (2.0 * spec.area() / (tuning.draft_vertices * 2.0) / 3f64.sqrt()).sqrt().max(0.5);
    let m = spec.mesh_rows(sp, blown_core::solid::EDGE_ROWS).expect("mesh");
    let mut sim = blown_core::Sim::from_solid(&m, settings, tuning, false).expect("sim");
    let mut infos = Vec::new();
    loop {
        let info = sim.step_frame(); infos.push(info.clone()); let n = infos.len();
        let mut done = info.status != Status::Running || !info.stable || n >= 600;
        if n > 31 && info.pressure.abs() > 0.0 { let (a, b) = (&infos[n - 31], &infos[n - 1]); let ch = |x: f64, y: f64| (y - x).abs() / y.abs().max(1e-9) * 100.0;
            if (infos[n - 2].pressure - b.pressure).abs() < 1e-9 && ch(a.height_mm, b.height_mm) < 0.1 && ch(a.volume_ml, b.volume_ml) < 0.1 { done = true; } }
        if done { eprintln!("{case}: frame {} height {:.1} mm", info.frame, info.height_mm); break; }
    }
    let pos = sim.positions_f64_mm();
    let after = RenderMesh::from_sim(&sim.mesh, &pos);
    let mut before = after.clone();
    if std::env::var("RIPPLE").is_ok() { before.rest.clear(); } else { before.fixed.clear(); }
    let mut params = sim.finish_params(FinishParams { levels: 1, smooth_iterations: 4, crease_angle_deg: 50.0, ..FinishParams::default() });
    params.thickness_mm = 0.0;
    eprintln!("ripple wavelength {:.1} mm strength {}", params.ripple_wavelength_mm, params.ripple_strength);
    let c = [0.0, 0.0, 0.45 * h];
    let views: [(&str, V, V, f64); 2] = [
        ("whole", [-2.2 * s, -1.6 * s, 1.3 * h + 0.6 * s], c, 28.0),
        ("close", [-0.95 * s, -hf - 0.3 * s, 0.82 * h], [0.05 * s, -hf, 0.8 * h], 32.0),
    ];
    for (name, m) in [("before", &before), ("after", &after)] {
        let f = m.finish(&params);
        for (vn, eye, at, fov) in views { render(&format!("{out}/{case}_{vn}_{name}.bmp"), &f.pos, &f.tris, eye, at, fov, 1000, 750); }
    }
}
