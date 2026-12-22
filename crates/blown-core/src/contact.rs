//! Pieces touching each other (session 41, Guy: a U inflates into a magnet
//! shape and its arms pass through the O beside it). Rev C of the solvers.
//!
//! Each piece is one closed surface (its two welded sheets). Once a frame the
//! pieces' boxes are compared; where two overlap, the triangles in the
//! overlap go into a grid, and every substep the other piece's points there
//! are kept a small gap outside them (pushed back along the triangle's
//! outward normal). Drawings whose pieces never come near each other skip all
//! of it, so they cost nothing extra. Deterministic: plain vectors, sorted.

use glam::DVec3;

use crate::mesh::SheetMesh;

/// Which piece (closed surface) each point belongs to: points joined by triangles.
pub fn components(mesh: &SheetMesh) -> (Vec<u32>, usize) {
    let n = mesh.flat.len();
    let mut parent: Vec<u32> = (0..n as u32).collect();
    fn find(p: &mut [u32], mut i: u32) -> u32 {
        while p[i as usize] != i {
            p[i as usize] = p[p[i as usize] as usize];
            i = p[i as usize];
        }
        i
    }
    for t in &mesh.tris {
        let a = find(&mut parent, t[0]);
        for &v in &t[1..] {
            let b = find(&mut parent, v);
            if a != b {
                let (lo, hi) = if a < b { (a, b) } else { (b, a) };
                parent[hi as usize] = lo;
            }
        }
    }
    // Number the roots in point order (deterministic).
    let mut id = vec![u32::MAX; n];
    let mut comp = vec![0u32; n];
    let mut count = 0usize;
    for i in 0..n {
        let r = find(&mut parent, i as u32) as usize;
        if id[r] == u32::MAX {
            id[r] = count as u32;
            count += 1;
        }
        comp[i] = id[r];
    }
    (comp, count)
}

/// Closest point on triangle (a, b, c) to p (Ericson, Real-Time Collision Detection 5.1.5).
pub fn closest_on_tri(p: DVec3, a: DVec3, b: DVec3, c: DVec3) -> DVec3 {
    let ab = b - a;
    let ac = c - a;
    let ap = p - a;
    let d1 = ab.dot(ap);
    let d2 = ac.dot(ap);
    if d1 <= 0.0 && d2 <= 0.0 {
        return a;
    }
    let bp = p - b;
    let d3 = ab.dot(bp);
    let d4 = ac.dot(bp);
    if d3 >= 0.0 && d4 <= d3 {
        return b;
    }
    let vc = d1 * d4 - d3 * d2;
    if vc <= 0.0 && d1 >= 0.0 && d3 <= 0.0 {
        return a + ab * (d1 / (d1 - d3));
    }
    let cp = p - c;
    let d5 = ab.dot(cp);
    let d6 = ac.dot(cp);
    if d6 >= 0.0 && d5 <= d6 {
        return c;
    }
    let vb = d5 * d2 - d1 * d6;
    if vb <= 0.0 && d2 >= 0.0 && d6 <= 0.0 {
        return a + ac * (d2 / (d2 - d6));
    }
    let va = d3 * d6 - d5 * d4;
    if va <= 0.0 && (d4 - d3) >= 0.0 && (d5 - d6) >= 0.0 {
        return b + (c - b) * ((d4 - d3) / ((d4 - d3) + (d5 - d6)));
    }
    let denom = 1.0 / (va + vb + vc);
    a + ab * (vb * denom) + ac * (vc * denom)
}

/// Barycentric weights of q (on the triangle) for a, b, c.
fn bary(q: DVec3, a: DVec3, b: DVec3, c: DVec3) -> [f64; 3] {
    let (v0, v1, v2) = (b - a, c - a, q - a);
    let (d00, d01, d11, d20, d21) = (v0.dot(v0), v0.dot(v1), v1.dot(v1), v2.dot(v0), v2.dot(v1));
    let den = d00 * d11 - d01 * d01;
    if den.abs() < 1e-30 {
        return [1.0 / 3.0; 3];
    }
    let v = (d11 * d20 - d01 * d21) / den;
    let w = (d00 * d21 - d01 * d20) / den;
    [1.0 - v - w, v, w]
}

fn bounds(pos: &[DVec3], comp: &[u32], ncomp: usize) -> Vec<(DVec3, DVec3)> {
    let mut b = vec![(DVec3::splat(f64::INFINITY), DVec3::splat(f64::NEG_INFINITY)); ncomp];
    for (p, &c) in pos.iter().zip(comp) {
        let e = &mut b[c as usize];
        e.0 = e.0.min(*p);
        e.1 = e.1.max(*p);
    }
    b
}

/// Most cells one triangle may cover along an axis, and most grid entries in all.
const MAX_SPAN: i64 = 6;
const MAX_GRID: usize = 4_000_000;

/// The contact state kept by the solver.
pub struct Contact {
    comp: Vec<u32>,
    ncomp: usize,
    /// Gap kept between pieces and how far round a point to look (normalised).
    gap: f64,
    reach: f64,
    cell: f64,
    origin: DVec3,
    /// (cell key, triangle), sorted by key; the triangles in the overlaps.
    grid: Vec<(u64, u32)>,
    /// Points that may touch another piece this frame.
    pts: Vec<u32>,
    /// Points pushed this frame (for the stats).
    pub pushed: usize,
    /// For checking the cost: (frames prepared, candidate points, grid entries) summed.
    pub stats: (usize, usize, usize),
}

impl Contact {
    /// `spacing`: the mesh's point spacing and `gap`: the gap kept, both normalised.
    pub fn new(mesh: &SheetMesh, spacing: f64, gap: f64) -> Option<Contact> {
        let (comp, ncomp) = components(mesh);
        if ncomp < 2 {
            return None;
        }
        let reach = gap + 1.5 * spacing;
        Some(Contact { comp, ncomp, gap, reach, cell: 2.0 * spacing.max(1e-6), origin: DVec3::ZERO, grid: Vec::new(), pts: Vec::new(), pushed: 0, stats: (0, 0, 0) })
    }

    fn key(&self, p: DVec3) -> (i64, i64, i64) {
        let q = (p - self.origin) / self.cell;
        (q.x.floor() as i64, q.y.floor() as i64, q.z.floor() as i64)
    }

    fn pack(k: (i64, i64, i64)) -> u64 {
        let m = (1u64 << 21) - 1;
        ((k.0 as u64 & m) << 42) | ((k.1 as u64 & m) << 21) | (k.2 as u64 & m)
    }

