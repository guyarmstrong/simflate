// Inflation settings as shown in the UI, plus the presets from the spec.

export type InflateBy = 'pressure' | 'height';
/** 'xfine': every solver since session 48 (thin strokes, narrow channels); before, only Instant and Balanced (others ran it as 'final'). */
export type Quality = 'draft' | 'medium' | 'final' | 'xfine';
export type MaterialMode = 'metal' | 'soap';
export type RoundModeId = 'auto' | 'round' | 'corners';
export type SolverId ='fast' | 'steel' | 'reference' | 'symmetric' | 'geometric';

/** Solvers that run on OpenCourant (desktop app, minutes per run). */
export const usesReference = (id: SolverId) => id === 'reference' || id === 'symmetric';
/** Solvers that inflate between plates (the others hide the plates row, and
 *  the 3D view hides the plates, their eye and Contact). */
// Reference and Symmetric too since session 28 (OpenCourant rigid walls).
export const usesPlates = (id: SolverId) => id !== 'geometric';

/** The solvers to choose from. `ready: false` shows in the list but can't be
 *  picked yet. */
/** Names (session 43, Guy): tier · what it is, in the order of the list. */
export const SOLVERS: { id: SolverId; name: string; note: string; ready: boolean }[] = [
  { id: 'geometric', name: 'Instant · Procedural geometry', note: 'Not a simulation: builds the form you describe (dome, tucks, ridges). Same result every time.', ready: true },
  { id: 'fast', name: 'Fast · Game engine', note: 'Game-style cloth physics: quick and live on any shape; steel-like, not exact steel.', ready: true },
  { id: 'steel', name: 'Balanced · Static analysis', note: 'Experimental: works out the resting shape directly, with real steel stiffness against the pressure. Slower.', ready: true },
  { id: 'reference', name: 'Real world · Crash simulation', note: 'OpenCourant crash solver on KIT’s hydroforming method: real steel, real folds. Desktop app, 10 min+.', ready: true },
  { id: 'symmetric', name: 'Real world · Symmetric geometry', note: 'The crash simulation on one mirror slice: identical corners, several times faster. Mirror shapes only.', ready: true },
];

