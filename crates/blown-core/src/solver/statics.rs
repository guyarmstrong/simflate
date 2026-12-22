//! Core B: quasi-static Newton solver (`Tuning::core` = 1).
//!
//! The XPBD core (core 0) restarts every constraint force from zero each
//! substep and gets one pass, so the sheet behaves ~25× softer in-plane than
//! the steel it is given (tuning log, session 8): it can stretch and squash
//! into a smooth dome instead of folding. Real 1 mm steel on a 300 mm piece
//! is paper-like — it bends easily but barely stretches, so it must facet and
//! ridge.
//!
//! This core finds the resting shape directly each frame: the pressure is
//! stepped up, then the total energy
//!
//!   E(x) = Σ ½k(l − r)²  +  Σ ½k_b(θ − θ₀)²  −  p·V(x)  +  Σ ½(m/h²)|x − x_prev|²
//!          stretch links    bending hinges      pressure     small stabiliser
//!
//! is minimised by projected Newton (springs' Hessians clamped to positive,
//! hinges Gauss-Newton, pressure left out of the Hessian) with a sparse
//! Cholesky (faer) whose symbolic analysis is reused for the whole run, and a
//! backtracking line search on E. Stiffness is exactly what the material
//! says, however stiff. After each solve, links and hinges whose force passes
//! their yield set permanently by exactly the excess (force-based, judged at
//! equilibrium, so independent of step size). Welds stay on the weld plane.
//! Plates: Rev A clamps after each solve (the folds then set around the
//! clamp: a drum with steep walls, session 28); Rev B adds them to E as a
//! stiff push-back on any point past a plate face, so the resting shape is
//! found against them. Soap uses core 0.

use faer::linalg::solvers::SolveCore;
use faer::sparse::linalg::LltError;
use faer::sparse::linalg::solvers::{Llt, SymbolicLlt};
use faer::sparse::{SparseColMatRef, SymbolicSparseColMat};
use faer::{Conj, MatMut, Side};
use glam::DVec3;

use super::par::{self, Batch, Shared};

/// A quick hasher for the armed pairs' keys (point << 32 | triangle): the
/// standard one was a noticeable share of the collision work.
#[derive(Default, Clone, Copy)]
pub(crate) struct FastHash;
impl std::hash::BuildHasher for FastHash {
    type Hasher = FastHasher;
    fn build_hasher(&self) -> FastHasher {
        FastHasher(0)
    }
}
pub(crate) struct FastHasher(u64);
impl std::hash::Hasher for FastHasher {
    fn finish(&self) -> u64 {
        self.0
    }
    fn write(&mut self, bytes: &[u8]) {
        for b in bytes {
            self.0 = (self.0 ^ *b as u64).wrapping_mul(0x100_0000_01B3);
        }
    }
    fn write_u64(&mut self, v: u64) {
        let mut h = v.wrapping_mul(0x9E37_79B9_7F4A_7C15);
        h ^= h >> 29;
        self.0 = h;
    }
}

// Balanced V3 cost check (BLOWN_TIMES, desktop only): seconds in search, arm, clip, step check, contact energy.
#[cfg(not(target_arch = "wasm32"))]
thread_local! { static TIMES: std::cell::RefCell<[f64; 6]> = const { std::cell::RefCell::new([0.0; 6]) }; }
#[cfg(not(target_arch = "wasm32"))]
fn timed<R>(k: usize, f: impl FnOnce() -> R) -> R {
    let t = std::time::Instant::now();
    let r = f();
    TIMES.with(|c| c.borrow_mut()[k] += t.elapsed().as_secs_f64());
    r
}
#[cfg(target_arch = "wasm32")]
fn timed<R>(_k: usize, f: impl FnOnce() -> R) -> R {
    f()
}
use crate::contact::{closest_on_tri, path_crossing, weights_on_tri};
use super::{dihedral, wrap_angle, Sim};
use crate::mesh::VertexKind;

/// Sparse lower-triangle pattern of the 3N×3N Hessian, built once. Columns
/// hold whole 3×3 vertex blocks (the upper part of diagonal blocks is stored
/// but never read), so entry (3i+r, 3j+c), i ≥ j, sits at
/// `col_ptr[3j+c] + 3·slot(i in nbrs[j]) + r`.
pub(super) struct Statics {
    col_ptr: Vec<usize>,
    /// Vertices i ≥ j coupled to vertex j, sorted.
    nbrs: Vec<Vec<u32>>,
    symbolic: SymbolicSparseColMat<usize>,
    llt_sym: SymbolicLlt<usize>,
    /// Per stretch link: block slots for (a,a), (b,b), (max,min).
    stretch_slots: Vec<[u32; 3]>,
    /// Per hinge: block slot for each ordered vertex pair (i ≥ j by index).
    bend_slots: Vec<[u32; 16]>,
    values: Vec<f64>,
    /// The current factorisation and how many frames old it is.
    llt: Option<Llt<usize, f64>>,
    pub(super) age: u32,
    /// The buckling-mode seed has been applied (once per run).
    seeded: bool,
    /// Buckling-shape search: the shapes found so far (carried from check to
    /// check so each converges in a few rounds) and the next frame to check.
    modes: Vec<Vec<f64>>,
    next_check: u32,
}

/// Cholesky of the assembled Hessian; on failure shift the diagonal and retry.
fn factor(st: &mut Statics, n: usize) -> Option<Llt<usize, f64>> {
    factor_shifted(st, n).map(|(f, _)| f)
}

/// As `factor`, also returning the diagonal shift it needed.
fn factor_shifted(st: &mut Statics, n: usize) -> Option<(Llt<usize, f64>, f64)> {
    let mut shift = 0.0;
    loop {
        let mat = SparseColMatRef::new(st.symbolic.as_ref(), &st.values);
        match Llt::try_new_with_symbolic(st.llt_sym.clone(), mat, Side::Lower) {
            Ok(f) => return Some((f, shift)),
            Err(LltError::Numeric(_)) | Err(LltError::Generic(_)) => {
                let s = if shift == 0.0 { 1e-6 } else { shift * 10.0 };
                let add = s - shift;
                for dof in 0..3 * n {
                    st.add_diag(dof, add);
                }
                shift = s;
                if shift > 1e6 {
                    return None;
                }
            }
        }
    }
}

impl Statics {
    pub(super) fn new(sim: &Sim) -> Statics {
        let n = sim.pos.len();
        let mut nbrs: Vec<Vec<u32>> = (0..n).map(|j| vec![j as u32]).collect();
        let mut link = |a: u32, b: u32| {
            let (i, j) = if a >= b { (a, b) } else { (b, a) };
            nbrs[j as usize].push(i);
        };
        for s in &sim.stretch {
            link(s.a, s.b);
        }
        for b in &sim.bend {
            for x in 0..4 {
                for y in 0..x {
                    link(b.v[x], b.v[y]);
                }
            }
        }
        for v in nbrs.iter_mut() {
            v.sort_unstable();
            v.dedup();
        }
        let mut col_ptr = Vec::with_capacity(3 * n + 1);
        let mut row_idx = Vec::new();
        col_ptr.push(0usize);
        for j in 0..n {
            for _c in 0..3 {
                for &i in &nbrs[j] {
                    for r in 0..3 {
                        row_idx.push(3 * i as usize + r);
                    }
                }
                col_ptr.push(row_idx.len());
            }
        }
        let symbolic = SymbolicSparseColMat::new_checked(3 * n, 3 * n, col_ptr.clone(), None, row_idx);
        let llt_sym = SymbolicLlt::try_new(symbolic.as_ref(), Side::Lower).expect("symbolic Cholesky");
        let slot = |a: u32, b: u32| -> u32 {
            let (i, j) = if a >= b { (a, b) } else { (b, a) };
            nbrs[j as usize].binary_search(&i).expect("pattern") as u32
        };
        let stretch_slots = sim.stretch.iter().map(|s| [slot(s.a, s.a), slot(s.b, s.b), slot(s.a, s.b)]).collect();
        let bend_slots = sim
            .bend
            .iter()
            .map(|b| {
                let mut o = [0u32; 16];
                for x in 0..4 {
                    for y in 0..4 {
                        o[4 * x + y] = slot(b.v[x], b.v[y]);
                    }
                }
                o
            })
            .collect();
        let nnz = symbolic.row_idx().len();
        Statics { col_ptr, nbrs, symbolic, llt_sym, stretch_slots, bend_slots, values: vec![0.0; nnz], llt: None, age: 0, seeded: false, modes: Vec::new(), next_check: 0 }
    }

