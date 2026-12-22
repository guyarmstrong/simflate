//! SketchUp files (.skp) as scene models (s64, Guy: "scenes able to import
//! SketchUp files natively"). SketchUp's own SDK reads the file; each
//! component (and group) is sent once, as triangles per material, with the
//! list of where its copies sit, so a model of 96 leaves holds 6 leaf shapes
//! (ui/src/state/models.ts builds the three.js objects, sharing them).
//! Hidden things and things on hidden tags are left out, as SketchUp shows it.
//!
//! The answer is one binary buffer: a u32 (little endian) header length, the
//! header as JSON, padding to 4 bytes, then the numbers. Each mesh's `at` is
//! its byte offset into the numbers: positions (f32 x, y, z per point, mm),
//! normals (the same), texture coordinates when `uv` (f32 u, v per point),
//! then triangles (u32 corner indices). Pictures on faces' own materials come
//! from SketchUp's texture writer as PNG bytes (header `textures`), as each
//! face shows them.

#[cfg(any(windows, target_os = "macos"))]
pub(crate) mod sdk {
    use serde::Serialize;
    use std::collections::HashMap;
    use std::ffi::{c_char, c_long, c_void, CString};


    #[repr(C)]
    #[derive(Clone, Copy)]
    struct Ref {
        ptr: *mut c_void,
    }
    const NULL: Ref = Ref { ptr: std::ptr::null_mut() };
    impl Ref {
        fn ok(self) -> bool {
            !self.ptr.is_null()
        }
        fn key(self) -> usize {
            self.ptr as usize
        }
    }
    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    struct P3 {
        x: f64,
        y: f64,
        z: f64,
    }
    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    struct Color {
        r: u8,
        g: u8,
        b: u8,
        a: u8,
    }
    type M = [f64; 16];
    const ID: M = [1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1.];
    type R = i32; // SU_RESULT; 0 is SU_ERROR_NONE.
    type Get = unsafe extern "C" fn(Ref, *mut Ref) -> R;
    type Count = unsafe extern "C" fn(Ref, *mut usize) -> R;
    type List = unsafe extern "C" fn(Ref, usize, *mut Ref, *mut usize) -> R;
    type Cast = unsafe extern "C" fn(Ref) -> Ref;
    type Xf = unsafe extern "C" fn(Ref, *mut M) -> R;
    type Flag = unsafe extern "C" fn(Ref, *mut bool) -> R;
    type Pts = unsafe extern "C" fn(Ref, usize, *mut P3, *mut usize) -> R;
    type Col = unsafe extern "C" fn(Ref, *mut Color) -> R;

    /// SketchUp's SDK is one model at a time per process: the shared lock.
    use crate::sketchup::sdk::ONE;

    struct Api {
        init: unsafe extern "C" fn(),
        term: unsafe extern "C" fn(),
        create: unsafe extern "C" fn(*mut Ref, *const u8, usize) -> R,
        release: unsafe extern "C" fn(*mut Ref) -> R,
        entities: Get,
        n_faces: Count,
        faces: List,
        n_groups: Count,
        groups: List,
        group_entities: Get,
        group_xf: Xf,
        group_name: Get,
        n_inst: Count,
        insts: List,
        inst_def: Get,
        inst_xf: Xf,
        inst_name: Get,
        def_entities: Get,
        def_name: Get,
        face_el: Cast,
        group_el: Cast,
        inst_el: Cast,
        hidden: Flag,
        layer: Get,
        layer_visible: Flag,
        layer_folder: Option<Get>,
        folder_visible: Option<Flag>,
        folder_parent: Option<Get>,
        el_material: Get,
        front: Get,
        back: Get,
        mat_name: Get,
        mat_color: Col,
        mat_use_opacity: Flag,
        mat_opacity: unsafe extern "C" fn(Ref, *mut f64) -> R,
        mat_texture: Get,
        tex_avg: Col,
        mesh_create: unsafe extern "C" fn(*mut Ref, Ref) -> R,
        mesh_release: unsafe extern "C" fn(*mut Ref) -> R,
        mesh_n_tris: Count,
        mesh_n_verts: Count,
        mesh_idx: unsafe extern "C" fn(Ref, usize, *mut usize, *mut usize) -> R,
        mesh_verts: Pts,
        mesh_normals: Pts,
        mesh_create_tw: unsafe extern "C" fn(*mut Ref, Ref, Ref) -> R,
        mesh_front_stq: Pts,
        mesh_back_stq: Pts,
        tw_create: unsafe extern "C" fn(*mut Ref) -> R,
        tw_release: unsafe extern "C" fn(*mut Ref) -> R,
        tw_load_face: unsafe extern "C" fn(Ref, Ref, *mut c_long, *mut c_long) -> R,
        tw_write: unsafe extern "C" fn(Ref, c_long, *const c_char, bool) -> R,
        str_create: unsafe extern "C" fn(*mut Ref) -> R,
        str_release: unsafe extern "C" fn(*mut Ref) -> R,
        str_len: Count,
        str_utf8: unsafe extern "C" fn(Ref, usize, *mut u8, *mut usize) -> R,
    }

