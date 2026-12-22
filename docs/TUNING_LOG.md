# Tuning log (v2)

Every look experiment: what was tried, the settings, the numbers, what we
learned. Newest at the bottom. Read this before trying something new.

**How to measure.** Runs go to `runs/<name>/` (CLI). Crease numbers come from
`scripts/creases.py runs <name>...`: height, permanent stretch, how far the
edge drew in, and the share of sheet edges folded sharper than 20° / 40° (welds
excluded). Numbers have misled us before, so always look too: Snapshots →
Test runs, Zebra.

**References.** `Refrence images/` in the v1 folder, sorted by Guy into
Geometric, Balloon, Creaseless (not clamped) and Creaseless (clamped). What
each shows is written up under 2026-10-21 below.

---

## 2026-12-14 (s71): partly rigid stiffness springs

300 x 300 x 100 box, p100, 0.8 mm, Draft. x = stiffness 1 to 10; target rise about free / x.
- Fast (`solid_hold_k` 4, `solid_hold_k_panel` 5.4, pow 1): line free 33.5, 2x 16.5, 3x 11.0, 5x 6.6, 9x 3.7. Panel free 38.4, 2x 19.1, 5x 6.2, 9x 3.1.
- Static (same constants): line free 32.8, 2x 17.0, 5x 6.8, 9x 3.8.
- Reference (`ref_hold_k` 0.0045, `ref_hold_k_panel` 0.0075): line free 34.4, 2x 15.7, 5x 6.7; panel free 33.8, 2x 17.2, 5x 6.0. Rise follows free / (1 + c * ~200) for lines.
- Trap: OpenCourant ignores the `*ELEMENT_DISCRETE` scale factor (every value gave the same 32.4 mm). Stiffness must be in `*MAT_SPRING_ELASTIC`, one per level.
- Dead end: stiffening the sheet's own links: 2x to 9x barely moves anything.

## 2026-10-21 · Reference images, read

- **Geometric** (Lyrae XL/XS, textured square, rack pillows, chair, fountain,
  hexagon wall): a few big folds — on a square 2–3 V-tucks per edge, each about
  a fifth of the edge; long straight ridges from inward notches. Flat-ish
  triangular facets between. Crests sharp in direction but rounded across
  (thickness limits how tight a fold gets). Edge draws in hard, scalloped.
  Height about a quarter to a third of the width. Hexagon wall: smooth domes,
  all the crumpling as long wavy pleats along the internal welds.
- **Balloon** (foil letters, Jo Malone, gold LV): full, round cross-section,
  smooth middle. All wrinkling in a narrow rim band — many small deep pleats at
  right angles to the edge (~40 round Jo Malone), reaching 5–10 % of the width
  in, folding over themselves. Narrow parts become tubes with tucks along the
  side seams.
- **Creaseless, not clamped** (bone sculpture): smooth everywhere, edge clearly
  drawn in, metal visibly stretched.
- **Creaseless, clamped** (blue tiles, bench): flat faces against the plates,
  rounded rims, pointy drawn-in corners, small tucks only at corners.
- Guy: the edge draws in on *all* of them (pointy corners); creaseless pieces
  are made at high pressure with a clamp that holds the edges early and is
  slowly released. He'd like to get there with settings and clamps that don't
  move.

## 2026-10-21 · Step 1: real thickness + pressure scale

- Thickness (mm) replaces Character's hidden thickness; Balloon ↔ Geometric
  multiplies the bending thickness ×0.6 (Balloon) … ×3 (Geometric).
- First try kept v1's pressure normalisation, which depends on thickness with
  exponent 1.6. Over 0.1–3 mm that runs away: square 300 mm, pressure 89 →
  0.3 mm Balloon **302 mm tall** (hit the 40 % stretch cap), 3 mm Geometric
  **27 mm**. Fix: pressure scale depends only on Balloon ↔ Geometric
  (reference sheet 1 mm on 300 mm). Then Balloon ≈ 155 mm at 0.3, 1 and 3 mm;
  Geometric 65–93 mm. Committed (f6e3672).

## 2026-10-21 · Pressure sweep, square 300 mm, 1 mm, Geo 0.3, Medium

| pressure | height | stretch % | draw-in % | folds >20° | >40° |
|---|---|---|---|---|---|
| 70 | 126 | 3.4 | 13.3 | 0.97 % | 0.20 % |
| 89 | 139 | 4.6 | 14.9 | 0.72 % | 0.07 % |
| 120 | 159 | 11.8 | 15.6 | 0.61 % | 0.05 % |
| 160 | 257 | 40 (cap) | −8.5 | — runs away (burst) | |
| 220 | 289 | 40 (cap) | −23 | — runs away | |

- Creases fall slowly with pressure. Above ~130 the dome runs away to the
  stretch cap — like a real piece bursting. The usable top of the scale is
  about 120–130.

## 2026-10-21 · Experiment: sheet plasticity (von Mises flow) — REJECTED

- Idea: edge draw-in leaves spare length along the rim; at high pressure the
  metal should take it up by flowing (longer across the rim, narrower along
  it, thinner) instead of buckling. Built a per-triangle von Mises yield with
  associated flow driving the link rest lengths.
- Result: no change in creases (89: 0.72 % → 0.72 %). Including the rim
  triangles made it worse: local 40 % stretch at the rim at pressure 120.
- Add-on tried: hinge plastic moment lowered by membrane tension,
  M_p·(1 − (σ/σ_y)²). Worse: more and sharper folds (89: 0.95 %, max 64°;
  120: 1.47 %) — under compression the weakened hinges kink.
- Both removed. Not the lever.

## 2026-10-21 · Experiment: folds that can't set — KEY FINDING

- Hinge plastic moment ×1000 (no fold can ever become permanent):

| | folds >20° | draw-in % | height |
|---|---|---|---|
| 89, normal | 0.72 % | 14.9 | 139 |
| 89, folds can't set | **0.00 %** | 9.2 | 125 |
| 120, normal | 0.61 % | 15.6 | 159 |
| 120, folds can't set | **0.02 %** | 12.9 | 159 |

- The sheet comes out smooth, still drawn in, same height. **All of our
  creases are folds that set permanently on the way up.** The solver's soft
  compression (compression_factor 0.25) already lets the rim squeeze in
  without buckling, so we don't need a flow rule for smoothness.
- This is exactly what Guy's temporary clamp does on real creaseless pieces.

## 2026-10-21 · Crease hold (static stand-in for the clamp)

- `crease_hold` (0–100, CLI `--hold`): folds can't set until the pressure
  passes the hold level. Released the moment the pressure passes it: 120/120
  gave 0.21 % (from 0.61 %) — the piece is still moving, folds set in that
  moment. Changed to: if the hold is at or above the final pressure, release
  once the piece has settled there.

| pressure / hold | folds >20° | >40° | max fold |
|---|---|---|---|
| 89 / 0 | 0.72 % | 0.07 % | 61° |
| 89 / 89 | 0.55 % | 0.02 % | 45° |
| 100 / 100 | 0.39 % | 0.00 % | 36° |
| 120 / 0 | 0.61 % | 0.05 % | 54° |
| 120 / 100 | 0.42 % | 0.00 % | 39° |
| 120 / 120 | 0.16 % | 0.00 % | 29° |

- Matches the real process: hold + high pressure → nearly creaseless with
  pointy drawn-in corners (looks like the blue tiles in Zebra). At moderate
  pressure the hold helps less (the springy wrinkles are still there when it
  comes off, and set).
- Seen in Zebra: the 1 mm / 300 mm square at 89–120 is already fairly smooth
  without the hold — our default sits too close to "creaseless". The rack
  pillows (Geometric refs) at similar fullness show big V-tucks. Needs the
  Geometric side tuned next.

## 2026-10-21 · Research: how other tools control creases

- **Cinema 4D (2023+ Cloth tag, PBD — same family as ours).** Controls:
  Stretchiness, Bendiness, Thickness (collision), Target Length (+ map; shrink
  the sheet to make wrinkles), Balloon with Overpressure and **Expansion
  Time** (how fast pressure comes up), plastic deformation for bend and
  stretch with *Deform Past* (yield), *Strength* (rate) and **Hardening**.
  Source: Maxon SDK parameter list (tsbd), Maxon help (Cloth tag, Balloon).
- **Houdini Vellum:** plasticity on bend and stretch (threshold, rate,
  hardening), balloon/pressure, "stopped" attribute to hold areas during
  inflation (= a clamp), creases added by painted bend stiffness.
- What we lack, in order of likely effect:
  1. **Hardening** — a fold gets stiffer as it yields, so it spreads instead
     of sharpening to a knife edge (Guy: thickness stops geometric creases
     getting too deep or fine). Try next on the Geometric side.
  2. **Self-collision with thickness** — balloon pleats that fold over
     themselves need it.
  3. **Expansion time** as a control — creases are decided on the way up.
  4. **Target length** (shrink) — an art-direction control for gathering.

## 2026-10-21 · Geometric end makes no folds — found why

- Fold hardening (`bend_hardening` 0/2/8/30) on Geometric 1, pressure 89:
  no folds at all at any value (max fold 7–11°), 72 mm tall, edge drawn in
  only 2.7 %. Not the problem *yet*; kept as a knob (default 0).
- Balloon ↔ Geometric 0.3 / 0.6 / 0.8 at pressure 100–120: fold amounts all
  0.4–0.66 %, and by eye all look like the same soft pillow with small rim
  crinkles. None has the reference V-tucks.
- `compression_factor` 0.25 → 1 → 4 (metal as stiff pushed as pulled):
  barely any change (0.65 → 0.74 %). Not the lever.
- Measured link lengths by distance from the weld: medians ≈ 0 % at every
  band (min −5…−7 %), so the rim is *not* squashing — it takes up its spare
  length in many tiny folds at mesh scale.
- **Causes, from the numbers in the code:**
  1. `character_pressure_exponent` 1.6 (from v1) gives Geometric 13× less
     pressure relative to its yield tension than Balloon — it never yields or
     draws in. Real Geometric pieces are fully inflated.
  2. At 1 mm / 300 mm the physical bending stiffness of the Balloon half sits
     *below* `min_bending_mesh_factor`'s floor (c 0.3: D = 0.0034 vs floor
     ≈ 0.011 on Medium), so Balloon ↔ Geometric does almost nothing there.
     And wrinkle spacing only grows as D^¼, so even a 3× stiffer sheet folds
     only ~1.3× wider.
- Exponent 0 (pressure per sheet strength), square 300, 1 mm, pressure 100:

| run | height | draw-in % | folds >20° | max |
|---|---|---|---|---|
| Geo 0, temper ×3 | 136 | 15.2 | 0.85 % | 62° |
| Geo 0.5, ×3 | 134 | 13.9 | 0.67 % | 59° |
| Geo 1, ×3 | 131 | 11.7 | 0.41 % | 41° |
| Geo 0.5, ×10 | 132 | 12.3 | 0.49 % | 45° |
| Geo 1, ×10 | 119 | 8.0 | 0.00 % | 20° |

- By eye: Geometric now inflates fully into a pillow with pulled-in sides and
  pointy corners (like the creaseless pillows) instead of a shallow lens.
  Still no big V-tucks along the sides. ×10 is too stiff (no folds). **Adopted
  exponent 0 as default.**
- Next: why no V-tucks. Suspects: the starting imperfection has too few/too
  fine bumps to seed big tucks; the weld-straightness/corner ties stiffen the
  rim; the mesh floor flattens the difference between thicknesses.

## 2026-10-21 · Reference pieces with real sizes (from Guy)

- **Lyrae XS**: 205 × 190 mm flat, **65 mm deep** inflated. **Lyrae XL**:
  580 H × 380 W mm, **100 mm deep**. Sheet "mid-range" (try ~1 mm).
  **Jo Malone** balloons: 600 mm wide, ~0.3–0.4 mm sheet.
- Outlines traced from Guy's silhouettes with `scripts/trace_silhouette.py`
  (silhouette PNG → grid via PowerShell System.Drawing → traced, smoothed,
  scaled) → `samples/reference/lyrae-xs.json`, `lyrae-xl.json`. Traced
  proportions match the stated sizes within 2 %.
- Use Target height = the real depth so only the creases are compared.
- `scripts/render_run.py` + `scripts/ppm2png.ps1`: picture of any run without
  the browser (chrome or zebra look), ~13 s for four runs.

## 2026-10-21 · Lyrae at real depth: far too smooth

- XS 1 mm, height 65, Medium: Geo 0.3 / 0.8 both a smooth heart pillow with
  crumpled lower rim; needed 35–40 % stretch (cap) to reach depth. XL 1 mm,
  height 100: smooth, crinkles only at the side notches, 1–3 % stretch.
  Reference: long sharp ridges from the notches across the face, big tucks,
  flat-ish facets.
- `min_bending_mesh_factor` 12 → 4 → 1 (XS, Geo 0.5): identical — the floor
  isn't active there. Not it.
- **Final mesh**: same look, but stretch 38 % → 12 % at the same depth — the
  Medium mesh is too coarse for a 200 mm piece.
- Raw solver output (no finisher) is just as smooth — the smoothing isn't
  erasing ridges; the solver doesn't make them.
- `weld_free_z` = 1 (seam may wave up/down, mean height held at 0; new knob,
  default 0): no visible change, stretch 12 → 10.5 %.
- Stretch capped at 2 % (`max_plastic_strain` 0.02): reaches 65 mm just the
  same, looks the same. So the depth doesn't come from stretch.
- Link lengths: some rim links sit 5–7 % *shorter* than their flat length.
  Real steel can't squash end-on — it buckles. **Suspect: one XPBD pass per
  substep under-converges, so in-plane stiffness is effectively far softer
  than set and the rim compresses instead of folding.** Testing
  `iterations_per_substep` 4 and 10 with `compression_factor` 1 (running at
  end of session 6 — result below if recorded, otherwise re-run:
  `cargo run --release -p blown-cli -- run --pieces samples/reference/lyrae-xs.json --medium --thickness 1 --character 0.5 --height 65 --tune iterations_per_substep=4 --tune compression_factor=1 --finish 1 --name xs-it4`).

**Result (4 passes, XS Medium, height 65):** folds >20° 0.22 % → 0.66 %, max
fold 34° → 41°. By eye: a ridge starts at the top notch, the right lobe shows
fold edges and facets — the first step toward the Lyrae look. **But 12×
slower** (536 s vs 43 s). Hypothesis supported. Next session: get the same
in-plane stiffness cheaply — e.g. extra passes on stretch only (not bending),
or a stiffer compression response, or fewer substeps with more passes — then
check XL and the square. (`creases.py`'s draw-in % is wrong for non-square
outlines — it assumes the run size is the uv span; ignore it for Lyrae.)
The 10-pass run (`xs-it10`) was still running at the end of the session.

## 2026-10-21 (session 7) · Cheap in-plane stiffness → adopted

All Lyrae XS Medium, 1 mm, Geo 0.5, height 65 unless noted. Baseline forced
to 600 frames (`settle_frames=100000`, run `xs-long`): 0.24 % folds >20°,
max 35° — so the 4-pass result was **not** just from running longer.