    /// Once a frame: which pieces overlap, and the grid of their triangles there.
    /// Empty (nothing to do) when no two pieces come near each other.
    pub fn prepare(&mut self, pos: &[DVec3], tris: &[[u32; 3]]) {
        self.grid.clear();
        self.pts.clear();
        self.pushed = 0;
        let b = bounds(pos, &self.comp, self.ncomp);
        // Margin: the gap plus how far points move in a frame (generous).
        let m = DVec3::splat(self.reach * 2.0);
        // Each piece's overlap region with any other: the union of the pairwise intersections, as boxes.
        let mut zones: Vec<Vec<(DVec3, DVec3)>> = vec![Vec::new(); self.ncomp];
        for i in 0..self.ncomp {
            for j in (i + 1)..self.ncomp {
                let lo = (b[i].0 - m).max(b[j].0 - m);
                let hi = (b[i].1 + m).min(b[j].1 + m);
                if lo.x <= hi.x && lo.y <= hi.y && lo.z <= hi.z {
                    zones[i].push((lo, hi));
                    zones[j].push((lo, hi));
                }
            }
        }
        if zones.iter().all(|z| z.is_empty()) {
            return;
        }
        let inside = |p: DVec3, z: &[(DVec3, DVec3)]| z.iter().any(|(lo, hi)| p.x >= lo.x && p.y >= lo.y && p.z >= lo.z && p.x <= hi.x && p.y <= hi.y && p.z <= hi.z);
        for (i, p) in pos.iter().enumerate() {
            if inside(*p, &zones[self.comp[i] as usize]) {
                self.pts.push(i as u32);
            }
        }
        self.origin = pos.iter().fold(DVec3::splat(f64::INFINITY), |a, p| a.min(*p));
        let r = DVec3::splat(self.reach * 1.5);
        for (ti, t) in tris.iter().enumerate() {
            let c = self.comp[t[0] as usize] as usize;
            let (a, bb, cc) = (pos[t[0] as usize], pos[t[1] as usize], pos[t[2] as usize]);
            if !(inside(a, &zones[c]) || inside(bb, &zones[c]) || inside(cc, &zones[c])) {
                continue;
            }
            let lo = self.key(a.min(bb).min(cc) - r);
            let hi = self.key(a.max(bb).max(cc) + r);
            // A triangle stretched over many cells (a run going wrong) or a
            // grid grown past any real case: leave it out rather than
            // filling the memory.
            if hi.0 - lo.0 > MAX_SPAN || hi.1 - lo.1 > MAX_SPAN || hi.2 - lo.2 > MAX_SPAN || self.grid.len() > MAX_GRID {
                continue;
            }
            for x in lo.0..=hi.0 {
                for y in lo.1..=hi.1 {
                    for z in lo.2..=hi.2 {
                        self.grid.push((Self::pack((x, y, z)), ti as u32));
                    }
                }
            }
        }
        self.grid.sort_unstable();
        self.stats.0 += 1;
        self.stats.1 += self.pts.len();
        self.stats.2 += self.grid.len();
    }

    /// Every substep: keep each candidate point the gap outside the other pieces' surfaces.
    /// `movable`: false for points that mustn't move (none today).
    /// `share`: 0 = only the point moves (default, settles best); 1 = the
    /// push is shared with the triangle it meets (tried: worse, see TUNING_LOG).
    pub fn project(&mut self, pos: &mut [DVec3], tris: &[[u32; 3]], stiffness: f64, share: f64) {
        if self.pts.is_empty() || self.grid.is_empty() {
            return;
        }
        for k in 0..self.pts.len() {
            let i = self.pts[k] as usize;
            let p = pos[i];
            let ci = self.comp[i];
            let key = Self::pack(self.key(p));
            let start = self.grid.partition_point(|e| e.0 < key);
            let mut best: Option<(f64, DVec3, DVec3, u32)> = None;
            for e in &self.grid[start..] {
                if e.0 != key {
                    break;
                }
                let t = tris[e.1 as usize];
                if self.comp[t[0] as usize] == ci {
                    continue;
                }
                let (a, b, c) = (pos[t[0] as usize], pos[t[1] as usize], pos[t[2] as usize]);
                let q = closest_on_tri(p, a, b, c);
                let d2 = (p - q).length_squared();
                if d2 > self.reach * self.reach {
                    continue;
                }
                if best.is_none_or(|(bd, _, _, _)| d2 < bd) {
                    let n = (b - a).cross(c - a);
                    let l = n.length();
                    if l > 0.0 {
                        best = Some((d2, q, n / l, e.1));
                    }
                }
            }
            if let Some((d2, q, n, ti)) = best {
                let d = d2.sqrt();
                let along = (p - q).dot(n);
                // The correction that would put the point the gap outside.
                let c = if along < -0.5 * d {
                    // Clearly behind the other piece's face: inside it. Out to the gap.
                    n * (self.gap - along)
                } else if d < self.gap && d > 1e-12 {
                    // Outside but closer than the gap (beside an edge too): straight away from it.
                    (p - q) / d * (self.gap - d)
                } else {
                    continue;
                };
                if share <= 0.0 {
                    pos[i] += c * stiffness;
                    self.pushed += 1;
                    continue;
                }
                // Shared between the point and the triangle it meets (equal
                // weights, the triangle's share by where it's met).
                let t = tris[ti as usize];
                let (a, b, cc) = (pos[t[0] as usize], pos[t[1] as usize], pos[t[2] as usize]);
                let bw = bary(q, a, b, cc);
                let k = stiffness / (1.0 + bw[0] * bw[0] + bw[1] * bw[1] + bw[2] * bw[2]);
                pos[i] += c * k;
                for (v, w) in t.iter().zip(bw) {
                    pos[*v as usize] -= c * (k * w * share);
                }
                self.pushed += 1;
            }
        }
    }
}

/// Fast Rev C (session 42, Guy: a U at high pressure clips into itself at the
/// top). How near two parts are is measured ALONG THE FLAT DRAWING (the
/// shortest way over the sheet, round a U's bottom, round holes; the top and
/// bottom sheets of one spot are the same place on the drawing):
/// - neighbours (the point's own triangles and the next ones): never checked;
/// - within `contact_crease_rings` of each other, on the same sheet: "crease"
///   contact, may touch but not pass through (gap 0.1 × thickness), so a
///   wrinkle's flanks can close but not cross (0 = off);
/// - more than `contact_far_mm` apart (a U's arms, or separate pieces): held
///   one thickness apart, always pushed back out of the other part;
/// - in between: not checked.
/// Borrowed from the Reference solver's contact (Radioss /INTER/TYPE7):
/// a gap of the sheet thickness, a soft push proportional to the overlap,
/// neighbours left out (pairs that start together are never checked), and
/// the search for close pairs redone only once something has moved half the
/// search margin (checked every substep).
pub struct SelfContact {
    comp: Vec<u32>,
    /// Per point: its place on the drawing (top and bottom copies of a spot share one).
    node: Vec<u32>,
    /// Per point: 0 top, 1 bottom, 2 weld.
    sheet: Vec<u8>,
    /// Each place where it was drawn (z 0 on a flat drawing; a solid's own corners in 3D).
    node_flat: Vec<[f64; 3]>,
    /// A solid (2.0, drawn in 3D): a far part's right side is the side it was
    /// drawn on (inside, under vacuum), not always the front as on a flat drawing.
    solid: bool,
    /// Drawing graph (CSR): neighbours of each place and the edge lengths (mm).
    adj_start: Vec<u32>,
    adj: Vec<(u32, f64)>,
    /// Per place: the places within `near_r` along the drawing, sorted by place, with the distance (mm).
    nb_start: Vec<u32>,
    nb: Vec<(u32, f32)>,
    /// Per place: how far its list reaches (mm; less than `near_r` where capped).
    nb_r: Vec<f32>,
    crease_mm: f64,
    /// The other sheet is watched within this distance along the drawing (mm; 0 = off).
    other_mm: f64,
    far_mm: f64,
    gap: f64,
    crease_gap: f64,
    margin: f64,
    /// Patches: the drawing cut into pieces `far_mm / 5` in radius (along
    /// the drawing). Two patches whose every pair of places is surely within
    /// `far_mm` of each other are never compared point by point.
    patch_of_node: Vec<u32>,
    patch_r: Vec<f64>,
    patch_comp: Vec<u32>,
    /// Per patch: the patches whose every place is within `far_mm` of every place of it (sorted).
    pnear_start: Vec<u32>,
    pnear: Vec<u32>,
    /// Per half patch (2 × patch + sheet: the top and bottom sheets apart, so
    /// a half's box stays thin): its points (welds in both) and its triangles
    /// (by the triangle's first corner).
    ppts_start: Vec<u32>,
    ppts: Vec<u32>,
    ptris_start: Vec<u32>,
    ptris: Vec<u32>,
    at_search: Vec<DVec3>,
    /// Scratch for a search.
    boxes: Vec<(DVec3, DVec3)>,
    order: Vec<u32>,
    pairs: Vec<(u32, u32, u8)>,
    /// Watched points and their triangles: `cand[start[k]..start[k + 1]]` for `pts[k]`;
    /// (triangle, class 1 crease / 2 far, side kept for creases: ±1, 0 not yet known).
    pts: Vec<u32>,
    start: Vec<u32>,
    cand: Vec<(u32, u8, i8)>,
    /// Scratch for the searches along the drawing.
    dist: Vec<f64>,
    touched: Vec<u32>,
    /// Paths already found ((place << 32 | triangle), length mm; INFINITY = over the far limit), sorted;
    /// new ones since the last search, merged in at its end. The drawing never changes, so they hold all run.
    paths: Vec<(u64, f32)>,
    new_paths: Vec<(u64, f32)>,
    /// Scratch: each watched triangle's nearest point and distance² this substep.
    near_q: Vec<(f64, DVec3)>,
    /// Scratch: each triangle's unit normal now and its (unscaled) normal at the start of the step.
    tri_now: Vec<DVec3>,
    tri_prev: Vec<DVec3>,
    /// Points pushed this frame (for the stats).
    pub pushed: usize,
    /// For checking the cost: (searches, watched points, watched pairs) summed.
    pub stats: (usize, usize, usize),
    pub path_searches: usize,
}