    /// Add the 3×3 block `m` (row vertex i, column vertex j; any order) at a
    /// precomputed slot.
    fn add_block(&mut self, i: u32, j: u32, slot: u32, m: &[[f64; 3]; 3]) {
        let values = Shared(self.values.as_mut_ptr());
        // Safety: `&mut self`, nothing else writes.
        unsafe { add_block_at(&self.col_ptr, &values, i, j, slot, m) }
    }

    /// Block slot of the vertex pair, if the pattern couples them.
    fn slot(&self, a: u32, b: u32) -> Option<u32> {
        let (i, j) = if a >= b { (a, b) } else { (b, a) };
        self.nbrs[j as usize].binary_search(&i).ok().map(|s| s as u32)
    }

    /// y = H·x for the symmetric matrix held as its lower triangle.
    fn sym_mul(&self, x: &[f64], y: &mut [f64]) {
        y.iter_mut().for_each(|v| *v = 0.0);
        let rows = self.symbolic.row_idx();
        for col in 0..x.len() {
            for p in self.col_ptr[col]..self.col_ptr[col + 1] {
                let row = rows[p];
                if row < col {
                    continue; // upper half of a diagonal block: not part of the matrix
                }
                let v = self.values[p];
                y[row] += v * x[col];
                if row != col {
                    y[col] += v * x[row];
                }
            }
        }
    }

    fn add_diag(&mut self, dof: usize, v: f64) {
        let j = dof / 3;
        let c = dof % 3;
        // The diagonal block is slot 0 (nbrs[j] starts with j itself).
        self.values[self.col_ptr[3 * j + c] + c] += v;
    }
}

/// `Statics::add_block` on a shared value array.
///
/// # Safety
/// No other thread may write the same block at the same time.
unsafe fn add_block_at(col_ptr: &[usize], values: &Shared<f64>, i: u32, j: u32, slot: u32, m: &[[f64; 3]; 3]) {
    let (cj, tr) = if i >= j { (j, false) } else { (i, true) };
    for c in 0..3 {
        let base = col_ptr[3 * cj as usize + c] + 3 * slot as usize;
        for r in 0..3 {
            *unsafe { values.at(base + r) } += if tr { m[c][r] } else { m[r][c] };
        }
    }
}

/// s·[v]×, the matrix of v × (·).
fn skew(v: DVec3, s: f64) -> [[f64; 3]; 3] {
    [[0.0, -v.z * s, v.y * s], [v.z * s, 0.0, -v.x * s], [-v.y * s, v.x * s, 0.0]]
}

/// Deterministic value in [−1, 1] per (seed, a, b).
fn unit_hash(seed: u64, a: u64, b: u64) -> f64 {
    let mut h = seed ^ (a << 40) ^ b.wrapping_mul(0x2545_F491_4F6C_DD1D);
    h = h.wrapping_mul(0x9E37_79B9_7F4A_7C15);
    h ^= h >> 31;
    h = h.wrapping_mul(0xBF58_476D_1CE4_E5B9);
    h ^= h >> 29;
    (h >> 11) as f64 / (1u64 << 53) as f64 * 2.0 - 1.0
}

/// Eigen-decomposition of a small symmetric matrix (cyclic Jacobi).
/// Returns (values, vectors as columns: vecs[row][k]).
fn jacobi_eigen(mut a: Vec<Vec<f64>>) -> (Vec<f64>, Vec<Vec<f64>>) {
    let m = a.len();
    let mut v: Vec<Vec<f64>> = (0..m).map(|i| (0..m).map(|j| if i == j { 1.0 } else { 0.0 }).collect()).collect();
    for _ in 0..100 {
        let mut off = 0.0;
        for i in 0..m {
            for j in 0..m {
                if i != j {
                    off += a[i][j] * a[i][j];
                }
            }
        }
        if off < 1e-30 {
            break;
        }
        for p in 0..m {
            for q in p + 1..m {
                if a[p][q] == 0.0 {
                    continue;
                }
                let theta = (a[q][q] - a[p][p]) / (2.0 * a[p][q]);
                let t = if theta == 0.0 { 1.0 } else { theta.signum() / (theta.abs() + (theta * theta + 1.0).sqrt()) };
                let c = 1.0 / (t * t + 1.0).sqrt();
                let s = t * c;
                for k in 0..m {
                    let (akp, akq) = (a[k][p], a[k][q]);
                    a[k][p] = c * akp - s * akq;
                    a[k][q] = s * akp + c * akq;
                }
                for k in 0..m {
                    let (apk, aqk) = (a[p][k], a[q][k]);
                    a[p][k] = c * apk - s * aqk;
                    a[q][k] = s * apk + c * aqk;
                }
                for row in v.iter_mut() {
                    let (vkp, vkq) = (row[p], row[q]);
                    row[p] = c * vkp - s * vkq;
                    row[q] = s * vkp + c * vkq;
                }
            }
        }
    }
    ((0..m).map(|i| a[i][i]).collect(), v)
}

/// Plate push-back for a point `d` mm past a face (negative: short of it):
/// (energy, its slope, its curvature). Zero until `band` mm short of the
/// face, a cubic across the band, then ½k·d² continued past the face, so the
/// energy is smooth to second order (no kink for Newton). band 0 = the plain
/// one-sided ½k·d².
fn plate_push(d: f64, k: f64, band: f64) -> (f64, f64, f64) {
    if band <= 0.0 {
        return if d > 0.0 { (0.5 * k * d * d, k * d, k) } else { (0.0, 0.0, 0.0) };
    }
    if d <= -band {
        (0.0, 0.0, 0.0)
    } else if d < 0.0 {
        let s = d + band;
        (k * s * s * s / (6.0 * band), k * s * s / (2.0 * band), k * s / band)
    } else {
        (k * (0.5 * d * d + 0.5 * band * d + band * band / 6.0), k * (d + 0.5 * band), k)
    }
}

fn outer(a: DVec3, b: DVec3, s: f64) -> [[f64; 3]; 3] {
    let (a, b) = (a.to_array(), b.to_array());
    let mut m = [[0.0; 3]; 3];
    for r in 0..3 {
        for c in 0..3 {
            m[r][c] = s * a[r] * b[c];
        }
    }
    m
}

impl Sim {
    /// Stretch stiffness of a link (its XPBD compliance's inverse).
    fn k_link(&self, k: usize) -> f64 {
        1.0 / self.stretch[k].alpha
    }

    /// Is degree of freedom (vertex i, axis a) free to move?
    fn dof_free(&self, i: usize, a: usize) -> bool {
        if a == 2 {
            self.wz[i] > 0.0
        } else {
            self.w[i] > 0.0
        }
    }

    /// Plates in the energy (session 28, Rev B): the faces and their
    /// push-back stiffness (`plate_stiffness` × the mean link's), or None.
    /// Rev A uses them too when clamp areas are drawn (session 31): its own
    /// way, putting points back on the plates after the solve, can't hold a
    /// clamp area: each frame's solve bulged the clamped ring freely, the
    /// snap back compressed the metal round it, it set, and the sheet
    /// crumpled (clamp-ring test: 0.5 L instead of 2.3 L, ring pushed to
    /// +26 mm). Putting points back after setting, or after every Newton
    /// step, didn't cure it (tuning log). Plain plates keep Rev A's handling.
    fn plate_penalty(&self) -> Option<f64> {
        let clamp_areas = self.plates.as_ref().is_some_and(|p| p.shape.iter().any(Option::is_some));
        if self.plates.is_none() || (self.settings.rev < 1 && !clamp_areas) || self.stretch.is_empty() {
            return None;
        }
        let mean = (0..self.stretch.len()).map(|k| self.k_link(k)).sum::<f64>() / self.stretch.len() as f64;
        Some(self.tuning.plate_stiffness * mean)
    }

    /// Balanced V3 (session 44): push-apart stiffness for parts closer than
    /// the gap (`static_contact_stiffness` × the mean link's), or None.
    fn static_contact_k(&self) -> Option<f64> {
        if self.self_touch.is_none() || self.stretch.is_empty() {
            return None;
        }
        let mean = (0..self.stretch.len()).map(|k| self.k_link(k)).sum::<f64>() / self.stretch.len() as f64;
        Some(self.tuning.static_contact_stiffness * mean)
    }

    /// Balanced V3: the push gap: the sheet thickness, so the Newton step
    /// sees the other part coming (a push only within the small gap left it
    /// aiming through the other sheet, stopped short every step: session 44).
    /// The push starts at twice the gap, only for pairs apart once (`static_arm`).
    fn static_gap(&self, _class: u8) -> f64 {
        self.self_touch.as_ref().map_or(0.0, |sc| sc.gaps().0)
    }