export interface InflateSettings {
  /** Draw-in correction mode (session 55): runs end in the correction loop. */
  inflateBy: InflateBy;
  pressure: number; // 0–100
  heightMm: number;
  /** Sheet thickness (mm), both sheets. */
  thicknessMm: number;
  /** Show the thickness on the smooth mesh: the sheets' cut edge at the seam
   *  (tips, corners). Off: thin sheets meeting at a knife edge. Look only. */
  showThickness: boolean;
  character: number; // 0 Balloon … 1 Geometric (works as temper)
  platesOn: boolean;
  plateThicknessMm: number;
  plateOffsetMm: number;
  /** Edge radius of each plate when clamp areas shape it (mm). */
  clampTopRadiusMm: number;
  clampBottomRadiusMm: number;
  quality: Quality;
  material: MaterialMode;
  weldFilletMm: number;
  /** The weld fillet was typed in (s77, Guy): it no longer follows the thickness. */
  weldFilletSet?: boolean;
  /** Outline corners on the smooth mesh, mm radius in plan (session 32); 0 = sharp as drawn. */
  cornerRadiusMm: number;
  seed: number;
  creaseRandomness: number;
  plateFriction: number;
  bottomStiffness: number;
  fixOutline: boolean;
  /** Hold the sheet flat against folding while it inflates; the folds may set
   *  only once it is full (a static stand-in for the workshop's temporary clamp). */
  clampWhileInflating: boolean;
  /** 0–1: pleats where the metal is squeezed along welds (render mesh only). */
  edgeRipples: number;
  /** 0–1: crisp ridges on the smooth mesh — the soft valleys the solve finds
   *  are gathered onto sharp lines with flat facets either side. */
  ridgeSharpness: number;
  /** Which solver inflates the piece (see SOLVERS). */
  solver: SolverId;
  /** Solver revision (session 28): 'A' as before, 'B' a change being tried beside it (see SolverPicker CURRENT / EARLIER);
   *  'C' (session 41) = B with pieces kept from passing through each other. */
  solverRev: 'A' | 'B' | 'C';
  /** Older files: the Steel solver switch, before the solver list. */
  steelSolver?: boolean;
  /** Experimental: how strongly the seam resists opening like a book (0 = free). */
  seamStiffness: number;
  /** Symmetric solver: small regular waves seeded along each edge before
   *  pumping, crests per edge between corners (0 = none). */
  wavesPerEdge: number;
  /** Specified geometric: how deep the tucks go, 0–1. */
  waveDepth: number;
  /** Specified geometric: tuck width as a share of their spacing (1 = they run on into one another). */
  tuckWidth: number;
  /** Specified geometric: how far a tuck runs in from the weld, × its width. */
  tuckLength: number;
  /** Specified geometric: 0 all tucks equal … 1 shallow near corners, deep mid-side. */
  cornerFade: number;
  /** Specified geometric: how the count follows side length, −1…1 (count is for a 300 mm side). */
  tuckScaling: number;
  /** Specified geometric: how far the sides bow in (1 = as built). */
  edgePull: number;
  /** Specified geometric: the weld rising between tucks, 0–1. */
  edgeLift: number;
  /** Specified geometric: tuck shape, 0 Balloon (rounded) … 1 Geometric (flat floor, straight walls). */
  tuckShape: number;
  /** Specified geometric: 0 tucks pull the edge in (wavy) … 1 smooth arc. */
  edgeSmooth: number;
  /** Specified geometric: 0 pillow … 1 pill (sheets leave the weld straight up, round onto a crowned top). */
  sideWall: number;
  /** Specified geometric (session 17): tuck width, mm. Missing in older
   *  forms (they use `tuckWidth`) until the panel converts them. */
  tuckWidthMm?: number;
  /** Specified geometric: how far a tuck runs in from the weld, mm. */
  tuckLengthMm?: number;
  /** Specified geometric: valley depth at a tuck's centre, mm. */
  valleyDepthMm?: number;
  /** Specified geometric: 0 regular tucks … 1 spacing, width, length and depth varied (from `seed`). */
  tuckRandomness: number;
  /** Specified geometric: 0 tucks full width all the way in … 1 they narrow to a point. */
  tuckTaper: number;
  /** Specified geometric (session 19): round mode — evenly spread S-folds
   *  round each closed outline. Auto: on for outlines with no corners. */
  roundMode: RoundModeId;
  /** Round mode: how far each fold swings into an S, × its width (0 straight). */
  foldOver: number;
  /** Round mode: tightest bend a fold may make, mm (0 = no limit). */
  minBendMm: number;
  /** Fast Collision Detection (session 42): parts further apart than this along
   *  the drawing (mm) collide; nearer ones may pass through each other (bigger =
   *  larger wrinkles free to form). */
  collisionLimitMm: number;
  /** Solids on Fast (s67): past the limit (where real steel would split),
   *  ease the pressure down until the form holds. Off: run on. */
  stopAtLimit: boolean;
  /** Show the Stop at limit switch in Inflate (Settings). */
  showStopAtLimit: boolean;
  /** Panel only: Tuck width, length and valley depth scale together. */
  tuckLock?: boolean;
  /** Which pressure scale `pressure` is on: 3 = the curved slider (session 4).
   *  Missing in older projects, whose pressures were on a straight scale. */
  pressureCurve?: number;
}

/** Settings from a file, autosave or snapshot, brought up to date: defaults
 *  filled in, and an old straight-scale pressure moved onto the curved slider
 *  so the piece inflates exactly as it did. */
/** The weld fillet that goes with a sheet thickness (s77, Guy): 1.5 × the thickness, so
 *  1 mm sheets keep the 1.5 mm it always was. */
export function autoFillet(thicknessMm: number): number {
  return Math.round(1.5 * thicknessMm * 100) / 100;
}