| Run | Change | Time | Frames | Folds >20° | >40° | Max |
|---|---|---|---|---|---|---|
| xs-long | baseline, 600 frames | 102 s | 600 | 0.24 % | 0 | 35° |
| xs-cf1 | compression_factor 1 | 123 s | 318 | 0.30 % | 0 | 35° |
| xs-it4 | 4 full passes + cf 1 | 536 s | 600 (never settles) | 0.66 % | 0.02 % | 41° |
| xs-sp3 | 3 extra stretch passes + cf 1 | 377 s | 600 (never settles) | 0.74 % | 0.06 % | 48° |
| **xs-sp1** | **1 extra stretch pass + cf 1** | **90 s** | **374** | **0.63 %** | 0 | **38°** |
| xs-sp1c | 1 extra stretch pass, cf 0.25 | 684 s | — | 0.50 % | 0.01 % | 48° |
| xs-sub20 | 20 substeps × 2 passes, dt ×2, cf 1 | 128 s | 352 | 0.20 % | 0 | 31° |
| xs-or15/18 | stretch over-relaxation 1.5/1.8 | — | blew up | — | — | — |

- Zebra by eye: extra stretch passes put a kink line from the top notch
  toward the lower left (the start of the Lyrae ridge); baseline has none.
  1 extra pass ≈ most of 3.
- Bigger steps with more passes lose it (time step matters more than passes).
  Over-relaxation explodes (λ accumulation). Removed.
- Wider check, base → new (stretch_passes 1 + cf 1):
  square 300 Geo 0: folds 1.05 → 1.52 %, stretch 4.1 → 9.5 %;
  square 300 Geo 1: 0.33 → 0.47 %, stretch 2.0 → 7.2 %;
  Lyrae XL height 100: 0.07 → 0.30 %, stretch 1.0 → 5.7 %.
  By eye modest: more rim crinkle, XL notch lines a bit stronger. Side
  effect: more stretch (stiffer sheet passes more force → more yielding).
- **Adopted as default:** `stretch_passes` 1 (new knob), `compression_factor` 1.
  Plates test contact threshold 0.2 → 0.12 (smaller flat patch, still exact).
- Clamp (`--hold 1000`) with new defaults: folds 0.63 → 0.02 %, smooth
  pillow; overshoots height mode (70 vs 65 mm).
- Still far from the reference ridges. Next to try: bigger starting
  imperfections, Final mesh, hardening, then whether the rim tie/weld
  straightness stiffens the rim.

## 2026-10-22 (session 8) · Dents, Final mesh, hardening — Lyrae XS

Lyrae XS, 1 mm, Geo 0.5, height 65, session-7 defaults (stretch_passes 1,
cf 1). Six runs in parallel, so times (~250–290 s each) are inflated ~3× by
sharing the CPU — not comparable with session 7's 90 s.

| Run | Change | Height | Stretch % | Folds >20° | >40° | Max |
|---|---|---|---|---|---|---|
| xs-sp1 | baseline (session 7) | 63 | 40 (cap) | 0.63 % | 0 | 38° |
| s8-amp01 | imperfection_amplitude 0.01 (×5) | 63 | 40 | 0.68 % | 0.01 % | 40° |
| s8-amp03 | 0.03 (×15) | 63 | 40 | 0.64 % | 0 | 39° |
| s8-amp08 | 0.08 (×40) | 63 | 40 | 0.49 % | 0 | 40° |
| s8-final | Final mesh | 66 | 10.6 | 0.02 % | 0 | 25° |
| s8-hard2 | bend_hardening 2 | 63 | 40 | 0.02 % | 0 | 25° |
| s8-hard8 | bend_hardening 8 | 63 | 25 | 0.00 % | 0 | 20° |

- Bigger starting dents: no effect. Not the lever.
- Hardening: removes folds entirely. Wrong direction for Geometric; leave off.
- **Final mesh: the Medium XS reaches 65 mm only by stretching to the 40 %
  cap** (impossible for 1 mm steel); on Final it gets there at 11 % — and is
  smooth. So Medium's XS "folds" are partly coarse-mesh artefacts, and the
  real problem stands: a properly resolved sheet makes no ridges.

### Rim stiffness — not it (4 runs in parallel, ~195 s each, inflated)

| Run | Change | Stretch % | Folds >20° | Max |
|---|---|---|---|---|
| s8-ws0 | weld_straightness 0 | 40 | 0.62 % | 38° |
| s8-cs0 | corner_stiffness 0 | 40 | 0.63 % | 38° |
| s8-wsf1 | weld_stiffness_factor 4 → 1 | 40 | 0.63 % | 38° |
| s8-rimfree-fin | all three, Final mesh | 11.7 | 0.01 % | 24° |

- No change at all. The rim ties don't hold the folds back.
- Remaining suspect: on Final the piece reaches depth by **stretching 11 %**;
  real 1 mm steel on a Lyrae stretches a few % and must buckle instead. And
  `elastic_strain_at_yield` is 0.004 (real 0.0011) — 3.6× softer in-plane, so
  it can squeeze instead of buckling. Testing next on Final.

### Real in-plane stiffness and low stretch cap — not it (Final, 3 parallel, ~240 s each)

| Run | Change | Stretch % | Folds >20° | Max |
|---|---|---|---|---|
| s8-final | baseline Final | 10.6 | 0.02 % | 25° |
| s8-fin-e2 | elastic_strain_at_yield 0.004 → 0.002 | 10.8 | 0.02 % | 25° |
| s8-fin-e11 | 0.0011 (real steel) | 10.8 | 0.02 % | 25° |
| s8-fin-mp4 | max_plastic_strain 0.04 | 4.0 | 0.02 % | 24° |

- Real-steel stiffness changes nothing at all — the set stiffness is not what
  the solver delivers (it is limited by convergence, as in session 7), so the
  knob is out of reach without more passes.
- Capped at 4 % stretch, the XS still reaches 66 mm and stays smooth: the
  depth comes from the edge drawing in, not from stretch, and the sheet takes
  up the spare rim length without folding. **The resolved sheet does not
  buckle into big ridges under any rim, dent, hardening, stiffness or stretch
  setting tried.** Next idea: the ridges are not a free-inflation result —
  they come from the notches/inward corners steering the folds; look at
  what the sheet does at the notch tips (zebra) and at a converged in-plane
  solve that stays cheap (e.g. Chebyshev / multigrid-style stretch passes).

## 2026-10-22 (session 8) · Triangle tips (Guy: inflate a little further toward the tip)

Triangle 300, 1 mm, Geo 1, pressure 100, Medium, ~22 s each (7 in parallel).
Measured with `scratchpad tip.py`: distance from each tip where the top sheet
first reaches 5 / 15 mm high (mean of three tips).

| Run | corner_reach | 5 mm high at | 15 mm high at |
|---|---|---|---|
| t-tri-base | 0.4 | 32.6 mm | 57.7 mm |
| t-tri-reach25 | 0.25 | 28.4 mm | 53.6 mm |
| t-tri-reach15 | 0.15 | 28.4 mm | 53.6 mm |

- 0.25 brings the inflation ~4 mm further down the tip; below that no change
  (the rest is natural geometry). **Adopted corner_reach 0.25.**
  (Earlier: corner_stiffness 0 vs 4 looked identical — the reach is the lever.)

## 2026-10-22 (session 8) · Geometric square — one variable at a time

Square 300, 1 mm, Geo 1, pressure 100, Medium, ~26–31 s each (parallel).

| Run | Change | Height | Folds >20° | >40° | Max | By eye |
|---|---|---|---|---|---|---|
| g-sq-base | — | 125 | 0.60 % | 0.05 % | 50° | smooth pillow, ragged mesh-scale rim crinkle |
| g-sq-floor150 | min_bending_mesh_factor 150 (elastic only) | 125 | 0.45 % | 0 | 38° | same |
| g-sq-temper6 | temper_geometric 6 | 116 | 0.15 % | 0 | 32° | same, rim rougher |
| g-sq-rate01 | plastic_rate 0.1 | 125 | 0.46 % | 0 | 40° | same |