/// Most places kept per place in the near lists (memory cap on fine meshes).
const MAX_NEAR: usize = 400;

#[derive(PartialEq)]
struct Item(f64, u32);
impl Eq for Item {}
impl PartialOrd for Item {
    fn partial_cmp(&self, o: &Self) -> Option<std::cmp::Ordering> {
        Some(self.cmp(o))
    }
}
impl Ord for Item {
    // Smallest distance first (BinaryHeap is a max-heap); ties by place: deterministic.
    fn cmp(&self, o: &Self) -> std::cmp::Ordering {
        o.0.total_cmp(&self.0).then(o.1.cmp(&self.1))
    }
}

impl SelfContact {
    /// `gap`, `crease_gap`, `margin`: normalised; `far_mm`, `crease_rings` (mean edges) on the drawing.
    #[allow(clippy::too_many_arguments)]
    pub fn new(mesh: &SheetMesh, gap: f64, crease_gap: f64, margin: f64, margin_mm: f64, far_mm: f64, crease_rings: f64, other_rings: f64) -> SelfContact {
        use crate::mesh::VertexKind;
        let (comp, _) = components(mesh);
        let n = mesh.flat.len();
        let sheet: Vec<u8> = mesh.kind.iter().map(|k| match k {
            VertexKind::Top => 0,
            VertexKind::Bottom => 1,
            VertexKind::Weld => 2,
        }).collect();
        // Places on the drawing: the top sheet (welds shared) comes first, then
        // the bottom copies of its interior points in the same order.
        let n_top = mesh.kind.iter().position(|k| *k == VertexKind::Bottom).unwrap_or(n);
        let mut node: Vec<u32> = (0..n as u32).collect();
        let mut j = n_top;
        let mut ok = true;
        for i in 0..n_top {
            if mesh.kind[i] == VertexKind::Weld {
                continue;
            }
            if j >= n || mesh.flat[j] != mesh.flat[i] {
                ok = false;
                break;
            }
            node[j] = i as u32;
            j += 1;
        }
        if !ok || j != n {
            // Not the usual layout: every point its own place (the sheets then meet only through the weld).
            node = (0..n as u32).collect();
        }
        let n_nodes = node.iter().map(|v| *v as usize + 1).max().unwrap_or(0);
        let mut node_flat = vec![[0.0; 3]; n_nodes];
        for (v, &nd) in node.iter().enumerate() {
            // A solid (2.0) is drawn in 3D: distance along its panels, not its plan.
            node_flat[nd as usize] = mesh.rest3.get(v).copied().unwrap_or([mesh.flat[v][0], mesh.flat[v][1], 0.0]);
        }
        // Drawing edges, deduplicated (sorted).
        let mut edges: Vec<(u32, u32)> = Vec::with_capacity(mesh.tris.len() * 6);
        for t in &mesh.tris {
            for k in 0..3 {
                let (a, b) = (node[t[k] as usize], node[t[(k + 1) % 3] as usize]);
                if a != b {
                    edges.push((a, b));
                    edges.push((b, a));
                }
            }
        }
        edges.sort_unstable();
        edges.dedup();
        let mut adj_start = vec![0u32; n_nodes + 1];
        for e in &edges {
            adj_start[e.0 as usize + 1] += 1;
        }
        for i in 0..n_nodes {
            adj_start[i + 1] += adj_start[i];
        }
        let len = |a: u32, b: u32| {
            let (p, q) = (node_flat[a as usize], node_flat[b as usize]);
            ((p[0] - q[0]).powi(2) + (p[1] - q[1]).powi(2) + (p[2] - q[2]).powi(2)).sqrt()
        };
        let adj: Vec<(u32, f64)> = edges.iter().map(|e| (e.1, len(e.0, e.1))).collect();
        let mean_edge = if adj.is_empty() { 1.0 } else { adj.iter().map(|a| a.1).sum::<f64>() / adj.len() as f64 };
        let crease_mm = crease_rings.max(0.0) * mean_edge;
        let other_mm = other_rings.max(0.0) * mean_edge;
        // Near lists: far enough to cover the creases and everything the
        // search can bring together at the flat start (gap + margin), capped.
        let near_r = crease_mm.max(1.5 * margin_mm).max(other_mm);
        let mut sc = SelfContact {
            comp, node, sheet, node_flat, solid: !mesh.rest3.is_empty(), adj_start, adj, nb_start: Vec::with_capacity(n_nodes + 1), nb: Vec::new(), nb_r: Vec::with_capacity(n_nodes),
            crease_mm, other_mm, far_mm, gap, crease_gap, margin,
            patch_of_node: Vec::new(), patch_r: Vec::new(), patch_comp: Vec::new(), pnear_start: Vec::new(), pnear: Vec::new(), ppts_start: Vec::new(), ppts: Vec::new(), ptris_start: Vec::new(), ptris: Vec::new(),
            at_search: Vec::new(), boxes: Vec::new(), order: Vec::new(), pairs: Vec::new(),
            pts: Vec::new(), start: Vec::new(), cand: Vec::new(), dist: vec![f64::INFINITY; n_nodes], touched: Vec::new(), paths: Vec::new(), new_paths: Vec::new(), near_q: Vec::new(), tri_now: Vec::new(), tri_prev: Vec::new(), pushed: 0, stats: (0, 0, 0), path_searches: 0,
        };
        let mut heap = std::collections::BinaryHeap::new();
        let mut found: Vec<(u32, f32)> = Vec::new();
        sc.nb_start.push(0);
        for s in 0..n_nodes as u32 {
            found.clear();
            heap.clear();
            sc.dist[s as usize] = 0.0;
            sc.touched.push(s);
            heap.push(Item(0.0, s));
            let mut reach = near_r;
            while let Some(Item(d, u)) = heap.pop() {
                if d > sc.dist[u as usize] {
                    continue;
                }
                if d > near_r {
                    break;
                }
                if found.len() >= MAX_NEAR {
                    reach = d;
                    break;
                }
                found.push((u, d as f32));
                for &(v, w) in &sc.adj[sc.adj_start[u as usize] as usize..sc.adj_start[u as usize + 1] as usize] {
                    let nd = d + w;
                    if nd < sc.dist[v as usize] {
                        if sc.dist[v as usize] == f64::INFINITY {
                            sc.touched.push(v);
                        }
                        sc.dist[v as usize] = nd;
                        heap.push(Item(nd, v));
                    }
                }
            }
            for &t in &sc.touched {
                sc.dist[t as usize] = f64::INFINITY;
            }
            sc.touched.clear();
            found.sort_unstable_by_key(|f| f.0);
            sc.nb.extend_from_slice(&found);
            sc.nb_start.push(sc.nb.len() as u32);
            sc.nb_r.push(reach as f32);
        }
        sc.build_patches(mesh);
        sc
    }

