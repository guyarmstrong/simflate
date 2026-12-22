//! Paste a SketchUp copy into 3D Draw (Simflate 2.0). SketchUp puts what was
//! copied on the clipboard as "Sketchup_Data": 4 bytes, then a whole .skp file.
//! SketchUp's own SDK (SketchUpAPI.dll on Windows, SketchUpAPI.framework on
//! the Mac, loaded when first needed) reads it (or a .skp file opened).
//!
//! What comes back are **items**, as SketchUp itself keeps things apart
//! (Guy, s65): inside one group or component (or loose at the top), faces
//! that share a SketchUp edge are one item; faces that only touch (not
//! intersected) stay apart, as in SketchUp. Lines on no face (loose edges)
//! that meet are one item. Each group / component is listed so the board
//! can keep its items together. Per face edge: soft / smooth (a curved
//! surface's facets) and, for edges drawn with the Arc or Circle tool, the
//! arc's centre and axis. Hidden things and things on hidden tags are left
//! out, as SketchUp shows it. Units mm, placed where they sit.

use serde::Serialize;

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SkpPaste {
    pub items: Vec<SkpItem>,
    /// Groups and components (an item's `group`); `parent` is the one round it.
    pub groups: Vec<SkpGroup>,
    /// Things left out: hidden, or on a hidden tag.
    pub hidden: usize,
}