- None gives V-tucks. Reference squares (pillow wall, fountain, chair): 2–3
  deep diamond V-tucks per side pinching the side in; ours put the spare rim
  length into many mesh-scale crinkles (likely also Guy's "edge ripples not
  accurate").

## 2026-10-22 (session 8) · Weld zig-zag (Guy's idea) — seam measurements

Guy: in the references the weld is pulled into a zig-zag, vertically or to
one side; the V-tucks come from that. Square 300, Geo 1, pressure 100, Medium.

- Lower fullness is *not* it: height 105 / 90 / 75 → folds 0.51 / 0.15 /
  0.01 % (fewer as it gets flatter). Pressure 60 → 0 %.
- Seam knobs alone, no effect: weld_straightness 0, weld_free_z 1, both,
  weld_stiffness_factor 1 (all 0.59–0.65 % folds, same look).
- **Measured the seam (`scratchpad seam.py`)**: it curves smoothly inward
  (6 mm at the corners → 25 mm mid-side), stays at z = 0, and is **2.2 %
  shorter** than drawn (300 → 293.5 mm). Real weld can't shorten; that spare
  6.5 mm/side is what should zig-zag. The solver lets it squash.
- New knob `weld_kink_yield` (+ `weld_flange_stiffness`): yielding seam, XPBD,
  force-based — stiff until a sideways force passes its yield, then kinks for
  good. Default 0 (off). Alone: no effect (the seam is loaded evenly, so it
  yields evenly along the smooth curve).
- New knob `weld_passes`: extra solver passes over the weld links only.

| Run | Change | Time | Seam length | Folds >20° | >40° | Max |
|---|---|---|---|---|---|---|
| g2-base | — | 19 s* | −2.16 % | 0.60 % | 0.05 % | 50° |
| w-p10 | weld_passes 10 | 57 s | −1.42 % | 0.85 % | 0.09 % | 59° |
| w-p40 | weld_passes 40 | 54 s | −0.97 % | 0.96 % | 0.12 % | 58° |
| w-p40-k | + weld_kink_yield 0.1 | 57 s | −0.98 % | 1.04 % | 0.15 % | 61° |
| w-p40-z | + weld_free_z | 54 s | −0.96 % | 0.95 % | 0.12 % | 60° |
| w-p40-kz | + both | 57 s | −0.98 % | 1.02 % | 0.14 % | 63° |

(*base was in a different batch; 5 runs in parallel here.) More folds by the
numbers, but by eye all are still smooth pillows — the seam stays smooth
and planar (z within ±0.3 mm). Why it won't buckle: the sheets either side
are in high tension and hold it taut like a string; top and bottom pull
equally; and the starting dents fade to exactly zero at the weld
(`imperfection_taper`), so the seam starts perfectly straight and flat.
Next: seed the seam itself with a small waviness (real TIG distortion).

### Seam seed (new knob `weld_seed`, default 0) — seam stays stable

| Run | Change | Seam z after | Folds >20° | Max |
|---|---|---|---|---|
| s-003z | weld_seed 0.003 (~0.5 mm) + free z | ±0.2 mm | 0.62 % | 51° |
| s-01z | 0.01 (~1.7 mm) + free z | ±0.2 mm | 0.61 % | 51° |
| s-03z | 0.03 (~5 mm) + free z | ±0.2 mm | 0.61 % | 50° |
| s-01z-p40 | 0.01 + free z + weld_passes 40 | ±0.2 mm | 0.96 % | 61° |
| s-01-lock | 0.01, seam held at its wavy start | −0.4…+1.3 | 0.63 % | 52° |

~50 s each, 5 in parallel. Any starting waviness is pulled flat again —
the seam is genuinely stable in our model. **Conclusion of the seam
series:** the seam is not where the zig-zag starts in our solver; it would
only follow the sheet. The sheet just inside the seam (the compressed
rim band) squashes instead of buckling (seam 2 % short, rim links −5…−7 %
in session 6), because one Gauss-Seidel pass can't deliver steel's in-plane
stiffness. More passes help the numbers but cost 2–12× and still look smooth.
Next: a solver that is stiff in-plane by construction (a global solve of
the stretch constraints, e.g. projective-dynamics style with a pre-factored
matrix), instead of more local passes.

## 2026-10-22 (session 8) · Real stainless and "no squash" (Guy: steel can't stretch much or squash; the shrinking perimeter must zig-zag)

Backup tag before this: `backup/solver-s8-before-stainless`. Square 300,
Geo 1, pressure 100, Medium. New meter `scratchpad squash.py`: share of sheet
links shorter than drawn.

| Run | Change | Time | Squashed >1 % | Worst | Stretch | Folds >20° |
|---|---|---|---|---|---|---|
| h-base | — | 41 s | 6.9 % | −5.2 % | 9.9 % | 0.60 % |
| h-304 | stretch_hardening 1 (304 curve) | 42 s | 7.9 % | −5.2 % | 4.5 % | 0.59 % |
| h-304-e | + elastic_strain_at_yield 0.0011 | 41 s | 6.9 % | −5.5 % | 5.4 % | 0.66 % |
| q-1 | squash_limit 0.01 | 280 s | 4.0 % | −5.6 % | 23.7 % | 0.73 % |
| q-03 | squash_limit 0.003 | 306 s | 0.8 % | −4.9 % | 40 (cap) | 1.01 % |
| q-03-p20 | + squash_passes 20 | 366 s | 0.1 % | −2.8 % | 40, **burst 217 mm** | 6.37 % |
| q-03-304 | 0.003 + 304 hardening | 319 s | 1.2 % | −5.4 % | 40 (cap) | 1.55 % |

- **304 hardening (new knob `stretch_hardening`, default 0)**: halves the
  stretch (9.9 → 4.5 %) at nearly the same height — realistic — but the
  folds don't change, because 7 % of links are still squashed.
- **`squash_limit` (strain limiting) — REJECTED**: the projection moves
  points outside the XPBD bookkeeping, so neighbours read it as tension and
  yield: stretch runs to the 40 % cap, runs never settle, strongest one
  burst. Knob kept, default 0.
- **Why the sheet is soft whatever stiffness we set:** λ starts from zero
  every substep and gets one pass, so in steady state the link has to be
  off by C ≈ λ·(α̃ + h²·Σw) to produce its force. With h = 0.004 and Medium
  masses, h²·Σw ≈ 0.1 vs steel's α ≈ 0.004 — **effective compliance ~25×
  softer than set.** That's why real-steel stiffness changed nothing.
- Next: **warm start** — carry each link's λ over from the last substep
  (and apply its impulse in the prediction) so one pass only corrects the
  change. Exact XPBD (same equations, better first guess); in a slow,
  damped inflation it should reach the set stiffness at ~no cost.

### Warm start (new knobs `warm_start`, `warm_start_bend`, `warm_start_tension`, all default 0)

Square 300, Geo 1, Medium. "p" = pressure 100, "h" = height 110.

| Run | Change | Time* | Squashed >1 % | Height | Stretch | Folds >20° | Max |
|---|---|---|---|---|---|---|---|
| ws-base | — | 52 s | 6.9 % | 125 | 9.9 % | 0.60 % | 50° |
| ws-09 | warm 0.9 (tension too) | 58 s | 0.7 % | 123 | 14.6 % | 0.93 % | 61° |
| ws-095 / ws-098 / 1 | warm ≥ 0.95 (tension too) | — | — | **burst / NaN** | 40 | — | — |
| ws-1-b, ws-09-b09 | + warm_start_bend | — | — | **NaN at once** | | | |
| c-* | + cap λ at yield force | — | — | still bursts ≥ 0.95 | | | |
| hh-09 | warm 0.9, height mode | 129 s | 0.2 % | **144 (overshoot)** | 40 | 0.08 % | 27° |
| **k-p-1** | **warm 1, compression only** | 80 s | **0.3 %** | 125 | 16.9 % | 0.94 % | 59° |
| **k-p-1-304** | + stretch_hardening 1 | 84 s | 0.4 % | 124 | 8.8 % | 1.13 % | 69° |
| k-h-1 | warm 1 compr., height 110 | 124 s | 0.3 % | 110 | 18.6 % | 0.97 % | 76° |
| k-h-1-304 | + 304 | 103 s | 0.4 % | 110 | 7.7 % | 0.97 % | 82° |
| hh-base | height 110, no warm | 65 s | 7.1 % | 107 | 7.0 % | 0.56 % | 55° |

*5 runs in parallel per batch.

- Warm-starting **tension** runs away: a large patch starts yielding at
  ~50 mm high and every substep the stale tension re-yields it (a local
  bulge / burst). Capping the carried λ at the yield force didn't stop it.
  Warm-starting **bending** goes NaN immediately.
- **Warm-starting only compression** is stable at 1.0 — links don't yield in
  compression, so there's no plastic feedback — and it does what we wanted:
  squashed links 7 % → 0.3 %. Folds ~double and get sharper (max 50 → 69–82°).
  Cost ~1.5×.
- By eye (chrome) still a pillow; zebra shows more rim disturbance and small
  kinks, no V-tucks. With squash gone, the spare rim length goes into small
  wrinkles rather than a few big tucks. Wrinkle size is set by bending
  stiffness vs hoop tension: ~30 mm for 1 mm steel (~50 mm at Geo 1's ×3),
  only 4–7 Medium edges — barely resolved, so they collapse to mesh scale.

### Lyrae with warm start + 304, and folds at real thickness

Lyrae, 1 mm, Medium unless noted. Compare session-7 runs xs-sp1 / xl-new.

| Run | Change | Time* | Squashed >1 % | Stretch | Folds >20° | Max |
|---|---|---|---|---|---|---|
| xs-sp1 | XS h65 Geo 0.5 (session 7) | 90 s | 6.6 % | 40 (cap) | 0.63 % | 38° |
| L-xs-m | XS + warm 1 + 304 | 173 s | 2.1 % | 40 (cap) | 0.88 % | 68° |
| L-xs-f | same, Final mesh | — | — | 40, never settled (stopped at frame 570) | | |
| k-h-1-304-fin | square h110, warm+304, Final | — | — | 40, overshoot 133 mm | | |
| xl-new | XL h100 Geo 0.5 (session 7) | — | 0.9 % | 5.7 % | 0.30 % | 33° |
| L-xl-m | XL + warm 1 + 304 | 81 s | 0.9 % | 10.1 % | 0.31 % | 33° |
| L-xl-m-geo1 | same, Geo 1 | 173 s | 0.9 % | 40 (cap) | 1.34 % | 137°, blemish |

- Warm start is **unstable on Final** (both runs ran to the stretch cap and
  never settled). Medium only for now.
- XL: no change in look. XS: sharper by the numbers, same by eye.

New knob `fold_moment_real` (default 0): folds set at the moment of the
real thickness while Balloon ↔ Geometric keeps the elastic stiffness
(Geo's ×3 bending thickness otherwise makes folds 9× harder to set).
XL h100, Medium, ~90 s each (5 parallel):

| Run | Change | Stretch | Folds >20° | Max |
|---|---|---|---|---|
| m-g05 | Geo 0.5 | 5.7 % | 0.30 % | 33° |
| m-g05-r | + fold_moment_real | 10.1 % | 0.25 % | 32° |
| m-g1 | Geo 1 | 2.7 % | 0.11 % | 26° |
| m-g1-r | + fold_moment_real | 16.2 % | 0.13 % | 31° |
| m-g1-r-w | + warm_start 1 | 27.5 % | 0.38 % | 38° |

- Top view: all five smooth, no notch ridges. Side view in zebra: the
  plain Geo 0.5 run **does** have the notch valley (stripes converge to a
  point — a cone from the right notch), soft but the right feature; the
  real-moment + warm run is crumpled all over like foil — wrong direction
  (many small folds, not a few big sharp ones). Not adopted.

## 2026-10-22 (session 8) · Ridge sharpening in the finisher (Guy chose: finisher first, new solver core after)

New finisher step 0 (`ridge_sharpness`, CLI `--ridges`, app slider **Ridges**,
default 0): on the solve mesh, find edges that bend ≥ `ridge_min_deg` and at
least as much as the four edges across the fold, joined into runs ≥
`ridge_min_len_mm`; pin them; relax the sheet 1–4 rings either side flat
(plain Laplacian) so the bend gathers onto the line; keep them sharp through
pre-smoothing, subdivision and Taubin. Costs nothing in the solve.

Square / triangle 300, 1 mm, Geo 0.5, pressure 100, Medium, ~20 s each.

| Run | Ridges | min deg | min len | By eye |
|---|---|---|---|---|
| r-sq-0 | 0 | — | — | smooth pillow |
| r-sq-05 / r-sq-1 | 0.5 / 1 | 6 | 30 | crisp fold lines from the corners, some rim noise |
| r-sq-L60 | 1 | 6 | 60 | cleaner |
| **r-sq-L60-d10** | 1 | 10 | 60 | **crisp fold lines in from the corners and a sharp ridge along the near side, no noise — best** |
| r-tri-0 | 0 | — | — | smooth; ragged lower rim already (edge crinkle) |
| r-tri-1 | 1 | 6 | 30 | rim made jagged — the rim crinkles got sharpened |
| r-tri-L60 / -d10 / L100 | 1 | 6–10 | 60–100 | clean, crisper tips; ragged rim unchanged (pre-existing) |

- **Defaults set to min 10°, min 60 mm** (short rim crinkles ignored; real
  tucks/ridges are ~a fifth of a side or longer).
- The triangle's ragged rim is the separate edge-crinkle problem (Guy: edge
  ripples not accurate) — still to do.

## 2026-10-22 (session 8) · Core B — quasi-static Newton solver (phase 2)

Backup tag: `backup/solver-s8-before-core-b`. New file
`crates/blown-core/src/solver/statics.rs`, switched by `--tune core=1`
(default 0 = XPBD core; soap always core 0). Each frame: step the pressure,
minimise E = stretch springs + hinges − p·V + small pull to last frame
(`static_dt`), projected Newton + sparse Cholesky (faer 0.24, symbolic
analysis reused; factorisation reused for up to `static_refactor_frames`
frames, refreshed whenever a stale one gives a short step), backtracking
line search; then permanent set from the exact equilibrium forces (links
past yield lengthen, hinges past M_p re-set), `static_plastic_cycles` 2.

- Speed: circle 200 default mesh **5.2 s** (XPBD core 6.7 s); the first
  version factorised every Newton step: 135 s (factor ~100 ms of each
  ~115 ms step). Square/triangle 300 Medium ~45–80 s with 4–5 in parallel.
- Same result with 2 or 8 Newton iterations per frame (steps are small).

Square 300 Medium, Geo 1 unless noted:

| Run | Settings | Height | Stretch | Squashed >1 % | Folds >20° | Max |
|---|---|---|---|---|---|---|
| ws-base | XPBD core | 125 | 9.9 % | 6.9 % | 0.60 % | 50° |
| b-sq | core B | 122 | 13.1 % | 0.2 % | 0.57 % | 33° |
| b-sq-steel | core B, elastic 0.0011 (real steel) | 118 | 14.8 % | 0.0 % | 0.73 % | 41° |
| b-p50 / b-p70 | steel, pressure 50 / 70 | 16 / 45 | 0.3 / 2.8 % | — | 0 | 1° / 12° |
| b-p85 | steel, pressure 85 | 99 | 18.6 % | — | 0.69 % | 46° |
| b-p100-304 | steel + 304 hardening | 115 | 12.4 % | — | 0.88 % | 46° |
| b-h100-304 | steel + 304, height 100 | 102 | 14.4 % | — | 0.96 % | 58° |
| b-real-p100 | steel, real 1 mm bending (temper ×1) | 123 | 11.7 % | — | 1.12 % | 52° |
| b-real-p100-f1 | + bending floor 1 (was 12) | 124 | 12.4 % | — | 1.46 % | 75° |
| b-real-h100-f1 | same, height 100 | 101 | 18.5 % | — | 1.49 % | 89° |
| b-real-p80-f1 | same, pressure 80 | 108 | 15.7 % | — | 1.45 % | 83° |

Triangle 300, Geo 1: core B 54 mm (XPBD 67), no folds; steel 51 mm.

- Core B does what it was built for: no squash, real steel stiffness,
  stable, as fast as XPBD. **By eye all are still smooth pillows** (rim
  crinkles one triangle wide).
- Below yield (p50/p70) the steel square barely rises and its edges don't
  draw in: the solver sits on the unbuckled balance (Newton converges to
  saddles; nothing knocks it off). Above yield it stretches plastically
  (12–18 %) into the pillow.
- Real 1 mm wrinkles should be ~30 mm; Medium (~7 mm edges) can't draw
  them smoothly. Next: Final mesh with core B (stable now), then a saddle
  escape (small random kick each frame, accepted only if energy drops).

### Core B on Final, saddle kick, weld shrink, seam hinge

"B-real" = core B, elastic 0.0011 (real steel), temper ×1 both ends (real
1 mm bending), bending floor 1. Square 300, pressure 100, Geo 1 slider.

| Run | Change | Time* | Height | Stretch | Folds >20° | >40° | Max | By eye |
|---|---|---|---|---|---|---|---|---|
| b-fin-sq | B-real, **Final** | 103 s | 124 | 10.8 % | 0.80 % | 0.14 % | 57° | clean smooth pillow |
| b-fin-tri | B-real triangle, Final | 86 s | 64 | 19.2 % | 0.02 % | 0 | 35° | smooth, rim crinkle one side |
| kk-m-4 / kk-m-3 | + static_kick 1e-4 / 1e-3 | 61 / 208 s | 124 / 140 | 12 / 18.5 % | 1.5 % | 0.5 % | 75° / 71° | pillow; a big kick is absorbed as stretch |
| kk-f-3 | kick 1e-3, Final | 398 s | 144 | 25.6 % | 0.70 % | 0.11 % | 57° | pillow |
| ws-a05…a2 | XPBD core + weld_shrink 0.5–2 % | ~80 s | 130 | 10 % | 1.0–1.2 % | 0.2 % | 70° | no change (XPBD absorbs it) |
| ws-b1 | B-real + weld_shrink 1 % | 72 s | 124 | 11.4 % | 1.35 % | 0.35 % | 58° | pillow |
| **ws-b2** | B-real + **weld_shrink 2 %** | 88 s | 120 | 13.1 % | 2.17 % | 0.49 % | 111° | **big folds at corners and sides — first large features** |
| ws-b25 / ws-b3 | 2.5 / 3 % | 57 / 47 s | 123 / 124 | 40 (cap) / 27 % | 2.7 / 3.0 % | 0.5 % | 154° / 100° | big tucks, corners twist and flip — messy |
| ws-tri2 / ws-tri3 | triangle 2 / 3 % | 36 / 40 s | 62 / 60 | 17 / 25 % | 0.8 / 1.0 % | 0.1 / 0.2 % | 57° / 87° | folded tips, modest |
| wc-* | shrink applied to corner ties too | | | | | | | (rerun; wc-sq3 dropped out) |
| sh-b1 | B-real + **seam_hinge 1** (yield ×4) | 95 s | 121 | 21.3 % | 3.0 % | 2.0 % | 65° | crisp line beside the weld all round |
| sh-b1-y1 | seam_hinge 1, yield ×1 | 94 s | 125 | 16.7 % | 2.8 % | 0.4 % | 66° | same, softer |
| sh-b1-w2 | seam_hinge 1 + weld_shrink 2 % | 100 s | 121 | 23.4 % | 2.8 % | 1.3 % | 91° | rim wavy and irregular |
| sh-tri-b1 | triangle, seam_hinge 1 | 108 s | 56 | 20.7 % | 2.0 % | 1.75 % | 54° | **rim crinkle gone**, clean edge line |
| sh-a1 | XPBD core, Geo 0.5, seam_hinge 1 | 18 s (alone) | 121 | 11.1 % | 2.5 % | 1.9 % | 68° | crisp rim line, cleaner edge |

*parallel batches of 4–6.

- New knobs (all default 0/off): `static_kick` (saddle escape),
  `weld_shrink` (TIG bead shortening; seam rest length × (1 − s), corner ties
  too), `seam_hinge` + `seam_hinge_yield` (Guy, session 8: the seam resists
  opening like a book — before this the top and bottom sheets met at a
  **free hinge**, zero resistance).
- **Weld shrink is the first thing that makes big features** (core B only).
  The seam hinge gives the real welded-edge line and removes the rim
  crinkle (the "edge ripples" Guy found inaccurate). The folds >40 % number
  now includes that rim line.
- Some parallel runs drop out silently (no output folder, no error; e.g.
  k-y01, wc-sq3, sh-a1). Alone they run fine. Re-run any that drop out.

### Weld shrink rejected as physics (Guy) · seam hinge + free seam

- **Guy: a seam welded all round two stacked sheets cannot shrink.** So
  `weld_shrink` is not physical; kept as an experiment knob, default 0, not
  to be used for the look. What it showed: big folds appear once the edge
  has more metal than its path allows — in a real piece that has to come
  from the inflation drawing the edge in, not the weld.
- Fully physical test: core B, real 1 mm steel, seam_hinge, **weld_free_z 1**
  (core B now re-centres the seam height like core 0). Square 300 Medium,
  pressure 100, ~60 s each (3 parallel):

| Run | Change | Seam length | Seam height | Folds >20° | Max | By eye |
|---|---|---|---|---|---|---|
| sh-b1 | seam_hinge 1, seam locked flat | −0.28 % | 0 | 3.0 % | 65° | pillow, crisp rim line |
| fz-sq | + seam free in z | −0.10 % | −0.6…+2.4 mm | 3.3 % | 97° | pillow, slightly wavy rim |
| fz-sq-h2 | seam_hinge 3, free z | −0.15 % | −4.2…+1.7 mm | 3.4 % | 97° | same, a bit wavier |
| fz-tri | triangle, seam_hinge 1, free z | | | 2.0 % | 55° | clean, no change |

- The seam keeps its length (−0.1 %, was −2.2 % on core 0) and does wave
  up and down, but only a few mm — not the reference zig-zag.

## 2026-10-22 (session 9) · Below-yield pressure with the Steel solver (Guy's best triangle)

Guy's app screenshot (closest yet to side tucks, one side only): Steel
solver, Seam stiffness 50, pressure **74**, 0.6 mm, Balloon ↔ Geometric 15,
ripples 0, ridges 0. Idea: below yield the sheet can't stretch into a
pillow, so the spare edge metal must fold.

| Run | Settings | Height | Stretch | By eye |
|---|---|---|---|---|
| k70-0 | B-real (temper ×1, floor 1), square, p70 | 95 | 18.7 % | (p70 is not below yield with temper ×1) |
| k70-k3 | + static_kick 1e-3 | 114 | 19.0 %, never settled | — |
| k70-k33 | + static_kick 3e-3 | 212 | 40 (cap), **burst** | — |
| gt-p66 | Guy's app settings, triangle 300, p66 | 27 | 4.1 % | smooth, faint rim marks |
| gt-p74 | same, p74 | 48 | 35.9 % (tip hot spot) | rolled rim, rough band along one side — mesh-scale, symmetric otherwise |
| gt-p82 | same, p82 | 54 | 20.4 % | rolled rim, smooth |
| gs-p74 | same, square 300, p74 | 108 | 22.4 % | pillow with rolled rim |

- The CLI does **not** reproduce Guy's crumpled side: its runs are smooth and
  symmetric. His came from the live app — likely the inflation path (how the
  slider moved), the mesh setting, or the seed. Need his project file.
- Pressure 66 → 74 → 82 on the triangle jumps from 4 % to 20–36 % stretch:
  "100 = yielding" is not true on the Steel solver at 0.6 mm; yield is
  around 70 here. The band where the sheet is full but not stretching is narrow.
- Saddle kick ≥ 3e-3 bursts the piece; 1e-3 never settles. Not the lever.

### Pressure steps and plates (Guy's second screenshot: plates on, 100 mm)

New CLI option `--stages 40,55,66,74` (settle at each pressure, then raise —
the app's slider path; pressure only goes up in the app).

| Run | Change | Height | Stretch | By eye |
|---|---|---|---|---|
| st-a / st-b / st-c | triangle 300, steps 40-55-66-74 / 60-74 / 66-70-74 | 47 | 28–35 % | **same as straight to 74** |
| ss-a | square 300, 40-55-66-74 | 103 | 40 (cap) | pillow, rolled rim |
| pt-600 | triangle 600, plates 100 | 100 (on plates, 13 %) | 18.5 % | smooth, rolled rim, no tucks |
| pt-300 | triangle 300, plates 50 | 48 (didn't reach plates) | 35.9 % | = gt-p74 |
| ps-300 | square 300, plates 50 | 50 | 40 (cap), never settled | **blew up** — Steel solver + plates unstable on the square (bug) |

- The slider path doesn't matter on the Steel solver (quasi-static).
- Guy's tucked triangle: settled in 33 frames at 4.9 % stretch, 100 mm on
  plates at pressure 74. Ours at 600 mm took 140 frames and 18.5 %. Size
  or another setting differs — waiting for his project file.

### Guy's project file and the analysis (see docs/TRIANGLE_ANALYSIS.md)

`runs/guy-tri` = his triangle (800 mm across corners, 0.19 mm, Balloon 1,
pressure 77, clamp on, Steel solver, Seam 50). Clamped it holds at 69 mm,
1 % stretch, smooth; after release it shoots up and **frame ~70 (125 mm, 7 %)
has the side folds** he paused on; it then runs to 194 mm / 39 % and the
folds stretch into lumps. New tools: `scripts/edge_excess.py` (spare edge
length and draw-in by depth), `render_run.py run@frame`.

## 2026-10-22 (session 9) · Buckling-mode seeding — built; the pillow is stable

Built in core B (all default off; `BLOWN_MODES=<file>` prints the checks and
dumps the shapes; `scripts/show_modes.py` draws them):
- `mode_seed` / `mode_seed_at` / `mode_count` / `mode_iterations` /
  `mode_check_frames`: every few frames, subspace inverse iteration on the
  **full** Hessian (compressed links' negative transverse term and the
  pressure term kept), whole-body moves and the inflate direction projected
  out, Rayleigh-Ritz on the stiffness alone. Seeds only when a shape is
  actually unstable.
- `compressive_yield`: links yield when squeezed too (welds excluded).
- `plastic_tangent` (check only): yielding links get 2 % stiffness along
  themselves (flowing metal is soft, why deep-drawing flanges wrinkle).
- `youngs_over_yield` now tunable (temper: same E, higher yield).
- Meters: `scripts/edge_strain.py` (strain along/across the edge band by
  depth), `edge_excess.py`, `render_run.py run@frame`.

Triangle/square 300, 0.6 mm, Geo 0.15, Steel solver, seam 50, Medium:

| Run | Change | Height | Stretch | Edge draw-in | Unstable? |
|---|---|---|---|---|---|
| ms-t3 | seed checks after ramp, p70 | 33 | 10 % | 4 mm | no — lowest shapes are whole-dome swell/rock/twist |
| ms-t8 | checks during the ramp | — | — | — | no (frame 0 "unstable" = flat sheet floppy) |
| ms-t4 | + 304 hardening | 31 | 6 % | 4 | no |
| ms-b1/b2 | 0.1 mm Balloon triangle / circle | 47 / 27 | 17 / 2 % | — | no |
| cy-t | + compressive yield | 32 | 5 % | 4.5 | no |
| ht-t70/t90/s70/s90 | + hard temper (ey 0.004, E/σy 250) | 39/61/104/121 | 3.5–6.7 % | 6 | no |
| cap-t90 / cap-s90 | + stretch capped 1 % | 60 / 118 | 1 % | **14 / 24** | no — spare edge metal yields in compression instead |
| pt-s90-free | + plastic tangent in the check | 121 | 6 % | — | yes at frame 20, but shapes = corner glitch + whole-dome bulge; look unchanged |

- Edge band strain (edge_strain.py): squeezed along the edge (−0.25…−0.33 %,
  2–3× yield strain) only in a strip ~10 mm wide; tension beyond. A strip
  that narrow is stable (needs width > t·√(3.6/ε) ≈ 17 mm).
- **Bending floor:** `min_bending_mesh_factor` 1 on Medium makes every sheet
  bend at least like ~0.45 mm (300 mm piece) to ~1 mm (800 mm piece); the
  classic default 12 like 1.5–3 mm. Balloon sheets (0.1–0.4 mm) can't make
  their fine waves at all. Fix needs a finer mesh along the welds.
- Conclusion: in the current model the smooth pillow is a stable resting
  shape under every setting tried; there is no hidden wave to seed. Next:
  validate the detector on a textbook case, finer weld-band mesh (balloons),
  Guy's CAD-flatten targets.

## 2026-10-22 (session 9) · Guy's research brief (Rev B): benchmarks — gross shape is wrong

New `scripts/benchmarks.py` (area ratio, Mylar circle R/R0 and H/R, teabag
V/side³). Full write-up and the KIT recipe in `docs/REFERENCE_SOLVER.md`.
Mylar circle fails on both solvers (Steel 0.99 / 0.18, classic 0.96 / 0.42
vs exact 0.763 / 1.198); teabag 0.17–0.20 vs 0.2055. Cause: the rim must
shorten ~24 % by crimping; our weld can't shorten and the sheet resists
squeezing. Free-in-compression test: 0.886 / 0.81, area 0.97 — right
direction. Recommendation: OpenRadioss reference copying KIT's recipe.

### Reference solver: KIT ring, first run (`ref/ring-0` -> `runs/ref-ring-0`)

Ø350/Ø35 mm, 0.8 mm 304, Medium BlownSim mesh (16,728 shells), 3 L water
over 50 ms, no mass scaling: 191,277 cycles, ~45 min, kinetic energy
0.2 % of internal (quasi-static). Height 4 -> 68 mm; peak plastic strain
0 -> 79 % (over-filled at the end).
- **Matches KIT qualitatively:** the outer edge buckles circumferentially
  from frame ~24 (34 mm, 1.8 L) and grows into big folds; the hole opens
  smoothly, no buckles.
- To check: buckles gather at left/right of the ring (mesh lattice
  direction?); fill less (~2 L) or add a pressure limit; try a finer weld
  band and mass scaling (now default in kit_deck.py).

## 2026-10-22 · Session 10 · Reference solver on Guy's shapes

### Square 300 mm, 0.8 mm (`ref/sq-0` -> `runs/ref-sq-0`)

Medium mesh (15,856 shells), 4.5 L water over 80 ms, fixed volume (written
before the stop-at-target runner). 111,113 cycles, ~30 min alone (the first
minutes shared the CPU with two other runs: three at once is ~8x slower each,
so run them one at a time). Mass scaling adds 49 % mass (cells < 4 mm).
- Pressure 0.32 bar at 0.8 L, 0.74 bar at 2.7 L, 1.06 at 4.1 L, 1.6 bar at
  4.6 L (stiffens near full). Height 105 mm at the end; V/side^3 0.17
  (teabag limit 0.2055); area ratio 1.0002 (no stretch overall); peak
  plastic strain 43 % (corners).
- **Look:** sides draw in, corners pinch up into ears, long folds fan out
  from every corner (zebra). This is the gross shape the Fast and Steel
  solvers miss.
- **Not yet:** the real Geometric square (`Refrence images/Geometric/image1.JPG`)
  has one V-tuck in the middle of each side. The perfect, symmetric
  reference model doesn't pick a place to buckle. Next: a small seeded
  imperfection (flatness noise of ~0.1 t, or weld residual stress as KIT
  found it changes where buckles start).
- The app's slider-70 target for this piece would be 2.8 bar (regime number
  0.27): beyond what 4.5 L reached, so slider pressures read high on the
  reference. Height targets are the safer stop for now.

### Guy's triangle, 693 mm, 0.19 mm, slider 77 (`ref/ref-tri` -> `runs/ref-tri`)

First run through the app's own pipeline (`blown-cli ref-run`). Medium
mesh (15,868 shells), target 0.58 bar; **stopped itself at frame 36,
26.8 min**. Pressure stays tiny while it fills (0.03 bar at 10 L, 0.1 bar
at 14.6 L / 194 mm), then climbs fast: 0.22 -> 0.44 -> 1.03 bar over the
last three frames (16.6 L, 228 mm, peak plastic strain 40 %).
- **The Geometric look appears**: one side buckles into a deep V-tuck at
  its middle (from frame ~18, height ~95 mm), and around frames 20-28 the
  lower edge carries a row of even small waves (the "even waves of X per
  side" in the reference triangles). Folds fan from the tips (zebra).
- Only one side tucks (the symmetric model picks one; real pieces tuck
  every side): seeded imperfection next, as for the square.
- Frames ~25-30 (150-190 mm, 18-28 % strain) look most like the photos;
  the last frames are over-blown. Slider 77 -> 0.58 bar is too far for
  0.19 mm: the pressure scale needs calibrating to the reference.

### Guy's medium leaf, 254 x 388 mm, 0.8 mm, height 80 mm (`ref/ref-leafm` -> `runs/ref-leafm`)

Medium mesh (18,884 shells, mass scaling +167 %); **7.1 min**, stopped
itself at 80 mm (frame 22, 1.74 L, 0.85 bar).
- Smooth, full pillow everywhere except the inward notch on the upper left,
  which pulls in and folds into a pinched tuck: the stretch gathers there
  (zebra lines converge on it), like the notches in the Lyrae photo.
- **Peak plastic strain 98 %** at that notch from frame ~18 (59 % at
  43 mm): unrealistic for steel (304 ~ 45-60 % at break). The notch is a
  sharp re-entrant corner in the mesh; the real weld rounds it. To check:
  where exactly (one element or a region), a small fillet / finer mesh at
  notches, and whether real pieces split there.

### Square with uneven sheets (`runs/ref-sq-imp05`) — one change from `ref-sq-0`

Only change: each sheet up to 0.5 mm out of flat (smooth random waviness,
wavelengths 1/8-1/2 of the size, seed 1, `--imperfection 0.5`). Same mesh,
water rate and time; stopped at 104 mm (frame 36, 4.1 L, 1.19 bar),
**17.0 min**.
- **Big change:** one side buckles into a deep V-tuck at its middle (as in
  `Refrence images/Geometric/image1.JPG`), and the opposite side starts one
  by the end. The corners no longer pinch into ears; the side draw-in is
  taken up by the tucks instead.
- Still one tuck clearly formed (photo: all four sides). Peak plastic strain
  67 % at the tuck root (flat run 38 % at the same height): high for 304.
- Next single changes to try: amplitude 1 mm; another seed (same
  amplitude) to see if the tuck count is luck; then the triangle and leaf
  with whichever wins.

### Square, sheets 1 mm uneven (`runs/ref-sq-imp10`) — one change from `ref-sq-imp05`

Only change: `--imperfection 1.0`. Stopped at 106.6 mm (frame 27, 3.1 L,
1.0 bar), **15.6 min**; peak plastic strain only 11 %.
- One deep tuck on one side, but the whole surface goes lumpy and dimpled
  (zebra full of blobs): too uneven for a polished piece.
- Re-read of 0.5 mm from above: tucks at the middle of **two** opposite
  sides (top and bottom), closest to the photo so far.
- **Verdict: 0.5 mm wins.** Next: same 0.5 mm, seed 2 (is two tucks luck?),
  then the triangle and leaf at 0.5 mm; then make it the app default.

### Square, 0.5 mm, seed 2 (`runs/ref-sq-imp05s2`) — one change from `ref-sq-imp05`

Only change: `--seed 2`. 25.6 min (shared the CPU with app tests).
- One clear mid-side V-tuck (right side) instead of two: the tuck *is*
  real (both patterns make mid-side tucks, as in the photo), the *count*
  depends on the sheet's unevenness, as it does in the workshop.
- To get tucks on every side: more pressure/fill past 104 mm, a finer mesh
  along the welds, or weld residual stress (KIT).

### Steel solver triangle unchanged (Guy: "can't get my good triangle back")

Guy's saved triangle settings on the build from before session 9's solver
changes (4d72d59) and on today's: 307 frames each, positions equal to
0.00002 mm. The look he liked (even edge ripples) is a passing stage around
frames 50-70 (76-125 mm, 2-7 % stretch); it settles at 194 mm / 39 %
with the ripples gone. Scrub back, or stop at a target height ~100-120 mm.

## 2026-11-17 · Session 28 · Thickness: Fast / Steel against Reference

**Why:** Guy and Steve find they have to set very thin sheet (Fast, Steel) to get the look. Bug, or calibration?
No settings changed; comparison only.

**Runs:** 300 mm square, Medium mesh (`runs/cmp-mesh`, 15,856 triangles), Balloon ↔ Geometric 0.3,
target height 80 mm, `--finish 1`. Fast at 0.1–1.5 mm (`cmp-fast-<t>`, 10–26 s each), Steel at
0.2 / 0.5 / 1.0 (`cmp-steel-<t>`, 16–33 s), Reference at 0.5 / 1.0 / 1.5 (`cmp-ref-<t>`, ~4 min each, no imperfection).

| run | height | draw-in % | folds >20° | folds >40° |
|---|---|---|---|---|
| ref 0.5 | 84 | 3.5 | 0.69 % | 0.12 % |
| ref 1.0 | 83 | 4.9 | 0.93 % | 0.15 % |
| ref 1.5 | 83 | 5.2 | 0.65 % | 0.00 % |
| fast 0.1 | 81 | 11.3 | 2.16 % | 0.45 % |
| fast 0.3 | 81 | 8.5 | 1.01 % | 0.37 % |
| fast 0.5 | 82 | 6.7 | 0.64 % | 0.23 % |
| fast 1.0 | 81 | 5.1 | 0.40 % | 0.01 % |
| fast 1.5 | 80 | 4.4 | 0.18 % | 0.00 % |
| steel 1.0 | 85 | 6.6 | 1.22 % | 0.43 % |

**Look (zebra, `render_run.py`):** Reference 1.0 / 1.5 fan folds out from every corner and pinch the corners
up; Reference 0.5 buckles irregularly all over (ears, dimples, a wavy seam). Fast and Steel at every
thickness are smooth broad pillows with fine stripes only at the seam: thinner adds stripes near the edge
but never the corner fans.

**Verdict:**
- Not a slider calibration bug. Fast at the real thickness gets the overall shape (draw-in 5.1 v 4.9 %).
  Thinner Fast gets Reference's fold *count* (~0.3 mm) but in the wrong place, and draws in too far
  (8.5 %): no single thickness matches both, so rescaling the slider wouldn't fix it.
- What's missing is how folds form. Bending stiffness has a floor tied to mesh size
  (`min_bending_mesh_factor` 12: above the real stiffness for anything thinner than ~2 mm on Medium at
  300 mm, ~6.7 mm at 1 m), and each hinge yields all at once at one plastic moment. OpenCourant bends
  inside each shell element, integrates plasticity through the thickness (yields from the surface in) and
  has no floor, so folds can start one element wide.
- Reference itself changes a lot below 1 mm (0.5 buckles irregularly): thickness matters in the real model.
- Next (Guy's call, changes results): try lowering the floor with a finer seam mesh, or a hinge that yields
  gradually (through-thickness), and re-run this table. Speed noted for each.

## 2026-11-17 · Session 28 · Plate edge: how sharply the sheet leaves the plate

**Why:** Guy: with plates, at high pressure the sheet creases sharply where it meets the plate; real steel's
stiffness should round that edge. Fast mainly. No settings changed.

**Runs:** example form 2's outline (195 × 293 mm), Fast, Balloon, plates 45 mm apart, Medium
(`runs/plt-ex2-*`); 300 mm square, plates 60 mm, pressure 100, Final (`runs/plt-fast-*`).
Measure (`scratchpad plate_bends.py`): fold angle per mesh edge within 8 mm of where contact ends, and the
radius it implies (triangle height / angle).

| run | sharpest at plate edge | radius |
|---|---|---|
| outline, 0.18 mm, P 60 | 54° | 3.1 mm |
| outline, 0.18 mm, P 80 | 64° | 2.7 mm |
| outline, 0.18 mm, P 98 | 62° | 2.7 mm (smooth mesh 4.7 mm) |
| outline, 0.5 mm, P 98 | 42° | 3.9 mm |
| outline, 1.0 mm, P 98 | 28° | 5.9 mm |
| square 300, 1.0 / 0.3 mm, P 100 | 5° / 4° | 33 / 42 mm (gentle) |

**Steel estimate:** at the plate edge the bend can tighten only as fast as the fold strength allows
(plastic moment σy t²/4 against the pressure): over x ≈ √(t·R / 1.6) at Pressure 100 (R = √(area/π)),
radius ≈ x / angle. This outline: ~3.5 mm at 0.18, ~7 mm at 0.5, ~15 mm at 1.0.

**Verdict:**
- Guy is right for thin settings: Fast folds over the plate edge in a single row of triangles, 1.5–3×
  tighter than steel of the same thickness. Two reasons: the plate is a hard snap after every step
  (bending never gets the last word there), and a hinge yields all at once, so the bend gathers in one row.
- The very thin settings used to get creases (session 28 thickness comparison) make it worse: real
  0.18 mm sheet would itself make a tight edge (~3.5 mm).
- The dead-flat face makes the change of curvature at the edge show up in reflections even when the
  radius is moderate (F22, spring-back, addresses the flatness).
- Reference / Symmetric don't use plates at all (`usesPlates` is false; nothing in the model), so they
  can't serve as the yardstick yet. OpenCourant has rigid walls (planes with friction) that could be added.

## 2026-11-17 · Session 28 · Steel Rev B: plates in the energy

300 mm square, 1 mm, pressure 100, plates 60, Medium (`runs/plt-steel-rev0/1`; `scripts/plate_bends.py`):

| run | sharpest fold at the plate edge | free sides, sharpest | time |
|---|---|---|---|
| Steel Rev A (clamp) | 174° (radius 1.5 mm): drum, walls folded flat | 20° | 260 s |
| Steel Rev B (plates in the energy) | 6° (radius 41 mm) | 61° | 116 s |
| Reference | 5° (radius 56 mm) | 50° | 3.6 min |

**Verdict:** Rev B matches Reference at the plate edge and keeps the side folds, and ran in under half
the time (both shared the machine with another run). Guy to compare in the app before it replaces Rev A.

## 2026-11-17 · Session 29 · Steel Rev B on example form 2, and how much face is flat

Example form 2's outline (`runs/plt-ex2-pieces.json`), plates 45, pressure 98, Medium
(`runs/plt-ex2-steel-rev0/1-<t>`; `scripts/plate_bends.py`; flat face = share of top-sheet points within
0.1 mm of the plate). Times measured with the machine otherwise idle.

| run | sharpest at plate edge | flat face | time |
|---|---|---|---|
| 0.18 mm · Steel Rev A | 179° (folded over) | 50 % | 176 s |
| 0.18 mm · Steel Rev B | 59° (radius 4.5 mm) | 20 % | 39 s |
| 0.18 mm · Reference | 57° (radius 3.0 mm) | 39 % | — |
| 1.0 mm · Steel Rev A | 179° (folded over) | 55 % | 51 s |
| 1.0 mm · Steel Rev B | 50° (radius 5.4 mm) | 7 % | 9 s |
| 1.0 mm · Reference | 35° (radius 4.5 mm) | 29 % | — |
| square 300, 1 mm (session 28 runs): Rev A / Rev B / Reference | 174° / 6° / 5° | 56 / 33 / 43 % | |

**Verdict:** Rev B's edge matches Reference, but its flat face is too small: about half of Reference's on
the outline at 0.18 mm, a quarter at 1 mm, three quarters on the square. Rev A presses far too much
flat and folds the sheet over the edge. The plates in Rev B's energy push back too softly, or the run
settles too early (1 mm stopped at frame 87 after 9 s). Next: a stiffer plate term, or a settle check that
waits for contact to stop growing, then re-run this table.

## 2026-11-17 · Session 29 · Steel Rev B: smooth plate push-back

**Cause of the small face:** Rev B's plate term switched on abruptly at the face (½k·d² only past it), so
Newton's steps sent touching points through the plate and the line search cut every step to ~0.0002;
the run "settled" with motion 0 before the sheet had spread across the plate (BLOWN_PROFILE trace).
**Fix:** the push-back now grows smoothly over a 0.2 mm band just past each face (cubic, then the
quadratic; `plate_band_mm`, `plate_stiffness` = 100 tunable). Newton now takes full steps.

| run (plates, as above) | plate edge | flat face before → now | Reference | time now |
|---|---|---|---|---|
| outline 1.0 mm | 54° | 7 → 16 % | 29 % | 25 s |
| outline 0.18 mm | 61° | 20 → 28 % | 39 % | 35 s |
| square 300, 1 mm | 5° | 33 → 33 % | 43 % | 12 s |

- Plate stiffness 10× to 10 000× the mean link made no difference; a 100× tighter settle check didn't change the shape (true rest).
- Rev B still presses about three-quarters of Reference's flat area (Fast: 25 % on the 1 mm outline).
  The square, which never stalled, shows the same gap, so it's the sheet's stiffness, not the plates.
  Good enough to judge in the app; the gap is a Steel calibration question, not a plates bug.

## 2026-11-17 · Session 31 · Steel Rev A crumples clamp areas

**Piece:** 400 × 300 outline, flat weld loop Ø70 at (−110, 0), clamp ring Ø160 top + bottom at (90, 0) with an Ø80 hole, Gap 20, Steel Rev A, Medium, P 89, 1 mm, character 0.3. Solver input saved from the app (`export_run_inputs`) as `runs/ring-steelA-inputs.json`; replayed with `cargo run --release -p blown-core --features parallel --example replay -- runs/ring-steelA-inputs.json 90 0 52 68` (ring 12 mm in from both clamp edges).

| Try | Frames | Height | Volume | Ring z (both sheets) | Time |
|---|---|---|---|---|---|
| Rev A as it was | 600 (never settled) | 138.5 mm | 0.54 L | −9.1 … +25.6 | 399 s |
| Same, one core (`BLOWN_THREADS=1`, in the app) | 601 | 138.5 | 0.54 | identical | 287 s |
| No plates at all (reference) | 170 | 135.9 | 4.79 | free | 18 s |
| Put back on the plates *before* the metal sets | 600 | 135.9 | 0.51 | −10.6 … +11.8 | 235 s |
| Put back after every Newton step | 600 | 71.1 | 0.07 | −23.6 … +9.4 | 178 s |
| **Plates in the energy (Rev B's way) when clamp areas are drawn** | **509** | **61.8** | **2.30** | **−10.00 … +10.00** | 196 s |

- Not the multi-core build: one core gives the identical crumple (the browser does the same).
- Cause: Rev A's solve doesn't know the plates; each frame it bulges the clamped ring freely and is snapped back after, compressing the metal round the ring, which sets; the sheets end up almost on top of each other (top mean +4 mm, bottom −1, seam −75…+61). Snapping back earlier holds the ring but the rest still crumples; snapping inside Newton fights the solver.
- **Kept:** with clamp areas drawn, Steel Rev A uses the plates-in-the-energy push-back (`plate_penalty`), so Rev A and Rev B give the same result on clamped pieces. Plain Max-height plates keep Rev A's original handling (results unchanged), so the A / B comparison there stands.

## 2026-11-25 · Session 41 · Rev C: pieces that touch stay apart (U / O clipping)

**Guy:** a U inflates into a magnet shape and passes through the O beside it. Fast and Steel had no contact between pieces (only the plates); Reference has its own.
**Change (Rev C = Rev B + contact, `--rev 2`, solver drop-down "Fast / Steel · Rev C (pieces touch)"):** `blown-core/src/contact.rs`. Each piece is one closed surface; once a frame the pieces' boxes are compared and, only where two overlap, their triangles go in a sorted grid; every substep the other piece's points there are kept `contact_gap_mm` (1 mm) outside (pushed along the face normal when behind a face, straight away from the nearest point when beside an edge). One piece, or pieces apart: nothing runs. Tuning: `contact_gap_mm` 1, `contact_stiffness` 1, `contact_every` 1, `contact_share` 0. Penetration measured after each CLI run (`--pieces`): points of one piece inside another's closed surface (ray parity).
**Inputs:** `runs/contact-test/u-mouth.json` (U 230 × 300, arms 70; O 76 × 120 sitting in its mouth, 7 mm each side), `uo-gap2.json` (U and O side by side, 2 mm apart), `--medium`, default pressure.

| Case | Rev B (`--rev 1`) | Rev C (`--rev 2`) |
|---|---|---|
| U / O mouth, Fast | 422 points inside, 10.9 mm deep; 601 frames (never settles); 52–66 ms/frame, 33–41 s | 0 inside (1.0 mm apart); settles at 405; 93–115 ms/frame, 38–47 s (+15 % whole run) |
| U / O mouth, Steel | 740 inside, 10.4 mm; 601 frames; 41 s | 0 inside (1.1 mm); 601 frames; 59 s; height 66 mm vs 38, **max stretch 40 % (cap) vs 3.6 %** |
| U, O side by side 2 mm, Fast | never meet (they draw apart); 65.5 ms/frame | identical result; 68.7 ms/frame |
| L-shape 300 alone, Fast | 71.0 ms/frame, 16.7 s | identical result; 68.4 ms/frame, 16.1 s (no cost) |

- Timings are noisy (the app was open on the same laptop): the same run varied 52–66 ms/frame.
- First try judged the side by the face normal even beside a weld edge: on the flat start that pushed points up and down every substep and the piece blew up (40 % stretch, 985 mm high, seconds a frame). Fixed (edge: plain distance).
- Checking every 2nd / 4th substep: cheaper per frame but the pieces jitter and never settle, so no faster overall. Kept every substep.
- Sharing the push between the point and the triangle it meets (`contact_share 1`): worse (Steel stopped at frame 59; Fast no longer settled). Kept point-only.
- Grid capped (6 cells a side per triangle, 4 M entries) so a run going wrong can't fill the memory.
- **Open:** Steel Rev C hits the 40 % stretch cap where the U squeezes the O (frames 20–30) and the O ends up lifted (66 mm). Fast Rev C is clean. Self-contact (a U's own arms meeting) is not handled yet: only between pieces.
- **Verdict: pending Guy's eye.** Runs to view (Snapshots → Test runs): `u-mouth-fast-rev1` / `u-mouth-fast-rev2`, `u-mouth-steel-rev1` / `u-mouth-steel-rev2` (each with `~smooth`), `uo-gap2-fast-rev1` / `-rev2`.

## 2026-11-25 · Session 42 · Self-contact check: a U alone at high pressure (Rev B vs Rev C)

**Guy:** a letter U at high pressure clips into itself at the top. Measurement only, no solver change.
**Inputs:** `runs/contact-test/u-self.json` (the session 41 U alone: 230 × 300, arms 70, mouth 90), `--medium`, `--pressure 100` (the slider's top), thickness 1. At the default 89 (Fast) nothing clips. Measure (scratchpad script, adapted from `--pieces`'s ray test): each point nudged 0.3 mm outward along its normal; if the piece's own closed surface winds round it (generalised winding number) it is inside itself; depth = distance to the nearest surface that is ≥ 30 mm away on the flat drawing (the other arm).

| Case | Rev B (`--rev 1`) | Rev C (`--rev 2`) |
|---|---|---|
| U, Fast, P 100 | 6 points inside, 0.9 mm deep (inner corners of the arm tips, y 293–300, touching); 601 frames; 64.5 / 62.9 s (103–105 ms/frame) | bit-identical result; 601 frames; 62.3 / 61.9 s (101–102 ms/frame): −2.5 %, noise |
| U, Steel, P 100 | **430 inside, 13.2 mm deep** (inner arm edges y 260–270 pass through each other); 601 frames; 84.6 / 84.8 s (139 ms/frame) | bit-identical result; 601 frames; 84.3 / 88.8 s (138–146 ms/frame): +2.2 %, noise |
| U, Fast, P 100, thickness 0.5 (Rev B only) | 13 inside, 2.75 mm | — |

- **Verdict: Rev C does not stop self-clipping.** `Contact::new` returns nothing when the drawing has only one piece, and `project` skips the point's own piece, so a lone U runs exactly as Rev B (same frames, same cost).
- To handle it, contact.rs would need: keep running for one piece; put all the piece's triangles in the grid each frame (no box-overlap shortcut, or a cheaper one: only regions where far-apart parts of the drawing come near); and replace "skip my own piece" by "skip triangles near me on the flat drawing" (rest-shape distance, so a point's own sheet and the other sheet of the same arm round the weld aren't pushed). Guess: +40–100 % per frame on Fast for pieces that fold back on themselves, near zero if the broad phase finds nothing close.
- Runs (Snapshots → Test runs): `u-self-steel-p100-rev1` (clear clipping), `u-self-fast-p100-rev1` / `-rev2`, `u-self-steel-p100-rev2`, repeats `-b`, `u-self-fast-p89-rev1`, `u-self-fast-p100-t05-rev1`.

## 2026-11-25 · Session 42 · Fast Rev C: self-contact (a U's arms), parts far apart on the drawing

**Guy:** build self-contact into Fast Rev C, cheap. Pieces drawn apart never touch from flat, so the check should be between parts **far apart on the flat drawing** (a U's two arms); parts close on the drawing (wrinkle folds, the two sheets at the weld, neighbours) are never checked. Borrow from the Reference solver's contact (Radioss /INTER/TYPE7), not online recipes.
**Change (Fast Rev C only; Rev B and Steel Rev C untouched):** `contact.rs` → `SelfContact`; `solver.rs` (Fast path uses it, Steel keeps session 41's `Contact`); `config.rs`: `contact_far_mm` 30, `contact_margin_mm` 8, `contact_soft` 0.5.
- A point is checked against a triangle only if they are ≥ 30 mm apart on the drawing (point to triangle centre) or on different pieces. The two sheets at the same spot are 0 mm apart, so they are never checked (Radioss's INACTIV for pairs that start in contact; its self-impact neighbour exclusion).
- Gap = the sheet thickness (Radioss's variable gap, half the thickness each side).
- Soft push: each substep a share (`contact_soft` 0.5) of the overlap, at most one gap at a time (Radioss's penalty contact instead of a snap). Velocities come from positions afterwards, which damps the approach.
- Search (sorted grid of triangles, pairs within gap + 8 mm) is redone only when some point has moved half the margin since the last one (Radioss's re-sort rule). That's 15–16 searches in a whole run; between them only the watched points are projected (none on a plain shape).
- Separate pieces are still kept apart by the same code at no extra cost.

**Inputs:** `runs/contact-test/u-self.json`, `--medium`, thickness 1. Self-penetration measured with a scratch script: points inside the piece's own closed surface (nudged 0.3 mm outward, generalised winding number) and the depth into the other arm.

| Case (Fast) | Rev B (`--rev 1`) | Rev C (`--rev 2`) |
|---|---|---|
| U, P 100 | 6 inside, 0.9 mm deep (arm tips' inner corners); 601 frames (never settles); 55.1 / 52.3 s (89.5 / 84.8 ms/frame) | **0 inside; arm tips held 0.96 mm apart**; **settles at 517**; 44.3 / 44.3 s (83.5 ms/frame): **−18 % whole run** |
| U, P 89 (arms don't meet, 7 mm apart) | 49.8 / 56.7 s (80.7 / 92.2 ms/frame) | bit-identical result; 54.3 / 58.5 s (88.4 / 95.1): +6 %, within the noise of this busy laptop (same run varied 81–92 ms/frame) |
| Square 300 (`--shape square`) | 6.8 / 7.1 s, 93 frames | bit-identical; 7.5 / 6.9 s (+4 %, noise) |
| U / O mouth (session 41) | — | 0 inside, 1.0 mm apart (still kept apart); 601 frames (session 41's Rev C settled at 405) |

- Tests: `cargo test -p blown-core` 47 pass, incl. the determinism test and a new one (Fast Rev C = Rev B on a plain square, and repeatable). `npm run wasm` done.
- Steel: the same `SelfContact` could be called after Steel's once-a-frame solve, but Steel's U clips 13 mm inside one solve; pushing points back after it would fight the Newton solve (like Rev A's plates, session 40). Steel would want the contact in its energy, as a penalty term like `plate_penalty`.
- **Risks:** a U with a mouth narrower than 30 mm (or arms that touch less than 30 mm apart on the drawing) is not checked; parts that should rest lightly against each other are held one thickness apart; the U / O case no longer settles before 600 frames.
- **Verdict: pending Guy's eye.** Runs: `u-self-fast-p100-rev1` / `u-self-fast-p100-rev2` (each with `~smooth`); timing copies `-ta` / `-tb`; `u-self-umouth-fast-rev2`.

## 2026-11-26 · Session 42 · Fast Rev C round 2: distance along the drawing, crease contact, cheap search

**Guy:** measure "far" along the flat sheet (round a U's bottom, round holes; the two sheets at a spot are the same place), add crease contact (touch but not cross), keep it cheap. Rev B and Steel untouched.
**Change:** `contact.rs` (`SelfContact` rewritten), `solver.rs` (Fast passes `prev`, `w`, `wz`), `config.rs` (`contact_far_mm` 30 now along the drawing; new `contact_crease_rings` **0 = off**, `contact_crease_gap` 0.1 × thickness; `contact_margin_mm` 8, `contact_soft` 0.5).
- Drawing graph: top/bottom copies of a spot merged, welds shared. Once a run: per place a sorted near list (Dijkstra, ≤ 12 mm, capped 400), and the drawing cut into patches (radius far/5) with, per patch, the patches wholly within 30 mm of all of it (exact, capped search).
- Search (redone when any point has moved half the margin, checked every substep): boxes per half patch (top and bottom sheets apart so boxes stay thin), swept along x; patch pairs surely near on the drawing are skipped whole; the rest are checked point by triangle (near-list lookup, straight-line bound, then a cached bounded A*).
- Classes: neighbours never; crease (same sheet, within `contact_crease_rings` mean edges, not weld points): gap 0.1 t, held on the side it started; far (> 30 mm along the drawing, or another piece): gap = thickness, always pushed back out (pseudo-normal of the triangles met).
- **Two fixes found on the 10 mm U** (it blew up to 4.5 m): weld points have their height fixed (`wz` 0), so the push now moves them only in-plane (round 1 could lift them); and a push adds no speed (prev moved with it) and the speed toward the other part is removed (Radioss's contact damping), otherwise pressed parts pumped energy.
- Search cost: first grid version ~50 ms/search (square); patches ~6 ms; ~18 searches a run.

**Results** (Fast, Medium, t 1, P 100; inside = points inside the piece's own surface, scratch `selfpen.mjs`; times = 2 runs each, side by side):

| Case | Rev B | Rev C | Time Rev C vs B |
|---|---|---|---|
| U mouth 10 | 1222 inside, 8.6 mm; 601 frames | **0** | 97 / 100 vs 99 / 102 ms/frame (−1 %) |
| U mouth 20 | 1010 inside, 16.2 mm; 601 frames | **3 inside, 0.16 mm** (arm tip corner) | 102 / 104 vs 100 / 99 (+4 %) |
| U mouth 90 | 6 inside, 0.9 mm; 601 frames | **0, settles at 512** | 103 / 112 vs 98 / 106 per frame; whole run −11 % |
| C (40 mm opening), S | 0 inside | byte-identical | +1 % (C), +6 % (S) per frame, noise |
| Square 300 (plain) | — | byte-identical | 87 / 83 / 80 vs 90 / 82 / 78 ms/frame (+1 %) |
| Square 300, t 0.5, P 100 (wrinkled) | folds > 20° 1.49 % | crease off and 3 / 6 / 12 rings: all byte-identical (Fast's folds there never cross) | 88 / 95 / 85 vs 91 / 82 / 88 (+3 %) |

- Laptop busy (same Rev B run 78–90 ms/frame); differences of a few % are noise.
- `cargo test -p blown-core`: 47 pass (determinism + Rev C = Rev B on a plain square). `npm run wasm` rebuilt.
- **Crease default: 0 (off).** On the wrinkled square Fast's folds never pass through each other, so crease contact changed nothing; leave it as a switch for pieces that do.
- **Risks:** pairs between the crease depth and 30 mm along the drawing aren't checked; parts held one thickness apart where they might rest lightly; on Xfine the per-run setup and capped lists cost more (not measured).
- **Verdict: pending Guy's eye.** Runs (each with `~smooth`): `u-self-m10-rev1` / `-rev2`, `u-self-m20-rev1` / `-rev2`, `u-self-m90-rev1` / `-rev2`, `u-self-c-rev1` / `-rev2`, `u-self-s-rev1` / `-rev2`. Inputs: `runs/contact-test/u-self-m10.json`, `-m20`, `-m90`, `c-self.json`, `s-self.json`.

## 2026-11-26 · Session 43 · Fast V3: the collision knot

Inputs: `docs/next-session/collision-knot-inputs.json` (300 x 200 with two 50 mm holes, Final, height 388, t 0.25, plates 70, limit 30). Checked with `blown-cli check` (triangle pairs crossing).

| run | crossing pairs (frame 100 / 150 / end) | notes |
|---|---|---|
| before (session 42 Rev C) | 217 / 4,794 / 83,082 at 267, growing | top sheet through bottom at the same spot first |
| + other sheet watched (nearest face only) | no better | through-faces hidden behind nearer faces beside them |
| + other sheet, thickness gap | 0 / 68 / runaway after 140 | changed plain shapes (failed the V3 = V2 test) |
| + path check, nearest point for every pair | 15 / 39 / 125 steady at 600 | 5x slower start (28 frames in the first minute vs 144) |
| other sheet off (`contact_other_rings=0`) | 217 / 5,475 / 3.6 M at 155 | the knot: the other-sheet check is needed |
| **kept:** plane sides first, Bridson point-face test, back along the normal | 24 / 582 / about 600 steady at 600 | 150 frames in the first minute; 600 frames in 283 s |

**Kept:** `contact_other_rings` 2 (new, 0 = off). Deepest-face-first was worse; a full-thickness gap to the other sheet changed plain pieces. **Next:** edge-edge crossings (Bridson), then the same collision method inside Balanced (Static analysis) as its V3.


## 2026-11-26 · Session 44 · Balanced V3: collisions in a static solver

Cases: `scripts/collision-cases/` (knot = session 43's collision knot: t 0.25, plates 70, 388 mm target, Collision limit 30; o-in-u = session 41's O in a U's mouth, Medium). Crossings: `blown-cli check` (triangle pairs through each other, last frame). "Force left": the Newton residual at the stop (V2 7e-5 on the knot): a high one means a stall, not a rest.

**What decides it.** Balanced moves the whole sheet a frame at a time, often several mm per Newton step; Fast moves in dozens of tiny substeps. So:
- A collision step after the solve (Fast's `SelfContact::project`, bolted on) finds points already far through: knot 3 557 crossings (V2 433), O in U 5.7 M (tangled, volume 0.28 L instead of 0.69). Dropped.
- Inside the solve, each Newton step must stop short of the first crossing on its way (CCD). How it stops matters:

| Way to stop a crossing | Result |
|---|---|
| Refuse the whole step | froze at 8 mm (two points by the left hole) |
| Stop each crossing point (and its face) on its own, the rest full step | Draft fine; Final tore the strip (40 % stretch in one frame) |
| The whole step just short of the first crossing (IPC) | kept |
| Only points within N rings of the crossing, blending back (`static_clip_rings`) | 0 crossings, no better than the softer push; default 0 |

**The push** (pairs closer than the gap, inside the energy so Newton sees them):
- Starting at the small crease gap (0.025 mm) left Newton aiming through the other sheet: stalls. At the sheet thickness: fine.
- Pushing the sheets while they first lift apart acted as extra pressure: a plain L shape came out 10 % fuller than V2. Only pairs once fully apart (2 × thickness), or met by an accepted step, get the push.
- Arming pairs met by a wild first try of a step (later cut down by the energy) tore a hole's weld on Final (38 pairs right by it, residual 2 400 next step): only the step taken counts, and the pairs it meets count in the energy it is judged by.
- Stiffness (× mean link), knot Draft:

| Variant | Frames | Height mm | Volume L | Crossings | Force left |
|---|---|---|---|---|---|
| V2 | 267 | 56.8 | 0.953 | 433 | 7e-5 |
| V3, k 100 | 160 | 51.7 | 0.893 | 6 | 1.14 (stalled) |
| V3, k 10 (default) | 320 | 55.6 | 0.941 | 0 | 8e-3 |
| V3, k 1000 | 275 | 55.7 | 0.912 | 0 | 3.5e-2 |
| V3, rings 4 | 319 | 57.3 | 0.914 | 0 | 1.5e-2 |
| V3, rings 4 + k 10 | 400 (cap) | 61.2 | 0.924 | 0 | 1.8e-2 |

**Matching V2 where nothing meets.** V3's steps are kept within half the pair search's margin (4 mm). Starting the line search at an in-between length let V3 accept early steps V2 rejects (another path from frame 3, 8 % seam stretch); on V2's ladder (1, ½, ¼ …) it tries exactly V2's lengths. Steps shortened for the margin don't use up the frame's 3 Newton steps (8 more allowed), so each frame still reaches V2's balance before plasticity sets it. L shape: 2.579 L both; square at rest within 0.6 mm.

**Speed.** Draft / Medium: about V2's total time (more per frame, settles in fewer frames). Final: about 5 to 6× V2 a frame, and the full knot run stops early (frame 117, 30.2 mm, force left 0.11; V2 rests at 213, 56.0 mm, 1 639 crossings against V3's 1). Tried without gain: CG correction of stale-factorisation steps, refactor rule judged against the capped length (Draft knot stalled at 125 frames), search margin 4 mm, other-sheet band 1 ring. V3 refactors 65 times in Final's first 30 frames against V2's 11: the next lever.

## 2026-11-27 · Session 45 · Balanced V3 on Final

The Final knot froze; it didn't run slowly. The crossing guard cuts the whole step to 80 % of the first crossing. A pair still closing is cut again each step and its gap shrinks toward 0, then "first crossing at 0.000" cuts every step to nothing (alpha 1e-16, motion 1e-20). The culprits are pairs of the two sheets never armed: along the seams, and in flat pressed spots. Fix: pairs crossing within the first 5 % of the step (`static_slide` 0.05) slide. Their approach along the face normal is taken out of the step (equal-mass share) and the rest moves on. The last of 4 rounds still cuts.

| Case | Version | Frames | Height mm | Vol L | Crossings | ms/frame |
|---|---|---|---|---|---|---|
| knot Draft | V2 | 267 | 56.8 | 0.953 | 433 | 70 |
| knot Draft | V3 (slide) | 362 | 59.8 | 0.922 | 0 | 77 |
| knot Final | V2 | 213 | 56.0 | 0.972 | 1 639 | 462 |
| knot Final | V3 s44 | 117 (froze) | 30.2 | 0.633 | 1 | 5 to 6x V2 |
| knot Final | V3 (slide) | 394 | 58.2 | 0.958 | 0 | 1 047 |
| O in U Medium | V2 | 400 (cap) | 36.2 | 0.689 | 514 | 103 |
| O in U Medium | V3 | 293 | 24.4 | 0.504 | 0 | 175 |

Why V3 refactors so often on Final (not fixed): the sheets start 0.517 mm apart, just over twice the gap, so all top / bottom pairs are armed at frame 0; the first full Newton step brings 5 600 pairs near the seams into the push band and the step is cut to 1/8, then stale directions ask 45 to 60 mm of a few points.

Dead ends (don't retry): arm only pairs 3 gaps apart (`static_arm_gap` 3, with slide: Final froze at frame 129, 46.4 mm; Draft 148 ms/frame, 400 frames); slide for every crossing pair (Final tore, 40 %); no guard on never-armed pairs of the two sheets (162 crossings Draft); push stiffness in the matrix just outside the band (stalled at 3 mm); IPC log barrier (seam pairs blow up at frame 0, or no gain); leaving out the other sheet's faces within 2 links (crossings, still froze); extra-step cap 16 (never reached); push stiffness 1.8, 3 and 5 (5: Final 308 frames, 55.8 mm, 1 432 ms/frame, 67 crossings; Draft 125 ms/frame, 2 crossings; 3 lower at frame 60). Keep 10.

Untried: a push that doesn't grow with mesh density (pairs per area grow 5.7x Draft to Final); the slow creep after 56 mm (frames 240 to 394).

## 2026-11-29 · Session 50 · Balanced V3: last crossings, Final speed

**Crossings.** The 2 (Draft) and 4 (Final 60) left on the knot were all top / bottom pairs one ring in from the outline weld, twins 0.06 to 0.4 mm apart: the weld wedge that session 48 stopped watching (`at_weld` skip, it froze a square). `static_wedge` 1 watches them again but they always slide (approach along the normal taken out), never cut the step: 0 crossings on every case; knot Draft 0.940 L (V2 0.953), L shape 2.579 L unchanged. Now the default.

**Final speed** (knot, 100 frames, profile): V3 refactors 198 times vs V2 51; 141 after stale short steps with no crossing ahead, 120 stale steps capped by the search margin (alpha0 < 1), many then accepted at 1/32 to 1/512. Fresh steps are never capped.

| Variant (Final, 100 frames) | ms/frame | Height mm | Crossings |
|---|---|---|---|
| wedge only | 2 655 | 44.7 | 0 |
| + `static_cap_refactor` (refactor before a capped stale step) | 1 911 | 44.5 | 0 |
| + margin 12 / 16 / 24 mm (60 frames, 4 at once) | 2 504 / 2 649 / 2 819 vs 2 960 | 29.3 / 27.7 / 23.3 vs 28.6 | 0 |
| refactor threshold `static_short` 0.1 / 0.05 / 0.02 (with cap) | 2 550 / 2 324 / 2 121 vs 2 532 | 41.6 / 40.2 / 48.8 vs 44.3 | 0 / 1 / 0 |

But with cap-refactor the Draft knot ran to the 400 cap at 65.5 mm (wedge only: 315 frames, 57.4 mm): not merged (branch `v3-speed`, worktree simflate-speed-wt). Next: why cap-refactor upsets Draft (try it on Final / fine meshes only, or only when the capped step's alpha0 is below 1/4).

**Full runs to rest (later in session 50; knot Final, steady 0.5 %, same build):**

| Variant | Frames | Height mm | Vol L | Crossings at rest | Wall s |
|---|---|---|---|---|---|
| wedge off (default) | 462 | 61.0 | 0.954 | 0 | (6 threads) |
| wedge on | 364 | 53.9 | 0.958 | 23 (from frame ~200, by the seam at y 105: 14 top-top within 10 mm on the drawing, 9 top-bottom) | 491 (4 threads, 2 runs at once) |
| wedge on + cap-refactor | 367 | 53.8 | 0.949 | 140 | 490 |

So: the 4 crossings at Final frame 60 are passing (gone by rest without the wedge rule); the wedge rule stops V3 short (53.9 mm vs 61.0) and leaves crossings; cap-refactor is no faster over a whole run. Draft knot: wedge on 0 crossings (315 frames), off 2. Decision: `static_wedge` stays off (0). Cap-refactor: dead end. Lesson: judge crossings and speed on full runs to rest, not the first 60 Final frames.

## 2026-12-08 · Session 61 (helper, branch solids-tune) · Solids: Fast and Static set against Reference

**Why:** on solids Fast was too shallow on inflate (box 11.9 v Reference 14.2, stretch readout 0.28 % v Reference's peak plastic 4 %) and too deep under vacuum (11.7 v 7.8); Static vacuumed the wrong way. Reference (OpenCourant, real 304: E 193 GPa, yield 215 MPa, Ludwik) is the ground truth (Guy).

**Fixed points** (Draft, one run at a time; scratch specs: boxes with Front = y min; Reference "+" = it overshot the slider, Fast / Static then run at the slider Reference reached):

| Point | Reference depth / volume | Fast V3 before | Fast V3 after | Static before | Static after |
|---|---|---|---|---|---|
| Box 300, top + front inflate, 0.8 mm, p70 (Ref 70.2, 2.82 bar) | 14.2 / 28.17 L | 11.9 / 27.89 | 14.8 / 28.27 | 9.4 / 27.72 | 15.0 / 28.30 |
| Same at 1.2 mm (Ref 70.9, 4.35 bar) | 14.3 / 28.17 | 11.4 / 27.79 | 14.3 / 28.21 | 8.8 / 27.66 | 14.7 / 28.24 |
| One square 300 panel held on all edges, 0.8 mm (Ref 70.9, 2.90 bar) | 10.6 / 27.44 | 10.4 / 27.39 | 10.6 / 27.44 | 7.4 / 27.28 | 10.9 / 27.45 |
| Pyramid 300, base rigid, 250 high, 0.8 mm (Ref 72.2, 4.39 bar) | 14.4 / 8.49 | 9.4 / 8.09 | 12.6 / 8.46 | 7.7 / 8.02 | 13.1 / 8.49 |
| Vacuum 400 x 400 x 30, top + bottom, 0.8 mm, 1 bar | 7.8 / 3.63 | 11.7 / 3.25 | 8.4 / 3.57 | 0.03 the wrong way / 5.78 | 8.5 / 3.55 |
| Same at 0.3 mm (panels meet) | 14.9 / 2.35 | 15.0 / 2.29 | 15.0 / 2.25 | (wrong way) | 14.7 / 2.26 |
| Vacuum 250 x 250 x 30, 0.8 mm, 1 bar | 3.9 / 1.65 | 5.3 / 1.62 | 4.0 / 1.66 | 0.03 the wrong way / 2.06 | 4.3 / 1.64 |

"Before" ran at p70 (Reference reached 70.2 to 72.2). Stretch readout after: box 2.5 % (Fast) / 2.2 % (Static), Reference peak plastic 4.0 %; pyramid 3.2 / 2.6 v 1.3; panel 2.7 / 1.6 v 0.8; vacuum 0.3 to 0.5 v 0.1. Crossings 0 on every last frame (V3, Static); held points 0. Fast V2 = V3 except vacuum 0.3 mm (no collisions: 18.4 mm, passes through). Plate / membrane check for vacuum 400 at 0.8 mm: 6 to 8 mm.

**Causes, measured:**
- The pressure mapping was not it: Fast, Static and Reference all read the slider the same way (2D curve on the biggest inflating panel, p R / (215 MPa t)), so the bar is the same.
- Fast's sheet is 3.6x softer than steel (`elastic_strain_at_yield` 0.004 v 215 / 193 000): too deep wherever the steel stays elastic (vacuum). Real stiffness alone made inflate shallower (single panel 8.2, box 9.9): then it never yields.
- A triangle lattice whose links yield at the strip force (area / length) pulled equally both ways yields only at 1.5x the yield tension (steel, von Mises: 1x). Links at 2/3 of it: single panel 8.5 -> 10.1, box 11.5 -> 14.7.
- The welded corner between two inflating panels: 4x stiffer along the weld and a hinge that yields at 4x the sheet's moment (2D values) hold the seam; Reference's seam is plain shell. Weld stiffness 1 and seam moment 0.5: pyramid 11.8 -> 13.1 (Static). Sweep of the seam moment (Static, pyramid / box / panel): 1: 12.5 / 14.6 / 10.7; 0.667: 12.9 / - / -; 0.5: 13.1 / 15.0 / 10.9; 0.4: 13.4 / 15.1 / 10.9; 0.25: 13.5 / 15.2 / 11.0.
- Fast's one pass per substep can't hold real steel's stiffness (XPBD, no warm start): vacuum 400 at 1 / 2 / 4 / 8 iterations 10.7 / 9.2 / 8.4 / 8.1 mm (1.0 / 1.4 / 2.4 / 4.4 s); stretch passes 4 / 8 / 16: 8.9 / 8.4 / 8.1 (1.1 / 1.5 / 2.0 s). Warm start: no gain (with tension: runs away to 40 %).
- Not it: settling (5x stricter: same), bending floor (`min_bending_mesh_factor` 12 -> 1: pyramid Fast 12.6 -> 13.0 but vacuum 8.4 -> 8.7; kept 12, it also sets the 2D look), compressive yield (pyramid 12.5 -> 12.4).

**Now (solids only, new `Tuning` constants, 2D untouched):** `solid_strain_at_yield` 215 / 193 000 (Fast and Static), `solid_yield_scale` 2/3, `solid_weld_stiffness` 1, `solid_seam_yield` 0.5, `solid_stretch_passes` 8 (Fast). Static: the pressure's sign in its energy, gradient and stiffness (vacuum now pulls in). Fast V3 Draft runs take 1.4 to 3.2 s (were 0.8 to 1.8: more frames to yield, more passes).

**Verdict:** Fast and Static within 10 % of Reference on depth and volume at every point except the pyramid on Fast (-12 %; Static -9 %): its face rises less steeply off the held base than Reference's. 2D runs byte-identical (square 300, Fast V2, V3, Static, 120 frames). Left: Medium / Final not checked (one pass per substep weakens as the mesh gets finer, so vacuum may run deeper there); the stretch readout is a peak and reads 1.5 to 3x Reference's peak plastic strain on the pyramid and panel.

## 2026-12-09 · Session 63 (helper, branch solids-quality) · Solids at Medium and Final

**Why:** session 61 set solids against Reference at Draft only; Fast's fixed link passes per substep may weaken as the mesh gets finer.

**Runs** (0.8 mm, one at a time, settled; `scripts/solid-quality.sh <specs>`; Fast V3 = `--rev 2`, Static = `--steel --rev 2`; box at slider 70.2, pyramid 72.2, vacuum 100 = 1 bar). Times noisy: another helper ran Fast jobs alongside. Depth mm / volume L / solve s. Crossings 0 on every last frame, held points moved 0 on every run.

| Case | Quality | Fast V3 | Static | Reference |
|---|---|---|---|---|
| Box 300 top + front | Draft | 14.8 / 28.27 / 2.6 | 15.0 / 28.30 / 3.6 | 14.2 / 28.17 (s61, slider 70.2) |
| | Medium | 15.1 / 28.28 / 6 | 15.5 / 28.31 / 26 | 15.8 / 28.32 / 71 (overshot to slider 72.5) |
| | Medium at 72.5 | 16.4 / 28.39 / 7 | 16.7 / 28.42 / 28 | 15.8 / 28.32 |
| | Final | 15.6 / 28.32 / 14 (16.8 at 72.5) | 15.7 / 28.33 / 116 | - |
| Vacuum 400 x 400 x 30 | Draft | 8.4 / 3.57 / 1.4 | 8.5 / 3.55 / 1.2 | 7.8 / 3.63 (s61) |
| | Medium | **9.6** / 3.38 / 3 | 8.5 / 3.52 / 4 | 7.77 / 3.62 / 338 |
| | Final | **11.6** / 3.05 / 9 | 8.5 / 3.52 / 11 | - |
| Pyramid 300 base rigid | Draft | 12.6 / 8.46 / 4 | 13.1 / 8.49 / 4 | 14.4 / 8.49 (s61) |
| | Medium | 12.7 / 8.47 / 9 | 13.9 / 8.55 / 29 | - |
| | Final | 13.3 / 8.50 / 14 | 14.0 / 8.55 / 263 | - |

- Reference itself barely changes with the mesh where steel stays elastic (vacuum 7.8 -> 7.77). The box's Medium Reference overshot the slider more (72.5 v 70.2; 2.79 bar asked, 3.09 reached), so its 15.8 compares with Fast / Static at 72.5: +3.5 % / +5.4 %. Inflate depth is steep in the slider near yield (70.2 -> 72.5: +1.2 mm).
- Static holds at every quality (vacuum 8.5 throughout, +9 %; box and pyramid within 6 % and 3 %). Final Static is slow on inflate (116 to 263 s).
- **Fast vacuum runs deeper as the mesh gets finer: +8 % / +24 % / +49 % of Reference** (Draft / Medium / Final). Cause, measured on vacuum Final: the link passes (`solid_stretch_passes` 8). Plain Gauss-Seidel / XPBD needs passes in proportion to points across a panel squared to reach the same stiffness, i.e. to the point count. Passes 8 / 16 / 32 / 45: 11.6 / 9.95 / 9.0 / 8.73 mm (8.5 / 11 / 16 / 24 s). Medium at 20 passes: 8.66. Bending floor not it (`min_bending_mesh_factor` 1 at Final: 11.58, same).
- Passes scaled with the point count also help inflate a little: Final box (72.5) 16.8 -> 16.3, Medium box 16.35 -> 16.24, Final pyramid 13.3 -> 13.6 (Reference Draft 14.4).
- Fast inflate drifts up a little with mesh (box 14.8 -> 15.6), as Static and Reference do; within 10 %.

**Self-contact under vacuum** (Guy: a solid's own panels; `scripts/solid-contact.sh`; crossings checked on every frame; Fast V2 = `--rev 1`):

| Case | Quality | Fast V3 | Static | Fast V2 | Reference |
|---|---|---|---|---|---|
| Vacuum 400 x 400 x 30 at 0.3 mm (top and bottom meet) | Draft | 15.0 / 2.25, 0 of 45 frames cross | 14.7 / 2.26, 0 of 58 | 18.4 / 1.97, 33 of 61 frames cross (passes through, as expected) | 14.9 / 2.35 (s61) |
| | Medium | 15.1 / 2.25, 0 of 45 | 14.7 / 2.29, 0 of 51 | - | - |
| Thin box 300 x 10 x 300, front + back vacuum, rest rigid, 0.5 mm (sides meet) | Draft | 4.87 / 0.410, 0 of 33 | 4.55 / 0.419, 0 of 34 | 6.96 / 0.316, 17 of 39 cross | 4.75 / 0.415, 0 of 55 (277 s) |
| | Medium | 4.84 / 0.376, 0 of 32 | 4.53 / 0.409, 0 of 38 | - | - |

All settled in 32 to 58 frames, no sticking, no explosions. Thin box Medium Fast volume 9 % under Reference's Draft.

**Proposed (not applied: Fast tuning is being changed on fast-accuracy):** scale Fast's solid link passes with the mesh, `passes = solid_stretch_passes x points / Draft points` (about 8 / 20 / 45), so Fast's steel stiffness is the same at every quality. Vacuum Final 11.6 -> 8.7 (Reference 7.8), Medium 9.6 -> 8.7. Cost: Final Fast runs about 2 to 3x longer (vacuum 9 -> 24 s, box 14 -> 36 s, noisy). A cheaper solver for the stiff links (Chebyshev / multigrid style acceleration) would be the bigger job if that is too slow.

**Note for ref-run:** pass `--oc` as an absolute path; a relative one breaks the engine's library PATH (it runs inside the job folder): "starter exit 0xc0000135".
## 2026-12-09 · Session 63 (helper, branch fast-accuracy) · Fast on solids: yield per triangle, steel's own bending, passes by case

**Why (Guy):** Fast on solids closer to Reference, the pyramid most (Fast V3 12.6 v Reference 14.4 mm, -12 %), and win back the s61 slowdown. 2D unchanged.

**Fixed points** (Draft, Fast V3, `--steady 0.5`, best of 3; another helper ran solver jobs at the same time, so times are noisy):

| Point | Reference | Fast V3 before (s61) | Fast V3 now | Time before / now |
|---|---|---|---|---|
| Box 300 top + front, 0.8 mm, p70.2 | 14.2 / 28.17 L | 14.8 / 28.27 | 14.3 / 28.22 | 2.7 / 2.2 s |
| Same, 1.2 mm, p70.9 | 14.3 / 28.17 | 14.3 / 28.21 | 13.7 / 28.15 | 2.4 / 2.0 s |
| Single panel 300, p70.9 | 10.6 / 27.44 | 10.6 / 27.44 | 10.6 / 27.44 | 1.7 / 1.2 s |
| Pyramid 300, p72.2 | 14.4 / 8.49 | 12.6 / 8.46 | 13.1 / 8.50 | 3.6 / 1.7 s |
| Vacuum 400, 0.8 mm | 7.8 / 3.63 | 8.4 / 3.57 | 7.9 / 3.61 | 1.6 / 2.1 s |
| Vacuum 400, 0.3 mm | 14.9 / 2.35 | 15.0 / 2.25 | 14.9 / 2.32 | 1.9 / 2.3 s |
| Vacuum 250, 0.8 mm | 3.9 / 1.65 | 4.0 / 1.66 | 4.0 / 1.65 | 1.7 / 2.3 s |

Stretch readout now v Reference's peak plastic strain: box 4.1 v 4.0 % (was 2.5), pyramid 1.6 v 1.3 (was 3.2), panel 0.9 v 0.8 (was 2.7). Fast V2 = V3 except vacuum 0.3 mm (no collisions: 17.8 mm). Medium / Final now: box 14.2 / 14.3 (before 15.1 / 15.6), pyramid 13.2 / 13.5 to 13.8, vacuum 400 7.9 / 7.9 (before 9.6 / 11.6, s63 quality helper).

**Causes, measured:**
- A link lattice yields at the right tension only when pulled equally both ways. Pulled one way it yields at 2/3 of steel's tension, held along an edge (plane strain) at 0.65 of it, with `solid_yield_scale` 2/3. Now **each triangle yields on von Mises** (`solid_tri_yield` 1): its stress is added up from its three links' forces (λ/h², each link shared by area with its other triangle), past yield it flows along the stress deviator, and the links' rest lengths take the area mean of their triangles' plastic strain. Along a held edge the link between two held points has no solved force: the triangle takes plane strain there (stress along = half the stress across). Seam links follow too (a solid's seam is plain sheet). Checked that equal pull both ways yields at exactly 1. First try ran away (pyramid 40 % strain) where a triangle's plastic strain could not reach a seam link or a held link; fixed as above.
- The bending floor (`min_bending_mesh_factor` 12, the 2D look) made a 0.8 mm solid 24x too stiff in bending. Fast on solids now uses steel's own bending (`solid_bending_mesh_factor` 0). Alone it made everything deeper (box +8 %, vacuum +12 %); with the triangle yield the panel lands on Reference.
- Vacuum is elastic: its dish is set by stiffness, which plain passes reach slowly (vacuum 400, 4 / 8 / 16 / 32 passes: 8.8 / 8.2 / 7.9 / 7.8). Inflated sheets yield and their shape is set by the yield force: 4 passes = 16 (pyramid 13.13 / 13.09; low pressure p35 within 3 %). So `solid_stretch_passes` 4 (inflate), `solid_vacuum_passes` 16. Finer meshes need more: passes x (points / Draft's)^growth, growth 0.5 inflate (Final pyramid 6 / 22 passes: 13.8 / 13.5), 1 vacuum (Final vacuum 39 / 90 passes: 8.4 / 7.9).

**Dead ends:** seam links yielding with the old link rule (12.6, no change); Reference's own hardening (Ludwik 215 + 1275 εp^0.75, `solid_hardening` 1, kept 0): every inflate point 8 to 13 % shallow (box 12.8, panel 9.7, pyramid 13.0) though the stretch readout then matches Reference best, so Fast is still missing some softness that perfect plasticity stands in for; seam moment (`solid_seam_yield` 0.25 / 0.5 / 1: pyramid 13.3 / 13.1 / 12.7, box 14.5 / 14.3 / 13.8, kept 0.5); weld stiffness 0.25 / 4 (no change); over-relaxing the passes (1.5 to 1.8: vacuum stiffer than converged, 7.4 to 7.6, not trusted); yield scale 0.6 (old rule).

**Pyramid, still -9 %:** its face now rises more steeply off the held base (first row 3.4 -> 3.9 mm) but stays a broad plateau where Reference reads deeper; seams draw in 5 mm. Its volume is on Reference (8.50 v 8.49), so the gap is shape, not fullness. No Reference frames were kept to compare profiles: next step is a Reference pyramid run kept for its frames.

**Run times to rest** (box 300 top + front, 0.8 mm, 2 threads, one run each, noisy): Fast V3 Draft / Medium / Final 2.7 / 5.8 / 13.5 s -> 2.0 / 5.0 / 12.4 s; Static unchanged (3.5 / 25.5 / 112 s). Vacuum 400 Final ~9 s -> 49 s (90 passes; growth 0.5 would be 17 s at 8.4 mm, +8 %). 2D: byte-identical frames (square 300, Fast V2, V3, Static); fast@C square Draft / Medium to rest 4.6 / 7.9 s before, 5.0 / 8.1 s after (same frames, noise).

**Solver table (RUN_TIMES, SolverPicker.tsx):** 2D rows stay valid (2D unchanged, re-timed within noise). Solids run on a different clock (box 300 top + front, 0.8 mm, 2 threads, to rest: Fast V3 0.032 / 0.082 / 0.20 s a frame, 2.0 / 5.0 / 12 s; Static 0.05 / 0.38 / 1.6 s a frame, 3.5 / 26 / 112 s; vacuum Final much slower on Fast, ~49 s). Proposal for Guy: a second set of times shown when the drawing is 3D, timed on that box. Table not changed. Ignored solid vacuum tests (`vacuum_box_top`, `vacuum_to_depth`, `vacuum_panels_touch`, `full_vacuum_by_thickness`) pass.

## 2026-12-12 · Session 67 · Fast on solids: 304 hardening + bending and stretching yield together

**Why (Guy):** a 600 mm football at slider 100 ballooned to 307 L on Fast (40 % stretch cap). Reference: it holds at most 13.1 bar (slider 95.6, 117.5 L, same on Medium), then one spot runs away (a split). Cause: Fast on solids was perfectly plastic (`solid_hardening` 0), so a closed round shape at yield flowed without limit. Hardening alone (s63 dead end) made boxes 10 % shallow: the missing softness is shells yielding on bending and stretching together (Reference's through-thickness integration). New `solid_bend_membrane` 1: a triangle's yield tension drops to sqrt(1 - m) where its edges' bends use a share m of their plastic moment (Ilyushin). Both on by default; Fast solids only (2D, Static, Reference untouched).

| Case (Draft, Fast V3 unless noted) | Reference | Before | After |
|---|---|---|---|
| Box 300 top + front, 0.8 mm, p70 | 14.2 mm | 14.1 | 14.05 |
| Single panel 300, 0.8 mm, p70 | 10.6 mm | 10.2 | 10.2 |
| Football 600, 1 mm, p90 | 112.4 L | 113.1 | 113.3 |
| Football: highest slider it holds | 95.6 | balloons above about 95 | between 93 and 95 |
| Geodesic 60: highest slider it holds | 89.4 (94.9 L) | balloons | between 88 and 91 (94.4 L at 88) |
| Tennis ball p100 | - | 275.6 L | 275.7 L |
| Vacuum 400 x 400 x 30 at 0.3 / 0.5 / 0.8 / 1.0 / 1.5 mm | 14.9 mm / - / 7.8 / - / - | 14.93 / 10.61 / 7.88 / 7.10 / 5.92 | 14.91 / 10.55 / 7.88 / 7.10 / 5.92 |
| Vacuum 250, pyramid, tall box 1.5 mm, cylinder 0.8 mm | - | 3.98 / 3.00 / 6.22 / 10.31 mm | same within 1 % |
| Vacuum tall box 300 x 300 x 150, 0.8 mm (collapses) | 4.39 L | 7.60 L | 6.70 L |
| Vacuum cylinder 300, 0.5 mm (collapses) | 1.97 L | 19.41 L | 19.37 L |

Same speed. **Open:** past a shape's limit Fast still runs to the 40 % cap (football / geodesic at p100): next, stop at the limit and report it. Fast doesn't let thin cylinders collapse under vacuum (19 L v Reference 2 L), before and after.

## 2026-12-14 · Session 70: stop at limit, vacuum collapse, Reference slider scale

Quick runs: blown-cli `--steady 0.5 --max-frames 250`, Draft, in parallel, no collisions until close.

- **Stop at limit, Fast** (solver.rs `watch_limit`): found at full pressure when the last 4 frames' growth is >= 0.8 of the 4 before (was 8 and 8 frames), then eases 3 % / 2 % a frame. Forms at their limit keep >= 0.9 of each window's growth; settling ones about 0.55. 600 mm balls, 0.36 mm, volume gain Fast / Reference: geodesic 12.1 -> 9.6 / 7.0 %, football 16 -> 11.6 / 10.0 %. Tray, box, drum: no trigger.
- **Stop at limit, Reference** (blown-ref `LimitWatch`): water pressure 3 % below its peak for 3 frames, volume past the peak's, plastic strain > 3 %.
- **2D and Static now watched too.** L-shape 300, p100, character 0.3: was the 40 % stretch cap, now held at 65. Static settles slowly (0.7 to 0.85 of each window's growth on a plain square), so the Fast rule flagged a square; Static needs >= 0.9 three windows running (a ball past its limit keeps 0.95 to 0.99). Static geodesic held at 93.5 L (Reference 92.4). Squares, tray, drum: no trigger.
- **Vacuum on Fast solids** needs a start flaw to buckle: `solid_vacuum_imperfection` 0.01 (was 0.002), `solid_vacuum_damping` 0.01 (was 0.025). Cylinder 300 x 300, 0.5 mm: 19.4 -> 2.3 L (3.0 with collisions, about 20 s), Reference 2.37 (collapses at 0.63 bar). Tall box 0.8 mm: 9.3 -> 6.3 L (Reference 4.39). Cylinder 0.8 mm: no collapse (right). Dead end: removing drift by shifting points fought the collisions and ran away (0.1 L, 9 min).
- **Reference slider scale on solids** used the biggest single face; Fast uses the biggest smooth group (joined sides count as one panel). Drum at slider 65: Reference was 1.31 bar, 11.6 mm, 115.0 L against Fast 6.3 mm, 112.7 L; now 0.45 bar, 7.5 mm, 113.7 L. Football unchanged (no smooth groups; Reference limit about slider 94, 124.4 L).

## 2026-12-22 · Session 78: Limit check B (Fast), side by side with A

Why (Guy): with Stop at limit on, flat pieces "passed the limit" and kept growing. They had no limit: with it off the 300 square settles by itself at p89. The s70 rule (Fast: last 4 frames' growth >= 0.8 of the 4 before) was set when settling forms kept ~0.55 a window; the s77 standards (0.5 mm, Character 100, p89) settle at ~0.85, which A takes for a runaway. B (`limit_rev` 1, Inflate "Limit check A / B", Fast only) uses Static's rule on Fast: >= 0.9 three windows running. The ramp rule is unchanged. Default A until Guy picks.

App, AI window on the WebAssembly solver, standard settings (Fast Rev B, Medium, 0.5 mm, Character 100):

| Case | A | B |
|---|---|---|
| Square 300, p89 | "limit" frame 68, eased to 87.8, 102.7 mm | no limit, settles at 89, 104.4 mm (same as Stop off) |
| Rectangle 532 x 411, p89 | "limit" frame 60, eased to 86.1, 169.9 mm | no limit, settles at 89, 176.3 mm, 147 frames |
| Football 600, p100 | caught frame 25, 94.1, 119.0 L (+11 %) | caught frame 37, 93.5, 123.2 L (+14.9 %) (Reference ~124 L) |
| Geodesic 600, p100 | caught frame 25, 89.8, 101.5 L (+17 %) | caught frame 33, 89.5, 105.3 L (+22 %) |
| L-shape 300, p100, Character 30 | caught frame 10 (ramp), eased to 64.2 | same |
| L-shape 300, p100, Character 100 | not caught: 40 % cap, red | same (gap in both) |
| Box 300 solid, p89 / p100 / 0.2 mm | no trigger | - |

Run times as A, a few frames longer where B lets a form finish settling. Verdict: B removes the false limits on flat pieces and still catches the balls, a few frames later and slightly fuller. Open: the L-shape at Character 100 runs to the cap on both (the growth slows only slightly, then the cap stops it); the easing still lets a caught form grow past the limit frame.

### Later in s78: B only, and B counts from the growth's peak

Guy chose B only: the A/B row is gone, the app always sends `limit_rev` 1, CLI default 1. Then (Guy): rectangle 611.5 x 381.6 at p67 said "at limit", eased to 55.5, 89.9 mm, and a higher pressure gave a higher "limit". Cause: full pressure is reached at frame 8, then a flat sheet keeps speeding up for ~10 frames before it slows; B's 16-frame window took that speed-up plus the first slow decay (0.915) for a runaway. Fix (Fast B only, Static untouched): count frames only once 4 frames' growth falls below the 4 before (`limit_peaked`). Stop off: shape unchanged (only the timeline's limit mark can move).

| Case (app, AI window, standard settings) | Before | After |
|---|---|---|
| Rectangle 611.5 x 381.6, p67 | "limit" from frame 16, eased to 55.5, 89.9 mm | no limit, 67, 120.8 mm, 123 frames |
| Same, p30 / p89 | - | no limit, 12.0 mm / 179.9 mm |
| Football 600, p100 | caught, 123.2 L | caught frame 40, 93.5, 124.7 L (Reference ~124 L) |
| Geodesic 600, p100 | caught, 105.3 L | caught frame 42, 89.2, 110.6 L (amber) |
| L-shape 300, p100, Character 30 | ramp catch, 64.2 | same |

Verdict: false limits on flat pieces gone; balls still caught, the geodesic ~5 L fuller.