    /// Balanced V3: pairs once fully apart (past where the push starts, on
    /// the right side) get the push from then on. Pairs that have never been
    /// that far apart (the sheets lifting off each other at the start, by the
    /// welds, in clamp areas) don't: pushing them while they first separated
    /// acted as extra pressure and blew a plain L shape up 10 % (session 44).
    /// The crossing guard covers every pair either way.
    fn static_arm(&mut self) {
        let Some(sc) = &self.self_touch else { return };
        let guard = self.tuning.static_arm_gap * sc.gaps().0;
        // The pairs as one list, then the distance test on several cores;
        // the results go in in the list's order (the same run every time).
        let mut pairs = std::mem::take(&mut self.static_pairs);
        pairs.clear();
        sc.for_pairs(|i, ti, class| pairs.push((i as u32, ti as u32, class)));
        let (x, tris) = (&self.pos, &self.mesh.tris);
        let mut far = vec![false; pairs.len()];
        let out = Shared(far.as_mut_ptr());
        par::for_batches(&[Batch { range: 0..pairs.len(), independent: true }], |k| {
            let (i, ti, class) = pairs[k];
            let t = &tris[ti as usize];
            let tv = [x[t[0] as usize], x[t[1] as usize], x[t[2] as usize]];
            let p = x[i as usize];
            // Distance to the face's plane first (never more than to the
            // face, so far enough there is far enough), the face itself if not.
            let n = (tv[1] - tv[0]).cross(tv[2] - tv[0]);
            let l = n.length();
            let ok = l > 0.0 && Self::static_right_side(class, sc.far_side(i as usize, t), p, tv) == Some(true) && (((p - tv[0]).dot(n) / l).abs() >= guard || (p - closest_on_tri(p, tv[0], tv[1], tv[2])).length() >= guard);
            // Safety: one write per index.
            unsafe { *out.at(k) = ok };
        });
        let (armed, active) = (&mut self.static_armed, &mut self.static_active);
        active.clear();
        for (k, &(i, ti, class)) in pairs.iter().enumerate() {
            let key = (i as u64) << 32 | ti as u64;
            if (far[k] && armed.insert(key)) || armed.contains(&key) {
                active.push((i, ti, class));
            }
        }
        self.static_pairs = pairs;
    }

    /// Balanced V3: is point `p` on the side of face `t` it belongs on? The
    /// faces point out of the piece (the volume sum), so a far part belongs
    /// outside (in front), and the other sheet inside (behind): the top sheet
    /// lies above the bottom one. None for creases (no rule) or on the plane.
    /// `far`: the side a far part belongs on (SelfContact::far_side; a solid
    /// under vacuum meets the panel opposite from inside, -1).
    fn static_right_side(class: u8, far: i8, p: DVec3, t: [DVec3; 3]) -> Option<bool> {
        let side = (p - t[0]).dot((t[1] - t[0]).cross(t[2] - t[0]));
        if side == 0.0 {
            return None;
        }
        match class {
            2 if far == 0 => None,
            2 => Some((side > 0.0) == (far > 0)),
            3 => Some(side < 0.0),
            _ => None,
        }
    }

    /// Balanced V3: the collision energy at `x`, calling `f(point, triangle,
    /// weights of the nearest point, direction away from the face, slope,
    /// curvature)` for each pair that pushes. The pairs are Fast V3's (far
    /// parts, the other sheet near the point's spot), guarded ones only. A
    /// pair closer than the sheet thickness is pushed apart smoothly (as the
    /// plates, `plate_push`; it starts at twice that), so the resting shape is
    /// found against it and the Newton step sees the other part coming.
    fn static_contact(&self, x: &[DVec3], _x_prev: &[DVec3], mut f: impl FnMut(usize, &[u32; 3], [f64; 3], DVec3, f64, f64)) -> f64 {
        let (Some(sc), Some(k)) = (&self.self_touch, self.static_contact_k()) else { return 0.0 };
        let tris = &self.mesh.tris;
        let mut e = 0.0;
        let _ = sc;
        for &(i, ti, class) in self.static_near.as_deref().unwrap_or(&self.static_active) {
            let (i, ti) = (i as usize, ti as usize);
            let g = self.static_gap(class);
            let t = &tris[ti];
            let (a, b, c) = (x[t[0] as usize], x[t[1] as usize], x[t[2] as usize]);
            // The plane first: never nearer than the face, so far from it is far from the face.
            let n = (b - a).cross(c - a);
            let nl = n.length();
            if nl == 0.0 || ((x[i] - a).dot(n) / nl).abs() >= 2.0 * g {
                continue;
            }
            let q = closest_on_tri(x[i], a, b, c);
            let dv = x[i] - q;
            let d = dv.length();
            if d >= 2.0 * g || d < 1e-12 || Self::static_right_side(class, sc.far_side(i, t), x[i], [a, b, c]) != Some(true) {
                continue;
            }
            let (en, slope, curv) = plate_push(g - d, k, g);
            e += en;
            f(i, t, weights_on_tri(q, a, b, c), dv / d, slope, curv);
        }
        e
    }

    /// Balanced V3: may the solve move from the current positions to `trial`?
    /// Not if anything would move past half the search margin (the pairs
    /// would no longer cover everything that could meet).
    fn static_step_ok(&self, trial: &[DVec3]) -> bool {
        let Some(sc) = &self.self_touch else { return true };
        let margin = sc.gaps().2;
        let prof = std::env::var("BLOWN_PROFILE").is_ok();
        if sc.moved_since_search(trial) > 0.5 * margin {
            if prof {
                eprintln!("  step refused: moved {:.3} > half margin {:.3}", sc.moved_since_search(trial), 0.5 * margin);
            }
            return false;
        }
        // Crossings: the step was already stopped short of every one
        // (`static_clip_crossings`); a shorter step follows the same path.
        let _ = trial;
        true
    }

    /// Balanced V3: the share of the step `alpha · d` at which the first
    /// watched point would pass through its face (from the right side), and
    /// every pair that would (they are in contact). 1 and none if no crossing.
    fn static_first_crossing(&self, pairs: &[(u32, u32, u8)], d: &[DVec3], alpha: f64) -> (f64, Vec<(u32, u32, u8)>, Vec<(u32, u32, u8)>) {
        let (x, tris) = (&self.pos, &self.mesh.tris);
        let far_of = |i: usize, t: &[u32; 3]| self.self_touch.as_ref().map_or(1, |sc| sc.far_side(i, t));
        // Session 48: the first ring of points beside a weld lies in the wedge
        // where the two sheets are joined: the other sheet's faces there open
        // like a hinge, and the guard read that as a crossing. Never armed,
        // these pairs cut every step to nothing: a plain 300 mm square froze
        // at frame 30 on Medium (58 mm of 118).
        let mut at_weld = vec![false; x.len()];
        for link in &self.stretch {
            let (a, b) = (link.a as usize, link.b as usize);
            if self.mesh.kind[a] == VertexKind::Weld {
                at_weld[b] = true;
            }
            if self.mesh.kind[b] == VertexKind::Weld {
                at_weld[a] = true;
            }
        }
        let wedge = self.tuning.static_wedge > 0.0;
        let mut cross = vec![f64::NAN; pairs.len()];
        let out = Shared(cross.as_mut_ptr());
        par::for_batches(&[Batch { range: 0..pairs.len(), independent: true }], |k| {
            let (i, ti, class) = pairs[k];
            let in_wedge = class == 3 && at_weld[i as usize] && tris[ti as usize].iter().all(|&v| at_weld[v as usize] || self.mesh.kind[v as usize] == VertexKind::Weld);
            if in_wedge && !wedge {
                // Safety: one write per index.
                unsafe { *out.at(k) = f64::NAN };
                return;
            }
            let t = &tris[ti as usize];
            let iv = [i as usize, t[0] as usize, t[1] as usize, t[2] as usize];
            let end = |v: usize| x[v] + d[v] * alpha;
            let tv = [x[iv[1]], x[iv[2]], x[iv[3]]];
            let s = match path_crossing(x[iv[0]], end(iv[0]), tv, [end(iv[1]), end(iv[2]), end(iv[3])]) {
                // A wedge pair (session 50) is marked by a negative share: it slides, never cuts.
                Some(s) if Self::static_right_side(class, far_of(iv[0], t), x[iv[0]], tv) == Some(true) => if in_wedge { -1.0 - s } else { s },
                _ => f64::NAN,
            };
            // Safety: one write per index.
            unsafe { *out.at(k) = s };
        });
        let mut first = 1.0_f64;
        let mut hits = Vec::new();
        let mut wedge_hits = Vec::new();
        for (k, &s) in cross.iter().enumerate() {
            if s.is_nan() {
                continue;
            }
            if s < 0.0 {
                wedge_hits.push(pairs[k]);
            } else {
                first = first.min(s);
                hits.push(pairs[k]);
            }
        }
        (first, hits, wedge_hits)
    }