export function upgradeSettings(raw: Partial<InflateSettings> | null | undefined): InflateSettings {
  const s = { ...DEFAULT_SETTINGS, ...(raw ?? {}) };
  // Saved before s77's standard changed: the 1 mm, Character 30 and 1.5 mm fillet they had.
  if (raw && raw.thicknessMm === undefined) s.thicknessMm = 1;
  if (raw && raw.character === undefined) s.character = 0.3;
  if (raw && raw.weldFilletMm === undefined) s.weldFilletMm = 1.5;
  // Saved before the fillet followed the thickness: a fillet that isn't the one that goes
  // with its thickness counts as typed in, so nothing saved changes its look.
  if (raw && raw.weldFilletSet === undefined) s.weldFilletSet = Math.abs(s.weldFilletMm - autoFillet(s.thicknessMm)) > 0.005;
  if (raw && raw.pressureCurve !== 3 && typeof raw.pressure === 'number') {
    s.pressure = Math.round(100 * Math.pow(Math.max(raw.pressure, 0) / 100, 1 / 3));
  }
  s.pressureCurve = 3;
  if (!raw?.solver) s.solver = raw?.steelSolver ? 'steel' : 'fast';
  if (!SOLVERS.some((o) => o.id === s.solver && o.ready)) s.solver = 'fast';
  delete s.steelSolver;
  // Older forms: no bend limit, so their tucks build as before.
  if (raw && raw.minBendMm === undefined) s.minBendMm = 0;
  // Older forms: free seam hinge and ripples at 50 (the defaults before session 23).
  if (raw && raw.seamStiffness === undefined) s.seamStiffness = 0;
  // Older files: no revision saved meant Rev A (the default then).
  if (raw && raw.solverRev === undefined) s.solverRev = 'A';
  // Fast Rev A is gone from the list (session 43, Guy): it opens as Rev B,
  // which differs only by keeping a free seam from tipping the whole piece.
  // Balanced (Steel) Rev A likewise (session 43, Guy): it differed from B only
  // with plain plates, where B is nearer Real world (TUNING_LOG session 28).
  if ((s.solver === 'fast' || s.solver === 'steel') && s.solverRev === 'A') s.solverRev = 'B';
  // The old Balanced (Steel) Rev C only kept separate pieces apart (session 41);
  // it opens as Rev B. Rev C is now Balanced V3 with collisions (session 44),
  // saved with its Collision limit, which the old one never had.
  if (raw && s.solver === 'steel' && s.solverRev === 'C' && raw.collisionLimitMm === undefined) s.solverRev = 'B';
  // Older Fast Collision Detection runs: the 30 mm they were made with.
  if (raw && raw.collisionLimitMm === undefined && raw.solver === 'fast' && raw.solverRev === 'C') s.collisionLimitMm = 30;
  delete (s as { creaseContactMm?: number }).creaseContactMm;
  if (raw && raw.edgeRipples === undefined) s.edgeRipples = 0.5;
  // Older forms: tucks as shares, converted to mm by the panel (it knows the outline).
  if (raw && raw.tuckWidthMm === undefined) {
    delete s.tuckWidthMm;
    delete s.tuckLengthMm;
    delete s.valleyDepthMm;
  }
  return s;
}

/** Fast Collision Detection's limit, mm along the drawing. */
export const COLLISION_MIN_MM = 15;
export const COLLISION_MAX_MM = 60;
export const COLLISION_DEFAULT_MM = 30;

export const DEFAULT_SETTINGS: InflateSettings = {
  inflateBy: 'pressure',
  pressure: 89,
  pressureCurve: 3,
  heightMm: 60,
  // s77 (Guy): thin stainless at full temper is the everyday piece; pressure stays 89
  // (at 100, tight shapes such as a U start to clip into themselves).
  thicknessMm: 0.5,
  character: 1,
  platesOn: false,
  plateThicknessMm: 40,
  plateOffsetMm: 0,
  clampTopRadiusMm: 10,
  clampBottomRadiusMm: 10,
  quality: 'medium',
  material: 'metal',
  weldFilletMm: autoFillet(0.5),
  weldFilletSet: false,
  cornerRadiusMm: 3,
  showThickness: true,
  seed: 1,
  creaseRandomness: 0.5,
  plateFriction: 0.05,
  bottomStiffness: 1,
  fixOutline: false,
  clampWhileInflating: false,
  // Off: ripples are a finishing effect, not physics; the solver's own
  // draw-in already gives the edge its real waviness (Guy, session 23).
  edgeRipples: 0,
  ridgeSharpness: 0,
  solver: 'fast',
  // s77 (Guy): Game engine V2 without collisions is the standard; collisions (C) when wanted.
  solverRev: 'B',
  // 1 = the seam bends like the sheet (slider 50): a TIG seam is fused, not a free hinge.
  seamStiffness: 1,
  wavesPerEdge: 0,
  waveDepth: 0.5,
  tuckWidth: 0.9,
  tuckLength: 1.2,
  cornerFade: 0.5,
  tuckScaling: 0,
  edgePull: 1,
  edgeLift: 0,
  tuckShape: 0,
  edgeSmooth: 0,
  sideWall: 0,
  tuckWidthMm: 40,
  tuckLengthMm: 50,
  valleyDepthMm: 8,
  tuckRandomness: 0,
  tuckTaper: 0,
  roundMode: 'auto',
  foldOver: 0,
  minBendMm: 4,
  collisionLimitMm: COLLISION_DEFAULT_MM,
  stopAtLimit: true,
  showStopAtLimit: true,
};

export interface Preset {
  id: string;
  name: string;
  look: string;
  apply: (s: InflateSettings) => InflateSettings;
}

