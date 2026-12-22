//! Zebra sawtooth check (session 60): a box, top panel inflating, the other
//! five rigid; Draft, Fast (rev B, no collisions), stopped once steady. Measures
//! how jagged the shading is in the band beside the top panel's edges, where
//! the zebra view showed a sawtooth.
//!
//!   cargo run --release -p blown-core --example zebra_band -- [size_mm] [picture path]
//!
//! For lines parallel to each top edge, d mm in, the shading normal (as the
//! viewer makes it: area-weighted at each point, interpolated across each
//! triangle) is sampled every 0.5 mm along the middle 70 % of the edge. The
//! smooth trend (moving average over 3 mesh spacings) is taken off and the
//! rest, in degrees RMS, is the jaggedness. Printed for the raw solver mesh and
//! the finished (smoothed) mesh, with the viewer's normals ("view") and with
//! the top panel's own triangles only ("own", the shape itself).
//! "pre only" / "subd only" / "smth only" / "no pre": one finisher stage at a time.
//! With a picture path P: P-raw.ppm, P-fin.ppm (zebra of a strip along the left
//! edge, top down, the viewer's 14 stripes), P-wire.ppm, P-fwire.ppm (mesh).
//! Env: ROWS (mesher edge rows, default the app's), Q=medium|final,
//! ANALYTIC=1 (a smooth cosine dome on the same mesh instead of the run),
//! HIST=1 (where the points sit across the left edge), DEG (stripe width).

use blown_core::finish::{FinishParams, RenderMesh};
use blown_core::solid::{SolidDef, SolidSpec};
use blown_core::{MeshQuality, SimSettings, Status};