    /// Total energy at positions `x` (see the module notes).
    fn static_energy(&self, x: &[DVec3], x_prev: &[DVec3], inertia: f64) -> f64 {
        // Each link's and hinge's energy is worked out on several cores, then
        // added up in the same order as before, so the total is identical.
        let mut terms = vec![0.0; self.stretch.len().max(self.bend.len())];
        let out = Shared(terms.as_mut_ptr());
        par::for_batches(&self.colour_s, |k| {
            let s = &self.stretch[k];
            let l = (x[s.b as usize] - x[s.a as usize]).length();
            // Safety: one write per index.
            unsafe { *out.at(k) = 0.5 * self.k_link(k) * (l - s.rest).powi(2) };
        });
        let mut e = 0.0;
        for t in &terms[..self.stretch.len()] {
            e += t;
        }
        let out = Shared(terms.as_mut_ptr());
        par::for_batches(&self.colour_b, |k| {
            let b = &self.bend[k];
            let iv = b.v.map(|v| v as usize);
            let v = match dihedral(x[iv[0]], x[iv[1]], x[iv[2]], x[iv[3]]) {
                Some((th, _)) => 0.5 / b.alpha * wrap_angle(th - b.rest).powi(2),
                None => 0.0,
            };
            unsafe { *out.at(k) = v };
        });
        // A hinge with no angle adds 0.0, which leaves the sum unchanged.
        for t in &terms[..self.bend.len()] {
            e += t;
        }
        let mut vol = 0.0;
        for (ti, t) in self.mesh.tris.iter().enumerate() {
            if self.mesh.pressed(ti) {
                vol += x[t[0] as usize].dot(x[t[1] as usize].cross(x[t[2] as usize])) / 6.0;
            }
        }
        // Vacuum (solids): the pressure pulls in (pressure_sign -1; 1 for 2D, exact).
        e -= self.pressure_sign * self.p_now * vol;
        for i in 0..x.len() {
            if self.w[i] > 0.0 {
                e += 0.5 * inertia / self.w[i] * (x[i] - x_prev[i]).length_squared();
            }
        }
        // Partly rigid points (s71): springs to their drawn places.
        for an in &self.anchors {
            e += 0.5 / an.alpha * (x[an.v as usize] - an.at).length_squared();
        }
        if let Some(kc) = self.plate_penalty() {
            let band = self.tuning.plate_band_mm / self.scale;
            for (i, p) in x.iter().enumerate() {
                if self.wz[i] > 0.0 {
                    let (zb, zt) = self.plate_lim[i];
                    e += plate_push(p.z - zt - band, kc, band).0 + plate_push(zb - p.z - band, kc, band).0;
                }
            }
        }
        if let Some((kc, band, bar)) = self.stop_penalty() {
            let st = self.stops.as_ref().unwrap();
            st.terms(x, bar, |i| self.w[i] > 0.0, |_, _, d| e += plate_push(d, kc, band).0);
            st.edge_terms(x, |i| self.w[i] > 0.0, |_, _, _, _, _, d| e += plate_push(d, kc, band).0);
        }
        e + timed(4, || self.static_contact(x, x_prev, |_, _, _, _, _, _| {}))
    }

    /// Clamps in Static (s65): a stiff push off each face and bar, as the
    /// plates' (stiffness, band), and the bars' reach at their ends (the gap).
    fn stop_penalty(&self) -> Option<(f64, f64, f64)> {
        if self.stops.is_none() || self.stretch.is_empty() {
            return None;
        }
        let mean = (0..self.stretch.len()).map(|k| self.k_link(k)).sum::<f64>() / self.stretch.len() as f64;
        Some((self.tuning.plate_stiffness * mean, self.tuning.plate_band_mm / self.scale, self.stops.as_ref().map_or(0.0, |st| st.gap())))
    }

    /// Gradient (into `g`) and Hessian (into `st.values`) at the current
    /// positions. `full` keeps the terms projected Newton drops (the links'
    /// negative transverse stiffness in compression, and the pressure term),
    /// so the matrix shows the shapes the sheet wants to buckle into.
    fn static_assemble(&self, st: &mut Statics, g: &mut [DVec3], x_prev: &[DVec3], inertia: f64, full: bool) {
        let x = &self.pos;
        g.iter_mut().for_each(|v| *v = DVec3::ZERO);
        st.values.iter_mut().for_each(|v| *v = 0.0);
        let col_ptr = &st.col_ptr;
        let (stretch_slots, bend_slots) = (&st.stretch_slots, &st.bend_slots);
        let values = Shared(st.values.as_mut_ptr());
        let grad = Shared(g.as_mut_ptr());
        // Safety (both loops): constraints in one batch share no point, so
        // their gradient entries and matrix blocks are all different.
        let add_block = |i: u32, j: u32, slot: u32, m: &[[f64; 3]; 3]| unsafe { add_block_at(col_ptr, &values, i, j, slot, m) };
        par::for_batches(&self.colour_s, |k| {
            let s = &self.stretch[k];
            let (a, b) = (s.a as usize, s.b as usize);
            let d = x[b] - x[a];
            let l = d.length();
            if l < 1e-12 {
                return;
            }
            let n = d / l;
            let kk = self.k_link(k);
            let f = kk * (l - s.rest);
            unsafe {
                *grad.at(a) -= n * f;
                *grad.at(b) += n * f;
            }
            // k[n nᵀ + max(0, 1 − r/l)(I − n nᵀ)]: the transverse part is
            // dropped in compression (projected Newton).
            let t = if full { 1.0 - s.rest / l } else { (1.0 - s.rest / l).max(0.0) };
            // Material stiffness along the link. In the buckling check a link
            // that is yielding (pulled or, with `compressive_yield`, squeezed)
            // only has its tangent stiffness: flowing metal is soft, which
            // is why a yielding flange wrinkles so readily.
            let mut km = kk;
            if full && !s.weld && self.tuning.plastic_tangent < 1.0 {
                let mut fy = self.tuning.elastic_strain_at_yield * s.rest0 * kk;
                if self.tuning.stretch_hardening > 0.0 {
                    let ep = (s.rest / s.rest0 - 1.0).abs();
                    fy *= 1.0 + self.tuning.stretch_hardening * ((1275.0 / 215.0) * ep.powf(0.45) - 1.0).max(0.0);
                }
                let squeeze_yields = self.tuning.compressive_yield > 0.0;
                if f >= 0.99 * fy || (squeeze_yields && -f >= 0.99 * fy) {
                    km = kk * self.tuning.plastic_tangent;
                }
            }
            let mut h = outer(n, n, km - kk * t);
            for r in 0..3 {
                h[r][r] += kk * t;
            }
            let mut neg = h;
            neg.iter_mut().for_each(|row| row.iter_mut().for_each(|v| *v = -*v));
            let sl = stretch_slots[k];
            add_block(s.a, s.a, sl[0], &h);
            add_block(s.b, s.b, sl[1], &h);
            add_block(s.a, s.b, sl[2], &neg);
        });
        par::for_batches(&self.colour_b, |k| {
            let b = &self.bend[k];
            let iv = b.v.map(|v| v as usize);
            let Some((th, gr)) = dihedral(x[iv[0]], x[iv[1]], x[iv[2]], x[iv[3]]) else { return };
            let kb = 1.0 / b.alpha;
            let m = kb * wrap_angle(th - b.rest);
            for j in 0..4 {
                unsafe { *grad.at(iv[j]) += gr[j] * m };
            }
            // Gauss-Newton: k_b ∇θ ∇θᵀ (always positive).
            let sl = bend_slots[k];
            for xx in 0..4 {
                for yy in 0..=xx {
                    let blk = outer(gr[xx], gr[yy], kb);
                    if xx == yy {
                        add_block(b.v[xx], b.v[xx], sl[4 * xx + xx], &blk);
                    } else if b.v[xx] >= b.v[yy] {
                        add_block(b.v[xx], b.v[yy], sl[4 * xx + yy], &blk);
                    } else {
                        let tr = outer(gr[yy], gr[xx], kb);
                        add_block(b.v[yy], b.v[xx], sl[4 * yy + xx], &tr);
                    }
                }
            }
        });
        if full {
            // -p d2V: for each triangle (a, b, c), block (a, b) = (p/6)[x_c]x,
            // cyclic.
            let k = self.pressure_sign * self.p_now / 6.0;
            for (ti, t) in self.mesh.tris.iter().enumerate() {
                if !self.mesh.pressed(ti) {
                    continue;
                }
                for e in 0..3 {
                    let (i, j, o) = (t[e], t[(e + 1) % 3], t[(e + 2) % 3]);
                    if let Some(sl) = st.slot(i, j) {
                        st.add_block(i, j, sl, &skew(x[o as usize], k));
                    }
                }
            }
        }
        for (ti, t) in self.mesh.tris.iter().enumerate() {
            if !self.mesh.pressed(ti) {
                continue;
            }
            let (a, b, c) = (t[0] as usize, t[1] as usize, t[2] as usize);
            let k = self.pressure_sign * self.p_now / 6.0;
            g[a] -= x[b].cross(x[c]) * k;
            g[b] -= x[c].cross(x[a]) * k;
            g[c] -= x[a].cross(x[b]) * k;
        }
        for i in 0..x.len() {
            if self.w[i] > 0.0 {
                let m = inertia / self.w[i];
                g[i] += (x[i] - x_prev[i]) * m;
                for a in 0..3 {
                    st.add_diag(3 * i + a, m);
                }
            }
        }
        // Partly rigid points (s71): springs to their drawn places.
        for an in &self.anchors {
            let (i, k) = (an.v as usize, 1.0 / an.alpha);
            g[i] += (x[i] - an.at) * k;
            for a in 0..3 {
                if self.dof_free(i, a) {
                    st.add_diag(3 * i + a, k);
                }
            }
        }
        if let Some(kc) = self.plate_penalty() {
            let band = self.tuning.plate_band_mm / self.scale;
            for i in 0..x.len() {
                if self.wz[i] > 0.0 {
                    let (zb, zt) = self.plate_lim[i];
                    let z = x[i].z;
                    // The band sits just past each face, so the sheet rests on
                    // the face (the clamp after the solve trims the rest).
                    let (_, gt, ht) = plate_push(z - zt - band, kc, band);
                    let (_, gb, hb) = plate_push(zb - z - band, kc, band);
                    if ht + hb > 0.0 {
                        g[i].z += gt - gb;
                        st.add_diag(3 * i + 2, ht + hb);
                    }
                }
            }
        }
        // Balanced V3 collisions: gradient in full; Gauss-Newton matrix on the
        // diagonal blocks only (the point and the face's corners aren't
        // coupled in the fixed pattern; the line search still sees the full energy).
        let mut blocks: Vec<(u32, [[f64; 3]; 3])> = Vec::new();
        self.static_contact(x, x_prev, |i, t, w, u, slope, curv| {
            g[i] -= u * slope;
            blocks.push((i as u32, outer(u, u, curv)));
            for k in 0..3 {
                g[t[k] as usize] += u * (slope * w[k]);
                blocks.push((t[k], outer(u, u, curv * w[k] * w[k])));
            }
        });
        let mut pairs: Vec<(u32, u32, [[f64; 3]; 3])> = Vec::new();
        if let Some((kc, band, bar)) = self.stop_penalty() {
            let sp = self.stops.as_ref().unwrap();
            sp.terms(x, bar, |i| self.w[i] > 0.0, |i, u, d| {
                let (_, gp, hp) = plate_push(d, kc, band);
                if hp > 0.0 {
                    g[i] -= u * gp;
                    blocks.push((i as u32, outer(u, u, hp)));
                }
            });
            sp.edge_terms(x, |i| self.w[i] > 0.0, |a, b, wa, wb, u, d| {
                let (_, gp, hp) = plate_push(d, kc, band);
                if hp > 0.0 {
                    g[a] -= u * (gp * wa);
                    g[b] -= u * (gp * wb);
                    blocks.push((a as u32, outer(u, u, hp * wa * wa)));
                    blocks.push((b as u32, outer(u, u, hp * wb * wb)));
                    if wa * wb > 0.0 {
                        pairs.push((a as u32, b as u32, outer(u, u, hp * wa * wb)));
                    }
                }
            });
        }
        for (v, m) in &blocks {
            st.add_block(*v, *v, 0, m);
        }
        // Clamp bars: the edge's two ends move together.
        for (a, b, m) in &pairs {
            if let Some(sl) = st.slot(*a, *b) {
                st.add_block(*a, *b, sl, m);
            }
        }
        // Fixed degrees of freedom: no gradient, a stiff diagonal.
        let big = 1e12;
        for i in 0..x.len() {
            for a in 0..3 {
                if !self.dof_free(i, a) {
                    let mut v = g[i].to_array();
                    v[a] = 0.0;
                    g[i] = DVec3::from_array(v);
                    st.add_diag(3 * i + a, big);
                }
            }
        }
    }

