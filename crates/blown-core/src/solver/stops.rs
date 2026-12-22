//! Clamps in 3D (Guy, s65): Rigid items not part of the steel. The steel
//! stops on them: it touches, slides along and lifts off, and never passes
//! through. Faces are triangles, bars are segments; both in the solver's own
//! units (mm moved by the run's centre, divided by its scale).
//!
//! Each point keeps the side of every face it started on: after each step a
//! point that came within `gap` of a face (or went through it) is put back
//! `gap` off it on its own side, along the face's normal, so it slides. Bars
//! are kept `gap` from the steel's edges (not only its points), so a bar
//! between two points still holds the edge between them.

use glam::DVec3;
use std::collections::HashMap;

pub(crate) struct Stops {
    tris: Vec<[DVec3; 3]>,
    normals: Vec<DVec3>,
    segs: Vec<[DVec3; 2]>,
    gap: f64,
    cell: f64,
    /// The steel's edges (point pairs), for bars.
    edges: Vec<[u32; 2]>,
    /// Everything (and the bars alone), padded by their reach: points outside are skipped fast.
    all_box: (DVec3, DVec3),
    bar_box: (DVec3, DVec3),
    /// Cell → faces (index) and bars (index + tris.len()).
    grid: HashMap<(i32, i32, i32), Vec<u32>>,
    /// Each point where it was after the last check (its side of every face).
    last: Vec<DVec3>,
}

impl Stops {
    pub(crate) fn new(tris_mm: &[[[f64; 3]; 3]], segs_mm: &[[[f64; 3]; 2]], to_sim: impl Fn([f64; 3]) -> DVec3, gap: f64, spacing: f64, pos: &[DVec3], mesh_tris: &[[u32; 3]]) -> Option<Stops> {
        let mut tris = Vec::new();
        let mut normals = Vec::new();
        for t in tris_mm {
            let p = [to_sim(t[0]), to_sim(t[1]), to_sim(t[2])];
            let n = (p[1] - p[0]).cross(p[2] - p[0]);
            if n.length() < 1e-12 {
                continue;
            }
            tris.push(p);
            normals.push(n.normalize());
        }
        let segs: Vec<[DVec3; 2]> = segs_mm.iter().map(|s| [to_sim(s[0]), to_sim(s[1])]).filter(|s| (s[1] - s[0]).length() > 1e-9).collect();
        if tris.is_empty() && segs.is_empty() {
            return None;
        }
        // Cells a few mesh spacings wide, but never so many that a big plate fills thousands.
        let (mut lo, mut hi) = (DVec3::splat(f64::MAX), DVec3::splat(f64::MIN));
        for p in tris.iter().flatten().chain(segs.iter().flatten()) {
            lo = lo.min(*p);
            hi = hi.max(*p);
        }
        let cell = (4.0 * spacing).max((hi - lo).max_element() / 48.0).max(1e-6);
        let mut edges = Vec::new();
        if !segs.is_empty() {
            let mut seen = std::collections::HashSet::new();
            for t in mesh_tris {
                for k in 0..3 {
                    let (a, b) = (t[k].min(t[(k + 1) % 3]), t[k].max(t[(k + 1) % 3]));
                    if seen.insert((a, b)) {
                        edges.push([a, b]);
                    }
                }
            }
        }
        let pad = |lo: DVec3, hi: DVec3, r: f64| (lo - DVec3::splat(r), hi + DVec3::splat(r));
        let (mut blo, mut bhi) = (DVec3::splat(f64::MAX), DVec3::splat(f64::MIN));
        for p in segs.iter().flatten() {
            blo = blo.min(*p);
            bhi = bhi.max(*p);
        }
        let all_box = pad(lo, hi, gap + 1.5 * spacing);
        let bar_box = pad(blo, bhi, gap + 1.5 * spacing);
        let mut s = Stops { tris, normals, segs, gap, cell, edges, all_box, bar_box, grid: HashMap::new(), last: pos.to_vec() };
        let reach = s.gap;
        // Bars: an edge's middle can be half an edge (plus the step) away while the edge touches.
        let bar_reach = s.gap + 1.5 * spacing;
        for k in 0..s.tris.len() {
            let t = s.tris[k];
            s.insert(t[0].min(t[1]).min(t[2]) - DVec3::splat(reach), t[0].max(t[1]).max(t[2]) + DVec3::splat(reach), k as u32);
        }
        let nt = s.tris.len() as u32;
        for k in 0..s.segs.len() {
            let g = s.segs[k];
            s.insert(g[0].min(g[1]) - DVec3::splat(bar_reach), g[0].max(g[1]) + DVec3::splat(bar_reach), nt + k as u32);
        }
        Some(s)
    }

