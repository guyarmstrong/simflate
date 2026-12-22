//! Copy in 3D Draw (Simflate 2.0): picked solids go on the clipboard twice.
//! 1. Simflate's own copy: marked text (JSON of the solids, everything kept),
//!    like the 2D board's copies, so pasting back here loses nothing.
//! 2. A SketchUp copy, so SketchUp's Edit > Paste takes the solids as faces:
//!    Windows: the registered format "Sketchup_Data" = 4 bytes (the copy's
//!    time, Unix seconds, little endian u32, as SketchUp 2022 writes it), then
//!    a whole .skp file (SketchUp 2021 format, mm, one group per solid).
//!    Mac: the pasteboard type `SKETCHUP_MAC_TYPE` (untested, see there).
//! Without SketchUp's SDK only the own copy goes on.

use serde::Deserialize;

/// One solid as flat faces, placed where it sits on the board (mm, Z up).
/// Open panels are left out (SketchUp sees a gap; pasting back closes it
/// with an Open panel again).
#[derive(Deserialize, Default)]
#[serde(default)]
pub struct CopySolid {
    pub name: String,
    pub verts: Vec<[f64; 3]>,
    pub faces: Vec<Vec<usize>>,
    /// The SketchUp tag it goes on (s65: "Simflate Inflate", "Simflate Rigid",
    /// "Simflate Construction"), so it comes back as the same kind. Empty: untagged.
    pub tag: String,
    /// Holes: (face, its corners).
    pub holes: Vec<(usize, Vec<usize>)>,
    /// Loose lines (bars): corner pairs.
    pub lines: Vec<[usize; 2]>,
}

/// "Sketchup_Data" bytes: the copy time, then the .skp file.
#[cfg_attr(not(any(windows, target_os = "macos")), allow(dead_code))]
pub fn payload(skp: &[u8], unix_secs: u32) -> Vec<u8> {
    let mut out = Vec::with_capacity(skp.len() + 4);
    out.extend_from_slice(&unix_secs.to_le_bytes());
    out.extend_from_slice(skp);
    out
}

#[cfg_attr(not(any(windows, target_os = "macos")), allow(dead_code))]
fn now_secs() -> u32 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as u32).unwrap_or(0)
}

/// The SketchUp copy of the solids, or why there isn't one.
#[cfg(any(windows, target_os = "macos"))]
fn sketchup_bytes(solids: &[CopySolid]) -> Result<Vec<u8>, String> {
    if solids.is_empty() {
        return Err("nothing to copy".into());
    }
    crate::skp_write::sdk::build_faces(solids).map(|skp| payload(&skp, now_secs()))
}

#[cfg(windows)]
mod win {
    use clipboard_win::{Clipboard, raw};

    pub fn write(text: &str, sketchup: Option<&[u8]>) -> Result<(), String> {
        let _open = Clipboard::new_attempts(10).map_err(|e| format!("The clipboard is busy ({e})"))?;
        // set_string empties the clipboard first.
        raw::set_string(text).map_err(|e| format!("Could not copy ({e})"))?;
        if let Some(data) = sketchup {
            let f = raw::register_format("Sketchup_Data").ok_or("Could not copy for SketchUp")?;
            raw::set_without_clear(f.get(), data).map_err(|e| format!("Could not copy for SketchUp ({e})"))?;
        }
        Ok(())
    }
}

/// SketchUp for Mac's pasteboard type for its copies (change it here only).
#[cfg(target_os = "macos")]
/// Checked on Steve's Mac (2026-12-09, SketchUp for Mac): a grouped cube
/// copied gives the single pasteboard type below, which decodes to the legacy
/// name "SketchUpData". The data layout inside is assumed as on Windows.
pub const SKETCHUP_MAC_TYPE: &str = "dyn.ah62d4rv4gu8zg45fsvv0uzpukvu1k2k";

#[cfg(target_os = "macos")]
mod mac {
    use objc2_app_kit::NSPasteboard;
    use objc2_foundation::{NSData, NSString};