    /// One Newton solve toward equilibrium at the current pressure. Returns
    /// the largest remaining force.
    fn static_newton(&mut self, st: &mut Statics, x_prev: &[DVec3], inertia: f64, iterations: u32) -> f64 {
        let n = self.pos.len();
        let mut g = vec![DVec3::ZERO; n];
        let mut residual = f64::INFINITY;
        let prof = std::env::var("BLOWN_PROFILE").is_ok();
        let mut fresh_failed = false;
        let mut it = 0;
        // Balanced V3: steps shortened for the pair search's reach (V2 takes
        // them whole) don't use up the frame's steps, up to 8 more, so the
        // frame still reaches V2's balance before the metal sets (session 44).
        let mut extra = 0;
        while it < iterations {
            self.static_near = None;
            // Balanced V3: the watched pairs follow the sheet.
            // (A quarter of the margin, so each step has room to move: steps
            // are kept within half of it.)
            let mut searched = it == 0;
            if let Some(sc) = self.self_touch.as_mut() {
                if sc.moved_since_search(&self.pos) > 0.25 * sc.gaps().2 {
                    timed(0, || sc.search_now(&self.pos, &self.mesh.tris));
                    searched = true;
                }
            }
            // New pairs to arm: at the frame's start and after a search.
            if searched {
                timed(1, || self.static_arm());
            }
            self.static_assemble(st, &mut g, x_prev, inertia, false);
            residual = g.iter().map(|v| v.abs().max_element()).fold(0.0, f64::max);
            if residual < self.tuning.static_tolerance {
                break;
            }
            // Factor only when there is no factorisation, it is too old, or
            // the old one just failed to give a good step (lagged Newton: the
            // shape changes little between frames, and a factorisation costs
            // ~15x a solve).
            let refactor = st.llt.is_none() || st.age >= self.tuning.static_refactor_frames || fresh_failed;
            let mut factored = false;
            if refactor {
                st.llt = factor(st, n);
                st.age = 0;
                factored = true;
            }
            let Some(llt) = st.llt.as_ref() else { break };
            let mut rhs: Vec<f64> = g.iter().flat_map(|v| [-v.x, -v.y, -v.z]).collect();
            llt.solve_in_place_with_conj(Conj::No, MatMut::from_column_major_slice_mut(&mut rhs, 3 * n, 1));
            let d: Vec<DVec3> = rhs.chunks(3).map(|c| DVec3::new(c[0], c[1], c[2])).collect();
            // Backtracking line search on the energy.
            let e0 = self.static_energy(&self.pos, x_prev, inertia);
            // Balanced V3: start the step short enough to stay inside the
            // search margin (a full Newton step can move a point many mm).
            let mut alpha: f64 = 1.0;
            if let Some(sc) = &self.self_touch {
                let room = 0.5 * sc.gaps().2 - sc.moved_since_search(&self.pos);
                let biggest = d.iter().map(|v| v.length()).fold(0.0, f64::max);
                // On V2's own ladder (1, ½, ¼ …): an in-between start let V3
                // accept early steps V2 rejects, and its sheet took another
                // way from frame 3 (session 44). This way V3 tries exactly the
                // lengths V2 does, skipping only those too long for the search.
                while biggest > 0.0 && room > 0.0 && alpha * biggest > room && alpha > 1e-6 {
                    alpha *= 0.5;
                }
            }
            let alpha0 = alpha;
            if prof {
                // How far the step would move points (mm): a few points asking
                // for many mm after a cut step means a stale matrix (session 45).
                let mut l: Vec<f64> = d.iter().map(|v| v.length() * self.scale).collect();
                let room = self.self_touch.as_ref().map_or(0.0, |sc| (0.5 * sc.gaps().2 - sc.moved_since_search(&self.pos)) * self.scale);
                l.sort_by(|a, b| a.total_cmp(b));
                let q = |f: f64| l[((l.len() - 1) as f64 * f) as usize];
                eprintln!("  dir: max {:.2} mm, p99 {:.2}, p50 {:.3}, room {:.2}, alpha0 {alpha0}", q(1.0), q(0.99), q(0.5), room);
            }
            let slope: f64 = g.iter().zip(&d).map(|(a, b)| a.dot(*b)).sum();
            // Only pairs this step can bring into push range are checked in
            // the line search (110 000 pairs stay active when two pieces press
            // together; the step moves anything at most alpha0 · |d|).
            if !self.static_active.is_empty() {
                let reach = 2.0 * self.static_gap(2) + 2.0 * alpha0 * d.iter().map(|v| v.length()).fold(0.0, f64::max);
                let (x, tris) = (&self.pos, &self.mesh.tris);
                let near: Vec<(u32, u32, u8)> = self.static_active.iter().copied().filter(|&(i, ti, _)| {
                    let t = &tris[ti as usize];
                    let (a, b, c) = (x[t[0] as usize], x[t[1] as usize], x[t[2] as usize]);
                    let nn = (b - a).cross(c - a);
                    let nl = nn.length();
                    nl > 0.0 && ((x[i as usize] - a).dot(nn) / nl).abs() < reach
                }).collect();
                self.static_near = Some(near);
            }
            // The pairs this step can make cross at all: a point and a face
            // close in at most twice the longest move (once per step, on
            // several cores; the tries below check only these).
            let cands: Vec<(u32, u32, u8)> = timed(5, || if self.self_touch.is_some() {
                let reach = 2.0 * alpha0 * d.iter().map(|v| v.length()).fold(0.0, f64::max);
                let (x, tris, pairs) = (&self.pos, &self.mesh.tris, &self.static_pairs);
                let mut keep = vec![false; pairs.len()];
                let out = Shared(keep.as_mut_ptr());
                par::for_batches(&[Batch { range: 0..pairs.len(), independent: true }], |k| {
                    let (i, ti, _) = pairs[k];
                    let t = &tris[ti as usize];
                    let (a, b, c) = (x[t[0] as usize], x[t[1] as usize], x[t[2] as usize]);
                    let nn = (b - a).cross(c - a);
                    let nl = nn.length();
                    // Safety: one write per index.
                    unsafe { *out.at(k) = nl > 0.0 && ((x[i as usize] - a).dot(nn) / nl).abs() <= reach };
                });
                pairs.iter().zip(&keep).filter(|(_, k)| **k).map(|(p, _)| *p).collect()
            } else {
                Vec::new()
            });
            let mut trial = vec![DVec3::ZERO; n];
            let mut accepted = false;
            let mut stopped = Vec::new();
            let base_near = self.static_near.clone();
            // Option 1 (session 44): slow only the points near a crossing
            // (within `static_clip_rings` rings, blending back to full speed),
            // so one contact no longer freezes the whole sheet. 0 = the whole
            // step is shortened instead.
            let rings = self.tuning.static_clip_rings.max(0.0) as usize;
            let slide = self.tuning.static_slide;
            let adj: Vec<Vec<u32>> = if rings > 0 && !cands.is_empty() {
                let mut adj = vec![Vec::new(); n];
                for link in &self.stretch {
                    adj[link.a as usize].push(link.b);
                    adj[link.b as usize].push(link.a);
                }
                adj
            } else {
                Vec::new()
            };
            if slope < 0.0 {
                for _ in 0..12 {
                    // Balanced V3: the whole step ends just short (80 %) of the
                    // first crossing on its way (the filtered line search of
                    // IPC, Li et al. 2020). Stopping each crossing point on its
                    // own while its neighbours moved on tore the strip on Final
                    // (40 % stretch; session 44). The pairs met are in contact:
                    // they get the push (below), so the next step steers clear.
                    // Only the step actually taken counts: a wild first try (cut
                    // down later by the energy) armed 38 pairs right by a hole's
                    // weld on Final, whose push then tore it (session 44).
                    stopped.clear();
                    let mut dd: Vec<DVec3> = d.clone();
                    let mut changed = false;
                    if !cands.is_empty() {
                        for round in 0..4 {
                            let (first, hits, wedge_hits) = timed(2, || self.static_first_crossing(&cands, &dd, alpha));
                            if hits.is_empty() && (wedge_hits.is_empty() || round == 3) {
                                break;
                            }
                            if prof {
                                eprintln!("  crossing ahead: {} pairs, first at {first:.3} of the step (alpha {alpha:.3e}, round {round})", hits.len());
                            }
                            // Session 45: pairs already touching (crossing in
                            // the first `static_slide` of the step) slide instead
                            // of stopping it. Cutting the whole step at 80 % of
                            // such a crossing closes the pair geometrically to 0,
                            // and then every step is cut to nothing: the frozen
                            // Final knot (frame 117, 30 mm). Each such pair's
                            // motion toward each other along the face's normal is
                            // taken out (shared as an equal-mass impulse); along
                            // the face or both together still moves. Others are
                            // caught next round; the last round cuts as before.
                            if slide > 0.0 && round < 3 {
                                let (x, tris) = (&self.pos, &self.mesh.tris);
                                let mut touching: Vec<(u32, u32, u8)> = hits.iter().copied().filter(|&(i, ti, _)| {
                                    let t = &tris[ti as usize];
                                    let tv = [x[t[0] as usize], x[t[1] as usize], x[t[2] as usize]];
                                    let end = |v: usize| x[v] + dd[v] * alpha;
                                    path_crossing(x[i as usize], end(i as usize), tv, [end(t[0] as usize), end(t[1] as usize), end(t[2] as usize)]).unwrap_or(1.0) < slide
                                }).collect();
                                // Session 50: pairs in a weld's wedge always slide (cutting
                                // for them froze a plain square, session 48).
                                touching.extend(wedge_hits.iter().copied());
                                if !touching.is_empty() {
                                    for &(i, ti, _) in &touching {
                                        let t = &tris[ti as usize];
                                        let (a, b, c) = (x[t[0] as usize], x[t[1] as usize], x[t[2] as usize]);
                                        let nn = (b - a).cross(c - a);
                                        let nl = nn.length();
                                        if nl == 0.0 {
                                            continue;
                                        }
                                        // The face's normal toward the point's side.
                                        let mut nrm = nn / nl;
                                        if (x[i as usize] - a).dot(nrm) < 0.0 {
                                            nrm = -nrm;
                                        }
                                        let w = weights_on_tri(closest_on_tri(x[i as usize], a, b, c), a, b, c);
                                        let rel = dd[i as usize] - (dd[t[0] as usize] * w[0] + dd[t[1] as usize] * w[1] + dd[t[2] as usize] * w[2]);
                                        let app = rel.dot(nrm);
                                        if app >= 0.0 {
                                            continue;
                                        }
                                        let share = app / (1.0 + w[0] * w[0] + w[1] * w[1] + w[2] * w[2]);
                                        dd[i as usize] -= nrm * share;
                                        for k in 0..3 {
                                            dd[t[k] as usize] += nrm * (share * w[k]);
                                        }
                                    }
                                    changed = true;
                                    stopped.extend(touching);
                                    continue;
                                }
                            }
                            if rings == 0 || round == 3 {
                                // The whole step, just short of the first crossing.
                                alpha *= 0.8 * first;
                                stopped.extend(hits);
                                break;
                            }
                            // Each crossing pair's own points are stopped short
                            // of it; points up to `rings` rings away are slowed
                            // less and less; beyond, full speed.
                            let mut scale = vec![1.0_f64; n];
                            let mut ring = vec![usize::MAX; n];
                            let mut frontier: Vec<u32> = Vec::new();
                            let (x, tris) = (&self.pos, &self.mesh.tris);
                            for &(i, ti, _) in &hits {
                                let t = &tris[ti as usize];
                                let tv = [x[t[0] as usize], x[t[1] as usize], x[t[2] as usize]];
                                let end = |v: usize| x[v] + dd[v] * alpha;
                                let s_pair = path_crossing(x[i as usize], end(i as usize), tv, [end(t[0] as usize), end(t[1] as usize), end(t[2] as usize)]).unwrap_or(1.0);
                                let keep = 0.8 * s_pair;
                                for v in [i, t[0], t[1], t[2]] {
                                    let v = v as usize;
                                    scale[v] = scale[v].min(keep);
                                    if ring[v] != 0 {
                                        ring[v] = 0;
                                        frontier.push(v as u32);
                                    }
                                }
                            }
                            let mut r = 0;
                            while r < rings && !frontier.is_empty() {
                                r += 1;
                                let mut next = Vec::new();
                                for &u in &frontier {
                                    let su = scale[u as usize];
                                    for &w in &adj[u as usize] {
                                        let w = w as usize;
                                        let blend = su + (1.0 - su) / (rings + 1 - r) as f64;
                                        if blend < scale[w] {
                                            scale[w] = blend;
                                        }
                                        if ring[w] == usize::MAX {
                                            ring[w] = r;
                                            next.push(w as u32);
                                        }
                                    }
                                }
                                frontier = next;
                            }
                            for (v, k) in dd.iter_mut().zip(&scale) {
                                *v *= *k;
                            }
                            changed = true;
                            stopped.extend(hits);
                        }
                    }
                    let slope_here = if changed { g.iter().zip(&dd).map(|(a, b)| a.dot(*b)).sum::<f64>().min(0.0) } else { slope };
                    // The pairs this step meets push from here on, so they count
                    // in the energy it is judged by (both now and at the trial):
                    // added only after the step, their sudden push threw the next
                    // step wide and tore the strip on Final (session 44).
                    let mut e0_here = e0;
                    self.static_near = base_near.clone();
                    let new: Vec<(u32, u32, u8)> = stopped.iter().copied().filter(|&(i, ti, _)| !self.static_armed.contains(&((i as u64) << 32 | ti as u64))).collect();
                    if !new.is_empty() {
                        let mut list = base_near.clone().unwrap_or_else(|| self.static_active.clone());
                        self.static_near = Some(new.clone());
                        e0_here += self.static_contact(&self.pos, x_prev, |_, _, _, _, _, _| {});
                        list.extend(new);
                        self.static_near = Some(list);
                    }
                    for i in 0..n {
                        trial[i] = self.pos[i] + dd[i] * alpha;
                    }
                    let e1 = self.static_energy(&trial, x_prev, inertia);
                    if e1.is_finite() && e1 <= e0_here + 1e-4 * alpha * slope_here && timed(3, || self.static_step_ok(&trial)) {
                        accepted = true;
                        break;
                    }
                    alpha *= 0.5;
                }
            }
            if accepted && !stopped.is_empty() {
                // A pair stopped short is in contact: it gets the push from now
                // on, so the next Newton step sees it (without, the solve kept
                // aiming through it and stalled; session 44).
                for (i, ti, class) in stopped {
                    if self.static_armed.insert((i as u64) << 32 | ti as u64) {
                        self.static_active.push((i, ti, class));
                    }
                }
            }
            if prof {
                // (no clock here: std::time panics in the app's WebAssembly)
                eprintln!("refactor {factored} alpha {alpha} residual {residual:.2e}");
            }
            // A stale factorisation that needed a short step: refactor next.
            // Balanced V3: touching parts make the energy steep near them, so
            // halving to a quarter is normal there; refactoring for it cost 7×
            // V2's factorisations (session 44).
            let short = if !self.static_active.is_empty() { 0.2 } else { 0.5 };

            // (Judged against the full step, as V2: a step V3 had to cap is a
            // short step too, so it refactors just where V2 would.)
            fresh_failed = !factored && (!accepted || alpha < short);
            if !accepted {
                if factored {
                    break;
                }
                continue; // retry this iteration with a fresh factorisation
            }
            std::mem::swap(&mut self.pos, &mut trial);
            if alpha0 < 1.0 && extra < 8 {
                extra += 1;
            } else {
                it += 1;
            }
        }
        self.static_near = None;
        residual
    }