    pub(crate) fn gap(&self) -> f64 {
        self.gap
    }

    fn key(&self, p: DVec3) -> (i32, i32, i32) {
        ((p.x / self.cell).floor() as i32, (p.y / self.cell).floor() as i32, (p.z / self.cell).floor() as i32)
    }

    fn insert(&mut self, lo: DVec3, hi: DVec3, id: u32) {
        let (a, b) = (self.key(lo), self.key(hi));
        for x in a.0..=b.0 {
            for y in a.1..=b.1 {
                for z in a.2..=b.2 {
                    self.grid.entry((x, y, z)).or_default().push(id);
                }
            }
        }
    }

    /// Put points back on their own side of every face and off every bar.
    /// `free[i]` false: a held point (left alone). Returns the points touching.
    pub(crate) fn project(&mut self, pos: &mut [DVec3], free: impl Fn(usize) -> bool, touching: &mut [bool]) {
        let nt = self.tris.len() as u32;
        let mut seen: Vec<u32> = Vec::new();
        for i in 0..pos.len() {
            if !free(i) {
                self.last[i] = pos[i];
                continue;
            }
            let q = self.last[i];
            let mut p = pos[i];
            let mut hit = false;
            // The cells the step went through (both ends are enough: a step is
            // far shorter than a cell).
            seen.clear();
            for c in [self.key(q), self.key(p)] {
                if let Some(ids) = self.grid.get(&c) {
                    for &id in ids {
                        if !seen.contains(&id) {
                            seen.push(id);
                        }
                    }
                }
            }
            for &id in &seen {
                if id < nt {
                    let t = self.tris[id as usize];
                    let n = self.normals[id as usize];
                    let d0 = n.dot(q - t[0]);
                    let d1 = n.dot(p - t[0]);
                    let side = if d0 >= 0.0 { 1.0 } else { -1.0 };
                    if side * d1 >= self.gap {
                        continue;
                    }
                    // Only over the face itself (a little past its edges).
                    let foot = p - n * d1;
                    if !inside(foot, t, n, self.gap) {
                        continue;
                    }
                    // Started inside the gap (drawn touching): only stop it going further.
                    let want = if side * d0 < self.gap { (side * d0).max(0.0) } else { self.gap };
                    if side * d1 < want {
                        p += n * (side * want - d1);
                        hit = true;
                    }
                } else {
                    let g = self.segs[(id - nt) as usize];
                    let c = closest(g, p);
                    let v = p - c;
                    let r = v.length();
                    if r >= self.gap {
                        continue;
                    }
                    // Out along the side it came from.
                    let cq = closest(g, q);
                    let mut dir = q - cq;
                    if dir.length() < 1e-12 {
                        dir = v;
                    }
                    let axis = (g[1] - g[0]).normalize();
                    dir -= axis * axis.dot(dir);
                    if dir.length() < 1e-12 {
                        continue;
                    }
                    p = c + dir.normalize() * self.gap;
                    hit = true;
                }
            }
            pos[i] = p;
            if hit {
                touching[i] = true;
            }
        }
        if !self.segs.is_empty() {
            self.edges_off_bars(pos, &free, touching);
        }
        self.last.copy_from_slice(pos);
    }

