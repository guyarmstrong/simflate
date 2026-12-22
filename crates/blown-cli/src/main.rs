//! blown-cli — run BlownSim headless and save every frame for the viewer.
//!
//!   blown-cli run --shape circle --size 300 --pressure 70 --character 0.3 \
//!                 [--plates 40] [--height 80] [--seed 1] [--soap] [--final] [--symmetric] [--mesh-only] [--geometric --waves 1 --wave-depth 0.5] --name my-run
//!   blown-cli run --pieces outline.json --name my-run        (pieces in mm, see Piece)
//!   blown-cli run --solid spec.json --name my-run [--steel] [--rev 3]  (solids, 2.0: SolidSpec JSON,
//!                 as the app's solidSpec; ref-run takes the run on to the Reference solver)
//!   blown-cli suite                                           (the Phase 0 test set)
//!   blown-cli ref-deck <mesh-run> <out-dir> [--t 0.8] [--volume-l 4] [--time 0.05] [--frames 40] [--plan]
//!                                                             (reference model, like reference/kit_deck.py)
//!   blown-cli ref-water <ref-dir>                             (water pressure through a reference run)
//!   blown-cli ref-run <mesh-run> --oc <OpenCourant folder> --name <run> [--root <project>] [--t 0.8] [--pressure 70 | --height 80]
//!                 [--character 0.5] [--waves 3] [--volume-l 4 --time 0.08 --frames 40] [--imperfection 0.5 --seed 1]
//!                 [--prepare]   (only prepare the model, as the app does in the background) [--no-limit] (pump on past the limit)
//!                                                             (the app's Reference solver: ref/<run> -> runs/<run>)
//!
//!   blown-cli check <run-dir> [frame | all] [--every N]      (triangles passing through each other)
//!
//! Output goes to runs/<name>/: mesh.json, frames/NNNNN.bin, manifest.json,
//! and when finished <name>.obj/.mtl/.stl plus a settings sidecar.

use std::fs;
use std::io::BufWriter;
use std::path::{Path, PathBuf};
use std::time::Instant;

use blown_core::export::{flat_uvs, write_frame, write_mtl, write_obj, write_stl};
use blown_core::mesh::VertexKind;
use blown_core::finish::{FinishParams, RenderMesh};
use blown_core::{shapes, Material, Tuning, MeshQuality, Piece, PlateSettings, Sim, SimSettings, Status};
use serde_json::json;

struct RunArgs {
    name: String,
    shape: String,
    size: f64,
    pieces_file: Option<PathBuf>,
    /// Solids (2.0): a SolidSpec JSON file instead of pieces.
    solid_file: Option<PathBuf>,
    settings: SimSettings,
    out_dir: PathBuf,
    tuning: Tuning,
    /// Also save a smoothed copy (finisher) as run "<name>~smooth".
    finish: Option<FinishParams>,
    /// Pressure steps after the first: settle, then raise to the next.
    stages: Vec<f64>,
    /// Write the mesh and the flat first frame only (for ref-run).
    mesh_only: bool,
    /// Stop after this many frames (quick checks).
    max_frames: Option<u32>,
    /// Stop once height and volume change under this % over 30 frames.
    steady: Option<f64>,
}

fn usage() -> ! {
    eprintln!(
        "usage:\n  blown-cli run --shape circle|square|lshape|surfboard|ring|hexagon --size 300 \\\n      --pressure 70 --character 0.3 [--plates 40] [--offset 0] [--height 80] [--seed 1] \\\n      [--randomness 0.5] [--friction 0.05] [--bottom 1] [--soap] [--final] [--out runs] \
      [--tune constant=value …] --name <run>\n  blown-cli run --pieces outline.json --name <run>\n  blown-cli suite [--out runs]"
    );
    std::process::exit(2)
}