    /// Dijkstra over the drawing from `s`, up to `limit` mm: calls `f(place, distance)` in order of distance.
    fn reach_from(&mut self, s: u32, limit: f64, mut f: impl FnMut(u32, f64) -> bool) {
        let mut heap = std::collections::BinaryHeap::new();
        self.dist[s as usize] = 0.0;
        self.touched.push(s);
        heap.push(Item(0.0, s));
        while let Some(Item(d, u)) = heap.pop() {
            if d > self.dist[u as usize] {
                continue;
            }
            if d > limit {
                break;
            }
            if !f(u, d) {
                break;
            }
            for k in self.adj_start[u as usize] as usize..self.adj_start[u as usize + 1] as usize {
                let (v, w) = self.adj[k];
                let nd = d + w;
                if nd < self.dist[v as usize] {
                    if self.dist[v as usize] == f64::INFINITY {
                        self.touched.push(v);
                    }
                    self.dist[v as usize] = nd;
                    heap.push(Item(nd, v));
                }
            }
        }
        for &k in &self.touched {
            self.dist[k as usize] = f64::INFINITY;
        }
        self.touched.clear();
    }

    fn build_patches(&mut self, mesh: &SheetMesh) {
        let n_nodes = self.node_flat.len();
        let rp = (self.far_mm / 5.0).max(1e-3);
        let mut patch = vec![u32::MAX; n_nodes];
        let mut centres: Vec<u32> = Vec::new();
        let mut radius: Vec<f64> = Vec::new();
        let mut got: Vec<(u32, f64)> = Vec::new();
        for s in 0..n_nodes as u32 {
            if patch[s as usize] != u32::MAX {
                continue;
            }
            let id = centres.len() as u32;
            got.clear();
            self.reach_from(s, rp, |u, d| {
                got.push((u, d));
                true
            });
            let mut r: f64 = 0.0;
            for &(u, d) in &got {
                if patch[u as usize] == u32::MAX {
                    patch[u as usize] = id;
                    r = r.max(d);
                }
            }
            centres.push(s);
            radius.push(r);
        }
        let np = centres.len();
        let mut size = vec![0u32; np];
        for &pt in &patch {
            size[pt as usize] += 1;
        }
        // Places of each patch (CSR).
        let mut by_patch: Vec<(u32, u32)> = patch.iter().enumerate().map(|(u, p)| (*p, u as u32)).collect();
        by_patch.sort_unstable();
        let mut pnear_start = vec![0u32];
        let mut pnear: Vec<u32> = Vec::new();
        let mut row: Vec<u32> = Vec::new();
        let mut set: Vec<u32> = Vec::new();
        let mut k0 = 0;
        for pa in 0..np as u32 {
            let k1 = k0 + size[pa as usize] as usize;
            set.clear();
            for (j, &(_, u)) in by_patch[k0..k1].iter().enumerate() {
                // Patches wholly within `far_mm` of place u (a capped search:
                // past the cap, patches simply count as maybe far).
                got.clear();
                let cap = 600usize;
                self.reach_from(u, self.far_mm, |v, d| {
                    got.push((v, d));
                    got.len() < cap
                });
                row.clear();
                row.extend(got.iter().map(|(v, _)| patch[*v as usize]));
                row.sort_unstable();
                let mut full: Vec<u32> = Vec::new();
                let mut k = 0;
                while k < row.len() {
                    let (pb, mut n) = (row[k], 0u32);
                    while k < row.len() && row[k] == pb {
                        n += 1;
                        k += 1;
                    }
                    if n == size[pb as usize] {
                        full.push(pb);
                    }
                }
                if j == 0 {
                    set.extend_from_slice(&full);
                } else {
                    set.retain(|x| full.binary_search(x).is_ok());
                }
            }
            pnear.extend_from_slice(&set);
            pnear_start.push(pnear.len() as u32);
            k0 = k1;
        }
        let mut patch_comp = vec![0u32; np];
        let mut pts: Vec<(u32, u32)> = Vec::with_capacity(self.node.len() + 1000);
        for (v, &nd) in self.node.iter().enumerate() {
            let p = patch[nd as usize];
            patch_comp[p as usize] = self.comp[v];
            match self.sheet[v] {
                0 => pts.push((2 * p, v as u32)),
                1 => pts.push((2 * p + 1, v as u32)),
                _ => {
                    pts.push((2 * p, v as u32));
                    pts.push((2 * p + 1, v as u32));
                }
            }
        }
        pts.sort_unstable();
        let mut tris: Vec<(u32, u32)> = mesh.tris.iter().enumerate().map(|(ti, t)| (2 * patch[self.node[t[0] as usize] as usize] + mesh.tri_sheet.get(ti).map_or(0, |s| (*s).min(1) as u32), ti as u32)).collect();
        tris.sort_unstable();
        let nh = 2 * np;
        let csr = |list: &[(u32, u32)]| {
            let mut start = vec![0u32; nh + 1];
            for e in list {
                start[e.0 as usize + 1] += 1;
            }
            for i in 0..nh {
                start[i + 1] += start[i];
            }
            (start, list.iter().map(|e| e.1).collect::<Vec<u32>>())
        };
        let (ps, pv) = csr(&pts);
        let (ts, tv) = csr(&tris);
        self.patch_of_node = patch;
        self.patch_r = radius;
        self.patch_comp = patch_comp;
        self.pnear_start = pnear_start;
        self.pnear = pnear;
        self.ppts_start = ps;
        self.ppts = pv;
        self.ptris_start = ts;
        self.ptris = tv;
    }

    /// Every place of patch a is surely within `far_mm` of every place of patch b (along the drawing).
    fn patches_near(&self, a: u32, b: u32) -> bool {
        if self.patch_comp[a as usize] != self.patch_comp[b as usize] {
            return false;
        }
        let row = &self.pnear[self.pnear_start[a as usize] as usize..self.pnear_start[a as usize + 1] as usize];
        row.binary_search(&b).is_ok()
    }

    fn adjacent(&self, a: u32, b: u32) -> bool {
        a == b || self.adj[self.adj_start[a as usize] as usize..self.adj_start[a as usize + 1] as usize].iter().any(|e| e.0 == b)
    }

    /// Shortest way along the drawing from place `s` to any of `t`, or INFINITY if over `limit` (A*, straight-line bound).
    fn path(&mut self, s: u32, t: [u32; 3], limit: f64) -> f64 {
        self.path_searches += 1;
        let tf = [self.node_flat[t[0] as usize], self.node_flat[t[1] as usize], self.node_flat[t[2] as usize]];
        let h = |p: [f64; 3]| tf.iter().map(|q| ((p[0] - q[0]).powi(2) + (p[1] - q[1]).powi(2) + (p[2] - q[2]).powi(2)).sqrt()).fold(f64::INFINITY, f64::min);
        let mut heap = std::collections::BinaryHeap::new();
        self.dist[s as usize] = 0.0;
        self.touched.push(s);
        heap.push(Item(h(self.node_flat[s as usize]), s));
        let mut out = f64::INFINITY;
        while let Some(Item(f, u)) = heap.pop() {
            if f > limit {
                break;
            }
            let d = self.dist[u as usize];
            if f > d + h(self.node_flat[u as usize]) + 1e-9 {
                continue;
            }
            if t.contains(&u) {
                out = d;
                break;
            }
            for k in self.adj_start[u as usize] as usize..self.adj_start[u as usize + 1] as usize {
                let (v, w) = self.adj[k];
                let nd = d + w;
                if nd < self.dist[v as usize] {
                    if self.dist[v as usize] == f64::INFINITY {
                        self.touched.push(v);
                    }
                    self.dist[v as usize] = nd;
                    heap.push(Item(nd + h(self.node_flat[v as usize]), v));
                }
            }
        }
        for &k in &self.touched {
            self.dist[k as usize] = f64::INFINITY;
        }
        self.touched.clear();
        out
    }

