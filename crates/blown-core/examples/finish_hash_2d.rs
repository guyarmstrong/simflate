//! 2D finisher fingerprint: a few 2D pieces run on Fast for 80 frames, then
//! finished with edge ripple on; prints a hash of every finished point, so a
//! finisher change can be checked to leave 2D exactly as it was.
use blown_core::finish::{FinishParams, RenderMesh};
use blown_core::{SimSettings, Tuning};
fn main() {
    let shapes = vec![("rect", vec![blown_core::shapes::rect(300.0, 200.0)]), ("rect2", vec![blown_core::shapes::rect(500.0, 120.0)])];
    for (name, s) in shapes {
        let settings = SimSettings { pressure: 80.0, rev: 1, ..Default::default() };
        let mut sim = blown_core::Sim::with_tuning(&s, settings, Tuning::default()).unwrap();
        for _ in 0..80 { sim.step_frame(); }
        let pos = sim.positions_f64_mm();
        let p = sim.finish_params(FinishParams { levels: 1, smooth_iterations: 4, crease_angle_deg: 50.0, ..FinishParams::default() });
        let f = RenderMesh::from_sim(&sim.mesh, &pos).finish(&p);
        let mut h: u64 = 1469598103934665603;
        for q in &f.pos { for c in q { for b in c.to_bits().to_le_bytes() { h ^= b as u64; h = h.wrapping_mul(1099511628211); } } }
        println!("{name}: {} points, ripple {} -> hash {h:016x}", f.pos.len(), p.ripple_strength);
    }
}