fn parse_run(args: &[String]) -> RunArgs {
    let mut r = RunArgs {
        name: String::new(),
        shape: "circle".into(),
        size: 300.0,
        pieces_file: None,
        solid_file: None,
        settings: SimSettings::default(),
        out_dir: PathBuf::from("runs"),
        tuning: Tuning::default(),
        finish: None,
        stages: Vec::new(),
        mesh_only: false,
        max_frames: None,
        steady: None,
    };
    let mut plate_thickness: Option<f64> = None;
    let mut plate_offset = 0.0;
    let mut plate_radius = 0.0;
    let mut i = 0;
    let num = |v: Option<&String>, flag: &str| -> f64 {
        v.and_then(|s| s.parse().ok()).unwrap_or_else(|| {
            eprintln!("{flag} needs a number");
            usage()
        })
    };
    while i < args.len() {
        let a = args[i].as_str();
        let v = args.get(i + 1);
        match a {
            "--name" => r.name = v.cloned().unwrap_or_else(|| usage()),
            "--stages" => {
                // e.g. 50,62,74: start at 50, settle, raise to 62, settle, … (the app's slider path)
                let list: Vec<f64> = v.map(|s| s.split(',').filter_map(|x| x.trim().parse().ok()).collect()).unwrap_or_default();
                if list.is_empty() {
                    usage();
                }
                r.settings.pressure = list[0];
                r.stages = list[1..].to_vec();
            }
            "--shape" => r.shape = v.cloned().unwrap_or_else(|| usage()),
            "--pieces" => r.pieces_file = Some(PathBuf::from(v.cloned().unwrap_or_else(|| usage()))),
            "--solid" => r.solid_file = Some(PathBuf::from(v.cloned().unwrap_or_else(|| usage()))),
            // The app's export_run_inputs {pieces, settings}: both (flags after it still apply).
            "--inputs" => {
                let p = PathBuf::from(v.cloned().unwrap_or_else(|| usage()));
                let j: serde_json::Value = serde_json::from_str(&fs::read_to_string(&p).expect("read inputs")).expect("parse inputs");
                r.settings = serde_json::from_value(j["settings"].clone()).expect("inputs settings");
                r.pieces_file = Some(p);
            }
            "--out" => r.out_dir = PathBuf::from(v.cloned().unwrap_or_else(|| usage())),
            "--size" => r.size = num(v, a),
            "--pressure" => r.settings.pressure = num(v, a),
            "--character" => r.settings.character = num(v, a),
            "--thickness" => r.settings.thickness_mm = num(v, a),
            "--hold" => r.settings.crease_hold = num(v, a),
            "--plates" => plate_thickness = Some(num(v, a)),
            "--offset" => plate_offset = num(v, a),
            "--plate-radius" => plate_radius = num(v, a),
            "--height" => r.settings.target_height_mm = Some(num(v, a)),
            "--seed" => r.settings.seed = num(v, a) as u64,
            "--rev" => r.settings.rev = num(v, a) as u32,
            "--max-frames" => r.max_frames = Some(num(v, a) as u32),
            "--steady" => r.steady = Some(num(v, a)),
            "--randomness" => r.settings.crease_randomness = num(v, a),
            "--ripples" => r.settings.edge_ripples = num(v, a),
            "--fillet" => r.settings.weld_fillet_mm = num(v, a),
            "--friction" => r.settings.plate_friction = num(v, a),
            "--seam" => r.settings.seam_stiffness = num(v, a),
            "--bottom" => r.settings.bottom_stiffness = num(v, a),
            "--tune" => {
                let kv = v.cloned().unwrap_or_else(|| usage());
                let (k, val) = kv.split_once('=').unwrap_or_else(|| usage());
                let val: f64 = val.parse().unwrap_or_else(|_| usage());
                if !r.tuning.set(k, val) {
                    eprintln!("unknown tuning constant {k}");
                    usage()
                }
            }
            "--fix-outline" => {
                r.settings.fix_outline = true;
                i += 1;
                continue;
            }
            "--geometric" => {
                r.settings.geometric = true;
                i += 1;
                continue;
            }
            "--limit-rev" => r.settings.limit_rev = num(v, a) as u32,
            "--no-stop" => {
                r.settings.stop_at_limit = false;
                i += 1;
                continue;
            }
            "--waves" => r.settings.waves_per_edge = num(v, a) as u32,
            "--wave-depth" => r.settings.wave_depth = num(v, a),
            "--tuck-width" => r.settings.tuck_width = num(v, a),
            "--tuck-length" => r.settings.tuck_length = num(v, a),
            "--corner-fade" => r.settings.corner_fade = num(v, a),
            "--tuck-scaling" => r.settings.tuck_scaling = num(v, a),
            "--edge-pull" => r.settings.edge_pull = num(v, a),
            "--edge-lift" => r.settings.edge_lift = num(v, a),
            "--tuck-shape" => r.settings.tuck_shape = num(v, a),
            "--edge-smooth" => r.settings.edge_smooth = num(v, a),
            "--side-wall" => r.settings.side_wall = num(v, a),
            "--tuck-width-mm" => r.settings.tuck_width_mm = Some(num(v, a)),
            "--tuck-length-mm" => r.settings.tuck_length_mm = Some(num(v, a)),
            "--valley-depth-mm" => r.settings.valley_depth_mm = Some(num(v, a)),
            "--tuck-random" => r.settings.tuck_randomness = num(v, a),
            "--tuck-taper" => r.settings.tuck_taper = num(v, a),
            "--round" => {
                r.settings.round_mode = match v.map(|s| s.as_str()).unwrap_or_else(|| usage()) {
                    "on" | "round" => blown_core::settings::RoundMode::Round,
                    "off" | "corners" => blown_core::settings::RoundMode::Corners,
                    _ => blown_core::settings::RoundMode::Auto,
                }
            }
            "--fold-over" => r.settings.fold_over = num(v, a),
            "--min-bend-mm" => r.settings.min_bend_mm = num(v, a),
            "--symmetric" => {
                r.settings.symmetric = true;
                i += 1;
                continue;
            }
            "--mesh-only" => {
                r.mesh_only = true;
                i += 1;
                continue;
            }
            "--steel" => {
                r.settings.steel_solver = true;
                i += 1;
                continue;
            }
            "--soap" => {
                r.settings.material = Material::Soap;
                i += 1;
                continue;
            }
            "--finish" => {
                let levels = num(v, a) as u32;
                r.finish.get_or_insert_with(FinishParams::default).levels = levels;
            }
            "--pre-smooth" => {
                let f = r.finish.get_or_insert_with(FinishParams::default);
                f.pre_smooth_iterations = num(v, a) as u32;
            }
            "--ridges" => {
                let f = r.finish.get_or_insert_with(FinishParams::default);
                f.ridge_sharpness = num(v, a);
            }
            "--ridge-min-deg" => {
                let f = r.finish.get_or_insert_with(FinishParams::default);
                f.ridge_min_deg = num(v, a);
            }
            "--ridge-min-len" => {
                let f = r.finish.get_or_insert_with(FinishParams::default);
                f.ridge_min_len_mm = num(v, a);
            }
            "--solid-fillet" => {
                r.finish.get_or_insert_with(FinishParams::default).solid_fillet = true;
                i += 1;
                continue;
            }
            "--corners" => {
                let f = r.finish.get_or_insert_with(FinishParams::default);
                f.corner_radius_mm = Some(num(v, a));
            }
            "--crease-angle" => {
                let f = r.finish.get_or_insert_with(FinishParams::default);
                f.crease_angle_deg = num(v, a);
            }
            "--medium" => {
                r.settings.quality = MeshQuality::Medium;
                i += 1;
                continue;
            }
            "--xfine" => {
                r.settings.quality = MeshQuality::XFine;
                i += 1;
                continue;
            }
            "--final" => {
                r.settings.quality = MeshQuality::Final;
                i += 1;
                continue;
            }
            _ => {
                eprintln!("unknown option {a}");
                usage()
            }
        }
        i += 2;
    }
    if let Some(t) = plate_thickness {
        r.settings.plates = Some(PlateSettings { thickness_mm: t, offset_mm: plate_offset, top_radius_mm: plate_radius, bottom_radius_mm: plate_radius });
    }
    if r.name.is_empty() {
        r.name = format!("{}-{}", r.shape, r.settings.seed);
    }
    r
}

fn write_atomic(path: &Path, data: &[u8]) -> std::io::Result<()> {
    let tmp = path.with_extension("tmp");
    fs::write(&tmp, data)?;
    fs::rename(&tmp, path)
}

