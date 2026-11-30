//! Max height plates, optionally shaped by clamp areas (session 29).
//!
//! Without clamps both plates are infinite flat faces (as before). With clamp
//! areas drawn, each plate takes its side's areas (Top or Both for the top
//! plate, Bottom or Both for the bottom); a side with none drawn stays a full
//! plate. Areas on one plate join together (nested or overlapping); a clamp
//! marked as a hole is cut out of the plates it's on (session 30), so a ring
//! clamp is a clamp and a hole inside it. A side with only holes is a full
//! plate with those holes. The edge of a shaped plate is rounded with its
//! radius: the face lifts away from the sheet over the last `r` of the area.
//! The radius is capped at the widest the area allows (half its widest part):
//! beyond that the face would never reach the sheet.
//!
//! With clamp areas drawn there is one setting, the gap between the two faces,
//! centred on the weld (session 30, Guy: two distances would be false, the
//! sheet finds its own way between the plates). 0 holds the clamped areas
//! flat; more lets them rise that far in all. The offset is only for plain
//! max-height plates.
//!
//! The solvers ask `limits` for each point once a frame: how high (top) and
//! how low (bottom) the plates let it go there (±∞ off a shaped plate).

use glam::DVec3;

use crate::outline::{point_in_polygon, ClampSide, Piece, P2};
use crate::settings::PlateSettings;

/// One plate's shape: its areas (even-odd) and edge radius, in the solver's
/// normalised units.
#[derive(Clone, Debug)]
pub struct PlateShape {
    solid: Vec<Vec<P2>>,
    holes: Vec<Vec<P2>>,
    r: f64,
}

/// Signed distance to a loop's edge: + inside, − outside.
fn signed(p: P2, l: &[P2]) -> f64 {
    let mut d = f64::INFINITY;
    for i in 0..l.len() {
        d = d.min(dist_to_segment(p, l[i], l[(i + 1) % l.len()]));
    }
    if point_in_polygon(p, l) {
        d
    } else {
        -d
    }
}

impl PlateShape {
    /// Distance to the area's edge: + inside, − outside. The areas joined
    /// (largest), the holes taken out (smallest); no areas = a full plate.
    fn depth(&self, p: P2) -> f64 {
        let mut d = if self.solid.is_empty() { f64::INFINITY } else { f64::NEG_INFINITY };
        for l in &self.solid {
            d = d.max(signed(p, l));
        }
        for h in &self.holes {
            d = d.min(-signed(p, h));
        }
        d
    }

    /// Half the widest part of the area (its deepest point), sampled.
    fn widest(&self) -> f64 {
        let pts: Vec<P2> = self.solid.iter().chain(&self.holes).flatten().copied().collect();
        if pts.is_empty() {
            return 0.0;
        }
        let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
        for p in &pts {
            x0 = x0.min(p[0]);
            y0 = y0.min(p[1]);
            x1 = x1.max(p[0]);
            y1 = y1.max(p[1]);
        }
        if self.solid.is_empty() {
            return f64::INFINITY;
        }
        let n = 120;
        let mut best = 0.0f64;
        for i in 0..=n {
            for j in 0..=n {
                let p = [x0 + (x1 - x0) * i as f64 / n as f64, y0 + (y1 - y0) * j as f64 / n as f64];
                best = best.max(self.depth(p));
            }
        }
        best
    }

    /// How far the face stands back at `p`: 0 on the flat face, rising to `r`
    /// round the edge (a quarter circle), None off the plate.
    fn lift(&self, p: P2) -> Option<f64> {
        let s = self.depth(p);
        if s <= 0.0 {
            return None;
        }
        if self.r <= 0.0 || s >= self.r {
            return Some(0.0);
        }
        let u = self.r - s;
        Some(self.r - (self.r * self.r - u * u).max(0.0).sqrt())
    }
}

#[derive(Clone, Debug)]
pub struct Plates {
    /// Flat faces (normalised): bottom below the weld plane, top above.
    pub zb: f64,
    pub zt: f64,
    /// [bottom, top]; None = a full plate.
    pub shape: [Option<PlateShape>; 2],
}

impl Plates {
    /// From the settings and the pieces' clamp areas. `to_local` maps drawing
    /// mm to the solver's normalised units; `scale` is mm per unit.
    pub fn build(p: &PlateSettings, pieces: &[Piece], to_local: impl Fn(P2) -> P2, scale: f64) -> Result<Plates, String> {
        let side = |want: ClampSide, r_mm: f64| {
            let on: Vec<_> = pieces
                .iter()
                .flat_map(|pc| &pc.clamps)
                .filter(|c| (c.side == want || c.side == ClampSide::Both) && c.pts.len() >= 3)
                .collect();
            let local = |hole: bool| on.iter().filter(|c| c.hole == hole).map(|c| c.pts.iter().map(|q| to_local(*q)).collect()).collect::<Vec<Vec<P2>>>();
            let (solid, holes) = (local(false), local(true));
            if solid.is_empty() && holes.is_empty() {
                return None;
            }
            let mut s = PlateShape { solid, holes, r: r_mm.max(0.0) / scale };
            s.r = s.r.min(s.widest());
            Some(s)
        };
        let shape = [side(ClampSide::Bottom, p.bottom_radius_mm), side(ClampSide::Top, p.top_radius_mm)];
        if shape[0].is_some() || shape[1].is_some() {
            let half = p.thickness_mm.max(0.0) / 2.0 / scale;
            return Ok(Plates { zb: -half, zt: half, shape });
        }
        let zt = (p.offset_mm + p.thickness_mm / 2.0) / scale;
        let zb = (p.offset_mm - p.thickness_mm / 2.0) / scale;
        if !(zt > 0.0 && zb < 0.0) {
            return Err("The plates must sit either side of the weld — make the plate gap bigger or the offset smaller".into());
        }
        Ok(Plates { zb, zt, shape })
    }