    /// Each steel edge near a bar: kept `gap` off it, on the side it was on.
    fn edges_off_bars(&mut self, pos: &mut [DVec3], free: &impl Fn(usize) -> bool, touching: &mut [bool]) {
        let nt = self.tris.len() as u32;
        for e in 0..self.edges.len() {
            let [a, b] = self.edges[e];
            let (a, b) = (a as usize, b as usize);
            let (fa, fb) = (free(a), free(b));
            if (!fa && !fb) || !(within(self.bar_box, pos[a]) || within(self.bar_box, pos[b]) || within(self.bar_box, self.last[a])) {
                continue;
            }
            // The bars near the edge now or before this step (a step can be long).
            let mut near: Vec<u32> = Vec::new();
            for c in [self.key((pos[a] + pos[b]) * 0.5), self.key((self.last[a] + self.last[b]) * 0.5)] {
                for &id in self.grid.get(&c).map(|v| v.as_slice()).unwrap_or(&[]) {
                    if id >= nt && !near.contains(&id) {
                        near.push(id);
                    }
                }
            }
            for id in near {
                let g = self.segs[(id - nt) as usize];
                let (t, c, d) = seg_seg(pos[a], pos[b], g[0], g[1]);
                let v = (pos[a] + (pos[b] - pos[a]) * t) - c;
                let dist = v.length();
                // Which side it was on before this step.
                let (t0, c0, _) = seg_seg(self.last[a], self.last[b], g[0], g[1]);
                let mut was = (self.last[a] + (self.last[b] - self.last[a]) * t0) - c0;
                let axis = (g[1] - g[0]).normalize_or_zero();
                was -= axis * axis.dot(was);
                if was.length() < 1e-12 {
                    continue;
                }
                let was = was.normalize();
                let crossed = v.dot(was) < 0.0;
                if !crossed && dist >= self.gap {
                    continue;
                }
                // Past the bar's ends: the point checks cover it.
                if d <= 0.0 || d >= 1.0 {
                    continue;
                }
                let along = v.dot(was);
                let need = self.gap - along;
                if need <= 0.0 {
                    continue;
                }
                let (wa, wb) = (if fa { 1.0 - t } else { 0.0 }, if fb { t } else { 0.0 });
                let den = wa * wa + wb * wb;
                // Touching at a held end: nothing free to move there.
                if den < 0.04 {
                    continue;
                }
                let push = was * (need / den);
                pos[a] += push * wa;
                pos[b] += push * wb;
                touching[a] |= fa;
                touching[b] |= fb;
            }
        }
    }
}

impl Stops {
    /// Static's solve (Newton): each point near a face or bar, as (point,
    /// push direction, how far inside `reach` of it). Sides are taken from
    /// where the points were at the last check, so a long step can't jump
    /// through. Bars reach `bar` (half the mesh spacing), so the edges either
    /// side of one can't straddle it.
    pub(crate) fn terms(&self, x: &[DVec3], bar: f64, free: impl Fn(usize) -> bool, mut f: impl FnMut(usize, DVec3, f64)) {
        let nt = self.tris.len() as u32;
        let mut seen: Vec<u32> = Vec::new();
        for i in 0..x.len() {
            if !free(i) || (!within(self.all_box, x[i]) && !within(self.all_box, self.last[i])) {
                continue;
            }
            let (q, p) = (self.last[i], x[i]);
            seen.clear();
            for c in [self.key(q), self.key(p)] {
                for &id in self.grid.get(&c).map(|v| v.as_slice()).unwrap_or(&[]) {
                    if !seen.contains(&id) {
                        seen.push(id);
                    }
                }
            }
            for &id in &seen {
                if id < nt {
                    let t = self.tris[id as usize];
                    let n = self.normals[id as usize];
                    let side = if n.dot(q - t[0]) >= 0.0 { 1.0 } else { -1.0 };
                    let d = side * n.dot(p - t[0]);
                    if d > 2.0 * self.gap || !inside(p - n * n.dot(p - t[0]), t, n, self.gap) {
                        continue;
                    }
                    f(i, n * side, self.gap - d);
                } else {
                    let g = self.segs[(id - nt) as usize];
                    let axis = (g[1] - g[0]).normalize_or_zero();
                    let cq = closest(g, q);
                    let mut was = q - cq;
                    was -= axis * axis.dot(was);
                    if was.length() < 1e-12 {
                        continue;
                    }
                    let was = was.normalize();
                    let c = closest(g, p);
                    let v = p - c;
                    let along = v.dot(was);
                    // Points only near a bar's ends (the edges cover the rest).
                    if (v - was * along).length() > bar || along > 2.0 * bar {
                        continue;
                    }
                    f(i, was, bar - along);
                }
            }
        }
    }
}