    #[allow(unused_unsafe)]
    pub fn write(text: &str, sketchup: Option<&[u8]>) -> Result<(), String> {
        unsafe {
            let pb = NSPasteboard::generalPasteboard();
            pb.clearContents();
            if !pb.setString_forType(&NSString::from_str(text), &NSString::from_str("public.utf8-plain-text")) {
                return Err("Could not copy".into());
            }
            if let Some(data) = sketchup {
                // Assumed the same layout as Windows (time, then the .skp): TODO check on a Mac.
                pb.setData_forType(Some(&NSData::with_bytes(data)), &NSString::from_str(super::SKETCHUP_MAC_TYPE));
            }
        }
        Ok(())
    }
}

/// Copy picked solids: `text` is Simflate's own copy, `solids` the faces for
/// SketchUp. Answers whether the SketchUp copy went on too.
#[tauri::command]
pub async fn solids_copy(text: String, solids: Vec<CopySolid>) -> Result<bool, String> {
    #[cfg(any(windows, target_os = "macos"))]
    {
        tauri::async_runtime::spawn_blocking(move || {
            let su = sketchup_bytes(&solids).ok();
            #[cfg(windows)]
            win::write(&text, su.as_deref())?;
            #[cfg(target_os = "macos")]
            mac::write(&text, su.as_deref())?;
            Ok(su.is_some())
        })
        .await
        .map_err(|e| e.to_string())?
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = (text, solids);
        Err("not available".into())
    }
}

/// Scenes' Copy (s72): the raw body is a finished .skp file (the scene's
/// SketchUp export of the picked items); the header `simflate-text` (URI
/// encoded) is Simflate's own marker text. Both go on the clipboard.
#[tauri::command]
pub async fn skp_clip_put(request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(buf) = request.body() else {
        return Err("The SketchUp copy didn't arrive as bytes".into());
    };
    let text = request.headers().get("simflate-text").and_then(|v| v.to_str().ok()).map(unescape).unwrap_or_default();
    #[cfg(any(windows, target_os = "macos"))]
    {
        let data = payload(buf, now_secs());
        tauri::async_runtime::spawn_blocking(move || {
            #[cfg(windows)]
            return win::write(&text, Some(data.as_slice()));
            #[cfg(target_os = "macos")]
            return mac::write(&text, Some(data.as_slice()));
        })
        .await
        .map_err(|e| e.to_string())?
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = (buf, text);
        Err("Copying for SketchUp works in the Windows and Mac apps".into())
    }
}