/** The settings a preset sets. Changing any of these by hand turns the preset
 *  into Custom; everything else (plates, mesh, ripples, outline…) is
 *  independent of the preset. */
export const PRESET_KEYS: (keyof InflateSettings)[] = ['inflateBy', 'pressure', 'character', 'material', 'bottomStiffness'];

const metal = (s: InflateSettings, pressure: number, character: number): InflateSettings => ({
  ...s,
  inflateBy: 'pressure',
  pressure,
  character,
  material: 'metal',
  bottomStiffness: 1,
});

export const PRESETS: Preset[] = [
  { id: 'balloon', name: 'Balloon', look: 'Full, round, few creases', apply: (s) => metal(s, 98, 0) },
  { id: 'pillow', name: 'Pillow', look: 'Soft cushion, gentle edge ripples', apply: (s) => metal(s, 77, 0.5) },
  { id: 'geometric', name: 'Geometric', look: 'Faceted, crumpled, metal clearly resisting', apply: (s) => metal(s, 74, 1) },
  {
    id: 'soap',
    name: 'Soap film',
    look: 'Smooth minimal surface, for comparison',
    apply: (s) => ({ ...s, inflateBy: 'pressure', pressure: 79, material: 'soap', bottomStiffness: 1 }),
  },
];

/** Plate gap that suits a shape when plates are first switched on: 20 % of
 *  its narrowest width (what the old Pill preset used). */
export const autoPlateThicknessMm = (narrowestMm: number) => Math.max(2, Math.round(narrowestMm * 0.2));

/** Settings in the shape the Rust solver expects (SimSettings, camelCase). */
export function toSolverSettings(s: InflateSettings) {
  return {
    pressure: s.pressure,
    targetHeightMm: s.inflateBy === 'height' ? s.heightMm : null,
    thicknessMm: s.thicknessMm,
    character: s.character,
    plates: s.platesOn ? { thicknessMm: s.plateThicknessMm, offsetMm: s.plateOffsetMm, topRadiusMm: s.clampTopRadiusMm, bottomRadiusMm: s.clampBottomRadiusMm } : null,
    quality: s.quality,
    material: s.material,
    seed: Math.max(0, Math.round(s.seed)),
    creaseRandomness: s.creaseRandomness,
    plateFriction: s.plateFriction,
    bottomStiffness: s.bottomStiffness,
    fixOutline: s.fixOutline,
    // Any hold above the final pressure means: release once settled.
    creaseHold: s.clampWhileInflating && s.material !== 'soap' ? 1000 : 0,
    edgeRipples: s.edgeRipples,
    weldFilletMm: s.weldFilletMm,
    steelSolver: s.solver === 'steel' && s.material !== 'soap',
    seamStiffness: s.material === 'soap' ? 0 : s.seamStiffness,
    symmetric: s.solver === 'symmetric',
    rev: s.solver === 'fast' || s.solver === 'steel' ? ({ A: 0, B: 1, C: 2 } as const)[s.solverRev] ?? 0 : 0,
    wavesPerEdge: s.solver === 'symmetric' || s.solver === 'geometric' ? Math.max(0, Math.round(s.wavesPerEdge)) : 0,
    geometric: s.solver === 'geometric',
    waveDepth: s.waveDepth,
    tuckWidth: s.tuckWidth,
    tuckLength: s.tuckLength,
    cornerFade: s.cornerFade,
    tuckScaling: s.tuckScaling,
    edgePull: s.edgePull,
    edgeLift: s.edgeLift,
    tuckShape: s.tuckShape ?? 0,
    edgeSmooth: s.edgeSmooth ?? 0,
    sideWall: s.sideWall ?? 0,
    tuckWidthMm: s.tuckWidthMm ?? null,
    tuckLengthMm: s.tuckLengthMm ?? null,
    valleyDepthMm: s.valleyDepthMm ?? null,
    tuckRandomness: s.tuckRandomness ?? 0,
    tuckTaper: s.tuckTaper ?? 0,
    roundMode: s.roundMode ?? 'auto',
    foldOver: s.foldOver ?? 0,
    minBendMm: s.minBendMm ?? 0,
    collisionLimitMm: Math.min(COLLISION_MAX_MM, Math.max(COLLISION_MIN_MM, s.collisionLimitMm ?? COLLISION_DEFAULT_MM)),
    stopAtLimit: s.stopAtLimit !== false,
    // Limit check B only (s78, Guy): slow settling is not a runaway.
    limitRev: 1,
  };
}