    #[derive(Serialize)]
    struct Mat {
        name: String,
        color: [u8; 3],
        alpha: f64,
        /// Its picture (index into the header's textures), or -1.
        texture: i32,
    }
    #[derive(Serialize)]
    struct Tex {
        /// Byte offset and length of the PNG in the numbers (len 0: couldn't be written).
        at: usize,
        len: usize,
    }
    #[derive(Serialize)]
    struct Mesh {
        /// Material index, or -1: the face has none and takes the copy's.
        mat: i32,
        verts: usize,
        tris: usize,
        at: usize,
        /// Texture coordinates (f32 u, v per point) after the normals.
        uv: bool,
    }
    #[derive(Serialize)]
    struct Kid {
        name: String,
        def: usize,
        /// Column major, translation in mm.
        xf: M,
        mat: i32,
    }
    #[derive(Serialize)]
    struct Def {
        name: String,
        meshes: Vec<Mesh>,
        kids: Vec<Kid>,
    }
    #[derive(Serialize)]
    struct Head {
        materials: Vec<Mat>,
        defs: Vec<Def>,
        /// Things left out: hidden, or on a hidden tag.
        hidden: usize,
        faces: usize,
        tris: usize,
        textures: Vec<Tex>,
    }

    const MM: f64 = 25.4; // SketchUp works in inches.