fn sub(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
fn cross(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
fn unit(a: [f64; 3]) -> [f64; 3] {
    let l = (a[0] * a[0] + a[1] * a[1] + a[2] * a[2]).sqrt().max(1e-30);
    [a[0] / l, a[1] / l, a[2] / l]
}

/// Area-weighted point normals over the given triangles (three.js computeVertexNormals).
fn point_normals(pos: &[[f64; 3]], tris: &[[u32; 3]]) -> Vec<[f64; 3]> {
    let mut n = vec![[0.0; 3]; pos.len()];
    for t in tris {
        let f = cross(sub(pos[t[1] as usize], pos[t[0] as usize]), sub(pos[t[2] as usize], pos[t[0] as usize]));
        for &v in t {
            for k in 0..3 {
                n[v as usize][k] += f[k];
            }
        }
    }
    n.into_iter().map(unit).collect()
}

/// Triangles of the top panel (outside surface): find them in flat (x, y).
struct Top {
    tris: Vec<[u32; 3]>,
    flat: Vec<[f64; 2]>,
    cell: f64,
    grid: std::collections::BTreeMap<(i64, i64), Vec<usize>>,
}

impl Top {
    fn new(pos: &[[f64; 3]], flat: &[[f64; 2]], tris: &[[u32; 3]], h: f64) -> Top {
        let mut top = Vec::new();
        for t in tris {
            let p = t.map(|v| pos[v as usize]);
            let nz = unit(cross(sub(p[1], p[0]), sub(p[2], p[0])))[2];
            let cz = (p[0][2] + p[1][2] + p[2][2]) / 3.0;
            if nz > 0.3 && cz > h - 1e-6 && p.iter().all(|q| q[2] > h - 1.5) {
                top.push(*t);
            }
        }
        let cell = 10.0;
        let mut grid: std::collections::BTreeMap<(i64, i64), Vec<usize>> = Default::default();
        for (i, t) in top.iter().enumerate() {
            let q = t.map(|v| flat[v as usize]);
            let (x0, x1) = (q.iter().map(|p| p[0]).fold(f64::MAX, f64::min), q.iter().map(|p| p[0]).fold(f64::MIN, f64::max));
            let (y0, y1) = (q.iter().map(|p| p[1]).fold(f64::MAX, f64::min), q.iter().map(|p| p[1]).fold(f64::MIN, f64::max));
            for gx in (x0 / cell).floor() as i64..=(x1 / cell).floor() as i64 {
                for gy in (y0 / cell).floor() as i64..=(y1 / cell).floor() as i64 {
                    grid.entry((gx, gy)).or_default().push(i);
                }
            }
        }
        Top { tris: top, flat: flat.to_vec(), cell, grid }
    }

    /// Interpolated normal at flat point q.
    fn normal_at(&self, q: [f64; 2], nrm: &[[f64; 3]]) -> Option<[f64; 3]> {
        let key = ((q[0] / self.cell).floor() as i64, (q[1] / self.cell).floor() as i64);
        for &i in self.grid.get(&key)? {
            let t = self.tris[i];
            let [a, b, c] = t.map(|v| self.flat[v as usize]);
            let det = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
            if det.abs() < 1e-12 {
                continue;
            }
            let l1 = ((q[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (q[1] - a[1])) / det;
            let l2 = ((b[0] - a[0]) * (q[1] - a[1]) - (q[0] - a[0]) * (b[1] - a[1])) / det;
            let l0 = 1.0 - l1 - l2;
            if l0 >= -1e-9 && l1 >= -1e-9 && l2 >= -1e-9 {
                let [na, nb, nc] = t.map(|v| nrm[v as usize]);
                return Some(unit([0, 1, 2].map(|k| na[k] * l0 + nb[k] * l1 + nc[k] * l2)));
            }
        }
        None
    }
}

/// RMS (degrees) of the normal's wiggle about its own trend along lines d mm in from each edge.
fn roughness(top: &Top, nrm: &[[f64; 3]], half: f64, d: f64, window: f64) -> f64 {
    let step = 0.5;
    let w = (window / step / 2.0).round() as usize;
    let (mut sum, mut cnt) = (0.0, 0usize);
    for side in 0..4 {
        let mut line = Vec::new();
        let mut s = -0.7 * half;
        while s <= 0.7 * half {
            let q = match side {
                0 => [s, -half + d],
                1 => [s, half - d],
                2 => [-half + d, s],
                _ => [half - d, s],
            };
            if let Some(n) = top.normal_at(q, nrm) {
                line.push(n);
            }
            s += step;
        }
        for i in w..line.len().saturating_sub(w) {
            let mut m = [0.0; 3];
            for n in &line[i - w..=i + w] {
                for k in 0..3 {
                    m[k] += n[k];
                }
            }
            let m = unit(m);
            let c = (line[i][0] * m[0] + line[i][1] * m[1] + line[i][2] * m[2]).clamp(-1.0, 1.0);
            sum += c.acos().to_degrees().powi(2);
            cnt += 1;
        }
    }
    (sum / cnt.max(1) as f64).sqrt()
}

fn report(label: &str, pos: &[[f64; 3]], flat: &[[f64; 2]], tris: &[[u32; 3]], h: f64, half: f64, spacing: f64) -> (f64, f64) {
    let xy: Vec<[f64; 2]> = pos.iter().map(|p| [p[0], p[1]]).collect();
    let top = Top::new(pos, &xy, tris, h);
    let view = point_normals(pos, tris);
    let own = point_normals(pos, &top.tris);
    let ds = [2.0, 5.0, 10.0, 15.0, 20.0, 30.0, 45.0, 60.0, 100.0, 150.0];
    let _ = flat;
    let mut line_v = String::new();
    let mut line_o = String::new();
    let (mut band_v, mut band_o) = (0.0f64, 0.0f64);
    for &d in &ds {
        let rv = roughness(&top, &view, half, d, 3.0 * spacing);
        let ro = roughness(&top, &own, half, d, 3.0 * spacing);
        if d <= 2.0 * spacing {
            band_v = band_v.max(rv);
            band_o = band_o.max(ro);
        }
        line_v += &format!(" {rv:5.2}");
        line_o += &format!(" {ro:5.2}");
    }
    println!("{label:9} d mm   {}", ds.iter().map(|d| format!("{d:5.0}")).collect::<String>());
    println!("{label:9} view  {line_v}   (deg RMS; band max {band_v:.2})");
    println!("{label:9} own   {line_o}   (band max {band_o:.2})");
    (band_v, band_o)
}

/// Top-down zebra of a strip along the left edge (x from -half, `w` mm wide,
/// y over the middle `h` mm): stripes of the reflected view ray, `deg` each
/// (the viewer's 14 stripes: 6.43).
fn zebra_ppm(path: &str, top: &Top, nrm: &[[f64; 3]], half: f64, w: f64, h: f64, deg: f64) {
    let ppm = 6.0;
    let (pw, ph) = ((w * ppm) as usize, (h * ppm) as usize);
    let mut img = vec![0u8; pw * ph * 3];
    for j in 0..ph {
        for i in 0..pw {
            let q = [-half + (i as f64 + 0.5) / ppm, 0.5 * h - (j as f64 + 0.5) / ppm];
            let c = match top.normal_at(q, nrm) {
                Some(n) => {
                    // As the viewer's zebra: the view ray (here from the front
                    // left, above) reflected, stripes on its height angle.
                    let d = unit([0.35, 0.5, -0.8]);
                    let dn = d[0] * n[0] + d[1] * n[1] + d[2] * n[2];
                    let a = (d[2] - 2.0 * dn * n[2]).clamp(-1.0, 1.0).asin();
                    if (a.to_degrees() / deg).floor().rem_euclid(2.0) == 0.0 { 235 } else { 25 }
                }
                None => 120,
            };
            let o = (j * pw + i) * 3;
            img[o] = c;
            img[o + 1] = c;
            img[o + 2] = c;
        }
    }
    let mut out = format!("P6 {pw} {ph} 255
").into_bytes();
    out.extend_from_slice(&img);
    std::fs::write(path, out).expect("write ppm");
}

/// The mesh's lines in the same strip as `zebra_ppm` (x, y as placed).
fn wire_ppm(path: &str, pos: &[[f64; 3]], tris: &[[u32; 3]], half: f64, w: f64, h: f64) {
    let ppm = 6.0;
    let (pw, ph) = ((w * ppm) as usize, (h * ppm) as usize);
    let mut img = vec![255u8; pw * ph * 3];
    for t in tris.iter().filter(|t| t.iter().all(|&v| pos[v as usize][2] > half * 2.0 - 1.5)) {
        for k in 0..3 {
            let (a, b) = (pos[t[k] as usize], pos[t[(k + 1) % 3] as usize]);
            let n = (((a[0] - b[0]).hypot(a[1] - b[1])) * ppm * 2.0) as usize + 1;
            for i in 0..=n {
                let f = i as f64 / n as f64;
                let (x, y) = (a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f);
                let (px, py) = ((x + half) * ppm, (0.5 * h - y) * ppm);
                if px >= 0.0 && py >= 0.0 && (px as usize) < pw && (py as usize) < ph {
                    let o = (py as usize * pw + px as usize) * 3;
                    img[o] = 0;
                    img[o + 1] = 0;
                    img[o + 2] = 0;
                }
            }
        }
    }
    let mut out = format!("P6 {pw} {ph} 255
").into_bytes();
    out.extend_from_slice(&img);
    std::fs::write(path, out).expect("write ppm");
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let size: f64 = args.get(1).map(|s| s.parse().expect("size")).unwrap_or(400.0);
    let ppm = args.get(2).cloned();
    let (hf, h) = (0.5 * size, size);
    let verts = vec![[-hf, -hf, 0.0], [hf, -hf, 0.0], [hf, hf, 0.0], [-hf, hf, 0.0], [-hf, -hf, h], [hf, -hf, h], [hf, hf, h], [-hf, hf, h]];
    let faces = vec![vec![4, 5, 6, 7], vec![0, 3, 2, 1], vec![0, 1, 5, 4], vec![2, 3, 7, 6], vec![3, 0, 4, 7], vec![1, 2, 6, 5]];
    let spec = SolidSpec { solids: vec![SolidDef { verts, faces, rigid: vec![false, true, true, true, true, true], ..Default::default() }], vacuum: false, stops: None };
    let quality = match std::env::var("Q").as_deref() {
        Ok("medium") => MeshQuality::Medium,
        Ok("final") => MeshQuality::Final,
        _ => MeshQuality::Draft,
    };
    let settings = SimSettings { quality, rev: 1, thickness_mm: 1.0, ..SimSettings::default() };
    let t0 = std::time::Instant::now();
    // As solid::sim_for, with the mesher's edge rows from ROWS (default: the app's).
    let rows: usize = std::env::var("ROWS").ok().and_then(|v| v.parse().ok()).unwrap_or(blown_core::solid::EDGE_ROWS);
    let tuning = blown_core::Tuning::default();
    let target = match quality {
        MeshQuality::Medium => tuning.medium_vertices,
        MeshQuality::Final => tuning.final_vertices,
        _ => tuning.draft_vertices,
    } * 2.0;
    let sp = (2.0 * spec.area() / target / 3f64.sqrt()).sqrt().max(0.5);
    let m = spec.mesh_rows(sp, rows).expect("mesh");
    eprintln!("edge rows {rows}");
    if std::env::var("HIST").is_ok() {
        let mut hist: std::collections::BTreeMap<i64, usize> = Default::default();
        for v in &m.verts {
            if (v[2] - h).abs() < 1e-6 && v[0] < -hf + 60.0 && v[1].abs() < 100.0 {
                *hist.entry(((v[0] + hf) * 2.0).round() as i64).or_default() += 1;
            }
        }
        eprintln!("x from left edge (mm): count {:?}", hist.iter().map(|(k, n)| (*k as f64 / 2.0, *n)).collect::<Vec<_>>());
    }
    let mut sim = blown_core::Sim::from_solid(&m, settings, tuning, false).expect("sim");
    let spacing = sim.mesh.spacing;
    eprintln!("{} points, spacing {:.1} mm", sim.mesh.num_vertices(), spacing);
    let mut infos = Vec::new();
    loop {
        let info = sim.step_frame();
        infos.push(info.clone());
        let n = infos.len();
        let mut done = info.status != Status::Running || !info.stable || n >= 600;
        if n > 31 && info.pressure > 0.0 {
            let (a, b) = (&infos[n - 31], &infos[n - 1]);
            let ch = |x: f64, y: f64| (y - x).abs() / y.abs().max(1e-9) * 100.0;
            if (infos[n - 2].pressure - b.pressure).abs() < 1e-9 && ch(a.height_mm, b.height_mm) < 0.1 && ch(a.volume_ml, b.volume_ml) < 0.1 {
                done = true;
            }
        }
        if done {
            eprintln!("frame {} height {:.1} mm, {:.1} s", info.frame, info.height_mm, t0.elapsed().as_secs_f64());
            break;
        }
    }
    let mut pos = sim.positions_f64_mm();
    // ANALYTIC=1: the top as a smooth cosine dome over the same mesh (what
    // the mesh and finisher do to a perfectly smooth shape).
    if std::env::var("ANALYTIC").is_ok() {
        for (p, v) in pos.iter_mut().zip(&m.verts) {
            if (v[2] - h).abs() < 1e-6 {
                let f = |x: f64| (std::f64::consts::PI * x / size).cos();
                p[0] = v[0];
                p[1] = v[1];
                p[2] = h + 19.0 * f(v[0]) * f(v[1]);
            } else {
                *p = *v;
            }
        }
    }
    let raw = RenderMesh::from_sim(&sim.mesh, &pos);
    report("raw", &raw.pos, &raw.flat, &raw.tris, h, hf, spacing);
    let levels = if quality == MeshQuality::Final { 2 } else { 1 };
    let params = sim.finish_params(FinishParams { levels, smooth_iterations: 4, crease_angle_deg: 50.0, ..FinishParams::default() });
    let fin = raw.finish(&params);
    report("finished", &fin.pos, &fin.flat, &fin.tris, h, hf, spacing);
    for (name, l, pre, sm) in [("pre only", 0, 8, 0), ("subd only", 1, 0, 0), ("smth only", 0, 0, 4), ("no pre", 1, 0, 4)] {
        let mut q = params.clone();
        q.levels = l;
        q.pre_smooth_iterations = pre;
        q.smooth_iterations = sm;
        q.thickness_mm = 0.0;
        let f = raw.finish(&q);
        report(name, &f.pos, &f.flat, &f.tris, h, hf, spacing);
    }
    let mut thin = params.clone();
    thin.thickness_mm = 0.0;
    let fin0 = raw.finish(&thin);
    report("fin thin", &fin0.pos, &fin0.flat, &fin0.tris, h, hf, spacing);
    if let Some(p) = ppm {
        let deg: f64 = std::env::var("DEG").ok().and_then(|v| v.parse().ok()).unwrap_or(6.43);
        let top = Top::new(&fin.pos, &fin.pos.iter().map(|p| [p[0], p[1]]).collect::<Vec<_>>(), &fin.tris, h);
        zebra_ppm(&format!("{p}-fin.ppm"), &top, &point_normals(&fin.pos, &fin.tris), hf, 60.0, 240.0, deg);
        let top = Top::new(&raw.pos, &raw.pos.iter().map(|p| [p[0], p[1]]).collect::<Vec<_>>(), &raw.tris, h);
        zebra_ppm(&format!("{p}-raw.ppm"), &top, &point_normals(&raw.pos, &raw.tris), hf, 60.0, 240.0, deg);
        wire_ppm(&format!("{p}-wire.ppm"), &raw.pos, &raw.tris, hf, 120.0, 240.0);
        wire_ppm(&format!("{p}-fwire.ppm"), &fin.pos, &fin.tris, hf, 120.0, 240.0);
        eprintln!("zebra pictures -> {p}-fin.ppm, {p}-raw.ppm");
    }
}