    /// 0 not checked, 1 crease, 2 far, 3 the other sheet nearby.
    fn class(&mut self, i: usize, ti: u32, t: &[u32; 3]) -> u8 {
        if self.comp[i] != self.comp[t[0] as usize] {
            return 2;
        }
        let pn = self.node[i];
        let tn = [self.node[t[0] as usize], self.node[t[1] as usize], self.node[t[2] as usize]];
        // The other sheet near the point's own spot: watched, even right at
        // it (a narrow strip pressed flat goes straight through there; at the
        // flat start the point sits on those triangles' corner, left alone).
        if self.other_near(i, t) {
            return 3;
        }
        if tn.iter().any(|&x| self.adjacent(pn, x)) {
            return 0;
        }
        let list = &self.nb[self.nb_start[pn as usize] as usize..self.nb_start[pn as usize + 1] as usize];
        let mut g = f64::INFINITY;
        for x in tn {
            if let Ok(k) = list.binary_search_by_key(&x, |e| e.0) {
                g = g.min(list[k].1 as f64);
            }
        }
        if g == f64::INFINITY {
            // Not in the near list: farther than it reaches. Straight across the
            // drawing is never longer than along it, so far without a search
            // when the straight line already is.
            let p = self.node_flat[pn as usize];
            let straight = tn.iter().map(|&x| {
                let q = self.node_flat[x as usize];
                ((p[0] - q[0]).powi(2) + (p[1] - q[1]).powi(2) + (p[2] - q[2]).powi(2)).sqrt()
            }).fold(f64::INFINITY, f64::min);
            if straight > self.far_mm {
                return 2;
            }
            if (self.nb_r[pn as usize] as f64) >= self.crease_mm && (self.nb_r[pn as usize] as f64) >= self.far_mm {
                return 2;
            }
            let key = (pn as u64) << 32 | ti as u64;
            g = match self.paths.binary_search_by_key(&key, |e| e.0) {
                Ok(k) => self.paths[k].1 as f64,
                Err(_) => match self.new_paths.iter().rev().find(|e| e.0 == key) {
                    Some(e) => e.1 as f64,
                    None => {
                        let g = self.path(pn, tn, self.far_mm);
                        self.new_paths.push((key, g as f32));
                        g
                    }
                },
            };
        }
        if g > self.far_mm {
            2
        } else if g <= self.crease_mm && self.sheet[i] != 2 && self.same_sheet(i, t) {
            1
        } else {
            0
        }
    }

    /// The triangle is in the other sheet, within `other_mm` of the point's spot along the drawing.
    fn other_near(&self, i: usize, t: &[u32; 3]) -> bool {
        if self.other_mm <= 0.0 || self.sheet[i] == 2 || self.same_sheet(i, t) {
            return false;
        }
        let pn = self.node[i];
        let list = &self.nb[self.nb_start[pn as usize] as usize..self.nb_start[pn as usize + 1] as usize];
        t.iter().any(|&v| list.binary_search_by_key(&self.node[v as usize], |e| e.0).is_ok_and(|k| list[k].1 as f64 <= self.other_mm))
    }

    /// The triangle lies in the point's own sheet (creases only fold one sheet onto itself).
    fn same_sheet(&self, i: usize, t: &[u32; 3]) -> bool {
        t.iter().any(|&v| self.sheet[v as usize] == self.sheet[i])
    }

    /// Balanced V3: has anything moved half the search margin since the last search?
    pub fn needs_search(&self, pos: &[DVec3]) -> bool {
        let lim = 0.25 * self.margin * self.margin;
        self.at_search.len() != pos.len() || pos.iter().zip(&self.at_search).any(|(p, q)| (*p - *q).length_squared() > lim)
    }

    /// Balanced V3: search again now.
    pub fn search_now(&mut self, pos: &[DVec3], tris: &[[u32; 3]]) {
        self.search(pos, tris);
    }

    /// Balanced V3: the furthest any point has gone since the last search (normalised).
    pub fn moved_since_search(&self, pos: &[DVec3]) -> f64 {
        if self.at_search.len() != pos.len() {
            return f64::INFINITY;
        }
        pos.iter().zip(&self.at_search).map(|(p, q)| (*p - *q).length_squared()).fold(0.0, f64::max).sqrt()
    }

    /// (gap for far parts, gap for creases and the other sheet, search margin), normalised.
    /// The side of face `t` a far part's point `i` belongs on: +1 in front, -1
    /// behind, 0 not clear. A flat drawing: always in front (the outsides of
    /// a piece meet). A solid: the side it was drawn on, so a panel pulled in
    /// by vacuum stops at the inside of the panel opposite.
    pub fn far_side(&self, i: usize, t: &[u32; 3]) -> i8 {
        if !self.solid {
            return 1;
        }
        let at = |v: u32| DVec3::from(self.node_flat[self.node[v as usize] as usize]);
        let (a, b, c, p) = (at(t[0]), at(t[1]), at(t[2]), at(i as u32));
        let n = (b - a).cross(c - a);
        let l = n.length();
        if l == 0.0 {
            return 0;
        }
        let s = (p - a).dot(n) / l;
        // On the face's own plane (the same flat panel, far along it): not clear.
        if s.abs() < 0.5 { 0 } else if s > 0.0 { 1 } else { -1 }
    }

    pub fn gaps(&self) -> (f64, f64, f64) {
        (self.gap, self.crease_gap, self.margin)
    }

    /// Every watched (point, triangle, class 1 crease / 2 far / 3 other sheet).
    pub fn for_pairs(&self, mut f: impl FnMut(usize, usize, u8)) {
        for k in 0..self.pts.len() {
            let i = self.pts[k] as usize;
            for c in &self.cand[self.start[k] as usize..self.start[k + 1] as usize] {
                f(i, c.0 as usize, c.1);
            }
        }
    }

    /// Once a frame: the first search.
    pub fn prepare(&mut self, pos: &[DVec3], tris: &[[u32; 3]]) {
        self.pushed = 0;
        if self.at_search.len() != pos.len() {
            self.search(pos, tris);
        }
    }

    /// One (point, triangle) pair at a search: watched (class 1 / 2) if near in space and not near on the drawing.
    #[allow(clippy::too_many_arguments)]
    fn consider(&mut self, i: usize, p: DVec3, ti: u32, pos: &[DVec3], tris: &[[u32; 3]], r2: f64, quick: bool) {
        let t = &tris[ti as usize];
        if quick && self.comp[i] == self.comp[t[0] as usize] {
            // Crease contact off: a triangle in the point's near list (or next
            // to it) is never far, so it's left out before any geometry.
            // The other sheet near the point's spot is checked (class 3).
            let pn = self.node[i];
            let list = &self.nb[self.nb_start[pn as usize] as usize..self.nb_start[pn as usize + 1] as usize];
            if !self.other_near(i, t) && t.iter().any(|&v| list.binary_search_by_key(&self.node[v as usize], |e| e.0).is_ok()) {
                return;
            }
        }
        let q = closest_on_tri(p, pos[t[0] as usize], pos[t[1] as usize], pos[t[2] as usize]);
        if (p - q).length_squared() > r2 {
            return;
        }
        let class = self.class(i, ti, t);
        if class != 0 {
            self.pairs.push((i as u32, ti, class));
        }
    }

