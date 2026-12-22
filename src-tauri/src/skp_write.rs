//! Save forms and scenes as native SketchUp files (.skp), with SketchUp's own
//! SDK (the SketchUpAPI.dll the paste already uses). The board sends one
//! binary buffer: a JSON header (materials, parts and where their numbers
//! sit) and then the numbers themselves, so big meshes travel quickly.
//!
//! Buffer: u32 header length (little endian), the header (UTF-8 JSON),
//! zero padding to a multiple of 4, then the blob. Offsets are bytes into
//! the blob. Positions are mm, Z up; uv as in glTF (v down).
//!
//! Each part becomes a group; faces are triangles, with the edges between
//! nearly flat neighbours soft and smooth so the forms render smooth in
//! SketchUp, and the creases kept as lines.

use serde::Deserialize;

#[derive(Deserialize)]
pub struct Header {
    pub name: String,
    pub materials: Vec<Mat>,
    pub parts: Vec<Part>,
}

#[derive(Deserialize)]
pub struct Mat {
    pub name: String,
    pub rgba: [u8; 4],
    /// A PNG image: [offset, length] in the blob.
    pub png: Option<[usize; 2]>,
}

#[derive(Deserialize)]
pub struct Part {
    pub name: String,
    pub material: usize,
    /// f32 x, y, z per point, mm: [offset, count of floats].
    pub pos: [usize; 2],
    /// f32 u, v per point (or none): [offset, count of floats].
    pub uv: Option<[usize; 2]>,
    /// u32 corners, three per triangle: [offset, count].
    pub idx: [usize; 2],
}

/// Split the buffer into its header and blob.
pub fn parse(buf: &[u8]) -> Result<(Header, &[u8]), String> {
    if buf.len() < 4 {
        return Err("Nothing to save".into());
    }
    let n = u32::from_le_bytes([buf[0], buf[1], buf[2], buf[3]]) as usize;
    let end = 4 + n;
    if buf.len() < end {
        return Err("The SketchUp data was cut short".into());
    }
    let header: Header = serde_json::from_slice(&buf[4..end]).map_err(|e| format!("The SketchUp data is wrong ({e})"))?;
    let blob = &buf[end.div_ceil(4) * 4..];
    Ok((header, blob))
}