    struct Reader<'a> {
        api: &'a Api,
        defs: Vec<Def>,
        seen: HashMap<usize, usize>,
        mats: Vec<Mat>,
        mat_of: HashMap<usize, i32>,
        /// SketchUp's texture writer: the pictures as each face shows them, with UVs.
        writer: Ref,
        tex_ids: Vec<c_long>,
        mat_tex: HashMap<(usize, c_long), i32>,
        data: Vec<u8>,
        hidden: usize,
        faces: usize,
        tris: usize,
    }

    fn list(n: Count, get: List, of: Ref) -> Vec<Ref> {
        unsafe {
            let mut count = 0;
            if n(of, &mut count) != 0 || count == 0 {
                return Vec::new();
            }
            let mut out = vec![NULL; count];
            let mut got = 0;
            if get(of, count, out.as_mut_ptr(), &mut got) != 0 {
                return Vec::new();
            }
            out.truncate(got);
            out
        }
    }

    /// SketchUp's transform as mm, with any overall scale kept in the last
    /// number folded into the rest.
    fn mm(mut m: M) -> M {
        let w = m[15];
        if w.abs() > 1e-12 && (w - 1.).abs() > 1e-12 && m[3].abs() < 1e-12 && m[7].abs() < 1e-12 && m[11].abs() < 1e-12 {
            for v in m.iter_mut() {
                *v /= w;
            }
        }
        m[12] *= MM;
        m[13] *= MM;
        m[14] *= MM;
        m
    }

    impl Reader<'_> {
        fn text(&self, get: Get, of: Ref) -> String {
            let a = self.api;
            unsafe {
                let mut s = NULL;
                if (a.str_create)(&mut s) != 0 {
                    return String::new();
                }
                let mut out = String::new();
                let mut len = 0;
                if get(of, &mut s) == 0 && (a.str_len)(s, &mut len) == 0 {
                    let mut buf = vec![0u8; len + 1];
                    let mut got = 0;
                    if (a.str_utf8)(s, buf.len(), buf.as_mut_ptr(), &mut got) == 0 {
                        buf.truncate(got.min(len));
                        out = String::from_utf8_lossy(&buf).trim_end_matches('\0').to_string();
                    }
                }
                (a.str_release)(&mut s);
                out
            }
        }

        /// Shown in SketchUp: not hidden, its tag (and the tag's folders) shown.
        fn shown(&self, el: Ref) -> bool {
            let a = self.api;
            unsafe {
                let mut h = false;
                if (a.hidden)(el, &mut h) == 0 && h {
                    return false;
                }
                let mut layer = NULL;
                if (a.layer)(el, &mut layer) != 0 || !layer.ok() {
                    return true;
                }
                let mut v = true;
                if (a.layer_visible)(layer, &mut v) == 0 && !v {
                    return false;
                }
                if let (Some(lf), Some(fv), Some(fp)) = (a.layer_folder, a.folder_visible, a.folder_parent) {
                    let mut f = NULL;
                    let mut depth = 0;
                    if lf(layer, &mut f) == 0 {
                        while f.ok() && depth < 32 {
                            let mut v = true;
                            if fv(f, &mut v) == 0 && !v {
                                return false;
                            }
                            let mut p = NULL;
                            if fp(f, &mut p) != 0 {
                                break;
                            }
                            f = p;
                            depth += 1;
                        }
                    }
                }
                true
            }
        }

        fn material(&mut self, m: Ref) -> i32 {
            if !m.ok() {
                return -1;
            }
            if let Some(&i) = self.mat_of.get(&m.key()) {
                return i;
            }
            let a = self.api;
            let name = self.text(a.mat_name, m);
            let mut c = Color { r: 184, g: 188, b: 194, a: 255 };
            unsafe {
                let mut t = NULL;
                let mut avg = Color::default();
                if (a.mat_texture)(m, &mut t) == 0 && t.ok() && (a.tex_avg)(t, &mut avg) == 0 {
                    c = avg;
                } else {
                    (a.mat_color)(m, &mut c);
                }
                let mut use_op = false;
                let mut op = 1.;
                let alpha = if (a.mat_use_opacity)(m, &mut use_op) == 0 && use_op && (a.mat_opacity)(m, &mut op) == 0 { op.clamp(0., 1.) } else { 1. };
                let i = self.mats.len() as i32;
                self.mats.push(Mat { name, color: [c.r, c.g, c.b], alpha, texture: -1 });
                self.mat_of.insert(m.key(), i);
                i
            }
        }

        /// A textured material as one face shows its picture (the writer's id).
        fn material_tex(&mut self, m: Ref, id: c_long) -> i32 {
            if let Some(&i) = self.mat_tex.get(&(m.key(), id)) {
                return i;
            }
            let base = self.material(m);
            let (name, alpha) = (self.mats[base as usize].name.clone(), self.mats[base as usize].alpha);
            let t = match self.tex_ids.iter().position(|&x| x == id) {
                Some(t) => t,
                None => {
                    self.tex_ids.push(id);
                    self.tex_ids.len() - 1
                }
            };
            let i = self.mats.len() as i32;
            // White under the picture: its own colours show as they are.
            self.mats.push(Mat { name, color: [255, 255, 255], alpha, texture: t as i32 });
            self.mat_tex.insert((m.key(), id), i);
            i
        }

        /// One set of entities (the model, a group, a component) as a def,
        /// read once however many copies there are.
        fn def(&mut self, ents: Ref, name: String, depth: u32) -> usize {
            if let Some(&i) = self.seen.get(&ents.key()) {
                return i;
            }
            let i = self.defs.len();
            self.defs.push(Def { name, meshes: Vec::new(), kids: Vec::new() });
            self.seen.insert(ents.key(), i);
            if depth > 32 {
                return i;
            }
            let a = self.api;
            // Faces, gathered per material: (mat, positions, normals, uvs, indices).
            let mut by_mat: Vec<(i32, Vec<f32>, Vec<f32>, Vec<f32>, Vec<u32>)> = Vec::new();
            for f in list(a.n_faces, a.faces, ents) {
                let el = unsafe { (a.face_el)(f) };
                if !self.shown(el) {
                    self.hidden += 1;
                    continue;
                }
                let mut m = NULL;
                let mut front = true;
                unsafe {
                    if (a.front)(f, &mut m) != 0 || !m.ok() {
                        m = NULL;
                        front = false;
                        if (a.back)(f, &mut m) != 0 {
                            m = NULL;
                        }
                    }
                }
                // A picture on the face's own material: SketchUp's texture writer
                // gives it as this face shows it, and the face's UVs.
                let mut tex: c_long = 0;
                unsafe {
                    let mut t = NULL;
                    if m.ok() && self.writer.ok() && (a.mat_texture)(m, &mut t) == 0 && t.ok() {
                        let (mut fi, mut bi): (c_long, c_long) = (0, 0);
                        if (a.tw_load_face)(self.writer, f, &mut fi, &mut bi) == 0 {
                            tex = if front { fi } else { bi };
                        }
                    }
                }
                let mat = if tex != 0 { self.material_tex(m, tex) } else { self.material(m) };
                unsafe {
                    let mut h = NULL;
                    let made = if tex != 0 { (a.mesh_create_tw)(&mut h, f, self.writer) } else { (a.mesh_create)(&mut h, f) };
                    if made != 0 {
                        continue;
                    }
                    let (mut nv, mut nt) = (0, 0);
                    (a.mesh_n_verts)(h, &mut nv);
                    (a.mesh_n_tris)(h, &mut nt);
                    if nv >= 3 && nt > 0 {
                        let mut pts = vec![P3::default(); nv];
                        let mut nor = vec![P3::default(); nv];
                        let mut idx = vec![0usize; nt * 3];
                        let (mut g1, mut g2, mut g3) = (0, 0, 0);
                        if (a.mesh_verts)(h, nv, pts.as_mut_ptr(), &mut g1) == 0
                            && (a.mesh_normals)(h, nv, nor.as_mut_ptr(), &mut g2) == 0
                            && (a.mesh_idx)(h, nt * 3, idx.as_mut_ptr(), &mut g3) == 0
                        {
                            let mut stq = Vec::new();
                            if tex != 0 {
                                stq = vec![P3::default(); nv];
                                let mut g4 = 0;
                                let get = if front { a.mesh_front_stq } else { a.mesh_back_stq };
                                if get(h, nv, stq.as_mut_ptr(), &mut g4) != 0 || g4 < g1 {
                                    stq = vec![P3 { x: 0., y: 0., z: 1. }; nv];
                                }
                            }
                            let slot = match by_mat.iter().position(|b| b.0 == mat) {
                                Some(s) => s,
                                None => {
                                    by_mat.push((mat, Vec::new(), Vec::new(), Vec::new(), Vec::new()));
                                    by_mat.len() - 1
                                }
                            };
                            let b = &mut by_mat[slot];
                            let base = (b.1.len() / 3) as u32;
                            for p in &pts[..g1] {
                                b.1.extend([(p.x * MM) as f32, (p.y * MM) as f32, (p.z * MM) as f32]);
                            }
                            for k in 0..g1 {
                                let n = nor.get(k).copied().unwrap_or_default();
                                b.2.extend([n.x as f32, n.y as f32, n.z as f32]);
                            }
                            for p in stq.iter().take(g1) {
                                let q = if p.z.abs() > 1e-12 { p.z } else { 1. };
                                b.3.extend([(p.x / q) as f32, (p.y / q) as f32]);
                            }
                            for &k in &idx[..g3 - g3 % 3] {
                                b.4.push(base + k as u32);
                            }
                            self.faces += 1;
                            self.tris += g3 / 3;
                        }
                    }
                    (a.mesh_release)(&mut h);
                }
            }
            let mut kids = Vec::new();
            for g in list(a.n_groups, a.groups, ents) {
                let el = unsafe { (a.group_el)(g) };
                if !self.shown(el) {
                    self.hidden += 1;
                    continue;
                }
                let mut xf = ID;
                let mut e = NULL;
                let mut m = NULL;
                unsafe {
                    if (a.group_xf)(g, &mut xf) != 0 || (a.group_entities)(g, &mut e) != 0 {
                        continue;
                    }
                    if (a.el_material)(el, &mut m) != 0 {
                        m = NULL;
                    }
                }
                let name = self.text(a.group_name, g);
                let name = if name.is_empty() { "Group".to_string() } else { name };
                let mat = self.material(m);
                let def = self.def(e, name.clone(), depth + 1);
                kids.push(Kid { name, def, xf: mm(xf), mat });
            }
            for c in list(a.n_inst, a.insts, ents) {
                let el = unsafe { (a.inst_el)(c) };
                if !self.shown(el) {
                    self.hidden += 1;
                    continue;
                }
                let mut xf = ID;
                let mut d = NULL;
                let mut e = NULL;
                let mut m = NULL;
                unsafe {
                    if (a.inst_xf)(c, &mut xf) != 0 || (a.inst_def)(c, &mut d) != 0 || (a.def_entities)(d, &mut e) != 0 {
                        continue;
                    }
                    if (a.el_material)(el, &mut m) != 0 {
                        m = NULL;
                    }
                }
                let def_name = self.text(a.def_name, d);
                let own = self.text(a.inst_name, c);
                let mat = self.material(m);
                let def = self.def(e, def_name.clone(), depth + 1);
                kids.push(Kid { name: if own.is_empty() { def_name } else { own }, def, xf: mm(xf), mat });
            }
            let mut meshes = Vec::new();
            for (mat, pos, nor, uv, idx) in by_mat {
                let at = self.data.len();
                let has_uv = !uv.is_empty() && uv.len() / 2 == pos.len() / 3;
                for v in pos.iter().chain(nor.iter()).chain(uv.iter().filter(|_| has_uv)) {
                    self.data.extend_from_slice(&v.to_le_bytes());
                }
                for v in &idx {
                    self.data.extend_from_slice(&v.to_le_bytes());
                }
                meshes.push(Mesh { mat, verts: pos.len() / 3, tris: idx.len() / 3, at, uv: has_uv });
            }
            self.defs[i].meshes = meshes;
            self.defs[i].kids = kids;
            i
        }
    }

    /// One of the SDK's functions (the library stays loaded while it's used).
    unsafe fn sym<T: Copy>(lib: &libloading::Library, name: &str) -> Result<T, String> {
        let n = format!("{name}\0");
        unsafe { lib.get::<T>(n.as_bytes()).map(|s| *s).map_err(|e| format!("SketchUp's reader is missing {name} ({e})")) }
    }

    /// A .skp file's bytes as the buffer described at the top.
    pub fn read(skp: &[u8]) -> Result<Vec<u8>, String> {
        let lib = crate::sketchup::load_sdk()?;
        let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
        unsafe {
            macro_rules! sym {
                ($n:literal) => {
                    sym(&lib, $n)?
                };
            }
            macro_rules! opt {
                ($n:literal) => {
                    sym(&lib, $n).ok()
                };
            }
            let api = Api {
                init: sym!("SUInitialize"),
                term: sym!("SUTerminate"),
                create: sym!("SUModelCreateFromBuffer"),
                release: sym!("SUModelRelease"),
                entities: sym!("SUModelGetEntities"),
                n_faces: sym!("SUEntitiesGetNumFaces"),
                faces: sym!("SUEntitiesGetFaces"),
                n_groups: sym!("SUEntitiesGetNumGroups"),
                groups: sym!("SUEntitiesGetGroups"),
                group_entities: sym!("SUGroupGetEntities"),
                group_xf: sym!("SUGroupGetTransform"),
                group_name: sym!("SUGroupGetName"),
                n_inst: sym!("SUEntitiesGetNumInstances"),
                insts: sym!("SUEntitiesGetInstances"),
                inst_def: sym!("SUComponentInstanceGetDefinition"),
                inst_xf: sym!("SUComponentInstanceGetTransform"),
                inst_name: sym!("SUComponentInstanceGetName"),
                def_entities: sym!("SUComponentDefinitionGetEntities"),
                def_name: sym!("SUComponentDefinitionGetName"),
                face_el: sym!("SUFaceToDrawingElement"),
                group_el: sym!("SUGroupToDrawingElement"),
                inst_el: sym!("SUComponentInstanceToDrawingElement"),
                hidden: sym!("SUDrawingElementGetHidden"),
                layer: sym!("SUDrawingElementGetLayer"),
                layer_visible: sym!("SULayerGetVisibility"),
                layer_folder: opt!("SULayerGetParentLayerFolder"),
                folder_visible: opt!("SULayerFolderGetVisibility"),
                folder_parent: opt!("SULayerFolderGetParentLayerFolder"),
                el_material: sym!("SUDrawingElementGetMaterial"),
                front: sym!("SUFaceGetFrontMaterial"),
                back: sym!("SUFaceGetBackMaterial"),
                mat_name: sym!("SUMaterialGetName"),
                mat_color: sym!("SUMaterialGetColor"),
                mat_use_opacity: sym!("SUMaterialGetUseOpacity"),
                mat_opacity: sym!("SUMaterialGetOpacity"),
                mat_texture: sym!("SUMaterialGetTexture"),
                tex_avg: sym!("SUTextureGetAverageColor"),
                mesh_create: sym!("SUMeshHelperCreate"),
                mesh_release: sym!("SUMeshHelperRelease"),
                mesh_n_tris: sym!("SUMeshHelperGetNumTriangles"),
                mesh_n_verts: sym!("SUMeshHelperGetNumVertices"),
                mesh_idx: sym!("SUMeshHelperGetVertexIndices"),
                mesh_verts: sym!("SUMeshHelperGetVertices"),
                mesh_normals: sym!("SUMeshHelperGetNormals"),
                mesh_create_tw: sym!("SUMeshHelperCreateWithTextureWriter"),
                mesh_front_stq: sym!("SUMeshHelperGetFrontSTQCoords"),
                mesh_back_stq: sym!("SUMeshHelperGetBackSTQCoords"),
                tw_create: sym!("SUTextureWriterCreate"),
                tw_release: sym!("SUTextureWriterRelease"),
                tw_load_face: sym!("SUTextureWriterLoadFace"),
                tw_write: sym!("SUTextureWriterWriteTexture"),
                str_create: sym!("SUStringCreate"),
                str_release: sym!("SUStringRelease"),
                str_len: sym!("SUStringGetUTF8Length"),
                str_utf8: sym!("SUStringGetUTF8"),
            };
            (api.init)();
            let mut model = NULL;
            let r = (api.create)(&mut model, skp.as_ptr(), skp.len());
            if r != 0 {
                (api.term)();
                return Err(format!("SketchUp's reader couldn't open the file (error {r}). Is it from a newer SketchUp than Simflate's reader?"));
            }
            let mut writer = NULL;
            if (api.tw_create)(&mut writer) != 0 {
                writer = NULL;
            }
            let mut rd = Reader { api: &api, defs: Vec::new(), seen: HashMap::new(), mats: Vec::new(), mat_of: HashMap::new(), writer, tex_ids: Vec::new(), mat_tex: HashMap::new(), data: Vec::new(), hidden: 0, faces: 0, tris: 0 };
            let mut ents = NULL;
            if (api.entities)(model, &mut ents) == 0 {
                rd.def(ents, String::new(), 0);
            }
            // The pictures, as PNG (written by the SDK to a passing file, read back).
            let mut textures = Vec::new();
            for &id in &rd.tex_ids {
                let path = std::env::temp_dir().join(format!("simflate-skp-{}-{}.png", std::process::id(), id));
                let mut got = None;
                if let Ok(c) = CString::new(path.to_string_lossy().as_bytes()) {
                    if (api.tw_write)(writer, id, c.as_ptr(), false) == 0 {
                        got = std::fs::read(&path).ok();
                    }
                }
                let _ = std::fs::remove_file(&path);
                match got {
                    Some(b) => {
                        textures.push(Tex { at: rd.data.len(), len: b.len() });
                        rd.data.extend_from_slice(&b);
                    }
                    None => textures.push(Tex { at: 0, len: 0 }),
                }
            }
            if writer.ok() {
                (api.tw_release)(&mut writer);
            }
            (api.release)(&mut model);
            (api.term)();
            let head = Head { materials: rd.mats, defs: rd.defs, hidden: rd.hidden, faces: rd.faces, tris: rd.tris, textures };
            let json = serde_json::to_vec(&head).map_err(|e| e.to_string())?;
            let mut out = Vec::with_capacity(8 + json.len() + rd.data.len());
            out.extend_from_slice(&(json.len() as u32).to_le_bytes());
            out.extend_from_slice(&json);
            while out.len() % 4 != 0 {
                out.push(b' ');
            }
            out.extend_from_slice(&rd.data);
            Ok(out)
        }
    }
}