    fn search(&mut self, pos: &[DVec3], tris: &[[u32; 3]]) {
        self.at_search.clear();
        self.at_search.extend_from_slice(pos);
        let reach = self.gap + self.margin;
        let r2 = reach * reach;
        let quick = self.crease_mm <= 0.0;
        // Each patch's box (its points and its triangles' corners).
        let np = 2 * self.patch_r.len();
        self.boxes.clear();
        self.boxes.resize(np, (DVec3::splat(f64::INFINITY), DVec3::splat(f64::NEG_INFINITY)));
        for h in 0..np {
            let mut b = self.boxes[h];
            for k in self.ppts_start[h]..self.ppts_start[h + 1] {
                let p = pos[self.ppts[k as usize] as usize];
                b.0 = b.0.min(p);
                b.1 = b.1.max(p);
            }
            for k in self.ptris_start[h]..self.ptris_start[h + 1] {
                for &v in &tris[self.ptris[k as usize] as usize] {
                    b.0 = b.0.min(pos[v as usize]);
                    b.1 = b.1.max(pos[v as usize]);
                }
            }
            self.boxes[h] = b;
        }
        // Patch pairs within reach in space (sweep along x), compared point by
        // point only when they may be far apart on the drawing (or, with
        // crease contact on, always).
        self.order.clear();
        self.order.extend(0..np as u32);
        let boxes = std::mem::take(&mut self.boxes);
        self.order.sort_unstable_by(|a, b| boxes[*a as usize].0.x.total_cmp(&boxes[*b as usize].0.x).then(a.cmp(b)));
        let order = std::mem::take(&mut self.order);
        self.pairs.clear();
        for (k, &a) in order.iter().enumerate() {
            let ba = boxes[a as usize];
            for &b in &order[k..] {
                let bb = boxes[b as usize];
                if bb.0.x > ba.1.x + reach {
                    break;
                }
                let g = (ba.0 - bb.1).max(bb.0 - ba.1).max(DVec3::ZERO);
                if g.length_squared() > r2 {
                    continue;
                }
                // Near on the drawing: only a top half against a bottom half (class 3).
                let near = quick && (a / 2 == b / 2 || self.patches_near(a / 2, b / 2));
                if near && a % 2 == b % 2 {
                    continue;
                }
                for (pa, pb) in [(a, b), (b, a)] {
                    if a == b && pa != pb {
                        continue;
                    }
                    let (lo, hi) = boxes[pb as usize];
                    for k1 in self.ppts_start[pa as usize]..self.ppts_start[pa as usize + 1] {
                        let i = self.ppts[k1 as usize] as usize;
                        let p = pos[i];
                        // The point's distance to the other patch's box first.
                        if (lo - p).max(p - hi).max(DVec3::ZERO).length_squared() > r2 {
                            continue;
                        }
                        if near && self.sheet[i] == 2 {
                            continue;
                        }
                        for k2 in self.ptris_start[pb as usize]..self.ptris_start[pb as usize + 1] {
                            let ti = self.ptris[k2 as usize];
                            self.consider(i, p, ti, pos, tris, r2, quick);
                        }
                    }
                    if a == b {
                        break;
                    }
                }
            }
        }
        self.boxes = boxes;
        self.order = order;
        // Into lists by point; crease sides already known carry over.
        self.pairs.sort_unstable();
        // A weld point sits in both halves of its patch: once each.
        self.pairs.dedup();
        let old_pts = std::mem::take(&mut self.pts);
        let old_start = std::mem::take(&mut self.start);
        let old_cand = std::mem::take(&mut self.cand);
        let pairs = std::mem::take(&mut self.pairs);
        for (k, &(i, ti, class)) in pairs.iter().enumerate() {
            if k == 0 || pairs[k - 1].0 != i {
                self.pts.push(i);
                self.start.push(self.cand.len() as u32);
            }
            let mut side = match class {
                1 => 0,
                2 => self.far_side(i as usize, &tris[ti as usize]),
                _ => 1,
            };
            if side == 0 {
                if let Ok(o) = old_pts.binary_search(&i) {
                    if let Some(c) = old_cand[old_start[o] as usize..old_start[o + 1] as usize].iter().find(|c| c.0 == ti) {
                        side = c.2;
                    }
                }
            }
            self.cand.push((ti, class, side));
        }
        self.pairs = pairs;
        self.start.push(self.cand.len() as u32);
        if !self.new_paths.is_empty() {
            self.paths.append(&mut self.new_paths);
            self.paths.sort_unstable_by_key(|e| e.0);
            self.paths.dedup_by_key(|e| e.0);
        }
        self.stats.0 += 1;
        self.stats.1 += self.pts.len();
        self.stats.2 += self.cand.len();
    }