impl SkpPaste {
    /// Faces in all (tests and notes).
    pub fn face_count(&self) -> usize {
        self.items.iter().map(|i| i.faces.len()).sum()
    }
    /// Every face's outer outline (tests).
    pub fn outlines(&self) -> Vec<Vec<[f64; 3]>> {
        self.items.iter().flat_map(|i| i.faces.iter().map(|f| f.outer.clone())).collect()
    }
    /// Faces with holes (tests and notes).
    pub fn holed(&self) -> usize {
        self.items.iter().flat_map(|i| &i.faces).filter(|f| !f.holes.is_empty()).count()
    }
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SkpGroup {
    pub name: String,
    pub tag: String,
    pub parent: Option<usize>,
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SkpItem {
    /// The group's or component's name ("" for loose geometry at the top).
    pub name: String,
    /// Its tag (SketchUp's layer), "" when untagged.
    pub tag: String,
    /// The group or component it sits in (index into `groups`).
    pub group: Option<usize>,
    pub faces: Vec<SkpFace>,
    /// Loose edges, each as its two ends.
    pub lines: Vec<[[f64; 3]; 2]>,
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SkpFace {
    /// The outer outline, mm.
    pub outer: Vec<[f64; 3]>,
    /// Holes in it, mm.
    pub holes: Vec<Vec<[f64; 3]>>,
    /// Per outer edge (outer[i] to outer[i + 1]).
    pub edges: Vec<SkpEdge>,
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SkpEdge {
    /// Soft or smooth: a fold inside a curved surface, not a seam.
    pub soft: bool,
    /// Drawn with the Arc or Circle tool.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub arc: Option<SkpArc>,
}

#[derive(Serialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub struct SkpArc {
    pub center: [f64; 3],
    /// The arc's axis (unit).
    pub normal: [f64; 3],
    /// The same number on every edge of one arc.
    pub id: u64,
}

/// SketchUp's SDK, the same on Windows and the Mac: a .skp file's bytes in,
/// items out.
#[cfg(any(windows, target_os = "macos"))]
pub(crate) mod sdk {
    use super::{SkpArc, SkpEdge, SkpFace, SkpGroup, SkpItem, SkpPaste};
    use std::collections::HashMap;
    use std::ffi::c_void;
    use std::sync::Mutex;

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
    type M = [f64; 16];
    const ID: M = [1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1.];
    const MM: f64 = 25.4;

    fn mul(a: &M, b: &M) -> M {
        // Column-major: out = a * b.
        let mut o = [0.; 16];
        for c in 0..4 {
            for r in 0..4 {
                o[c * 4 + r] = (0..4).map(|k| a[k * 4 + r] * b[c * 4 + k]).sum();
            }
        }
        o
    }
    fn point(m: &M, p: P3) -> [f64; 3] {
        let x = m[0] * p.x + m[4] * p.y + m[8] * p.z + m[12];
        let y = m[1] * p.x + m[5] * p.y + m[9] * p.z + m[13];
        let z = m[2] * p.x + m[6] * p.y + m[10] * p.z + m[14];
        let w = m[3] * p.x + m[7] * p.y + m[11] * p.z + m[15];
        let w = if w.abs() < 1e-12 { 1. } else { w };
        [x / w * MM, y / w * MM, z / w * MM]
    }
    fn vector(m: &M, p: P3) -> [f64; 3] {
        let v = [m[0] * p.x + m[4] * p.y + m[8] * p.z, m[1] * p.x + m[5] * p.y + m[9] * p.z, m[2] * p.x + m[6] * p.y + m[10] * p.z];
        let l = (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt().max(1e-12);
        [v[0] / l, v[1] / l, v[2] / l]
    }

    type R = i32; // SU_RESULT; 0 is SU_ERROR_NONE.
    type Get = unsafe extern "C" fn(Ref, *mut Ref) -> R;
    type Count = unsafe extern "C" fn(Ref, *mut usize) -> R;
    type List = unsafe extern "C" fn(Ref, usize, *mut Ref, *mut usize) -> R;
    type Cast = unsafe extern "C" fn(Ref) -> Ref;
    type Xf = unsafe extern "C" fn(Ref, *mut M) -> R;
    type Flag = unsafe extern "C" fn(Ref, *mut bool) -> R;
    type Pt = unsafe extern "C" fn(Ref, *mut P3) -> R;

    /// SketchUp's SDK is one model at a time per process (SUInitialize /
    /// SUTerminate): every reader and writer takes this first.
    pub(crate) static ONE: Mutex<()> = Mutex::new(());

    struct Api {
        init: unsafe extern "C" fn(),
        term: unsafe extern "C" fn(),
        create: unsafe extern "C" fn(*mut Ref, *const u8, usize) -> R,
        release: unsafe extern "C" fn(*mut Ref) -> R,
        entities: Get,
        n_faces: Count,
        faces: List,
        n_edges: unsafe extern "C" fn(Ref, bool, *mut usize) -> R,
        edges: unsafe extern "C" fn(Ref, bool, usize, *mut Ref, *mut usize) -> R,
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
        edge_el: Cast,
        group_el: Cast,
        inst_el: Cast,
        hidden: Flag,
        layer: Get,
        layer_visible: Flag,
        layer_name: Get,
        outer: Get,
        n_inner: Count,
        inner: List,
        n_loop_verts: Count,
        loop_verts: List,
        loop_edges: List,
        pos: Pt,
        edge_start: Get,
        edge_end: Get,
        edge_soft: Flag,
        edge_smooth: Flag,
        edge_curve: Get,
        curve_type: unsafe extern "C" fn(Ref, *mut i32) -> R,
        arc_of: Cast,
        arc_center: Pt,
        arc_normal: Pt,
        str_create: unsafe extern "C" fn(*mut Ref) -> R,
        str_release: unsafe extern "C" fn(*mut Ref) -> R,
        str_len: Count,
        str_utf8: unsafe extern "C" fn(Ref, usize, *mut u8, *mut usize) -> R,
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

    fn find(p: &mut [usize], mut i: usize) -> usize {
        while p[i] != i {
            p[i] = p[p[i]];
            i = p[i];
        }
        i
    }
    fn join(p: &mut [usize], a: usize, b: usize) {
        let (a, b) = (find(p, a), find(p, b));
        if a != b {
            p[a.max(b)] = a.min(b);
        }
    }

    struct Reader<'a> {
        api: &'a Api,
        out: SkpPaste,
        /// One number per walk of an entities list (a component placed twice is walked twice).
        walk: u64,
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

        /// Shown in SketchUp (not hidden, its tag shown), and its tag's name.
        fn shown(&self, el: Ref) -> (bool, String) {
            let a = self.api;
            unsafe {
                let mut h = false;
                if (a.hidden)(el, &mut h) == 0 && h {
                    return (false, String::new());
                }
                let mut layer = NULL;
                if (a.layer)(el, &mut layer) != 0 || !layer.ok() {
                    return (true, String::new());
                }
                let mut v = true;
                if (a.layer_visible)(layer, &mut v) == 0 && !v {
                    return (false, String::new());
                }
                let name = self.text(a.layer_name, layer);
                let name = if name == "Layer0" || name == "Untagged" { String::new() } else { name };
                (true, name)
            }
        }

        fn loop_pts(&self, lp: Ref, xf: &M) -> Vec<[f64; 3]> {
            let a = self.api;
            list(a.n_loop_verts, a.loop_verts, lp)
                .into_iter()
                .filter_map(|v| {
                    let mut p = P3::default();
                    (unsafe { (a.pos)(v, &mut p) } == 0).then(|| point(xf, p))
                })
                .collect()
        }

        fn edge_info(&self, e: Ref, xf: &M) -> SkpEdge {
            let a = self.api;
            unsafe {
                let (mut soft, mut smooth) = (false, false);
                (a.edge_soft)(e, &mut soft);
                (a.edge_smooth)(e, &mut smooth);
                let mut arc = None;
                let mut c = NULL;
                if (a.edge_curve)(e, &mut c) == 0 && c.ok() {
                    let mut t = 0;
                    if (a.curve_type)(c, &mut t) == 0 && t == 1 {
                        let ac = (a.arc_of)(c);
                        let (mut ctr, mut nrm) = (P3::default(), P3::default());
                        if ac.ok() && (a.arc_center)(ac, &mut ctr) == 0 && (a.arc_normal)(ac, &mut nrm) == 0 {
                            arc = Some(SkpArc { center: point(xf, ctr), normal: vector(xf, nrm), id: (c.key() as u64) ^ (self.walk << 48) });
                        }
                    }
                }
                SkpEdge { soft: soft || smooth, arc }
            }
        }

        /// One entities list (the model's, a group's or a component's), placed by `xf`.
        fn walk(&mut self, ents: Ref, xf: &M, name: &str, tag: &str, group: Option<usize>, depth: u32) {
            if depth > 16 {
                return;
            }
            self.walk += 1;
            let a = self.api;
            unsafe {
                // Faces, and which SketchUp edges each one uses.
                let mut faces: Vec<SkpFace> = Vec::new();
                let mut face_edges: Vec<Vec<usize>> = Vec::new();
                let mut first_tag = String::new();
                for f in list(a.n_faces, a.faces, ents) {
                    let (show, ftag) = self.shown((a.face_el)(f));
                    if !show {
                        self.out.hidden += 1;
                        continue;
                    }
                    let mut lp = NULL;
                    if (a.outer)(f, &mut lp) != 0 {
                        continue;
                    }
                    let outer = self.loop_pts(lp, xf);
                    let es = list(a.n_loop_verts, a.loop_edges, lp);
                    if outer.len() < 3 {
                        continue;
                    }
                    let edges: Vec<SkpEdge> = (0..outer.len()).map(|i| es.get(i).map(|e| self.edge_info(*e, xf)).unwrap_or_default()).collect();
                    let holes = list(a.n_inner, a.inner, f).into_iter().map(|l| self.loop_pts(l, xf)).filter(|h| h.len() >= 3).collect();
                    let mut keys: Vec<usize> = es.iter().map(|e| e.key()).collect();
                    for l in list(a.n_inner, a.inner, f) {
                        keys.extend(list(a.n_loop_verts, a.loop_edges, l).iter().map(|e| e.key()));
                    }
                    if first_tag.is_empty() {
                        first_tag = ftag;
                    }
                    faces.push(SkpFace { outer, holes, edges });
                    face_edges.push(keys);
                }
                // Faces sharing a SketchUp edge are one item.
                let mut parent: Vec<usize> = (0..faces.len()).collect();
                let mut by_edge: HashMap<usize, usize> = HashMap::new();
                for (fi, keys) in face_edges.iter().enumerate() {
                    for k in keys {
                        match by_edge.get(k) {
                            Some(&o) => join(&mut parent, o, fi),
                            None => {
                                by_edge.insert(*k, fi);
                            }
                        }
                    }
                }
                let item_tag = if tag.is_empty() { first_tag.clone() } else { tag.to_string() };
                let mut parts: Vec<(usize, SkpItem)> = Vec::new();
                for (fi, f) in faces.into_iter().enumerate() {
                    let r = find(&mut parent, fi);
                    let at = match parts.iter().position(|(k, _)| *k == r) {
                        Some(i) => i,
                        None => {
                            parts.push((r, SkpItem { name: name.to_string(), tag: item_tag.clone(), group, ..Default::default() }));
                            parts.len() - 1
                        }
                    };
                    parts[at].1.faces.push(f);
                }
                // Lines on no face: those that meet are one item.
                let mut n = 0;
                let mut lines: Vec<([[f64; 3]; 2], [usize; 2])> = Vec::new();
                if (a.n_edges)(ents, true, &mut n) == 0 && n > 0 {
                    let mut es = vec![NULL; n];
                    let mut got = 0;
                    if (a.edges)(ents, true, n, es.as_mut_ptr(), &mut got) == 0 {
                        es.truncate(got);
                        for e in es {
                            if !self.shown((a.edge_el)(e)).0 {
                                self.out.hidden += 1;
                                continue;
                            }
                            let (mut s, mut t) = (NULL, NULL);
                            let (mut ps, mut pt) = (P3::default(), P3::default());
                            if (a.edge_start)(e, &mut s) == 0 && (a.edge_end)(e, &mut t) == 0 && (a.pos)(s, &mut ps) == 0 && (a.pos)(t, &mut pt) == 0 {
                                lines.push(([point(xf, ps), point(xf, pt)], [s.key(), t.key()]));
                            }
                        }
                    }
                }
                let mut lp: Vec<usize> = (0..lines.len()).collect();
                let mut by_vert: HashMap<usize, usize> = HashMap::new();
                for (li, (_, vs)) in lines.iter().enumerate() {
                    for v in vs {
                        match by_vert.get(v) {
                            Some(&o) => join(&mut lp, o, li),
                            None => {
                                by_vert.insert(*v, li);
                            }
                        }
                    }
                }
                let mut line_parts: Vec<(usize, SkpItem)> = Vec::new();
                for (li, (seg, _)) in lines.into_iter().enumerate() {
                    let r = find(&mut lp, li);
                    let at = match line_parts.iter().position(|(k, _)| *k == r) {
                        Some(i) => i,
                        None => {
                            line_parts.push((r, SkpItem { name: name.to_string(), tag: tag.to_string(), group, ..Default::default() }));
                            line_parts.len() - 1
                        }
                    };
                    line_parts[at].1.lines.push(seg);
                }
                self.out.items.extend(parts.into_iter().map(|(_, i)| i));
                self.out.items.extend(line_parts.into_iter().map(|(_, i)| i));

                for g in list(a.n_groups, a.groups, ents) {
                    let (show, gtag) = self.shown((a.group_el)(g));
                    if !show {
                        self.out.hidden += 1;
                        continue;
                    }
                    let mut m = ID;
                    let mut e = NULL;
                    if (a.group_xf)(g, &mut m) == 0 && (a.group_entities)(g, &mut e) == 0 {
                        let gname = self.text(a.group_name, g);
                        let gname = if gname.is_empty() { "Group".to_string() } else { gname };
                        let gi = self.out.groups.len();
                        self.out.groups.push(SkpGroup { name: gname.clone(), tag: gtag.clone(), parent: group });
                        self.walk(e, &mul(xf, &m), &gname, &gtag, Some(gi), depth + 1);
                    }
                }
                for i in list(a.n_inst, a.insts, ents) {
                    let (show, itag) = self.shown((a.inst_el)(i));
                    if !show {
                        self.out.hidden += 1;
                        continue;
                    }
                    let mut m = ID;
                    let mut d = NULL;
                    let mut e = NULL;
                    if (a.inst_xf)(i, &mut m) == 0 && (a.inst_def)(i, &mut d) == 0 && (a.def_entities)(d, &mut e) == 0 {
                        let iname = self.text(a.inst_name, i);
                        let iname = if iname.is_empty() { self.text(a.def_name, d) } else { iname };
                        let iname = if iname.is_empty() { "Component".to_string() } else { iname };
                        let gi = self.out.groups.len();
                        self.out.groups.push(SkpGroup { name: iname.clone(), tag: itag.clone(), parent: group });
                        self.walk(e, &mul(xf, &m), &iname, &itag, Some(gi), depth + 1);
                    }
                }
            }
        }
    }

    /// One of the SDK's functions (the library stays loaded while it's used).
    unsafe fn sym<T: Copy>(lib: &libloading::Library, name: &str) -> Result<T, String> {
        let n = format!("{name}\0");
        unsafe { lib.get::<T>(n.as_bytes()).map(|s| *s).map_err(|e| format!("SketchUp's reader is missing {name} ({e})")) }
    }

    /// Read a .skp file's bytes into items.
    pub fn read(skp: &[u8]) -> Result<SkpPaste, String> {
        let lib = super::load_sdk()?;
        let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
        unsafe {
            macro_rules! sym {
                ($n:literal) => {
                    sym(&lib, $n)?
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
                n_edges: sym!("SUEntitiesGetNumEdges"),
                edges: sym!("SUEntitiesGetEdges"),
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
                edge_el: sym!("SUEdgeToDrawingElement"),
                group_el: sym!("SUGroupToDrawingElement"),
                inst_el: sym!("SUComponentInstanceToDrawingElement"),
                hidden: sym!("SUDrawingElementGetHidden"),
                layer: sym!("SUDrawingElementGetLayer"),
                layer_visible: sym!("SULayerGetVisibility"),
                layer_name: sym!("SULayerGetName"),
                outer: sym!("SUFaceGetOuterLoop"),
                n_inner: sym!("SUFaceGetNumInnerLoops"),
                inner: sym!("SUFaceGetInnerLoops"),
                n_loop_verts: sym!("SULoopGetNumVertices"),
                loop_verts: sym!("SULoopGetVertices"),
                loop_edges: sym!("SULoopGetEdges"),
                pos: sym!("SUVertexGetPosition"),
                edge_start: sym!("SUEdgeGetStartVertex"),
                edge_end: sym!("SUEdgeGetEndVertex"),
                edge_soft: sym!("SUEdgeGetSoft"),
                edge_smooth: sym!("SUEdgeGetSmooth"),
                edge_curve: sym!("SUEdgeGetCurve"),
                curve_type: sym!("SUCurveGetType"),
                arc_of: sym!("SUArcCurveFromCurve"),
                arc_center: sym!("SUArcCurveGetCenter"),
                arc_normal: sym!("SUArcCurveGetNormal"),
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
                return Err(format!("SketchUp's reader couldn't open the copy (error {r}). Is SketchUp newer than Simflate's reader?"));
            }
            let mut rd = Reader { api: &api, out: SkpPaste::default(), walk: 0 };
            let mut ents = NULL;
            if (api.entities)(model, &mut ents) == 0 {
                rd.walk(ents, &ID, "", "", None, 0);
            }
            (api.release)(&mut model);
            (api.term)();
            Ok(rd.out)
        }
    }
}

/// Windows: the copy is the clipboard format "Sketchup_Data".
#[cfg(windows)]
pub(crate) mod win {
    use super::SkpPaste;
    use clipboard_win::{Clipboard, raw};
    use std::path::PathBuf;

    pub(crate) fn dll_dirs() -> Vec<PathBuf> {
        let mut dirs = Vec::new();
        if let Ok(exe) = std::env::current_exe() {
            if let Some(d) = exe.parent() {
                dirs.push(d.join("sketchup"));
                dirs.push(d.to_path_buf());
            }
        }
        // Running from the source tree (tauri dev).
        dirs.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../vendor/sketchup-sdk/win/binaries/sketchup/x64"));
        dirs
    }

    pub fn available() -> bool {
        let Ok(_open) = Clipboard::new_attempts(10) else { return false };
        raw::register_format("Sketchup_Data").is_some_and(|f| raw::is_format_avail(f.get()))
    }

    /// The .skp file inside the clipboard's SketchUp copy, if any.
    pub fn find() -> Result<Option<Vec<u8>>, String> {
        let data = {
            let _open = Clipboard::new_attempts(10).map_err(|e| format!("The clipboard is busy ({e})"))?;
            let Some(f) = raw::register_format("Sketchup_Data").map(|f| f.get()).filter(|f| raw::is_format_avail(*f)) else {
                return Ok(None);
            };
            let mut out = Vec::new();
            raw::get_vec(f, &mut out).map_err(|e| format!("Couldn't read the SketchUp copy ({e})"))?;
            out
        };
        Ok(Some(super::skp_of_clip(&data)?.to_vec()))
    }

    pub fn paste() -> Result<Option<SkpPaste>, String> {
        match find()? {
            Some(skp) => super::sdk::read(&skp).map(Some),
            None => Ok(None),
        }
    }

}

/// The .skp inside a "Sketchup_Data" copy: 4 bytes (the copy's time, Unix
/// seconds, little endian), then the whole file.
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn skp_of_clip(data: &[u8]) -> Result<&[u8], String> {
    if data.len() < 8 {
        return Err("The SketchUp copy is empty".into());
    }
    Ok(&data[4..])
}

/// Load SketchUp's SDK (Windows: SketchUpAPI.dll, its other DLL beside it).
#[cfg(windows)]
pub(crate) fn load_sdk() -> Result<libloading::Library, String> {
    let dir = dll_dir().ok_or("SketchUp's SDK (SketchUpAPI.dll) isn't installed with Simflate")?;
    // Its other DLL sits beside it: let Windows find it there.
    unsafe { libloading::os::windows::Library::load_with_flags(dir.join("SketchUpAPI.dll"), libloading::os::windows::LOAD_WITH_ALTERED_SEARCH_PATH) }
        .map(libloading::Library::from)
        .map_err(|e| format!("Couldn't load SketchUp's SDK ({e})"))
}

/// Where SketchUp's SDK (SketchUpAPI.dll) sits, if installed.
#[cfg(windows)]
pub(crate) fn dll_dir() -> Option<std::path::PathBuf> {
    win::dll_dirs().into_iter().find(|d| d.join("SketchUpAPI.dll").exists())
}

/// Where SketchUpAPI.framework's library sits on the Mac: inside the app
/// (Contents/Frameworks), or the SDK unzipped in the source tree (dev).
#[cfg(target_os = "macos")]
pub(crate) fn framework_paths() -> Vec<std::path::PathBuf> {
    const LIB: &str = "SketchUpAPI.framework/Versions/A/SketchUpAPI";
    let mut out = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(d) = exe.parent() {
            out.push(d.join("../Frameworks").join(LIB));
        }
    }
    out.push(std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../vendor/sketchup-sdk/mac").join(LIB));
    out
}

/// Can this Mac run the library? SketchUp's Mac SDK (2026) is Apple silicon
/// only; a universal one would run on Intel too.
#[cfg(target_os = "macos")]
fn runs_here(lib: &std::path::Path) -> bool {
    use std::io::Read;
    let mut head = [0u8; 8];
    let Ok(mut f) = std::fs::File::open(lib) else { return false };
    if f.read_exact(&mut head).is_err() {
        return false;
    }
    let magic = u32::from_le_bytes([head[0], head[1], head[2], head[3]]);
    let cpu = u32::from_le_bytes([head[4], head[5], head[6], head[7]]);
    match magic {
        0xfeed_facf => cpu == if cfg!(target_arch = "aarch64") { 0x0100_000c } else { 0x0100_0007 },
        // Universal (fat): every Mac.
        0xbeba_feca | 0xbfba_feca => true,
        _ => false,
    }
}

/// Load SketchUp's SDK (Mac: SketchUpAPI.framework; it finds its own
/// libraries beside it through its rpath, @loader_path/Libraries).
#[cfg(target_os = "macos")]
pub(crate) fn load_sdk() -> Result<libloading::Library, String> {
    let path = framework_paths().into_iter().find(|p| p.exists()).ok_or("SketchUp's SDK (SketchUpAPI.framework) isn't installed with Simflate")?;
    if !runs_here(&path) {
        return Err("SketchUp files need an Apple silicon Mac for now: SketchUp's Mac SDK has no Intel version".into());
    }
    unsafe { libloading::Library::new(&path) }.map_err(|e| format!("Couldn't load SketchUp's SDK ({e})"))
}

/// Mac: SketchUp for Mac's pasteboard type isn't documented. Types naming
/// SketchUp (or skp) are tried first, then any other app's own type (an old
/// style name like "Sketchup_Data" shows up as a "dyn." type), then a copied
/// .skp file. The .skp inside is found by its header.
#[cfg(target_os = "macos")]
pub(crate) mod mac {
    use super::SkpPaste;
    use objc2_app_kit::NSPasteboard;
    use objc2_foundation::NSString;

    /// Every .skp starts with this: FF FE FF 0E, then "SketchUp Model" in UTF-16.
    const SKP_HEAD: &[u8] = b"\xff\xfe\xff\x0eS\0k\0e\0t\0c\0h\0U\0p\0";

    pub(crate) fn skp_in(data: &[u8]) -> Option<&[u8]> {
        data.windows(SKP_HEAD.len()).position(|w| w == SKP_HEAD).map(|i| &data[i..])
    }

    fn named(t: &str) -> bool {
        let t = t.to_lowercase();
        t.contains("sketchup") || t.contains("skp")
    }

    #[allow(unused_unsafe)]
    pub(crate) fn types() -> Vec<String> {
        unsafe { NSPasteboard::generalPasteboard().types().map(|a| a.iter().map(|t| t.to_string()).collect()).unwrap_or_default() }
    }

    #[allow(unused_unsafe)]
    fn data(t: &str) -> Option<Vec<u8>> {
        unsafe { NSPasteboard::generalPasteboard().dataForType(&NSString::from_str(t)).map(|d| d.to_vec()) }
    }

    /// A copied .skp file (Finder), as its path.
    #[allow(unused_unsafe)]
    fn skp_file() -> Option<std::path::PathBuf> {
        let url = unsafe { NSPasteboard::generalPasteboard().stringForType(&NSString::from_str("public.file-url")) }?.to_string();
        let raw = url.strip_prefix("file://")?;
        // Percent-decoded (spaces and accents come as %20, %C3%A9 ...).
        let b = raw.as_bytes();
        let mut out = Vec::with_capacity(b.len());
        let mut i = 0;
        while i < b.len() {
            if b[i] == b'%' && i + 2 < b.len() {
                if let Some(v) = std::str::from_utf8(&b[i + 1..i + 3]).ok().and_then(|h| u8::from_str_radix(h, 16).ok()) {
                    out.push(v);
                    i += 3;
                    continue;
                }
            }
            out.push(b[i]);
            i += 1;
        }
        let path = std::path::PathBuf::from(String::from_utf8(out).ok()?);
        path.extension().is_some_and(|e| e.eq_ignore_ascii_case("skp")).then_some(path)
    }

    /// Types worth looking in: SketchUp's first, then other apps' own types.
    fn candidates() -> Vec<String> {
        let all = types();
        let (mut first, rest): (Vec<String>, Vec<String>) = all.into_iter().partition(|t| named(t));
        first.extend(rest.into_iter().filter(|t| !t.starts_with("public.") && !t.starts_with("com.apple.") && !t.starts_with("NS")));
        first
    }

    pub fn available() -> bool {
        types().iter().any(|t| named(t)) || skp_file().is_some()
    }

    /// The .skp bytes on the pasteboard, if any.
    pub fn find() -> Option<Vec<u8>> {
        for t in candidates() {
            if let Some(d) = data(&t) {
                if let Some(skp) = skp_in(&d) {
                    return Some(skp.to_vec());
                }
                // A SketchUp type without the header where expected: as on Windows, 4 bytes then the file.
                if named(&t) && d.len() > 8 {
                    return Some(d[4..].to_vec());
                }
            }
        }
        skp_file().and_then(|p| std::fs::read(p).ok())
    }

    pub fn paste() -> Result<Option<SkpPaste>, String> {
        match find() {
            Some(skp) => super::sdk::read(&skp).map(Some),
            None => Ok(None),
        }
    }
}

/// Can this build read and write .skp files here (the SDK is with it and runs)?
#[tauri::command]
pub fn sketchup_ready() -> bool {
    #[cfg(windows)]
    return dll_dir().is_some();
    #[cfg(target_os = "macos")]
    return framework_paths().into_iter().find(|p| p.exists()).is_some_and(|p| runs_here(&p));
    #[cfg(not(any(windows, target_os = "macos")))]
    return false;
}

/// Is there a SketchUp copy on the clipboard?
#[tauri::command]
pub fn sketchup_available() -> bool {
    #[cfg(windows)]
    return win::available();
    #[cfg(target_os = "macos")]
    return mac::available();
    #[cfg(not(any(windows, target_os = "macos")))]
    return false;
}

/// The SketchUp copy on the clipboard as face outlines (mm), or none.
#[tauri::command]
pub async fn sketchup_paste() -> Result<Option<SkpPaste>, String> {
    #[cfg(windows)]
    return tauri::async_runtime::spawn_blocking(win::paste).await.map_err(|e| e.to_string())?;
    #[cfg(target_os = "macos")]
    return tauri::async_runtime::spawn_blocking(mac::paste).await.map_err(|e| e.to_string())?;
    #[cfg(not(any(windows, target_os = "macos")))]
    return Ok(None);
}

/// The SketchUp copy on the clipboard as the .skp file's bytes (empty: none).
/// Scenes paste it as a model, with its materials and components (s72).
#[tauri::command]
pub async fn sketchup_clip_skp() -> Result<tauri::ipc::Response, String> {
    #[cfg(windows)]
    let got = tauri::async_runtime::spawn_blocking(win::find).await.map_err(|e| e.to_string())??;
    #[cfg(target_os = "macos")]
    let got = tauri::async_runtime::spawn_blocking(mac::find).await.map_err(|e| e.to_string())?;
    #[cfg(not(any(windows, target_os = "macos")))]
    let got: Option<Vec<u8>> = None;
    Ok(tauri::ipc::Response::new(got.unwrap_or_default()))
}

/// A .skp file opened (its bytes as the raw body) as face outlines (mm).
#[tauri::command]
pub async fn sketchup_read(request: tauri::ipc::Request<'_>) -> Result<SkpPaste, String> {
    let tauri::ipc::InvokeBody::Raw(buf) = request.body() else {
        return Err("The SketchUp file didn't arrive as bytes".into());
    };
    #[cfg(any(windows, target_os = "macos"))]
    {
        let buf = buf.clone();
        tauri::async_runtime::spawn_blocking(move || sdk::read(&buf)).await.map_err(|e| e.to_string())?
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = buf;
        Err("SketchUp files open in the Windows and Mac apps".into())
    }
}

#[cfg(all(test, any(windows, target_os = "macos")))]
mod tests {
    /// SKP=path/to/file.skp cargo test -p blownsim read_skp_file -- --ignored --nocapture
    #[test]
    #[ignore]
    fn read_skp_file() {
        let path = std::env::var("SKP").expect("SKP=file");
        let got = super::sdk::read(&std::fs::read(path).unwrap()).unwrap();
        println!("items {} groups {} faces {} holed {} hidden {}", got.items.len(), got.groups.len(), got.face_count(), got.holed(), got.hidden);
        for it in &got.items {
            let soft = it.faces.iter().flat_map(|f| &f.edges).filter(|e| e.soft).count();
            let arcs = it.faces.iter().flat_map(|f| &f.edges).filter(|e| e.arc.is_some()).count();
            println!("  {:?} tag {:?} group {:?}: {} faces, {} lines, {soft} soft edges, {arcs} arc edges", it.name, it.tag, it.group, it.faces.len(), it.lines.len());
        }
    }
}

#[cfg(all(test, target_os = "macos"))]
mod mac_tests {
    /// Copy a group in SketchUp for Mac first, then:
    /// cargo test -p blownsim pasteboard_from_sketchup -- --ignored --nocapture
    /// Lists the pasteboard types and where the .skp was found.
    #[test]
    #[ignore]
    fn pasteboard_from_sketchup() {
        for t in super::mac::types() {
            println!("type {t}");
        }
        match super::mac::find() {
            Some(skp) => {
                println!(".skp found, {} bytes", skp.len());
                let got = super::sdk::read(&skp).expect("read");
                println!("faces {} holed {}", got.face_count(), got.holed());
            }
            None => println!("no .skp on the pasteboard"),
        }
    }

    #[test]
    fn finds_skp_header() {
        let mut d = vec![1u8, 2, 3, 4];
        d.extend_from_slice(b"\xff\xfe\xff\x0eS\0k\0e\0t\0c\0h\0U\0p\0 \0M\0");
        assert_eq!(super::mac::skp_in(&d).map(|s| s.len()), Some(d.len() - 4));
        assert!(super::mac::skp_in(b"plain text").is_none());
    }
}