/// A .skp file (its bytes as the raw body) as a scene model: the buffer above.
#[tauri::command]
pub async fn sketchup_model(request: tauri::ipc::Request<'_>) -> Result<tauri::ipc::Response, String> {
    let tauri::ipc::InvokeBody::Raw(buf) = request.body() else {
        return Err("The SketchUp file didn't arrive as bytes".into());
    };
    #[cfg(any(windows, target_os = "macos"))]
    {
        let buf = buf.clone();
        let out = tauri::async_runtime::spawn_blocking(move || sdk::read(&buf)).await.map_err(|e| e.to_string())??;
        Ok(tauri::ipc::Response::new(out))
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = buf;
        Err("SketchUp files open in the Windows and Mac apps".into())
    }
}

#[cfg(all(test, any(windows, target_os = "macos")))]
mod tests {
    /// SKP=path/to/file.skp cargo test -p blownsim read_skp_model -- --ignored --nocapture
    #[test]
    #[ignore]
    fn read_skp_model() {
        let path = std::env::var("SKP").expect("SKP=file");
        let t = std::time::Instant::now();
        let out = super::sdk::read(&std::fs::read(path).unwrap()).unwrap();
        let n = u32::from_le_bytes(out[..4].try_into().unwrap()) as usize;
        if let Ok(o) = std::env::var("SKP_OUT") {
            std::fs::write(o, &out).unwrap();
        }
        let head: serde_json::Value = serde_json::from_slice(&out[4..4 + n]).unwrap();
        let defs = head["defs"].as_array().unwrap();
        println!("{} ms, {} bytes, {} defs, {} materials, {} textures {:?}, faces {} tris {} hidden {}", t.elapsed().as_millis(), out.len(), defs.len(), head["materials"].as_array().unwrap().len(), head["textures"].as_array().unwrap().len(), head["textures"].as_array().unwrap().iter().map(|t| t["len"].as_u64().unwrap_or(0)).collect::<Vec<_>>(), head["faces"], head["tris"], head["hidden"]);
        for d in defs.iter().take(12) {
            println!("  {:?}: {} meshes, {} kids", d["name"].as_str().unwrap_or(""), d["meshes"].as_array().unwrap().len(), d["kids"].as_array().unwrap().len());
        }
    }
}