    /// Every substep: search again if something has moved half the margin;
    /// then push watched points out to the gap, a share `soft` of the overlap at a time.
    /// `w`, `wz`: the points' inverse masses (in-plane, up); a weld held in its plane (wz 0) is only pushed in-plane.
    pub fn project(&mut self, pos: &mut [DVec3], prev: &mut [DVec3], w: &[f64], wz: &[f64], tris: &[[u32; 3]], soft: f64) {
        let lim = 0.25 * self.margin * self.margin;
        if pos.iter().zip(&self.at_search).any(|(p, q)| (*p - *q).length_squared() > lim) {
            self.search(pos, tris);
        }
        // Each triangle's facing at the start of the step and now (once per
        // step, not per watched pair: the other sheet's pairs are many while
        // the sheets still lie together; session 43).
        if self.pts.is_empty() {
            return;
        }
        self.tri_now.clear();
        self.tri_prev.clear();
        for t in tris {
            let (a, b, c) = (pos[t[0] as usize], pos[t[1] as usize], pos[t[2] as usize]);
            self.tri_now.push((b - a).cross(c - a).normalize_or_zero());
            let (a, b, c) = (prev[t[0] as usize], prev[t[1] as usize], prev[t[2] as usize]);
            self.tri_prev.push((b - a).cross(c - a));
        }
        for k in 0..self.pts.len() {
            let i = self.pts[k] as usize;
            let p = pos[i];
            let range = self.start[k] as usize..self.start[k + 1] as usize;
            // Nearest triangle; where it's met on an edge or corner, the
            // triangles sharing that nearest point give the side together.
            // The other sheet (class 3) only ever acts through a crossing (below).
            let mut best: Option<(f64, DVec3, usize)> = None;
            self.near_q.clear();
            for c in range.clone() {
                if self.cand[c].1 == 3 {
                    self.near_q.push((f64::INFINITY, DVec3::ZERO));
                    continue;
                }
                let t = tris[self.cand[c].0 as usize];
                let q = closest_on_tri(p, pos[t[0] as usize], pos[t[1] as usize], pos[t[2] as usize]);
                let d2 = (p - q).length_squared();
                self.near_q.push((d2, q));
                if best.is_none_or(|(bd, _, _)| d2 < bd) {
                    best = Some((d2, q, c));
                }
            }
            let first = range.start;
            // Crossed during this step (session 43, Guy: a point must never get
            // to the other side): on one side of a watched face at the start of
            // the step and on the other now, over the face. Back to the side it
            // came from, the gap off, before the step ends; every watched face,
            // not only the nearest.
            let pp = prev[i];
            let mut crossed: Option<(f64, DVec3)> = None;
            for c in range.clone() {
                let ti = self.cand[c].0 as usize;
                let t = tris[ti];
                // Sides of the face's plane first (cheap): no change, no crossing.
                let before = (pp - prev[t[0] as usize]).dot(self.tri_prev[ti]);
                let n = self.tri_now[ti];
                let plane = (p - pos[t[0] as usize]).dot(n);
                if before == 0.0 || n == DVec3::ZERO || (before > 0.0) == (plane > 0.0) {
                    continue;
                }
                // Where the path meets the plane (straight lines through the
                // step), is that inside the triangle as it was then? The
                // standard point-face test (Bridson et al. 2002), unlike "over
                // the face now", also catches a point slipping past near an edge.
                let (pa, pb, pc) = (prev[t[0] as usize], prev[t[1] as usize], prev[t[2] as usize]);
                let pl = self.tri_prev[ti].length();
                if pl == 0.0 {
                    continue;
                }
                let d0 = before / pl;
                let s_ = d0 / (d0 - plane);
                if !(0.0..=1.0).contains(&s_) {
                    continue;
                }
                let lerp = |x: DVec3, y: DVec3| x + (y - x) * s_;
                let (a, b, cc) = (lerp(pa, pos[t[0] as usize]), lerp(pb, pos[t[1] as usize]), lerp(pc, pos[t[2] as usize]));
                let x = lerp(pp, p);
                let bw = bary(x, a, b, cc);
                let tol = -0.02;
                if bw[0] < tol || bw[1] < tol || bw[2] < tol {
                    continue;
                }
                // The deepest crossing decides (out of it, out of the rest).
                if crossed.is_none_or(|x| plane.abs() > x.0) {
                    let side = if before > 0.0 { 1.0 } else { -1.0 };
                    // The other sheet (and a crease) may touch: only the small gap.
                    let g = if self.cand[c].1 == 2 { self.gap } else { self.crease_gap };
                    // Back along the face's normal to its own side, the gap off.
                    crossed = Some((plane.abs(), n * (side * g - plane)));
                }
            }
            if crossed.is_none() && best.is_none() {
                continue;
            }
            // A face of the other sheet nearer than the nearest one watched
            // otherwise: nothing to push this step (as when it was the nearest
            // itself). Only faces whose plane is nearer need the exact distance.
            if crossed.is_none() {
                let bd = best.map_or(f64::INFINITY, |b| b.0);
                let shadowed = range.clone().any(|c| {
                    if self.cand[c].1 != 3 {
                        return false;
                    }
                    let ti = self.cand[c].0 as usize;
                    let t = tris[ti];
                    let plane = (p - pos[t[0] as usize]).dot(self.tri_now[ti]);
                    plane * plane < bd && (p - closest_on_tri(p, pos[t[0] as usize], pos[t[1] as usize], pos[t[2] as usize])).length_squared() < bd
                });
                if shadowed {
                    continue;
                }
            }
            let (d2, q, bc) = best.unwrap_or((f64::INFINITY, DVec3::ZERO, range.start));
            let (c, caught) = if let Some((_, c)) = crossed {
                (c, true)
            } else {
                let class = self.cand[bc].1;
                let tol = d2 * 1e-6 + 1e-20;
                let mut nsum = DVec3::ZERO;
                for c in range.clone() {
                    if self.cand[c].1 != class || (self.near_q[c - first].0 - d2).abs() > tol {
                        continue;
                    }
                    let t = tris[self.cand[c].0 as usize];
                    let (a, b, cc) = (pos[t[0] as usize], pos[t[1] as usize], pos[t[2] as usize]);
                    {
                        let n = (b - a).cross(cc - a);
                        let l = n.length();
                        if l > 0.0 {
                            nsum += n / l;
                        }
                    }
                }
                let l = nsum.length();
                if l == 0.0 {
                    continue;
                }
                let n = nsum / l;
                let d = d2.sqrt();
                let along = (p - q).dot(n);
                let (gap, s) = if class == 3 {
                    // The other sheet: only a crossing caught as it happens (above).
                    // Near a weld the sheets rightly come closer than a thickness,
                    // and which side is which can't be told from the faces alone.
                    continue;
                } else {
                    let side = self.cand[bc].2;
                    if side == 0 {
                        // Side not known yet: learn it once the point is clearly over the face.
                        // (A solid's far part on its own flat panel too.)
                        if d > 2.0 * self.crease_gap && along.abs() >= 0.5 * d {
                            self.cand[bc].2 = if along > 0.0 { 1 } else { -1 };
                        }
                        continue;
                    }
                    (if class == 2 { self.gap } else { self.crease_gap }, side as f64)
                };
                let along = along * s;
                // A far part met from behind but already deep (over half the search
                // margin) never crossed it here: a crossing is caught as it happens,
                // shallow. That is the sheet curving round near a part only a little
                // further along the drawing (a small Collision limit); pushing it
                // out would yank the sheet across (Guy's piece sank at 10 mm).
                if class != 1 && along < 0.0 && d > 0.5 * self.margin {
                    continue;
                }
                let c = if along < 0.0 {
                    // On the wrong side (inside the other part / through the crease): back out to the gap.
                    q + n * (s * gap) - p
                } else if d < gap && d > 1e-12 {
                    (p - q) / d * (gap - d)
                } else {
                    continue;
                };
                (c, false)
            };
            let mut c = if caught { c } else { c * soft };
            if w[i] == 0.0 {
                continue;
            }
            if wz[i] == 0.0 {
                c.z = 0.0;
            }
            let cl = c.length();
            if cl < 1e-300 {
                continue;
            }
            // A caught crossing goes all the way back (it is only this step's move).
            let cap = if caught { 0.5 * self.margin } else { self.gap };
            if cl > cap {
                c *= cap / cl;
            }
            // The push itself gives no speed (it would throw the point off and
            // pump energy where two parts press together); the speed toward
            // the other part is taken away instead (Radioss's contact damping).
            pos[i] += c;
            prev[i] += c;
            let dir = c / c.length().max(1e-300);
            let vn = (pos[i] - prev[i]).dot(dir);
            if vn < 0.0 {
                prev[i] += dir * vn;
            }
            self.pushed += 1;
        }
    }
}

/// Does a point moving in a straight line from `p0` to `p1` pass through the
/// triangle moving from `t0` to `t1` (corners in straight lines too)? The
/// point-face test Fast V3 uses (Bridson et al. 2002): the side of the face's
/// plane changes, and where the path meets the plane lies inside the triangle
/// as it was then. A point starting exactly on the plane is left alone.
pub fn path_crosses(p0: DVec3, p1: DVec3, t0: [DVec3; 3], t1: [DVec3; 3]) -> bool {
    path_crossing(p0, p1, t0, t1).is_some()
}

/// As `path_crosses`, with the share of the move (0 to 1) at which it crosses.
pub fn path_crossing(p0: DVec3, p1: DVec3, t0: [DVec3; 3], t1: [DVec3; 3]) -> Option<f64> {
    let n0 = (t0[1] - t0[0]).cross(t0[2] - t0[0]);
    let before = (p0 - t0[0]).dot(n0);
    let n1 = (t1[1] - t1[0]).cross(t1[2] - t1[0]).normalize_or_zero();
    let after = (p1 - t1[0]).dot(n1);
    if before == 0.0 || n1 == DVec3::ZERO || (before > 0.0) == (after > 0.0) {
        return None;
    }
    let pl = n0.length();
    if pl == 0.0 {
        return None;
    }
    let d0 = before / pl;
    let s = d0 / (d0 - after);
    if !(0.0..=1.0).contains(&s) {
        return None;
    }
    let lerp = |x: DVec3, y: DVec3| x + (y - x) * s;
    let bw = bary(lerp(p0, p1), lerp(t0[0], t1[0]), lerp(t0[1], t1[1]), lerp(t0[2], t1[2]));
    let tol = -0.02;
    (bw[0] >= tol && bw[1] >= tol && bw[2] >= tol).then_some(s)
}

/// Barycentric weights of `q` (a point on the triangle) on its corners.
pub(crate) fn weights_on_tri(q: DVec3, a: DVec3, b: DVec3, c: DVec3) -> [f64; 3] {
    bary(q, a, b, c)
}