fn f32s(blob: &[u8], at: [usize; 2]) -> Result<Vec<f32>, String> {
    let bytes = blob.get(at[0]..at[0] + at[1] * 4).ok_or("A part's numbers run past the end")?;
    Ok(bytes.chunks_exact(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect())
}

fn u32s(blob: &[u8], at: [usize; 2]) -> Result<Vec<u32>, String> {
    let bytes = blob.get(at[0]..at[0] + at[1] * 4).ok_or("A part's corners run past the end")?;
    Ok(bytes.chunks_exact(4).map(|c| u32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect())
}

/// Which triangle edges to soften: those whose neighbour across them turns
/// less than `deg` (smooth surface), per triangle and edge (a->b, b->c, c->a).
/// Texture coordinates per triangle corner, SketchUp-safe. The maps are the flat
/// cut pattern, shared by both sheets, so along the welded rim a triangle can be
/// tall in 3D but squashed to a line on the map. SketchUp stretches such a
/// mapping into black and white streaks (Guy, s57). Those triangles get their
/// own small mapping instead: the triangle laid flat at the part's usual map
/// density, centred on its spot on the map (so it keeps the weld's colour there).
pub fn safe_uvs(pos: &[f32], idx: &[u32], uv: &[f32]) -> Vec<[[f64; 2]; 3]> {
    let p = |v: u32| {
        let i = v as usize * 3;
        [pos[i] as f64, pos[i + 1] as f64, pos[i + 2] as f64]
    };
    let t = |v: u32| [uv[v as usize * 2] as f64, uv[v as usize * 2 + 1] as f64];
    let sub = |a: [f64; 3], b: [f64; 3]| [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    let dot = |a: [f64; 3], b: [f64; 3]| a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    let cross = |a: [f64; 3], b: [f64; 3]| [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    let area3 = |a: [f64; 3], b: [f64; 3], c: [f64; 3]| {
        let n = cross(sub(b, a), sub(c, a));
        dot(n, n).sqrt() / 2.0
    };
    let area2 = |a: [f64; 2], b: [f64; 2], c: [f64; 2]| ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])).abs() / 2.0;
    let tris: Vec<&[u32]> = idx.chunks_exact(3).collect();
    // The part's usual map area per 3D area (median of real triangles).
    let mut ratios: Vec<f64> = tris
        .iter()
        .filter_map(|tr| {
            let a = area3(p(tr[0]), p(tr[1]), p(tr[2]));
            (a > 1e-12).then(|| area2(t(tr[0]), t(tr[1]), t(tr[2])) / a)
        })
        .filter(|r| *r > 0.0)
        .collect();
    ratios.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let median = ratios.get(ratios.len() / 2).copied().unwrap_or(0.0);
    let k = median.sqrt(); // map units per 3D unit
    tris.iter()
        .map(|tr| {
            let (a, b, c) = (p(tr[0]), p(tr[1]), p(tr[2]));
            let uv3 = [t(tr[0]), t(tr[1]), t(tr[2])];
            let a3 = area3(a, b, c);
            if k <= 0.0 || a3 <= 1e-12 || area2(uv3[0], uv3[1], uv3[2]) >= 0.1 * median * a3 {
                return uv3;
            }
            // Squashed: lay the triangle flat in its own plane, at density k.
            let e1 = sub(b, a);
            let l1 = dot(e1, e1).sqrt();
            let x = [e1[0] / l1, e1[1] / l1, e1[2] / l1];
            let n = cross(e1, sub(c, a));
            let ln = dot(n, n).sqrt();
            let y = cross([n[0] / ln, n[1] / ln, n[2] / ln], x);
            let cu = [(uv3[0][0] + uv3[1][0] + uv3[2][0]) / 3.0, (uv3[0][1] + uv3[1][1] + uv3[2][1]) / 3.0];
            let m = [(a[0] + b[0] + c[0]) / 3.0, (a[1] + b[1] + c[1]) / 3.0, (a[2] + b[2] + c[2]) / 3.0];
            let flat = |q: [f64; 3]| {
                let d = sub(q, m);
                [cu[0] + k * dot(d, x), cu[1] + k * dot(d, y)]
            };
            [flat(a), flat(b), flat(c)]
        })
        .collect()
}

pub fn soft_edges(pos: &[f32], idx: &[u32], deg: f64) -> Vec<[bool; 3]> {
    let p = |v: u32| {
        let i = v as usize * 3;
        [pos[i] as f64, pos[i + 1] as f64, pos[i + 2] as f64]
    };
    let nrm: Vec<[f64; 3]> = idx
        .chunks_exact(3)
        .map(|t| {
            let (a, b, c) = (p(t[0]), p(t[1]), p(t[2]));
            let u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
            let w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
            let n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
            let l = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt().max(1e-30);
            [n[0] / l, n[1] / l, n[2] / l]
        })
        .collect();
    // Points at the same place count as one (glTF splits them at uv seams).
    let mut same: std::collections::HashMap<[i64; 3], u32> = std::collections::HashMap::new();
    let weld: Vec<u32> = (0..pos.len() as u32 / 3)
        .map(|v| {
            let q = p(v);
            let k = [(q[0] * 1000.0).round() as i64, (q[1] * 1000.0).round() as i64, (q[2] * 1000.0).round() as i64];
            *same.entry(k).or_insert(v)
        })
        .collect();
    let mut edges: std::collections::HashMap<(u32, u32), Vec<usize>> = std::collections::HashMap::new();
    for (ti, t) in idx.chunks_exact(3).enumerate() {
        for k in 0..3 {
            let (a, b) = (weld[t[k] as usize], weld[t[(k + 1) % 3] as usize]);
            edges.entry((a.min(b), a.max(b))).or_default().push(ti);
        }
    }
    let cos = deg.to_radians().cos();
    idx.chunks_exact(3)
        .enumerate()
        .map(|(ti, t)| {
            let mut s = [false; 3];
            for k in 0..3 {
                let (a, b) = (weld[t[k] as usize], weld[t[(k + 1) % 3] as usize]);
                if let Some(fs) = edges.get(&(a.min(b), a.max(b))) {
                    if fs.len() == 2 {
                        let o = if fs[0] == ti { fs[1] } else { fs[0] };
                        let (n, m) = (nrm[ti], nrm[o]);
                        s[k] = n[0] * m[0] + n[1] * m[1] + n[2] * m[2] >= cos;
                    }
                }
            }
            s
        })
        .collect()
}

/// The same on Windows and the Mac (crate::sketchup::load_sdk finds the SDK).
#[cfg(any(windows, target_os = "macos"))]
pub mod sdk {
    use super::*;
    use libloading::{Library, Symbol};
    use std::ffi::{CString, c_char, c_void};

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct Ref {
        ptr: *mut c_void,
    }
    const NULL: Ref = Ref { ptr: std::ptr::null_mut() };
    #[repr(C)]
    struct Point3 {
        x: f64,
        y: f64,
        z: f64,
    }
    #[repr(C)]
    #[derive(Clone, Copy)]
    struct Point2 {
        x: f64,
        y: f64,
    }
    #[repr(C)]
    struct Color {
        r: u8,
        g: u8,
        b: u8,
        a: u8,
    }
    #[repr(C)]
    struct MatInput {
        num_uv: usize,
        uv: [Point2; 4],
        vi: [usize; 4],
        material: Ref,
    }
    type R = i32;
    const INCH: f64 = 25.4;
    /// Edges between neighbours turning less than this are soft and smooth.
    const SOFT_DEG: f64 = 35.0;

    pub fn build(buf: &[u8]) -> Result<Vec<u8>, String> {
        let (h, blob) = parse(buf)?;
        let lib = crate::sketchup::load_sdk()?;
        let _one = crate::sketchup::sdk::ONE.lock().unwrap_or_else(|e| e.into_inner());
        let tmp = std::env::temp_dir().join(format!("simflate-skp-{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0)));
        std::fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
        let out = unsafe { write(&lib, &h, blob, &tmp) };
        let _ = std::fs::remove_dir_all(&tmp);
        out
    }

    /// SketchUp 2021's file format: "versionless" (2021 onward all open it),
    /// so a copy pastes into SketchUp 2021 and 2022 as well as newer ones.
    const SU2021: i32 = 14;

    /// Flat-faced solids (the 3D drawing's own panels, mm) as a .skp file's
    /// bytes: one group per solid, each face a polygon, no material, saved
    /// in SketchUp 2021's format. For Copy (skp_copy.rs).
    pub fn build_faces(solids: &[crate::skp_copy::CopySolid]) -> Result<Vec<u8>, String> {
        let lib = crate::sketchup::load_sdk()?;
        let _one = crate::sketchup::sdk::ONE.lock().unwrap_or_else(|e| e.into_inner());
        let tmp = std::env::temp_dir().join(format!("simflate-skpc-{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0)));
        std::fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
        let out = unsafe { write_faces(&lib, solids, &tmp) };
        let _ = std::fs::remove_dir_all(&tmp);
        out
    }

    unsafe fn write_faces(lib: &Library, solids: &[crate::skp_copy::CopySolid], tmp: &std::path::Path) -> Result<Vec<u8>, String> {
        unsafe {
            macro_rules! sym {
                ($n:literal, $t:ty) => {{
                    let s: Symbol<$t> = lib.get(concat!($n, "\0").as_bytes()).map_err(|e| format!("SketchUp's SDK is missing {} ({e})", $n))?;
                    s
                }};
            }
            let init = sym!("SUInitialize", unsafe extern "C" fn());
            let term = sym!("SUTerminate", unsafe extern "C" fn());
            let model_create = sym!("SUModelCreate", unsafe extern "C" fn(*mut Ref) -> R);
            let model_release = sym!("SUModelRelease", unsafe extern "C" fn(*mut Ref) -> R);
            let model_entities = sym!("SUModelGetEntities", unsafe extern "C" fn(Ref, *mut Ref) -> R);
            let model_save = sym!("SUModelSaveToFileWithVersion", unsafe extern "C" fn(Ref, *const c_char, i32) -> R);
            let group_create = sym!("SUGroupCreate", unsafe extern "C" fn(*mut Ref) -> R);
            let group_name = sym!("SUGroupSetName", unsafe extern "C" fn(Ref, *const c_char) -> R);
            let group_entities = sym!("SUGroupGetEntities", unsafe extern "C" fn(Ref, *mut Ref) -> R);
            let entities_add_group = sym!("SUEntitiesAddGroup", unsafe extern "C" fn(Ref, Ref) -> R);
            let entities_fill = sym!("SUEntitiesFill", unsafe extern "C" fn(Ref, Ref, bool) -> R);
            let gi_create = sym!("SUGeometryInputCreate", unsafe extern "C" fn(*mut Ref) -> R);
            let gi_release = sym!("SUGeometryInputRelease", unsafe extern "C" fn(*mut Ref) -> R);
            let gi_vertices = sym!("SUGeometryInputSetVertices", unsafe extern "C" fn(Ref, usize, *const Point3) -> R);
            let gi_add_face = sym!("SUGeometryInputAddFace", unsafe extern "C" fn(Ref, *mut Ref, *mut usize) -> R);
            let loop_create = sym!("SULoopInputCreate", unsafe extern "C" fn(*mut Ref) -> R);
            let loop_add = sym!("SULoopInputAddVertexIndex", unsafe extern "C" fn(Ref, usize) -> R);
            let gi_inner = sym!("SUGeometryInputFaceAddInnerLoop", unsafe extern "C" fn(Ref, usize, *mut Ref) -> R);
            let gi_edge = sym!("SUGeometryInputAddEdge", unsafe extern "C" fn(Ref, usize, usize, *mut usize) -> R);
            let layer_create = sym!("SULayerCreate", unsafe extern "C" fn(*mut Ref) -> R);
            let layer_name = sym!("SULayerSetName", unsafe extern "C" fn(Ref, *const c_char) -> R);
            let model_add_layers = sym!("SUModelAddLayers", unsafe extern "C" fn(Ref, usize, *const Ref) -> R);
            let group_to_de = sym!("SUGroupToDrawingElement", unsafe extern "C" fn(Ref) -> Ref);
            let de_set_layer = sym!("SUDrawingElementSetLayer", unsafe extern "C" fn(Ref, Ref) -> R);

            let cs = |s: &str| CString::new(s.replace('\0', " ")).unwrap_or_default();
            init();
            let mut model = NULL;
            if model_create(&mut model) != 0 {
                term();
                return Err("SketchUp's SDK couldn't start a model".into());
            }
            let result = (|| -> Result<Vec<u8>, String> {
                let mut root = NULL;
                if model_entities(model, &mut root) != 0 {
                    return Err("SketchUp's SDK couldn't open the model".into());
                }
                // One tag per kind (Simflate Inflate / Rigid / Construction).
                let mut tags: Vec<(String, Ref)> = Vec::new();
                for s in solids {
                    if !s.tag.is_empty() && !tags.iter().any(|(t, _)| *t == s.tag) {
                        let mut l = NULL;
                        if layer_create(&mut l) == 0 {
                            layer_name(l, cs(&s.tag).as_ptr());
                            model_add_layers(model, 1, &l);
                            tags.push((s.tag.clone(), l));
                        }
                    }
                }
                for s in solids {
                    let n = s.verts.len();
                    if s.faces.iter().flatten().any(|&v| v >= n) {
                        return Err(format!("{}: a face points past its corners", s.name));
                    }
                    let pts: Vec<Point3> = s.verts.iter().map(|p| Point3 { x: p[0] / INCH, y: p[1] / INCH, z: p[2] / INCH }).collect();
                    let mut gi = NULL;
                    if gi_create(&mut gi) != 0 {
                        return Err("SketchUp's SDK couldn't take the geometry".into());
                    }
                    gi_vertices(gi, pts.len(), pts.as_ptr());
                    if s.holes.iter().flat_map(|h| &h.1).chain(s.lines.iter().flatten()).any(|&v| v >= n) {
                        return Err(format!("{}: a hole or line points past its corners", s.name));
                    }
                    let mut added: Vec<Option<usize>> = Vec::with_capacity(s.faces.len());
                    for f in &s.faces {
                        if f.len() < 3 {
                            added.push(None);
                            continue;
                        }
                        let mut lp = NULL;
                        loop_create(&mut lp);
                        for &v in f {
                            loop_add(lp, v);
                        }
                        let mut fi = 0usize;
                        added.push((gi_add_face(gi, &mut lp, &mut fi) == 0).then_some(fi));
                    }
                    for (f, hole) in &s.holes {
                        let Some(Some(fi)) = added.get(*f) else { continue };
                        if hole.len() < 3 {
                            continue;
                        }
                        let mut lp = NULL;
                        loop_create(&mut lp);
                        for &v in hole {
                            loop_add(lp, v);
                        }
                        gi_inner(gi, *fi, &mut lp);
                    }
                    for l in &s.lines {
                        let mut ei = 0usize;
                        gi_edge(gi, l[0], l[1], &mut ei);
                    }
                    let mut g = NULL;
                    group_create(&mut g);
                    group_name(g, cs(&s.name).as_ptr());
                    entities_add_group(root, g);
                    if let Some((_, l)) = tags.iter().find(|(t, _)| *t == s.tag) {
                        de_set_layer(group_to_de(g), *l);
                    }
                    let mut ge = NULL;
                    group_entities(g, &mut ge);
                    let r = entities_fill(ge, gi, true);
                    gi_release(&mut gi);
                    if r != 0 {
                        return Err(format!("SketchUp's SDK couldn't build {} (error {r})", s.name));
                    }
                }
                let file = tmp.join("copy.skp");
                let r = model_save(model, cs(&file.to_string_lossy()).as_ptr(), SU2021);
                if r != 0 {
                    return Err(format!("SketchUp's SDK couldn't save the copy (error {r})"));
                }
                std::fs::read(&file).map_err(|e| e.to_string())
            })();
            model_release(&mut model);
            term();
            result
        }
    }

    unsafe fn write(lib: &Library, h: &Header, blob: &[u8], tmp: &std::path::Path) -> Result<Vec<u8>, String> {
        unsafe {
            macro_rules! sym {
                ($n:literal, $t:ty) => {{
                    let s: Symbol<$t> = lib.get(concat!($n, "\0").as_bytes()).map_err(|e| format!("SketchUp's SDK is missing {} ({e})", $n))?;
                    s
                }};
            }
            let init = sym!("SUInitialize", unsafe extern "C" fn());
            let term = sym!("SUTerminate", unsafe extern "C" fn());
            let model_create = sym!("SUModelCreate", unsafe extern "C" fn(*mut Ref) -> R);
            let model_release = sym!("SUModelRelease", unsafe extern "C" fn(*mut Ref) -> R);
            let model_entities = sym!("SUModelGetEntities", unsafe extern "C" fn(Ref, *mut Ref) -> R);
            let model_name = sym!("SUModelSetName", unsafe extern "C" fn(Ref, *const c_char) -> R);
            let model_add_mats = sym!("SUModelAddMaterials", unsafe extern "C" fn(Ref, usize, *const Ref) -> R);
            let model_save = sym!("SUModelSaveToFile", unsafe extern "C" fn(Ref, *const c_char) -> R);
            let mat_create = sym!("SUMaterialCreate", unsafe extern "C" fn(*mut Ref) -> R);
            let mat_name = sym!("SUMaterialSetName", unsafe extern "C" fn(Ref, *const c_char) -> R);
            let mat_color = sym!("SUMaterialSetColor", unsafe extern "C" fn(Ref, *const Color) -> R);
            let mat_texture = sym!("SUMaterialSetTexture", unsafe extern "C" fn(Ref, Ref) -> R);
            let tex_from_file = sym!("SUTextureCreateFromFile", unsafe extern "C" fn(*mut Ref, *const c_char, f64, f64) -> R);
            let group_create = sym!("SUGroupCreate", unsafe extern "C" fn(*mut Ref) -> R);
            let group_name = sym!("SUGroupSetName", unsafe extern "C" fn(Ref, *const c_char) -> R);
            let group_entities = sym!("SUGroupGetEntities", unsafe extern "C" fn(Ref, *mut Ref) -> R);
            let entities_add_group = sym!("SUEntitiesAddGroup", unsafe extern "C" fn(Ref, Ref) -> R);
            let entities_fill = sym!("SUEntitiesFill", unsafe extern "C" fn(Ref, Ref, bool) -> R);
            let gi_create = sym!("SUGeometryInputCreate", unsafe extern "C" fn(*mut Ref) -> R);
            let gi_release = sym!("SUGeometryInputRelease", unsafe extern "C" fn(*mut Ref) -> R);
            let gi_vertices = sym!("SUGeometryInputSetVertices", unsafe extern "C" fn(Ref, usize, *const Point3) -> R);
            let gi_add_face = sym!("SUGeometryInputAddFace", unsafe extern "C" fn(Ref, *mut Ref, *mut usize) -> R);
            let gi_front = sym!("SUGeometryInputFaceSetFrontMaterial", unsafe extern "C" fn(Ref, usize, *const MatInput) -> R);
            let gi_back = sym!("SUGeometryInputFaceSetBackMaterial", unsafe extern "C" fn(Ref, usize, *const MatInput) -> R);
            let loop_create = sym!("SULoopInputCreate", unsafe extern "C" fn(*mut Ref) -> R);
            let loop_add = sym!("SULoopInputAddVertexIndex", unsafe extern "C" fn(Ref, usize) -> R);
            let loop_soft = sym!("SULoopInputEdgeSetSoft", unsafe extern "C" fn(Ref, usize, bool) -> R);
            let loop_smooth = sym!("SULoopInputEdgeSetSmooth", unsafe extern "C" fn(Ref, usize, bool) -> R);

            let cs = |s: &str| CString::new(s.replace('\0', " ")).unwrap_or_default();
            init();
            let mut model = NULL;
            if model_create(&mut model) != 0 {
                term();
                return Err("SketchUp's SDK couldn't start a model".into());
            }
            let result = (|| -> Result<Vec<u8>, String> {
                model_name(model, cs(&h.name).as_ptr());
                // Materials (textured where an image came with it).
                let mut mats = Vec::with_capacity(h.materials.len());
                for (i, m) in h.materials.iter().enumerate() {
                    let mut mr = NULL;
                    if mat_create(&mut mr) != 0 {
                        return Err("SketchUp's SDK couldn't make a material".into());
                    }
                    mat_name(mr, cs(&m.name).as_ptr());
                    mat_color(mr, &Color { r: m.rgba[0], g: m.rgba[1], b: m.rgba[2], a: m.rgba[3] });
                    if let Some(at) = m.png {
                        if let Some(bytes) = blob.get(at[0]..at[0] + at[1]) {
                            let file = tmp.join(format!("{}-{i}.png", m.name.chars().filter(|c| c.is_ascii_alphanumeric()).take(24).collect::<String>()));
                            if std::fs::write(&file, bytes).is_ok() {
                                let mut tex = NULL;
                                let path = cs(&file.to_string_lossy());
                                // One image across the 0..1 uv square.
                                if tex_from_file(&mut tex, path.as_ptr(), 1.0, 1.0) == 0 {
                                    mat_texture(mr, tex);
                                }
                            }
                        }
                    }
                    mats.push(mr);
                }
                if !mats.is_empty() {
                    model_add_mats(model, mats.len(), mats.as_ptr());
                }
                let mut root = NULL;
                if model_entities(model, &mut root) != 0 {
                    return Err("SketchUp's SDK couldn't open the model".into());
                }
                for part in &h.parts {
                    let pos = f32s(blob, part.pos)?;
                    let idx = u32s(blob, part.idx)?;
                    let uv = match part.uv {
                        Some(at) => Some(f32s(blob, at)?),
                        None => None,
                    };
                    let n = pos.len() / 3;
                    if idx.iter().any(|&v| v as usize >= n) {
                        return Err(format!("{}: a triangle points past its corners", part.name));
                    }
                    let soft = soft_edges(&pos, &idx, SOFT_DEG);
                    let tex = uv.as_ref().map(|uv| safe_uvs(&pos, &idx, uv));
                    let pts: Vec<Point3> = pos.chunks_exact(3).map(|p| Point3 { x: p[0] as f64 / INCH, y: p[1] as f64 / INCH, z: p[2] as f64 / INCH }).collect();
                    let mut gi = NULL;
                    if gi_create(&mut gi) != 0 {
                        return Err("SketchUp's SDK couldn't take the geometry".into());
                    }
                    gi_vertices(gi, pts.len(), pts.as_ptr());
                    let mat = mats.get(part.material).copied();
                    for (ti, t) in idx.chunks_exact(3).enumerate() {
                        // Skip triangles with no area (SketchUp refuses them).
                        if t[0] == t[1] || t[1] == t[2] || t[0] == t[2] {
                            continue;
                        }
                        let mut lp = NULL;
                        loop_create(&mut lp);
                        for &v in t {
                            loop_add(lp, v as usize);
                        }
                        for k in 0..3 {
                            if soft[ti][k] {
                                loop_soft(lp, k, true);
                                loop_smooth(lp, k, true);
                            }
                        }
                        let mut fi = 0usize;
                        if gi_add_face(gi, &mut lp, &mut fi) != 0 {
                            continue;
                        }
                        if let Some(m) = mat {
                            let mut mi = MatInput { num_uv: 0, uv: [Point2 { x: 0., y: 0. }; 4], vi: [0; 4], material: m };
                            if let Some(tex) = &tex {
                                mi.num_uv = 3;
                                for k in 0..3 {
                                    // glTF's v runs down the image; SketchUp's up.
                                    mi.uv[k] = Point2 { x: tex[ti][k][0], y: 1.0 - tex[ti][k][1] };
                                    mi.vi[k] = t[k] as usize;
                                }
                            }
                            gi_front(gi, fi, &mi);
                            gi_back(gi, fi, &mi);
                        }
                    }
                    let mut g = NULL;
                    group_create(&mut g);
                    group_name(g, cs(&part.name).as_ptr());
                    entities_add_group(root, g);
                    let mut ge = NULL;
                    group_entities(g, &mut ge);
                    let r = entities_fill(ge, gi, true);
                    gi_release(&mut gi);
                    if r != 0 {
                        return Err(format!("SketchUp's SDK couldn't build {} (error {r})", part.name));
                    }
                }
                let file = tmp.join("out.skp");
                let r = model_save(model, cs(&file.to_string_lossy()).as_ptr());
                if r != 0 {
                    return Err(format!("SketchUp's SDK couldn't save the file (error {r})"));
                }
                std::fs::read(&file).map_err(|e| e.to_string())
            })();
            model_release(&mut model);
            term();
            result
        }
    }
}

/// The parts and materials (one binary buffer, see the top) as a .skp file's bytes.
#[tauri::command]
pub async fn sketchup_build(request: tauri::ipc::Request<'_>) -> Result<tauri::ipc::Response, String> {
    let tauri::ipc::InvokeBody::Raw(buf) = request.body() else {
        return Err("The SketchUp data didn't arrive as bytes".into());
    };
    #[cfg(any(windows, target_os = "macos"))]
    {
        let buf = buf.clone();
        let bytes = tauri::async_runtime::spawn_blocking(move || sdk::build(&buf)).await.map_err(|e| e.to_string())??;
        Ok(tauri::ipc::Response::new(bytes))
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = buf;
        Err("Saving SketchUp files works in the Windows and Mac apps".into())
    }
}

#[cfg(all(test, any(windows, target_os = "macos")))]
mod tests {
    /// A rim triangle squashed flat on the map gets a real mapping at the part's
    /// density; ordinary triangles keep theirs.
    #[test]
    fn squashed_uvs_spread() {
        // Two flat 10 mm triangles mapped 1:100, and one standing 10 mm rim
        // triangle whose map corners lie on one line.
        let pos: [f32; 18] = [0., 0., 0., 10., 0., 0., 0., 10., 0., 10., 10., 0., 10., 0., 0., 0., 10., 0.];
        let uv: [f32; 12] = [0., 0., 0.1, 0., 0., 0.1, 0.1, 0.1, 0.1, 0., 0., 0.1];
        let pos2: Vec<f32> = pos.iter().copied().chain([0., 0., 0., 10., 0., 0., 0., 0., 10.]).collect();
        let uv2: Vec<f32> = uv.iter().copied().chain([0., 0., 0.1, 0., 0.05, 0.]).collect();
        let idx: [u32; 9] = [0, 1, 2, 3, 5, 4, 6, 7, 8];
        let out = super::safe_uvs(&pos2, &idx, &uv2);
        assert_eq!(out[0], [[0., 0.], [0.1f32 as f64, 0.], [0., 0.1f32 as f64]]);
        let a = out[2];
        let area = ((a[1][0] - a[0][0]) * (a[2][1] - a[0][1]) - (a[1][1] - a[0][1]) * (a[2][0] - a[0][0])).abs() / 2.0;
        // 50 mm² at 0.01 per mm: 0.005 map units², allowing for f32 rounding.
        assert!((area - 0.005).abs() < 1e-4, "area {area}");
    }

    /// A box made of 12 triangles, saved and read back with the paste's reader.
    #[test]
    fn box_round_trip() {
        let p: [[f32; 3]; 8] = [[0., 0., 0.], [100., 0., 0.], [100., 50., 0.], [0., 50., 0.], [0., 0., 30.], [100., 0., 30.], [100., 50., 30.], [0., 50., 30.]];
        let t: [[u32; 3]; 12] = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
        let mut blob: Vec<u8> = Vec::new();
        for q in p.iter().flatten() {
            blob.extend_from_slice(&q.to_le_bytes());
        }
        let idx_at = blob.len();
        for v in t.iter().flatten() {
            blob.extend_from_slice(&v.to_le_bytes());
        }
        let header = format!(r#"{{"name":"Test","materials":[{{"name":"Steel","rgba":[200,200,205,255]}}],"parts":[{{"name":"Box","material":0,"pos":[0,24],"idx":[{idx_at},36]}}]}}"#);
        let mut buf = (header.len() as u32).to_le_bytes().to_vec();
        buf.extend_from_slice(header.as_bytes());
        while buf.len() % 4 != 0 {
            buf.push(0);
        }
        buf.extend_from_slice(&blob);
        let skp = super::sdk::build(&buf).expect("built");
        let back = crate::sketchup::sdk::read(&skp).expect("read back");
        // Coplanar triangle pairs: SketchUp may join them into one face (soft edge).
        println!("skp {} bytes, faces read back {}", skp.len(), back.face_count());
        assert!(back.face_count() >= 6, "the box's faces came back");
        let zmax = back.outlines().iter().flatten().map(|q| q[2]).fold(f64::MIN, f64::max);
        assert!((zmax - 30.0).abs() < 1e-3, "height in mm kept: {zmax}");
    }
}