    /// (lowest, highest) the plates let a point at `p` go.
    pub fn limits(&self, p: DVec3) -> (f64, f64) {
        let xy = [p.x, p.y];
        let bot = match &self.shape[0] {
            None => self.zb,
            Some(s) => s.lift(xy).map_or(f64::NEG_INFINITY, |l| self.zb - l),
        };
        let top = match &self.shape[1] {
            None => self.zt,
            Some(s) => s.lift(xy).map_or(f64::INFINITY, |l| self.zt + l),
        };
        (bot, top)
    }
}

fn dist_to_segment(p: P2, a: P2, b: P2) -> f64 {
    let (dx, dy) = (b[0] - a[0], b[1] - a[1]);
    let l2 = dx * dx + dy * dy;
    let t = if l2 > 0.0 { (((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2).clamp(0.0, 1.0) } else { 0.0 };
    (p[0] - a[0] - t * dx).hypot(p[1] - a[1] - t * dy)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::outline::Clamp;

    fn sq(h: f64) -> Vec<P2> {
        vec![[-h, -h], [h, -h], [h, h], [-h, h]]
    }

    #[test]
    fn shaped_top_full_bottom() {
        let mut pc = Piece::new(sq(100.0));
        pc.clamps.push(Clamp { pts: sq(40.0), side: ClampSide::Top, ..Default::default() });
        // Gap 0 (the offset is ignored with clamps): both faces at the weld.
        let ps = PlateSettings { thickness_mm: 0.0, offset_mm: 5.0, top_radius_mm: 10.0, bottom_radius_mm: 0.0 };
        let pl = Plates::build(&ps, &[pc], |p| p, 1.0).unwrap();
        // Middle: held at the face; off the clamp: free above, bottom plate everywhere.
        assert_eq!(pl.limits(DVec3::new(0.0, 0.0, 0.0)), (0.0, 0.0));
        assert_eq!(pl.limits(DVec3::new(80.0, 0.0, 0.0)), (0.0, f64::INFINITY));
        // Round the edge the face lifts: 5 mm in from a 10 mm fillet's edge.
        let (_, t) = pl.limits(DVec3::new(35.0, 0.0, 0.0));
        assert!(t > 1.0 && t < 10.0, "{t}");
    }

    #[test]
    fn ring_clamp_is_a_clamp_and_a_hole() {
        let mut pc = Piece::new(sq(100.0));
        pc.clamps.push(Clamp { pts: sq(90.0), side: ClampSide::Both, ..Default::default() });
        pc.clamps.push(Clamp { pts: sq(60.0), side: ClampSide::Both, hole: true, ..Default::default() });
        let ps = PlateSettings { thickness_mm: 0.0, offset_mm: 0.0, top_radius_mm: 0.0, bottom_radius_mm: 0.0 };
        let pl = Plates::build(&ps, &[pc], |p| p, 1.0).unwrap();
        assert_eq!(pl.limits(DVec3::new(75.0, 0.0, 0.0)), (0.0, 0.0));
        assert_eq!(pl.limits(DVec3::new(0.0, 0.0, 0.0)), (f64::NEG_INFINITY, f64::INFINITY));
    }

    #[test]
    fn clamp_gap_is_centred_on_the_weld() {
        let mut pc = Piece::new(sq(100.0));
        pc.clamps.push(Clamp { pts: sq(40.0), side: ClampSide::Both, ..Default::default() });
        let ps = PlateSettings { thickness_mm: 20.0, offset_mm: 7.0, top_radius_mm: 0.0, bottom_radius_mm: 0.0 };
        let pl = Plates::build(&ps, &[pc], |p| p, 1.0).unwrap();
        assert_eq!(pl.limits(DVec3::new(0.0, 0.0, 0.0)), (-10.0, 10.0));
    }

    #[test]
    fn nested_areas_join_and_radius_is_capped() {
        // A Both clamp inside a Bottom one: the bottom plate is the big area, not a ring.
        let mut pc = Piece::new(sq(100.0));
        pc.clamps.push(Clamp { pts: sq(90.0), side: ClampSide::Bottom, ..Default::default() });
        pc.clamps.push(Clamp { pts: sq(60.0), side: ClampSide::Both, ..Default::default() });
        let ps = PlateSettings { thickness_mm: 0.0, offset_mm: 0.0, top_radius_mm: 0.0, bottom_radius_mm: 500.0 };
        let pl = Plates::build(&ps, &[pc], |p| p, 1.0).unwrap();
        let (b, t) = pl.limits(DVec3::new(0.0, 0.0, 0.0));
        assert_eq!(t, 0.0);
        // R 500 is capped at half the 180 wide area: the face just reaches the sheet in the middle.
        assert!(b.abs() < 2.0, "{b}");
        // A side with only a hole: a full plate with that hole.
        let mut pc = Piece::new(sq(100.0));
        pc.clamps.push(Clamp { pts: sq(30.0), side: ClampSide::Top, hole: true, ..Default::default() });
        let ps = PlateSettings { thickness_mm: 0.0, offset_mm: 0.0, top_radius_mm: 0.0, bottom_radius_mm: 0.0 };
        let pl = Plates::build(&ps, &[pc], |p| p, 1.0).unwrap();
        assert_eq!(pl.limits(DVec3::new(0.0, 0.0, 0.0)).1, f64::INFINITY);
        assert_eq!(pl.limits(DVec3::new(60.0, 0.0, 0.0)).1, 0.0);
    }
}