    /// Permanent set at equilibrium: links past their yield tension lengthen
    /// and hinges past their plastic moment re-set, each by exactly the
    /// excess (so the force sits at the yield surface).
    fn static_plasticity(&mut self) {
        let ey = self.tuning.elastic_strain_at_yield;
        let hard = self.tuning.stretch_hardening;
        let squeeze = self.tuning.compressive_yield > 0.0;
        for k in 0..self.stretch.len() {
            let kk = self.k_link(k);
            let s = &mut self.stretch[k];
            if s.weld {
                continue;
            }
            let l = (self.pos[s.b as usize] - self.pos[s.a as usize]).length();
            let tension = kk * (l - s.rest);
            let mut fy = ey * s.rest0 * kk;
            if hard > 0.0 {
                // 304 curve on the plastic strain either way (squeezing hardens too).
                let ep = (s.rest / s.rest0 - 1.0).abs();
                fy *= 1.0 + hard * ((1275.0 / 215.0) * ep.powf(0.45) - 1.0).max(0.0);
            }
            if tension > fy {
                s.rest = (s.rest + (tension - fy) / kk).min(s.rest_max);
            } else if squeeze && -tension > fy {
                // Real steel yields when squeezed as well as when pulled
                // (`compressive_yield`): the rim can then draw in, as the
                // flange does in deep drawing, instead of holding any
                // squeeze elastically.
                s.rest = (s.rest + (tension + fy) / kk).max(s.rest_min);
            }
        }
        if !self.hold_released {
            return;
        }
        let hardening = self.tuning.bend_hardening;
        for b in self.bend.iter_mut() {
            let iv = b.v.map(|v| v as usize);
            let Some((th, _)) = dihedral(self.pos[iv[0]], self.pos[iv[1]], self.pos[iv[2]], self.pos[iv[3]]) else { continue };
            let kb = 1.0 / b.alpha;
            let moment = kb * wrap_angle(th - b.rest);
            let my = b.theta_y * kb * (1.0 + hardening * b.set);
            if moment.abs() > my {
                let d = (moment.abs() - my) / kb;
                b.rest = wrap_angle(b.rest + moment.signum() * d);
                b.set += d;
            }
        }
    }