fn run(r: &RunArgs) -> Result<(), String> {
    if let Some(p) = &r.solid_file {
        return solid_run(r, p);
    }
    let pieces: Vec<Piece> = match &r.pieces_file {
        Some(p) => {
            let text = fs::read_to_string(p).map_err(|e| format!("{}: {e}", p.display()))?;
            let j: serde_json::Value = serde_json::from_str(&text).map_err(|e| format!("{}: {e}", p.display()))?;
            let j = if j.is_object() { j["pieces"].clone() } else { j };
            serde_json::from_value(j).map_err(|e| format!("{}: {e}", p.display()))?
        }
        None => vec![shapes::by_name(&r.shape, r.size).ok_or_else(|| format!("unknown shape '{}'", r.shape))?],
    };

    let dir = r.out_dir.join(&r.name);
    if dir.exists() {
        fs::remove_dir_all(&dir).map_err(|e| e.to_string())?;
    }
    fs::create_dir_all(dir.join("frames")).map_err(|e| e.to_string())?;

    let t0 = Instant::now();
    let mut sim = Sim::with_tuning(&pieces, r.settings.clone(), r.tuning.clone())?;
    let mesh = &sim.mesh;
    let indices: Vec<u32> = mesh.tris.iter().flatten().copied().collect();
    let top_tris = mesh.tri_sheet.iter().filter(|s| **s == 0).count();
    let uv: Vec<f32> = flat_uvs(mesh).iter().flat_map(|p| [p[0] as f32, p[1] as f32]).collect();
    let weld: Vec<u8> = mesh.kind.iter().map(|k| (*k == VertexKind::Weld) as u8).collect();
    let outline: Vec<&Vec<[f64; 2]>> = pieces.iter().flat_map(|p| std::iter::once(&p.outer).chain(&p.holes)).collect();
    let mesh_json = json!({
        "name": r.name,
        "units": "mm",
        "vertexCount": mesh.num_vertices(),
        "indices": indices,
        "topTriangles": top_tris,
        "uv": uv,
        "weld": weld,
        "outline": outline,
        "settings": r.settings,
        "shape": if r.pieces_file.is_some() { "custom".to_string() } else { r.shape.clone() },
        "size": r.size,
    });
    write_atomic(&dir.join("mesh.json"), mesh_json.to_string().as_bytes()).map_err(|e| e.to_string())?;
    eprintln!(
        "[{}] {} points, {} triangles, meshed in {:.2}s",
        r.name,
        mesh.num_vertices(),
        mesh.tris.len(),
        t0.elapsed().as_secs_f64()
    );
    for w in &mesh.warnings {
        eprintln!("  warning: {w}");
    }

    let mut infos = Vec::new();
    let mut buf = Vec::new();
    let mut frame_no = 0u32;
    let save = |sim: &Sim, frame_no: u32, buf: &mut Vec<f32>| -> Result<(), String> {
        sim.positions_mm(buf);
        let mut f = BufWriter::new(fs::File::create(dir.join("frames").join(format!("{frame_no:05}.bin"))).map_err(|e| e.to_string())?);
        write_frame(&mut f, buf).map_err(|e| e.to_string())
    };
    save(&sim, frame_no, &mut buf)?;
    infos.push(sim.info());
    if r.mesh_only {
        let manifest = json!({ "name": r.name, "frames": 1, "done": true, "info": infos });
        write_atomic(&dir.join("manifest.json"), manifest.to_string().as_bytes()).map_err(|e| e.to_string())?;
        eprintln!("[{}] mesh only → {}", r.name, dir.display());
        return Ok(());
    }
    let mut stage = 0;
    let mut solve_time = std::time::Duration::ZERO;
    loop {
        let t0 = std::time::Instant::now();
        let info = sim.step_frame();
        solve_time += t0.elapsed();
        frame_no += 1;
        save(&sim, frame_no, &mut buf)?;
        infos.push(info.clone());
        let mut done = info.status == Status::Settled;
        if done && stage < r.stages.len() {
            eprintln!("  frame {:4}  settled at pressure {:.1} → raising to {}", info.frame, info.pressure, r.stages[stage]);
            sim.raise_pressure(r.stages[stage]);
            stage += 1;
            done = false;
        }
        if r.max_frames.is_some_and(|m| frame_no >= m) {
            done = true;
        }
        // Steady (as the app's AI inflate): height and volume changed under
        // `steady` % over the last 30 frames, with the pressure ramp done.
        if let Some(pct) = r.steady {
            let n = infos.len();
            if n > 31 && info.pressure > 0.0 {
                let (a, b) = (&infos[n - 31], &infos[n - 1]);
                let ch = |x: f64, y: f64| (y - x).abs() / y.abs().max(1e-9) * 100.0;
                let ramp_done = (infos[n - 2].pressure - b.pressure).abs() < 1e-9;
                if ramp_done && ch(a.height_mm, b.height_mm) < pct && ch(a.volume_ml, b.volume_ml) < pct {
                    done = true;
                }
            }
        }
        let manifest = json!({ "name": r.name, "frames": frame_no + 1, "done": done, "info": infos });
        write_atomic(&dir.join("manifest.json"), manifest.to_string().as_bytes()).map_err(|e| e.to_string())?;
        if frame_no % 10 == 0 || done {
            eprintln!(
                "  frame {:4}  pressure {:5.1}  height {:7.1} mm  stretch {:4.1}%  contact {:4.0}%  motion {:.1e}",
                info.frame,
                info.pressure,
                info.height_mm,
                info.max_stretch_pct,
                info.contact_fraction * 100.0,
                info.motion
            );
        }
        if done {
            break;
        }
    }
    eprintln!("  solver {:.1} ms/frame", solve_time.as_secs_f64() * 1000.0 / frame_no.max(1) as f64);
    if r.pieces_file.is_some() {
        let (n, d, c) = sim.penetration_mm();
        eprintln!("  pieces inside each other: {n} points, deepest {d:.1} mm; closest apart {c:.1} mm");
        if let Some((f, p, g)) = sim.touch_stats() {
            eprintln!("  touch: {f} frames near, avg {} points, avg {} grid entries", p / f.max(1), g / f.max(1));
        }
    }

    if let Some(fp) = &r.finish {
        write_smooth_run(r, &sim, fp)?;
    }

    // BS_CORNERS=1: report how sharp corners held up (tip draw-in, width
    // kept near the tip, height near the tip) — for tuning `corner_*`.
    if std::env::var("BS_CORNERS").is_ok() {
        let pm = sim.positions_f64_mm();
        for p in &pieces {
            let o = &p.outer;
            let m = o.len();
            for k in 0..m {
                let (a, b, c) = (o[(k + m - 1) % m], o[k], o[(k + 1) % m]);
                let (u, v) = ([a[0] - b[0], a[1] - b[1]], [c[0] - b[0], c[1] - b[1]]);
                let ang = ((u[0] * v[0] + u[1] * v[1]) / ((u[0].hypot(u[1])) * (v[0].hypot(v[1])))).acos().to_degrees();
                if ang > 120.0 {
                    continue;
                }
                let near = (0..pm.len()).min_by(|&i, &j| {
                    let d = |i: usize| (sim.mesh.flat[i][0] - b[0]).hypot(sim.mesh.flat[i][1] - b[1]);
                    d(i).partial_cmp(&d(j)).unwrap()
                }).unwrap();
                let pull = (pm[near][0] - b[0]).hypot(pm[near][1] - b[1]);
                let zat = |r: f64| pm.iter().zip(&sim.mesh.flat).filter(|(_, f)| (f[0] - b[0]).hypot(f[1] - b[1]) < r).map(|(q, _)| q[2].abs()).fold(0.0, f64::max);
                let at = |q: [f64; 2]| (0..pm.len()).filter(|&i| sim.mesh.kind[i] == VertexKind::Weld).min_by(|&i, &j| {
                    let d = |i: usize| (sim.mesh.flat[i][0] - q[0]).hypot(sim.mesh.flat[i][1] - q[1]);
                    d(i).partial_cmp(&d(j)).unwrap()
                }).unwrap();
                let (lu, lv) = (u[0].hypot(u[1]), v[0].hypot(v[1]));
                let mut widths = String::new();
                for s in [20.0, 40.0, 80.0] {
                    let (i, j) = (at([b[0] + u[0] / lu * s, b[1] + u[1] / lu * s]), at([b[0] + v[0] / lv * s, b[1] + v[1] / lv * s]));
                    let w0 = (sim.mesh.flat[i][0] - sim.mesh.flat[j][0]).hypot(sim.mesh.flat[i][1] - sim.mesh.flat[j][1]);
                    let w1 = (pm[i][0] - pm[j][0]).hypot(pm[i][1] - pm[j][1]);
                    widths += &format!(" {:.0}%", 100.0 * w1 / w0);
                }
                eprintln!("CORNER width kept at 20/40/80 mm:{widths}");
                eprintln!("CORNER {:.0}° at ({:.0},{:.0}): tip pulled in {:.1} mm; height within 10/20/40 mm of tip {:.1}/{:.1}/{:.1}", ang, b[0], b[1], pull, zat(10.0), zat(20.0), zat(40.0));
            }
        }
    }

    // Final mesh, centred on the origin.
    let mut pos = sim.positions_f64_mm();
    for p in pos.iter_mut() {
        p[0] -= sim.center[0];
        p[1] -= sim.center[1];
    }
    let obj_name = format!("{}.obj", r.name);
    let mtl_name = format!("{}.mtl", r.name);
    let mut f = BufWriter::new(fs::File::create(dir.join(&obj_name)).map_err(|e| e.to_string())?);
    write_obj(&mut f, &sim.mesh, &pos, Some(&mtl_name)).map_err(|e| e.to_string())?;
    let mut f = BufWriter::new(fs::File::create(dir.join(&mtl_name)).map_err(|e| e.to_string())?);
    write_mtl(&mut f).map_err(|e| e.to_string())?;
    let mut f = BufWriter::new(fs::File::create(dir.join(format!("{}.stl", r.name))).map_err(|e| e.to_string())?);
    write_stl(&mut f, &sim.mesh, &pos).map_err(|e| e.to_string())?;
    let sidecar = json!({ "app": "BlownSim", "version": env!("CARGO_PKG_VERSION"), "settings": sim.settings, "pieces": pieces, "result": infos.last() });
    fs::write(dir.join(format!("{}.json", r.name)), serde_json::to_string_pretty(&sidecar).unwrap()).map_err(|e| e.to_string())?;
    eprintln!("[{}] done in {:.1}s → {}", r.name, t0.elapsed().as_secs_f64(), dir.display());
    Ok(())
}