/// How far the pieces pass into each other (for checking, not used while
/// solving): points of one piece inside another's closed surface, the
/// deepest of them, and the closest any outside point comes (normalised).
pub fn penetration(pos: &[DVec3], mesh: &SheetMesh) -> (usize, f64, f64) {
    let (comp, ncomp) = components(mesh);
    if ncomp < 2 {
        return (0, 0.0, f64::INFINITY);
    }
    let b = bounds(pos, &comp, ncomp);
    let mut count = 0;
    let mut deepest: f64 = 0.0;
    let mut closest = f64::INFINITY;
    // A slightly skewed ray so it doesn't run along mesh edges.
    let dir = DVec3::new(1.0, 0.000_123_7, 0.000_311_3).normalize();
    for (i, p) in pos.iter().enumerate() {
        for c in 0..ncomp {
            if c == comp[i] as usize {
                continue;
            }
            let (lo, hi) = b[c];
            if p.x < lo.x || p.y < lo.y || p.z < lo.z || p.x > hi.x || p.y > hi.y || p.z > hi.z {
                continue;
            }
            let mut crossings = 0;
            let mut near = f64::INFINITY;
            for t in &mesh.tris {
                if comp[t[0] as usize] as usize != c {
                    continue;
                }
                let (a, bb, cc) = (pos[t[0] as usize], pos[t[1] as usize], pos[t[2] as usize]);
                near = near.min((closest_on_tri(*p, a, bb, cc) - *p).length());
                // Möller–Trumbore.
                let e1 = bb - a;
                let e2 = cc - a;
                let h = dir.cross(e2);
                let det = e1.dot(h);
                if det.abs() < 1e-14 {
                    continue;
                }
                let f = 1.0 / det;
                let s = *p - a;
                let u = f * s.dot(h);
                if !(0.0..=1.0).contains(&u) {
                    continue;
                }
                let q = s.cross(e1);
                let v = f * dir.dot(q);
                if v < 0.0 || u + v > 1.0 {
                    continue;
                }
                if f * e2.dot(q) > 0.0 {
                    crossings += 1;
                }
            }
            if crossings % 2 == 1 {
                count += 1;
                deepest = deepest.max(near);
            } else {
                closest = closest.min(near);
            }
        }
    }
    (count, deepest, closest)
}

/// Segment p0–p1 crosses triangle (a, b, c) at an inner point of both (Möller–Trumbore).
fn segment_hits_tri(p0: DVec3, p1: DVec3, a: DVec3, b: DVec3, c: DVec3) -> bool {
    let d = p1 - p0;
    let e1 = b - a;
    let e2 = c - a;
    let h = d.cross(e2);
    let det = e1.dot(h);
    if det.abs() < 1e-14 * e1.length() * e2.length() * d.length() {
        return false;
    }
    let f = 1.0 / det;
    let s = p0 - a;
    let u = f * s.dot(h);
    if !(0.0..=1.0).contains(&u) {
        return false;
    }
    let q = s.cross(e1);
    let v = f * d.dot(q);
    if v < 0.0 || u + v > 1.0 {
        return false;
    }
    let t = f * e2.dot(q);
    (0.0..=1.0).contains(&t)
}

/// Pairs of triangles that pass through each other (for checking, not used
/// while solving; session 43). Triangles sharing a corner are left out. Works
/// on one piece folding through itself as well as on pieces through each
/// other, with holes and plates (unlike `penetration`, which needs closed
/// surfaces). Sorted pairs (lower triangle first).
pub fn self_crossings(pos: &[DVec3], tris: &[[u32; 3]]) -> Vec<(u32, u32)> {
    if tris.is_empty() {
        return Vec::new();
    }
    let mut edge = 0.0;
    for t in tris {
        edge += (pos[t[1] as usize] - pos[t[0] as usize]).length();
    }
    let cell = (2.0 * edge / tris.len() as f64).max(1e-9);
    let origin = pos.iter().fold(DVec3::splat(f64::INFINITY), |a, p| a.min(*p));
    let key = |p: DVec3| {
        let q = (p - origin) / cell;
        (q.x.floor() as i64, q.y.floor() as i64, q.z.floor() as i64)
    };
    let mut grid: Vec<((i64, i64, i64), u32)> = Vec::new();
    for (ti, t) in tris.iter().enumerate() {
        let (a, b, c) = (pos[t[0] as usize], pos[t[1] as usize], pos[t[2] as usize]);
        if !(a.is_finite() && b.is_finite() && c.is_finite()) {
            continue;
        }
        let lo = key(a.min(b).min(c));
        let hi = key(a.max(b).max(c));
        if hi.0 - lo.0 > MAX_SPAN || hi.1 - lo.1 > MAX_SPAN || hi.2 - lo.2 > MAX_SPAN {
            continue;
        }
        for x in lo.0..=hi.0 {
            for y in lo.1..=hi.1 {
                for z in lo.2..=hi.2 {
                    grid.push(((x, y, z), ti as u32));
                }
            }
        }
    }
    grid.sort_unstable();
    let mut out = Vec::new();
    let mut s = 0;
    while s < grid.len() {
        let mut e = s;
        while e < grid.len() && grid[e].0 == grid[s].0 {
            e += 1;
        }
        for i in s..e {
            let ta = tris[grid[i].1 as usize];
            let pa = [pos[ta[0] as usize], pos[ta[1] as usize], pos[ta[2] as usize]];
            let (alo, ahi) = (pa[0].min(pa[1]).min(pa[2]), pa[0].max(pa[1]).max(pa[2]));
            for j in (i + 1)..e {
                let tb = tris[grid[j].1 as usize];
                if ta.iter().any(|v| tb.contains(v)) {
                    continue;
                }
                let pb = [pos[tb[0] as usize], pos[tb[1] as usize], pos[tb[2] as usize]];
                let (blo, bhi) = (pb[0].min(pb[1]).min(pb[2]), pb[0].max(pb[1]).max(pb[2]));
                if alo.x > bhi.x || alo.y > bhi.y || alo.z > bhi.z || blo.x > ahi.x || blo.y > ahi.y || blo.z > ahi.z {
                    continue;
                }
                let hit = (0..3).any(|k| segment_hits_tri(pa[k], pa[(k + 1) % 3], pb[0], pb[1], pb[2]))
                    || (0..3).any(|k| segment_hits_tri(pb[k], pb[(k + 1) % 3], pa[0], pa[1], pa[2]));
                if hit {
                    let (x, y) = (grid[i].1, grid[j].1);
                    out.push((x.min(y), x.max(y)));
                }
            }
        }
        s = e;
    }
    out.sort_unstable();
    out.dedup();
    out
}

#[cfg(test)]
mod crossing_tests {
    use super::*;

    #[test]
    fn crossing_triangles_found_touching_ones_not() {
        let pos = vec![
            DVec3::new(0.0, 0.0, 0.0), DVec3::new(2.0, 0.0, 0.0), DVec3::new(0.0, 2.0, 0.0),
            // Through the first one.
            DVec3::new(0.5, 0.5, -1.0), DVec3::new(0.5, 0.5, 1.0), DVec3::new(1.5, 0.6, 0.0),
            // Shares a corner with the first one.
            DVec3::new(0.0, 0.0, 0.0), DVec3::new(-1.0, 0.0, 1.0), DVec3::new(-1.0, 1.0, 0.0),
            // Above, apart.
            DVec3::new(0.0, 0.0, 3.0), DVec3::new(2.0, 0.0, 3.0), DVec3::new(0.0, 2.0, 3.0),
        ];
        let tris = vec![[0, 1, 2], [3, 4, 5], [0, 7, 8], [9, 10, 11]];
        assert_eq!(self_crossings(&pos, &tris), vec![(0, 1)]);
    }
}