    /// Buckling check (see `Tuning::mode_seed`): find the sheet's softest
    /// shapes and, if any has gone unstable (negative stiffness: the real
    /// sheet would buckle into it now), nudge the sheet along the unstable
    /// ones. Returns true once seeded.
    ///
    /// Subspace inverse iteration with the solver's own matrix (full terms,
    /// plus the stabiliser so it factors), whole-body moves projected out,
    /// Rayleigh-Ritz with the sheet's stiffness alone (no stabiliser).
    fn check_buckling(&mut self, st: &mut Statics, x_prev: &[DVec3], inertia: f64) -> bool {
        let n = self.pos.len();
        let dofs = 3 * n;
        let mut g = vec![DVec3::ZERO; n];
        self.static_assemble(st, &mut g, x_prev, inertia, true);
        let Some((llt, _)) = factor_shifted(st, n) else { return false };
        // Stiffness alone, for the Rayleigh quotients.
        self.static_assemble(st, &mut g, x_prev, 0.0, true);
        st.llt = None; // the solver's matrix was overwritten
        let want = (self.tuning.mode_count.round() as usize).max(1);
        let m = want + 3;
        let seed = self.settings.seed as u64;
        let free: Vec<bool> = (0..dofs).map(|d| self.dof_free(d / 3, d % 3)).collect();
        // Whole-body moves (3 slides, 3 turns about the centre), orthonormal.
        let c = self.pos.iter().fold(DVec3::ZERO, |a, p| a + *p) / n as f64;
        let mut rigid: Vec<Vec<f64>> = Vec::new();
        for a in 0..6 {
            let mut v = vec![0.0; dofs];
            for i in 0..n {
                let mv = if a < 3 {
                    DVec3::from_array([0.0, 1.0, 2.0].map(|k: f64| if k as usize == a { 1.0 } else { 0.0 }))
                } else {
                    DVec3::from_array([0.0, 1.0, 2.0].map(|k: f64| if k as usize == a - 3 { 1.0 } else { 0.0 })).cross(self.pos[i] - c)
                };
                for k in 0..3 {
                    if free[3 * i + k] {
                        v[3 * i + k] = mv[k];
                    }
                }
            }
            for r in &rigid {
                let dot: f64 = v.iter().zip(r).map(|(a, b)| a * b).sum();
                v.iter_mut().zip(r).for_each(|(a, b)| *a -= dot * b);
            }
            let norm = v.iter().map(|a| a * a).sum::<f64>().sqrt();
            if norm > 1e-9 {
                v.iter_mut().for_each(|a| *a /= norm);
                rigid.push(v);
            }
        }
        // Inflating further (the volume gradient) is not a buckle: the
        // pressure drives it and makes it read as unstable while the sheet
        // is still flat. Leave it out too.
        {
            let mut v = vec![0.0; dofs];
            for (ti, t) in self.mesh.tris.iter().enumerate() {
                if !self.mesh.pressed(ti) {
                    continue;
                }
                let (a, b, cc) = (t[0] as usize, t[1] as usize, t[2] as usize);
                for (i, gv) in [(a, self.pos[b].cross(self.pos[cc])), (b, self.pos[cc].cross(self.pos[a])), (cc, self.pos[a].cross(self.pos[b]))] {
                    for k in 0..3 {
                        if free[3 * i + k] {
                            v[3 * i + k] += gv[k];
                        }
                    }
                }
            }
            for r in &rigid {
                let dot: f64 = v.iter().zip(r).map(|(a, b)| a * b).sum();
                v.iter_mut().zip(r).for_each(|(a, b)| *a -= dot * b);
            }
            let norm = v.iter().map(|a| a * a).sum::<f64>().sqrt();
            if norm > 1e-12 {
                v.iter_mut().for_each(|a| *a /= norm);
                rigid.push(v);
            }
        }
        if st.modes.len() != m {
            st.modes = (0..m).map(|k| (0..dofs).map(|d| if free[d] { unit_hash(seed, k as u64 + 7, d as u64) } else { 0.0 }).collect()).collect();
        }
        let mut basis = std::mem::take(&mut st.modes);
        let mut ax = vec![0.0; dofs];
        let mut vals = vec![0.0; m];
        let rounds = self.tuning.mode_iterations.max(1.0) as usize;
        for _ in 0..rounds {
            for v in basis.iter_mut() {
                llt.solve_in_place_with_conj(Conj::No, MatMut::from_column_major_slice_mut(v, dofs, 1));
                for d in 0..dofs {
                    if !free[d] {
                        v[d] = 0.0;
                    }
                }
                for r in &rigid {
                    let dot: f64 = v.iter().zip(r).map(|(a, b)| a * b).sum();
                    v.iter_mut().zip(r).for_each(|(a, b)| *a -= dot * b);
                }
            }
            // Orthonormalise (modified Gram-Schmidt).
            for k in 0..m {
                for j in 0..k {
                    let dot: f64 = basis[k].iter().zip(&basis[j]).map(|(a, b)| a * b).sum();
                    let (head, tail) = basis.split_at_mut(k);
                    tail[0].iter_mut().zip(&head[j]).for_each(|(a, b)| *a -= dot * b);
                }
                let norm = basis[k].iter().map(|a| a * a).sum::<f64>().sqrt().max(1e-300);
                basis[k].iter_mut().for_each(|a| *a /= norm);
            }
            // Rayleigh-Ritz on the subspace, with the stiffness alone.
            let av: Vec<Vec<f64>> = basis
                .iter()
                .map(|v| {
                    st.sym_mul(v, &mut ax);
                    ax.clone()
                })
                .collect();
            let t: Vec<Vec<f64>> = (0..m).map(|i| (0..m).map(|j| basis[i].iter().zip(&av[j]).map(|(a, b)| a * b).sum()).collect()).collect();
            let (ev, vecs) = jacobi_eigen(t);
            let mut order: Vec<usize> = (0..m).collect();
            order.sort_by(|&a, &b| ev[a].total_cmp(&ev[b]));
            basis = order.iter().map(|&k| (0..dofs).map(|d| (0..m).map(|i| basis[i][d] * vecs[i][k]).sum()).collect()).collect();
            vals = order.iter().map(|&k| ev[k]).collect();
        }
        let dump = std::env::var("BLOWN_MODES").ok();
        if dump.is_some() {
            let shown: Vec<String> = vals.iter().map(|v| format!("{v:.2e}")).collect();
            eprintln!("  frame {:4} buckling check, pressure {:.3}: {shown:?}", self.frame, self.p_now);
        }
        let unstable: Vec<usize> = (0..want).filter(|&k| vals[k] < 0.0).collect();
        if let Some(path) = dump.as_ref().filter(|p| p.len() > 1 && unstable.is_empty()) {
            // The lowest shapes so far (overwritten each check), one column each.
            let mut out = String::new();
            for i in 0..n {
                let row: Vec<String> = (0..want).map(|k| format!("{:.5}", basis[k][3 * i + 2])).collect();
                out.push_str(&row.join(" "));
                out.push('\n');
            }
            let _ = std::fs::write(path, out);
        }
        if unstable.is_empty() {
            st.modes = basis;
            return false;
        }
        let mut d = vec![0.0; dofs];
        for &k in &unstable {
            let sign = if unit_hash(seed, 99, k as u64) < 0.0 { -1.0 } else { 1.0 };
            d.iter_mut().zip(&basis[k]).for_each(|(a, b)| *a += sign * b);
        }
        let biggest = d.chunks(3).map(|c| (c[0] * c[0] + c[1] * c[1] + c[2] * c[2]).sqrt()).fold(0.0, f64::max);
        if biggest > 0.0 {
            let amp = self.tuning.mode_seed * self.settings.thickness_mm / self.scale / biggest;
            for i in 0..n {
                self.pos[i] += DVec3::new(d[3 * i], d[3 * i + 1], d[3 * i + 2]) * amp;
            }
        }
        if let Some(path) = dump.filter(|p| p.len() > 1) {
            // The seeded shapes' height pattern, one column per shape.
            let mut out = String::new();
            for i in 0..n {
                let row: Vec<String> = unstable.iter().map(|&k| format!("{:.5}", basis[k][3 * i + 2])).collect();
                out.push_str(&row.join(" "));
                out.push('\n');
            }
            let _ = std::fs::write(path, out);
            eprintln!("  seeded {} unstable shape(s)", unstable.len());
        }
        st.modes = basis;
        true
    }