impl Stops {
    /// Static's solve: each steel edge near a bar, as (a, b, weight a, weight
    /// b, push direction, how far inside `gap` of the bar).
    pub(crate) fn edge_terms(&self, x: &[DVec3], free: impl Fn(usize) -> bool, mut f: impl FnMut(usize, usize, f64, f64, DVec3, f64)) {
        let nt = self.tris.len() as u32;
        for e in &self.edges {
            let (a, b) = (e[0] as usize, e[1] as usize);
            let (fa, fb) = (free(a), free(b));
            if (!fa && !fb) || !(within(self.bar_box, x[a]) || within(self.bar_box, x[b]) || within(self.bar_box, self.last[a])) {
                continue;
            }
            let mut near: Vec<u32> = Vec::new();
            for c in [self.key((x[a] + x[b]) * 0.5), self.key((self.last[a] + self.last[b]) * 0.5)] {
                for &id in self.grid.get(&c).map(|v| v.as_slice()).unwrap_or(&[]) {
                    if id >= nt && !near.contains(&id) {
                        near.push(id);
                    }
                }
            }
            for id in near {
                let g = self.segs[(id - nt) as usize];
                let (t, c, d) = seg_seg(x[a], x[b], g[0], g[1]);
                if d <= 0.0 || d >= 1.0 {
                    continue;
                }
                let (t0, c0, _) = seg_seg(self.last[a], self.last[b], g[0], g[1]);
                let axis = (g[1] - g[0]).normalize_or_zero();
                let mut was = (self.last[a] + (self.last[b] - self.last[a]) * t0) - c0;
                was -= axis * axis.dot(was);
                if was.length() < 1e-12 {
                    continue;
                }
                let was = was.normalize();
                let v = (x[a] + (x[b] - x[a]) * t) - c;
                let along = v.dot(was);
                // Beside the bar, not over it: left alone.
                if (v - was * along).length() > 2.0 * self.gap + (x[b] - x[a]).length() || along > 3.0 * self.gap {
                    continue;
                }
                f(a, b, if fa { 1.0 - t } else { 0.0 }, if fb { t } else { 0.0 }, was, self.gap - along);
            }
        }
    }
}

/// Closest points of segments p0-p1 and q0-q1: (t on p, the point on q, s on q).
fn seg_seg(p0: DVec3, p1: DVec3, q0: DVec3, q1: DVec3) -> (f64, DVec3, f64) {
    let d1 = p1 - p0;
    let d2 = q1 - q0;
    let r = p0 - q0;
    let (a, e, f) = (d1.length_squared(), d2.length_squared(), d2.dot(r));
    let (s, t);
    if a <= 1e-18 {
        s = 0.0;
        t = (f / e.max(1e-18)).clamp(0.0, 1.0);
    } else {
        let c = d1.dot(r);
        let b = d1.dot(d2);
        let den = a * e - b * b;
        let mut ss = if den > 1e-18 { ((b * f - c * e) / den).clamp(0.0, 1.0) } else { 0.0 };
        let mut tt = (b * ss + f) / e.max(1e-18);
        if tt < 0.0 {
            tt = 0.0;
            ss = (-c / a).clamp(0.0, 1.0);
        } else if tt > 1.0 {
            tt = 1.0;
            ss = ((b - c) / a).clamp(0.0, 1.0);
        }
        s = ss;
        t = tt;
    }
    (s, q0 + d2 * t, t)
}

fn within(b: (DVec3, DVec3), p: DVec3) -> bool {
    p.cmpge(b.0).all() && p.cmple(b.1).all()
}

fn closest(g: [DVec3; 2], p: DVec3) -> DVec3 {
    let d = g[1] - g[0];
    let t = ((p - g[0]).dot(d) / d.length_squared().max(1e-18)).clamp(0.0, 1.0);
    g[0] + d * t
}

/// Is `p` (on the face's plane) inside the triangle, allowing `m` past its edges?
fn inside(p: DVec3, t: [DVec3; 3], n: DVec3, m: f64) -> bool {
    for k in 0..3 {
        let a = t[k];
        let b = t[(k + 1) % 3];
        let out = (b - a).cross(n).normalize_or_zero();
        if (p - a).dot(out) > m {
            return false;
        }
    }
    true
}