/// %XX escapes undone (encodeURIComponent's output).
fn unescape(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// 3D Draw's SketchUp export: the items as faces (bytes of a .skp file).
#[tauri::command]
pub async fn solids_skp(solids: Vec<CopySolid>) -> Result<tauri::ipc::Response, String> {
    let bytes = tauri::async_runtime::spawn_blocking(move || crate::skp_write::sdk::build_faces(&solids)).await.map_err(|e| e.to_string())??;
    Ok(tauri::ipc::Response::new(bytes))
}

#[cfg(all(test, any(windows, target_os = "macos")))]
mod tests {
    use super::*;

    /// Faces as sets of corners (mm, rounded), sorted: order-free comparison.
    fn shape(faces: &[Vec<[f64; 3]>]) -> Vec<Vec<[i64; 3]>> {
        let mut out: Vec<Vec<[i64; 3]>> = faces
            .iter()
            .map(|f| {
                let mut c: Vec<[i64; 3]> = f.iter().map(|p| [(p[0] * 100.).round() as i64, (p[1] * 100.).round() as i64, (p[2] * 100.).round() as i64]).collect();
                c.sort();
                c
            })
            .collect();
        out.sort();
        out
    }

    /// A 300 x 200 x 150 box with its top open (left out), placed off the
    /// origin, and a pyramid beside it: the clipboard bytes, read back with
    /// the paste's own reader, give the same faces.
    #[test]
    fn copy_reads_back_through_paste() {
        let b: Vec<[f64; 3]> = vec![[100., 50., 0.], [400., 50., 0.], [400., 250., 0.], [100., 250., 0.], [100., 50., 150.], [400., 50., 150.], [400., 250., 150.], [100., 250., 150.]];
        let box_faces = vec![vec![0, 3, 2, 1], vec![0, 1, 5, 4], vec![1, 2, 6, 5], vec![2, 3, 7, 6], vec![3, 0, 4, 7]];
        let p: Vec<[f64; 3]> = vec![[600., 0., 0.], [800., 0., 0.], [800., 200., 0.], [600., 200., 0.], [700., 100., 250.]];
        let pyr_faces = vec![vec![0, 3, 2, 1], vec![0, 1, 4], vec![1, 2, 4], vec![2, 3, 4], vec![3, 0, 4]];
        let solids = vec![CopySolid { name: "Box 1".into(), verts: b.clone(), faces: box_faces.clone(), ..Default::default() }, CopySolid { name: "Pyramid 1".into(), verts: p.clone(), faces: pyr_faces.clone(), ..Default::default() }];
        let skp = crate::skp_write::sdk::build_faces(&solids).expect("built");
        let data = payload(&skp, 1_796_768_377);
        assert_eq!(&data[..4], &[0x79, 0x82, 0x18, 0x6b], "time first, little endian");
        let back = crate::sketchup::sdk::read(crate::sketchup::skp_of_clip(&data).unwrap()).expect("read back");
        let mut want: Vec<Vec<[f64; 3]>> = box_faces.iter().map(|f| f.iter().map(|&i| b[i]).collect()).collect();
        want.extend(pyr_faces.iter().map(|f| f.iter().map(|&i| p[i]).collect::<Vec<_>>()));
        assert_eq!(back.holed(), 0);
        assert_eq!(shape(&back.outlines()), shape(&want));
        assert_eq!(back.items.len(), 2, "each solid its own item");
        // Saved as SketchUp 2021's format: the header's version reads {21.x}.
        let head: String = skp[..120].chunks_exact(2).map(|c| char::from(c[0])).collect();
        println!("skp {} bytes, header {head:?}", skp.len());
    }

    /// Items keep their kind through SketchUp (s65): a clamp plate with a
    /// hole on "Simflate Rigid" and a bar on "Simflate Construction" come
    /// back on the same tags, the hole and the bar kept.
    #[test]
    fn tags_holes_and_bars_round_trip() {
        let v: Vec<[f64; 3]> = vec![[0., 0., 0.], [400., 0., 0.], [400., 300., 0.], [0., 300., 0.], [150., 100., 0.], [250., 100., 0.], [250., 200., 0.], [150., 200., 0.]];
        let plate = CopySolid { name: "Plate".into(), verts: v, faces: vec![vec![0, 1, 2, 3]], tag: "Simflate Rigid".into(), holes: vec![(0, vec![4, 5, 6, 7])], lines: vec![] };
        let bar = CopySolid { name: "Bar".into(), verts: vec![[0., 0., 50.], [400., 0., 50.]], faces: vec![], tag: "Simflate Construction".into(), holes: vec![], lines: vec![[0, 1]] };
        let skp = crate::skp_write::sdk::build_faces(&[plate, bar]).expect("built");
        let back = crate::sketchup::sdk::read(&skp).expect("read back");
        let tags: Vec<&str> = back.items.iter().map(|i| i.tag.as_str()).collect();
        println!("items {:?}", back.items.iter().map(|i| (&i.name, &i.tag, i.faces.len(), i.lines.len())).collect::<Vec<_>>());
        assert!(tags.contains(&"Simflate Rigid") && tags.contains(&"Simflate Construction"), "tags: {tags:?}");
        assert_eq!(back.holed(), 1, "the hole");
        assert!(back.items.iter().any(|i| i.lines.len() == 1 && i.faces.is_empty()), "the bar");
    }

    /// The real SketchUp 2022 copy (a box with an open face) parses with the
    /// same reader. SU_CLIP=path (default: the sample in Claude's scratchpad).
    #[test]
    fn real_sketchup_copy_parses() {
        let path = std::env::var("SU_CLIP").unwrap_or_else(|_| r"C:\Users\guyke\AppData\Local\Temp\claude\s\344421873063\scratchpad\su_clip.bin".into());
        let Ok(data) = std::fs::read(&path) else {
            println!("no sample at {path}: skipped");
            return;
        };
        let secs = u32::from_le_bytes([data[0], data[1], data[2], data[3]]);
        let got = crate::sketchup::sdk::read(crate::sketchup::skp_of_clip(&data).unwrap()).expect("read");
        println!("time {secs}, faces {}, holed {}", got.face_count(), got.holed());
        assert_eq!(got.face_count(), 5, "a box with one face open");
    }
}