    /// Put every point back between the plates (Rev A's way of holding
    /// them), marking the ones that touch.
    fn hold_on_plates(&mut self) {
        if self.plates.is_none() {
            return;
        }
        for i in 0..self.pos.len() {
            if self.wz[i] == 0.0 {
                continue;
            }
            let (zb, zt) = self.plate_lim[i];
            let p = &mut self.pos[i];
            let hit = p.z > zt || p.z < zb;
            p.z = p.z.clamp(zb, zt);
            self.contact[i] = hit;
        }
    }

    /// One frame of core B: step the pressure, solve, set.
    pub(super) fn static_frame(&mut self, st: &mut Statics) {
        let tn = self.tuning.clone();
        let frame_time = tn.substep_dt * tn.substeps_per_frame as f64;
        if self.p_now < self.p_target {
            self.p_now = (self.p_now + self.p_full * frame_time / tn.ramp_time).min(self.p_target);
        }
        let inertia = 1.0 / (tn.static_dt * tn.static_dt);
        let (iters, cycles) = (tn.static_iterations, tn.static_plastic_cycles.max(1));
        let start = self.pos.clone();
        self.prev.clone_from(&self.pos);
        if tn.mode_seed > 0.0 && !st.seeded && self.p_now >= tn.mode_seed_at * self.p_target && self.frame >= st.next_check {
            st.next_check = self.frame + tn.mode_check_frames.max(1.0) as u32;
            let x_prev = self.pos.clone();
            st.seeded = self.check_buckling(st, &x_prev, inertia);
        }
        if tn.static_kick > 0.0 {
            // Deterministic noise per (seed, frame, point, axis).
            let seed = self.settings.seed as u64;
            for i in 0..self.pos.len() {
                if self.w[i] == 0.0 || self.mesh.kind[i] == VertexKind::Weld {
                    continue;
                }
                let mut d = [0.0; 3];
                for (a, v) in d.iter_mut().enumerate() {
                    let mut h = seed ^ ((self.frame as u64) << 40) ^ ((i as u64) << 2) ^ a as u64;
                    h = h.wrapping_mul(0x9E37_79B9_7F4A_7C15);
                    h ^= h >> 31;
                    h = h.wrapping_mul(0xBF58_476D_1CE4_E5B9);
                    h ^= h >> 29;
                    *v = ((h >> 11) as f64 / (1u64 << 53) as f64 * 2.0 - 1.0) * tn.static_kick;
                }
                self.pos[i] += DVec3::from_array(d);
            }
        }
        if std::env::var("BLOWN_PROFILE").is_ok() {
            eprintln!("frame {}", self.frame);
        }
        for _ in 0..cycles {
            let x_prev = start.clone();
            self.static_newton(st, &x_prev, inertia, iters);
            self.static_plasticity();
        }
        if tn.weld_free_z > 0.0 {
            // Free seam: keep the piece from drifting (mean seam height 0).
            let (mut sum, mut cnt) = (0.0_f64, 0.0_f64);
            for (p, k) in self.pos.iter().zip(&self.mesh.kind) {
                if *k == VertexKind::Weld {
                    sum += p.z;
                    cnt += 1.0;
                }
            }
            let dz = sum / cnt.max(1.0);
            for p in self.pos.iter_mut() {
                p.z -= dz;
            }
        }
        if self.plates.is_some() {
            self.hold_on_plates();
        }
        self.hold_on_stops();
        let motion = self.pos.iter().zip(&start).map(|(a, b)| (*a - *b).length()).fold(0.0, f64::max);
        // Reported per substep, so the settle threshold means the same thing.
        self.last_motion = motion / tn.substeps_per_frame.max(1) as f64;
        for v in self.vel.iter_mut() {
            *v = DVec3::ZERO;
        }
        #[cfg(not(target_arch = "wasm32"))]
        if self.frame % 100 == 0 && std::env::var("BLOWN_TIMES").is_ok() {
            TIMES.with(|c| eprintln!("  times frame {}: search {:.2} arm {:.2} clip {:.2} step {:.2} energy {:.2} cands {:.2} s", self.frame, c.borrow()[0], c.borrow()[1], c.borrow()[2], c.borrow()[3], c.borrow()[4], c.borrow()[5]));
        }
        self.time += frame_time;
        st.age += 1;
        let _ = &st.nbrs;
    }
}