/// How far the held points (rigid and open panels, framed edges, rigid
/// lines) moved between two frames, mm: 0 means rigid panels stayed flat.
fn held_moved(spec: &blown_core::solid::SolidSpec, quality: MeshQuality, first: &[f32], last: &[f32]) -> Result<f64, String> {
    let m = blown_core::solid::mesh_for(spec, quality)?;
    if first.len() != 3 * m.num_vertices() || last.len() != first.len() {
        return Err("held_moved: mesh size differs".into());
    }
    Ok((0..m.num_vertices())
        .filter(|&i| m.fixed[i])
        .map(|i| ((0..3).map(|c| (last[3 * i + c] - first[3 * i + c]) as f64).map(|d| d * d).sum::<f64>()).sqrt())
        .fold(0.0, f64::max))
}

/// A run of solids (2.0) on Fast / Static, saved like any run (frames, mesh
/// with the solid's spec, so `ref-run` and `check` take it on).
fn solid_run(r: &RunArgs, path: &Path) -> Result<(), String> {
    let text = fs::read_to_string(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let raw: serde_json::Value = serde_json::from_str(&text).map_err(|e| format!("{}: {e}", path.display()))?;
    let spec: blown_core::solid::SolidSpec = serde_json::from_value(raw.clone()).map_err(|e| format!("{}: {e}", path.display()))?;
    let dir = r.out_dir.join(&r.name);
    if dir.exists() {
        fs::remove_dir_all(&dir).map_err(|e| e.to_string())?;
    }
    fs::create_dir_all(dir.join("frames")).map_err(|e| e.to_string())?;
    let t0 = Instant::now();
    let mut sim = blown_core::solid::sim_for_tuned(&spec, r.settings.clone(), r.tuning.clone())?;
    let mesh = &sim.mesh;
    let shown = mesh.shown_tris();
    let indices: Vec<u32> = shown.iter().flatten().copied().collect();
    let uv: Vec<f32> = flat_uvs(mesh).iter().flat_map(|p| [p[0] as f32, p[1] as f32]).collect();
    let weld: Vec<u8> = mesh.kind.iter().map(|k| (*k == VertexKind::Weld) as u8).collect();
    let top = mesh.tri_sheet.iter().filter(|t| **t == 0).count() - mesh.hidden.iter().filter(|h| **h).count();
    let mesh_json = json!({
        "name": r.name, "units": "mm", "vertexCount": mesh.num_vertices(), "indices": indices, "topTriangles": top,
        "uv": uv, "weld": weld, "outline": [], "settings": r.settings, "shape": "solid", "solid": raw,
    });
    write_atomic(&dir.join("mesh.json"), mesh_json.to_string().as_bytes()).map_err(|e| e.to_string())?;
    eprintln!("[{}] solid: {} points, {} triangles ({} shown), {}", r.name, mesh.num_vertices(), mesh.tris.len(), shown.len(), if spec.vacuum { "vacuum" } else { "inflate" });
    let mut infos = Vec::new();
    let mut buf = Vec::new();
    let mut first = Vec::new();
    let save = |sim: &Sim, frame_no: u32, buf: &mut Vec<f32>| -> Result<(), String> {
        sim.positions_mm(buf);
        let mut f = BufWriter::new(fs::File::create(dir.join("frames").join(format!("{frame_no:05}.bin"))).map_err(|e| e.to_string())?);
        write_frame(&mut f, buf).map_err(|e| e.to_string())
    };
    save(&sim, 0, &mut first)?;
    infos.push(sim.info());
    let mut frame_no = 0u32;
    let solve = Instant::now();
    loop {
        let info = sim.step_frame();
        frame_no += 1;
        save(&sim, frame_no, &mut buf)?;
        infos.push(info.clone());
        let mut done = info.status == Status::Settled || r.max_frames.is_some_and(|m| frame_no >= m);
        if let Some(pct) = r.steady {
            let n = infos.len();
            if n > 31 && info.pressure.abs() > 0.0 {
                let (a, b) = (&infos[n - 31], &infos[n - 1]);
                let ch = |x: f64, y: f64| (y - x).abs() / y.abs().max(1e-9) * 100.0;
                let ramp_done = (infos[n - 2].pressure - b.pressure).abs() < 1e-9;
                if ramp_done && ch(a.height_mm, b.height_mm) < pct && ch(a.volume_ml, b.volume_ml) < pct {
                    done = true;
                }
            }
        }
        if frame_no % 20 == 0 || done {
            eprintln!("  frame {:4}  pressure {:6.1}  depth {:7.2} mm  volume {:9.1} ml  motion {:.1e}", info.frame, info.pressure, info.height_mm, info.volume_ml, info.motion);
        }
        if done {
            break;
        }
    }
    let secs = solve.elapsed().as_secs_f64();
    let last = infos.last().cloned();
    let manifest = json!({ "name": r.name, "frames": frame_no + 1, "done": true, "info": infos, "seconds": secs });
    write_atomic(&dir.join("manifest.json"), manifest.to_string().as_bytes()).map_err(|e| e.to_string())?;
    let moved = held_moved(&spec, r.settings.quality, &first, &buf)?;
    if let Some(i) = last {
        eprintln!("[{}] RESULT depth {:.2} mm, volume {:.1} ml (drawn {:.1}), stretch {:.2} %, held points moved {moved:.4} mm, solve {secs:.1} s ({:.1} s in all) -> {}", r.name, i.height_mm, i.volume_ml, infos[0].volume_ml, i.max_stretch_pct, t0.elapsed().as_secs_f64(), dir.display());
        if let Some(f) = i.limit_frame {
            eprintln!("[{}] LIMIT at frame {f} (pressure {:.1}); {} at pressure {:.1}, frame {}", r.name, infos[f as usize].pressure, if i.at_limit { "eased, held" } else { "ran on" }, i.pressure, i.frame);
        }
    }
    // Smooth render mesh of the last frame as an OBJ (with --finish).
    if let Some(fp) = &r.finish {
        let fp = sim.finish_params(*fp);
        let fin = RenderMesh::from_sim(&sim.mesh, &sim.positions_f64_mm()).finish(&fp);
        let mut o = String::new();
        for p in &fin.pos {
            o.push_str(&format!("v {} {} {}
", p[0], p[1], p[2]));
        }
        for t in &fin.tris {
            o.push_str(&format!("f {} {} {}
", t[0] + 1, t[1] + 1, t[2] + 1));
        }
        let path = dir.join("smooth.obj");
        fs::write(&path, o).map_err(|e| e.to_string())?;
        eprintln!("[{}] smooth mesh: {} triangles -> {}", r.name, fin.tris.len(), path.display());
    }
    Ok(())
}

/// Save the finisher's render mesh of the last frame as its own one-frame run.
fn write_smooth_run(r: &RunArgs, sim: &Sim, fp: &FinishParams) -> Result<(), String> {
    let name = format!("{}~smooth", r.name);
    let dir = r.out_dir.join(&name);
    if dir.exists() {
        fs::remove_dir_all(&dir).map_err(|e| e.to_string())?;
    }
    fs::create_dir_all(dir.join("frames")).map_err(|e| e.to_string())?;
    let fp = sim.finish_params(*fp);
    eprintln!("[{}] sheet ≈ {:.2} mm, edge ripples every {:.0} mm", r.name, sim.thickness_mm(), fp.ripple_wavelength_mm);
    let finished = RenderMesh::from_sim(&sim.mesh, &sim.positions_f64_mm()).finish(&fp);
    let (split, _) = finished.split_sheets();
    let indices: Vec<u32> = split.tris.iter().flatten().copied().collect();
    let top = split.tri_sheet.iter().filter(|s| **s == 0).count();
    let weld: Vec<u8> = split.weld.iter().map(|w| *w as u8).collect();
    let uv: Vec<f32> = split.flat.iter().flat_map(|p| [p[0] as f32 / 1000.0, p[1] as f32 / 1000.0]).collect();
    let mesh_json = json!({ "name": name, "units": "mm", "vertexCount": split.pos.len(), "indices": indices, "topTriangles": top, "uv": uv, "weld": weld, "outline": [], "settings": r.settings });
    fs::write(dir.join("mesh.json"), mesh_json.to_string()).map_err(|e| e.to_string())?;
    let pos: Vec<f32> = split.pos.iter().flat_map(|p| [p[0] as f32, p[1] as f32, p[2] as f32]).collect();
    let mut f = BufWriter::new(fs::File::create(dir.join("frames").join("00000.bin")).map_err(|e| e.to_string())?);
    write_frame(&mut f, &pos).map_err(|e| e.to_string())?;
    drop(f);
    let manifest = json!({ "name": name, "frames": 1, "done": true, "info": [sim.info()] });
    fs::write(dir.join("manifest.json"), manifest.to_string()).map_err(|e| e.to_string())?;
    eprintln!("[{}] smoothed copy: {} triangles → {}", r.name, split.tris.len(), dir.display());
    Ok(())
}

fn suite(out: &Path) -> Result<(), String> {
    let base = |name: &str, shape: &str, size: f64| RunArgs {
        name: name.into(),
        shape: shape.into(),
        size,
        pieces_file: None,
        solid_file: None,
        settings: SimSettings::default(),
        out_dir: out.to_path_buf(),
        tuning: Tuning::default(),
        finish: None,
        stages: Vec::new(),
        mesh_only: false,
        max_frames: None,
        steady: None,
    };
    let mut runs = Vec::new();
    for shape in ["circle", "square", "lshape"] {
        runs.push(base(&format!("{shape}-free"), shape, 300.0));
    }
    let mut r = base("surfboard-free", "surfboard", 600.0);
    r.settings.pressure = 84.0; // = 60 on the old straight scale
    runs.push(r);
    for (shape, size, gap) in [("circle", 300.0, 40.0), ("surfboard", 600.0, 40.0)] {
        let mut r = base(&format!("{shape}-plates"), shape, size);
        r.settings.pressure = 100.0;
        r.settings.character = 0.1;
        r.settings.plates = Some(PlateSettings { thickness_mm: gap, offset_mm: 0.0, ..Default::default() });
        runs.push(r);
    }
    for (name, c, p) in [("square-balloon", 0.0, 100.0), ("square-geometric", 1.0, 84.0)] {
        let mut r = base(name, "square", 300.0);
        r.settings.character = c;
        r.settings.pressure = p;
        runs.push(r);
    }
    for r in &runs {
        run(r)?;
    }
    Ok(())
}

/// A saved run's mesh and its first (flat) frame: (mesh.json, positions, indices, weld, top triangles).
fn load_mesh_run(src: &Path) -> Result<(serde_json::Value, Vec<f32>, Vec<u32>, Vec<u8>, usize), String> {
    let mesh: serde_json::Value = serde_json::from_str(&fs::read_to_string(src.join("mesh.json")).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    let mut frames: Vec<_> = fs::read_dir(src.join("frames")).map_err(|e| e.to_string())?.filter_map(|e| e.ok()).map(|e| e.path()).collect();
    frames.sort();
    let raw = fs::read(frames.first().ok_or("no frames")?).map_err(|e| e.to_string())?;
    let pos: Vec<f32> = raw.chunks_exact(4).map(|b| f32::from_le_bytes(b.try_into().unwrap())).collect();
    let indices: Vec<u32> = mesh["indices"].as_array().ok_or("no indices")?.iter().map(|v| v.as_u64().unwrap_or(0) as u32).collect();
    let weld: Vec<u8> = mesh["weld"].as_array().ok_or("no weld")?.iter().map(|v| v.as_u64().unwrap_or(0) as u8).collect();
    let top = mesh["topTriangles"].as_u64().ok_or("no topTriangles")? as usize;
    Ok((mesh, pos, indices, weld, top))
}

/// Write a reference model from a saved run's mesh (frame 0).
fn ref_deck(args: &[String]) -> Result<(), String> {
    use blown_core::reference::{deck, flat_area, plan, RefOptions};
    let (src, out) = match args {
        [a, b, ..] => (PathBuf::from(a), PathBuf::from(b)),
        _ => usage(),
    };
    let (_, pos, indices, weld, top) = load_mesh_run(&src)?;
    let mut o = RefOptions::default();
    let mut k = 2;
    while k < args.len() {
        let key = args[k].as_str();
        if key == "--plan" {
            let t = o.thickness_mm;
            o = plan(flat_area(&pos, &indices, top), t);
            k += 1;
            continue;
        }
        let v: f64 = args.get(k + 1).and_then(|v| v.parse().ok()).unwrap_or_else(|| usage());
        match key {
            "--t" => o.thickness_mm = v,
            "--volume-l" => o.volume_l = v,
            "--time" => o.time_s = v,
            "--frames" => o.frames = v as u32,
            "--gap" => o.gap_mm = v,
            "--bulk" => o.bulk_mpa = v,
            "--contact" => o.contact = v > 0.0,
            "--dt-min" => o.dt_min = v,
            "--imperfection" => o.imperfection_mm = v,
            "--seed" => o.seed = v as u64,
            _ => usage(),
        }
        k += 2;
    }
    let title = src.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
    fs::create_dir_all(&out).map_err(|e| e.to_string())?;
    fs::write(out.join("model.k"), deck(&title, &pos, &indices, &weld, top, &o)).map_err(|e| e.to_string())?;
    let info = json!({
        "source": src.to_string_lossy().replace('\\', "/"),
        "options": { "t": o.thickness_mm, "volume-l": o.volume_l, "time": o.time_s, "frames": o.frames, "gap": o.gap_mm,
                     "bulk": o.bulk_mpa, "contact": if o.contact { 1.0 } else { 0.0 }, "dt-min": o.dt_min },
        "nodes": pos.len() / 3, "shells": indices.len() / 3,
    });
    fs::write(out.join("deck.json"), serde_json::to_string_pretty(&info).unwrap()).map_err(|e| e.to_string())?;
    println!("{}/model.k: {} nodes, {} shells, t {} mm, water {:.2} L over {:.3} s", out.display(), pos.len() / 3, indices.len() / 3, o.thickness_mm, o.volume_l, o.time_s);
    Ok(())
}

/// Run the Reference solver exactly as the app does, from a saved run's mesh.
/// The OpenCourant job goes in ref/<name>; frames land in runs/<name> as they
/// come (Snapshots -> Test runs can watch it).
fn ref_run(args: &[String]) -> Result<(), String> {
    let mut root = PathBuf::from(".");
    if let Some(i) = args.iter().position(|a| a == "--root") {
        root = PathBuf::from(args.get(i + 1).unwrap_or_else(|| usage()));
    }
    let src = root.join(args.first().unwrap_or_else(|| usage()));
    let (mesh, positions, indices, weld, top_triangles) = load_mesh_run(&src)?;
    let settings = &mesh["settings"];
    let mut name = String::new();
    let mut oc = blown_ref::install_dir();
    let mut thickness = settings["thicknessMm"].as_f64().unwrap_or(0.8);
    let mut character = settings["character"].as_f64().unwrap_or(0.5);
    let mut pressure = settings["pressure"].as_f64().unwrap_or(70.0);
    let mut height = None;
    let mut waves = settings["wavesPerEdge"].as_u64().unwrap_or(0) as u32;
    let (mut plate_gap, mut plate_offset, mut plate_friction) = (None, 0.0, 0.05);
    let mut over: Vec<(String, f64)> = Vec::new();
    let prepare_only = args.iter().any(|a| a == "--prepare");
    // Stop at limit is on, as in the app (--no-limit: pump on).
    let no_limit = args.iter().any(|a| a == "--no-limit");
    let args: Vec<String> = args.iter().filter(|a| *a != "--prepare" && *a != "--no-limit").cloned().collect();
    let mut k = 1;
    while k < args.len() {
        let v = args.get(k + 1).cloned().unwrap_or_else(|| usage());
        let num = || v.parse::<f64>().unwrap_or_else(|_| usage());
        match args[k].as_str() {
            "--root" => {}
            "--name" => name = v.clone(),
            "--oc" => oc = Some(PathBuf::from(&v)),
            "--t" => thickness = num(),
            "--character" => character = num(),
            "--pressure" => pressure = num(),
            "--height" => height = Some(num()),
            "--waves" => waves = num() as u32,
            "--plates" => plate_gap = Some(num()),
            "--offset" => plate_offset = num(),
            "--friction" => plate_friction = num(),
            "--volume-l" | "--time" | "--frames" | "--imperfection" | "--seed" => over.push((args[k].clone(), num())),
            _ => usage(),
        }
        k += 2;
    }
    if name.is_empty() {
        usage();
    }
    let oc = oc.ok_or("OpenCourant not found: pass --oc <folder>")?;
    // A run of solids (run --solid): the job meshes the spec again for its held parts.
    let solid = match mesh.get("solid").filter(|v| !v.is_null()) {
        Some(v) => Some(blown_ref::SolidJob {
            spec: serde_json::from_value(v.clone()).map_err(|e| format!("solid: {e}"))?,
            quality: serde_json::from_value(settings["quality"].clone()).unwrap_or_default(),
        }),
        None => None,
    };
    let first = positions.clone();
    let mut opts = match &solid {
        Some(sj) => blown_ref::plan_for(&blown_ref::Job {
            oc: oc.clone(), dir: PathBuf::new(), positions: positions.clone(), indices: indices.clone(), weld: weld.clone(), top_triangles,
            thickness_mm: thickness, character, pressure, target_height_mm: height, options: None, symmetric: false, waves_per_edge: 0, plates: None, prepared: None, solid: Some(sj.clone()), stop_at_limit: false,
        })?,
        None => blown_core::reference::plan(blown_core::reference::flat_area(&positions, &indices, top_triangles), thickness),
    };
    for (key, v) in &over {
        match key.as_str() {
            "--volume-l" => opts.volume_l = *v,
            "--time" => opts.time_s = *v,
            "--frames" => opts.frames = *v as u32,
            "--imperfection" => opts.imperfection_mm = *v,
            _ => opts.seed = *v as u64,
        }
    }
    let job = blown_ref::Job {
        oc,
        dir: root.join("ref").join(&name),
        positions,
        indices,
        weld,
        top_triangles,
        thickness_mm: thickness,
        character,
        pressure,
        target_height_mm: height,
        options: Some(opts.clone()),
        symmetric: settings["symmetric"].as_bool().unwrap_or(false) && mesh.get("solid").is_none_or(|v| v.is_null()),
        waves_per_edge: waves,
        plates: plate_gap.map(|g| blown_core::reference::RefPlates { bottom_mm: plate_offset - g / 2.0, top_mm: plate_offset + g / 2.0, friction: plate_friction }),
        prepared: Some(root.join("ref").join("prepared")),
        solid,
        stop_at_limit: !no_limit,
    };
    if prepare_only {
        let job = blown_ref::Job { dir: root.join("ref").join(format!("{name}-prepare")), ..job };
        let t = std::time::Instant::now();
        let fresh = blown_ref::prepare(&job)?;
        eprintln!("[{name}] {} in {:.1} s", if fresh { "prepared" } else { "already prepared" }, t.elapsed().as_secs_f64());
        return Ok(());
    }
    let ctl = blown_ref::Control::default();
    let target = blown_ref::target_for(&job);
    *ctl.target.lock().unwrap() = target;
    eprintln!(
        "[{name}] {} points, t {thickness} mm, water up to {:.2} L over {:.3} s; stop at {}",
        job.positions.len() / 3,
        opts.volume_l,
        opts.time_s,
        match (target.pressure_mpa, target.height_mm) {
            (Some(p), _) => format!("{:.3} bar (slider {pressure})", p * 10.0),
            (_, Some(h)) => format!("{h} mm high"),
            _ => "the end".into(),
        }
    );

    let dir = root.join("runs").join(&name);
    if dir.exists() {
        fs::remove_dir_all(&dir).map_err(|e| e.to_string())?;
    }
    fs::create_dir_all(dir.join("frames")).map_err(|e| e.to_string())?;
    let mut m2 = mesh.clone();
    m2["name"] = json!(name);
    m2["shape"] = json!(format!("{} (reference)", mesh["shape"].as_str().unwrap_or("custom")));
    m2["reference"] = json!({ "source": src.to_string_lossy().replace('\\', "/"), "thicknessMm": thickness, "volumeL": opts.volume_l, "timeS": opts.time_s });
    write_atomic(&dir.join("mesh.json"), m2.to_string().as_bytes()).map_err(|e| e.to_string())?;

    let mut infos: Vec<blown_ref::FrameInfo> = Vec::new();
    let mut last_progress = Instant::now();
    let mut write_err = None;
    let mut on = |ev: blown_ref::Event| match ev {
        blown_ref::Event::Frame { positions, info } => {
            let f = infos.len();
            let res = fs::File::create(dir.join("frames").join(format!("{f:05}.bin")))
                .map_err(|e| e.to_string())
                .and_then(|file| write_frame(&mut BufWriter::new(file), &positions).map_err(|e| e.to_string()));
            if let Err(e) = res {
                write_err = Some(e);
            }
            eprintln!(
                "  frame {f:3}  t {:.4} s  height {:6.1} mm  water {:6.3} L  pressure {:6.3} bar  peak plastic strain {:5.1} %",
                info.time,
                info.height_mm,
                info.volume_ml / 1000.0,
                info.pressure_bar.unwrap_or(0.0),
                info.max_stretch_pct
            );
            infos.push(info);
            let manifest = json!({ "name": name, "frames": infos.len(), "done": false, "info": infos });
            let _ = write_atomic(&dir.join("manifest.json"), manifest.to_string().as_bytes());
        }
        blown_ref::Event::Progress { fraction, seconds_left, .. } => {
            if last_progress.elapsed().as_secs() >= 60 {
                last_progress = Instant::now();
                eprintln!("  … {:.0} %, engine estimate {:.0} min to the end of pumping", 100.0 * fraction, seconds_left.unwrap_or(0.0) / 60.0);
            }
        }
    };
    let mut last_pos: Vec<f32> = Vec::new();
    let mut on = |ev: blown_ref::Event| {
        if let blown_ref::Event::Frame { positions, .. } = &ev {
            last_pos = positions.clone();
        }
        on(ev)
    };
    let outcome = blown_ref::run(&job, &ctl, &mut on)?;
    if let Some(e) = write_err {
        return Err(e);
    }
    if let Some(last) = infos.last_mut() {
        last.status = "settled";
    }
    let manifest = json!({ "name": name, "frames": infos.len(), "done": true, "info": infos, "seconds": outcome.seconds });
    write_atomic(&dir.join("manifest.json"), manifest.to_string().as_bytes()).map_err(|e| e.to_string())?;
    eprintln!("[{name}] {} ({:.1} min) -> {}", outcome.message, outcome.seconds / 60.0, dir.display());
    if let (Some(sj), Some(i)) = (&job.solid, infos.last()) {
        let moved = held_moved(&sj.spec, sj.quality, &first, &last_pos)?;
        eprintln!("[{name}] RESULT depth {:.2} mm, volume {:.1} ml, pressure {:.3} bar (slider {:.1}), held points moved {moved:.4} mm, {:.1} s", i.height_mm, i.volume_ml, i.pressure_bar.unwrap_or(0.0), i.pressure, outcome.seconds);
    }
    Ok(())
}

/// Print the water pressure and volume through a reference run.
fn ref_water(args: &[String]) -> Result<(), String> {
    let dir = PathBuf::from(args.first().unwrap_or_else(|| usage()));
    let bytes = fs::read(dir.join("modelT01")).map_err(|e| e.to_string())?;
    let h = blown_core::reference::read_water_history(&bytes);
    let step = (h.len() / 20).max(1);
    for s in h.iter().step_by(step).chain(h.last()) {
        println!("t {:.4} s  water {:7.3} L  pressure {:6.3} bar", s.time, s.volume_mm3 / 1.0e6, s.pressure_mpa * 10.0);
    }
    println!("{} samples", h.len());
    Ok(())
}

/// `blown-cli check <run-dir> [frame | all] [--every N]`: triangles passing
/// through each other in a run's frames (session 43: the collision knot).
fn check(args: &[String]) -> Result<(), String> {
    let dir = PathBuf::from(args.first().ok_or("check <run-dir | mesh.obj> [frame | all] [--every N]")?);
    if dir.extension().is_some_and(|e| e.eq_ignore_ascii_case("obj")) {
        // A raw mesh exported from the app (export_mesh raw): shared corners, one frame.
        let txt = fs::read_to_string(&dir).map_err(|e| e.to_string())?;
        let mut pos = Vec::new();
        let mut tris = Vec::new();
        for l in txt.lines() {
            let mut w = l.split_whitespace();
            match w.next() {
                Some("v") => {
                    let c: Vec<f64> = w.take(3).map(|s| s.parse().unwrap_or(0.0)).collect();
                    pos.push(glam::DVec3::new(c[0], c[1], c[2]));
                }
                Some("f") => {
                    let c: Vec<u32> = w.map(|s| s.split('/').next().unwrap_or("1").parse::<u32>().unwrap_or(1) - 1).collect();
                    for k in 1..c.len().saturating_sub(1) {
                        tris.push([c[0], c[k], c[k + 1]]);
                    }
                }
                _ => {}
            }
        }
        let pairs = blown_core::contact::self_crossings(&pos, &tris);
        let mut hit: Vec<u32> = pairs.iter().flat_map(|p| [p.0, p.1]).collect();
        hit.sort_unstable();
        hit.dedup();
        println!("{}: {} crossing pairs, {} triangles ({} points, {} triangles in all)", dir.display(), pairs.len(), hit.len(), pos.len(), tris.len());
        return Ok(());
    }
    let which = args.get(1).filter(|a| !a.starts_with("--")).cloned().unwrap_or_else(|| "last".into());
    let every: usize = args.iter().position(|a| a == "--every").and_then(|i| args.get(i + 1)).and_then(|v| v.parse().ok()).unwrap_or(1);
    let mesh: serde_json::Value = serde_json::from_slice(&fs::read(dir.join("mesh.json")).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    let idx: Vec<u32> = mesh["indices"].as_array().ok_or("no indices")?.iter().map(|v| v.as_u64().unwrap_or(0) as u32).collect();
    let tris: Vec<[u32; 3]> = idx.chunks(3).map(|c| [c[0], c[1], c[2]]).collect();
    let uv: Vec<f64> = mesh["uv"].as_array().map(|a| a.iter().map(|v| v.as_f64().unwrap_or(0.0)).collect()).unwrap_or_default();
    let mut frames: Vec<PathBuf> = fs::read_dir(dir.join("frames")).map_err(|e| e.to_string())?.filter_map(|e| e.ok()).map(|e| e.path()).collect();
    frames.sort();
    let pick: Vec<(usize, PathBuf)> = match which.as_str() {
        "all" => frames.iter().cloned().enumerate().filter(|(k, _)| k % every.max(1) == 0 || *k + 1 == frames.len()).collect(),
        "last" => vec![(frames.len() - 1, frames.last().ok_or("no frames")?.clone())],
        n => {
            let k: usize = n.parse().map_err(|_| format!("bad frame {n}"))?;
            vec![(k, frames.get(k).ok_or("no such frame")?.clone())]
        }
    };
    let show = pick.len() == 1;
    for (k, f) in pick {
        let raw = fs::read(&f).map_err(|e| e.to_string())?;
        let pos: Vec<glam::DVec3> = raw.chunks(12).map(|c| {
            let g = |o: usize| f32::from_le_bytes([c[o], c[o + 1], c[o + 2], c[o + 3]]) as f64;
            glam::DVec3::new(g(0), g(4), g(8))
        }).collect();
        let pairs = blown_core::contact::self_crossings(&pos, &tris);
        let mut hit: Vec<u32> = pairs.iter().flat_map(|p| [p.0, p.1]).collect();
        hit.sort_unstable();
        hit.dedup();
        println!("frame {k:4}: {} crossing pairs, {} triangles", pairs.len(), hit.len());
        if let Ok(out) = std::env::var("CHECK_DUMP") {
            let txt: String = pairs.iter().map(|p| format!("{} {}
", p.0, p.1)).collect();
            fs::write(out, txt).map_err(|e| e.to_string())?;
        }
        if show && !pairs.is_empty() {
            // Which sheets (top triangles come first) and how far apart on the flat drawing (frame 0).
            let top = mesh["topTriangles"].as_u64().unwrap_or(0) as u32;
            let raw0 = fs::read(&frames[0]).map_err(|e| e.to_string())?;
            let flat: Vec<glam::DVec3> = raw0.chunks(12).map(|c| {
                let g = |o: usize| f32::from_le_bytes([c[o], c[o + 1], c[o + 2], c[o + 3]]) as f64;
                glam::DVec3::new(g(0), g(4), 0.0)
            }).collect();
            let mut kinds = std::collections::BTreeMap::<(&str, u32), usize>::new();
            for (a, b) in &pairs {
                let (ta, tb) = (tris[*a as usize], tris[*b as usize]);
                let fl = &flat;
                let d = ta.iter().flat_map(|u| tb.iter().map(move |v| (fl[*u as usize] - fl[*v as usize]).length())).fold(f64::INFINITY, f64::min);
                let sheets = match (*a < top, *b < top) { (true, true) => "top-top", (false, false) => "bottom-bottom", _ => "top-bottom" };
                let band = [2.0, 5.0, 10.0, 20.0, 30.0, 1e9].into_iter().find(|x| d <= *x).unwrap() as u32;
                *kinds.entry((sheets, band)).or_default() += 1;
            }
            for ((sh, band), n) in kinds {
                println!("  {n:6} {sh:13} flat apart <= {} mm", if band > 1000 { "far".to_string() } else { band.to_string() });
            }
        }
        if show && !pairs.is_empty() {
            // Where: crossings grouped in 10 mm boxes, the biggest groups first.
            let mut groups: std::collections::BTreeMap<(i64, i64, i64), (usize, [f64; 2], u32)> = Default::default();
            for (a, _) in &pairs {
                let t = tris[*a as usize];
                let c = (pos[t[0] as usize] + pos[t[1] as usize] + pos[t[2] as usize]) / 3.0;
                let e = groups.entry(((c.x / 10.0).floor() as i64, (c.y / 10.0).floor() as i64, (c.z / 10.0).floor() as i64)).or_insert((0, [0.0; 2], *a));
                e.0 += 1;
                if uv.len() >= 2 * pos.len() {
                    let v = t[0] as usize;
                    e.1 = [uv[2 * v], uv[2 * v + 1]];
                }
            }
            let mut g: Vec<_> = groups.into_iter().collect();
            g.sort_by(|a, b| b.1 .0.cmp(&a.1 .0));
            for ((x, y, z), (n, f, _)) in g.iter().take(12) {
                println!("  {n:5} near ({:.0}, {:.0}, {:.0}) mm, drawing uv ({:.3}, {:.3})", *x as f64 * 10.0 + 5.0, *y as f64 * 10.0 + 5.0, *z as f64 * 10.0 + 5.0, f[0], f[1]);
            }
        }
    }
    Ok(())
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let result = match args.first().map(String::as_str) {
        Some("run") => run(&parse_run(&args[1..])),
        Some("suite") => {
            let out = args.iter().position(|a| a == "--out").and_then(|i| args.get(i + 1)).map(PathBuf::from);
            suite(&out.unwrap_or_else(|| PathBuf::from("runs")))
        }
        Some("ref-deck") => ref_deck(&args[1..]),
        Some("ref-water") => ref_water(&args[1..]),
        Some("ref-run") => ref_run(&args[1..]),
        Some("check") => check(&args[1..]),
        _ => usage(),
    };
    if let Err(e) = result {
        eprintln!("error: {e}");
        std::process::exit(1);
    }
}
