// Top of the Inflate panel: the solver list (it decides the whole panel) and
// an info bubble saying what each solver is and who made it.

import { Fragment, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ExternalLink, Info, RotateCcw, X } from 'lucide-react';
import { SOLVERS, usesReference, type SolverId } from '../model/presets';
import { isDesktop } from '../io/files';

/** Reference and Symmetric run OpenCourant: in every Windows installer; on a
 *  Mac only with our Mac build packed in and on its chip, so the app is asked. */
const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.userAgent);
let macCheck: Promise<boolean> | undefined;
function referenceOnMac(): Promise<boolean> {
  macCheck ??= import('@tauri-apps/api/core')
    .then(({ invoke }) => invoke('reference_check'))
    .then(() => true, () => false);
  return macCheck;
}

/** Can Reference run here? null while a Mac is still being asked. */
function useReferenceHere(): boolean | null {
  const [here, setHere] = useState<boolean | null>(isDesktop && isMac ? null : isDesktop);
  useEffect(() => {
    if (isDesktop && isMac) void referenceOnMac().then(setHere);
  }, []);
  return here;
}

interface About {
  title: string;
  lines: string[];
  links: { label: string; url: string }[];
}

const ABOUT: Record<SolverId, About> = {
  fast: {
    title: 'Fast · Game engine: Simflate’s own live solver',
    lines: [
      'Built for this app. Position-based dynamics (XPBD), the method used for cloth in games and film: quick and steady on any shape, so you can watch it inflate and change settings live.',
      'The sheet is steel-like rather than real steel, so folds are approximate.',
    ],
    links: [],
  },
  steel: {
    title: 'Balanced · Static analysis: Simflate’s experimental solver',
    lines: [
      'Built for this app. Solves for the resting shape with real steel stiffness (Newton’s method), so the sheet can’t squash.',
      'Experimental: slower, and it finds smooth pillows more readily than folds.',
    ],
    links: [],
  },
  reference: {
    title: 'Real world · Crash simulation: OpenCourant, on KIT’s method',
    lines: [
      'OpenCourant is an open-source engineering solver: the community continuation of OpenRadioss (originally Altair Radioss, later Siemens), licensed under the GNU AGPL. It is used for crash and metal-forming simulation.',
      'It steps through time with the real stiffness of the steel, so buckles, tucks and folds come out by themselves.',
      'The model follows the Karlsruhe Institute of Technology (KIT) “Die-Less Hydroforming” research by Metzger and Ummenhofer, the published simulation of this exact process, checked against real welded samples: two 304 stainless sheets joined at the weld, real thickness, measured hardening, self-contact, water pumped in.',
      'Runs on this computer (installed with Simflate, Windows); 10 min or more per piece.',
    ],
    links: [
      { label: 'OpenCourant on GitHub', url: 'https://github.com/OpenCourant/OpenCourant' },
      { label: 'KIT research (Metzger, 2026)', url: 'https://doi.org/10.5445/IR/1000189900' },
    ],
  },
  symmetric: {
    title: 'Real world · Symmetric geometry: the crash simulation on one slice',
    lines: [
      'For shapes that are the same on both sides of a mirror line: triangles, squares, stars, leaves, hearts. Simflate finds the mirror lines, meshes one slice (a sixth of a triangle, an eighth of a square, half a heart) and copies it round, so the mesh itself is symmetric.',
      'OpenCourant then solves that slice alone, with the cut edges held as mirrors, and the slice is copied back into the whole piece. Every corner and every edge comes out the same, and it runs several times faster than Reference.',
      'Same engine and method as Reference (KIT’s die-less hydroforming). Needs one outline without cut-outs or weld lines, symmetric to within 0.5 % of its size.',
    ],
    links: [{ label: 'OpenCourant on GitHub', url: 'https://github.com/OpenCourant/OpenCourant' }],
  },
  geometric: {
    title: 'Instant · Procedural geometry: built, not simulated',
    lines: [
      'Built for this app. Instead of working out what the steel does, Simflate builds the form you describe: a dome rising from the welds, edges drawn in between the corners to feed it, and evenly spaced tucks along every edge.',
      'Balloon ↔ Geometric runs from a smooth pillow to sharp ridges running in from the corners. Tucks per side, Tuck width, Tuck length and Valley depth set the folds. Same settings, same piece, every time, and it appears at once.',
      'Use it to design a look quickly; use Real world to check what the metal will really do.',
    ],
    links: [],
  },
};

async function openLink(url: string) {
  if (isDesktop) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('open_url', { url });
  } else {
    window.open(url, '_blank', 'noopener');
  }
}

/** The list (session 43, Guy): one list in order, columns Tier | Method |
 *  Version. Fast V1 and Balanced V1 / V3 are gone (open as V2). */
type Rev = 'A' | 'B' | 'C';
interface Row { id: SolverId; rev: Rev; v?: string; note?: string; /** The method column when the version adds to it. */ method?: string; /** Session 48 (Guy): the same version with collisions added, shown "V2 + collisions" (was V3; Rev C inside files). */ plus?: boolean }
const ROWS: Row[] = [
  { id: 'geometric', rev: 'A' },
  { id: 'fast', rev: 'B', v: 'V2', note: 'Game-style cloth physics, quick and live on any shape; parts can pass through each other.' },
  { id: 'fast', rev: 'C', v: 'V2', plus: true, note: 'Fast V2 with collisions added: parts can’t pass through each other (Collision limit).' },
  { id: 'steel', rev: 'B', v: 'V2', note: 'Works out the resting shape directly, with real steel stiffness against the pressure and plates. Experimental.' },
  { id: 'steel', rev: 'C', v: 'V2', plus: true, note: 'Balanced V2 with collisions added: parts can’t pass through each other (Collision limit). Experimental, and slower where parts touch.' },
  { id: 'reference', rev: 'A' },
  { id: 'symmetric', rev: 'A' },
];
const VERSIONED: SolverId[] = ['fast', 'steel'];
const vText = (r: Row) => (r.v ? `${r.v}${r.plus ? ' + collisions' : ''}` : '');

/** Seconds per frame and seconds to rest, per mesh (Draft, Medium, Final,
 *  X fine); null = not timed yet. Session 48: every solver timed on a 300 mm
 *  square, 1 mm, pressure 89, no plates (blown-cli, 2 threads, stop when
 *  steady; Balanced V3 Medium after the weld-wedge fix). Every drawing gets
 *  the same triangles per mesh, so the time per frame holds for any drawing;
 *  frames to rest change with the shape. */
type Four = [number | null, number | null, number | null, number | null];
const RUN_TIMES: Record<string, { frame: Four; rest: Four }> = {
  'geometric@A': { frame: [0.001, 0.001, 0.001, 0.002], rest: [0.1, 0.1, 0.2, 27] },
  'fast@B': { frame: [0.04, 0.1, 0.28, 1.18], rest: [5.2, 11, 34, 155] },
  'fast@C': { frame: [0.04, 0.12, 0.34, 1.37], rest: [6, 14, 64, 210] },
  'steel@B': { frame: [0.04, 0.16, 0.57, 4.73], rest: [5, 16, 57, 501] },
  'steel@C': { frame: [0.05, 0.27, 1.0, 7.4], rest: [6, 45, 112, 888] },
  'reference@A': { frame: [5.7, 10.6, 17.3, 28.1], rest: [229, 423, 692, 1122] },
  'symmetric@A': { frame: [3.0, 5.2, 6.5, 8.4], rest: [120, 208, 260, 337] },
};
/** ×1: Fast V2 on Draft. */
const BASE_S = 5.2;
const MESHES: [string, string][] = [
  ['Draft', '6,300 tri'],
  ['Medium', '15,900'],
  ['Final', '35,800'],
  ['X fine', '143,000'],
];
const restText = (v: number | null) => {
  if (v == null) return '–';
  if (v < 1) return `${v.toFixed(1)} s`;
  if (v < 60) return `${Math.round(v)} s`;
  const m = Math.floor(v / 60);
  return `${m}:${String(Math.round(v - m * 60)).padStart(2, '0')} min`;
};
const frameText = (v: number | null) => (v == null ? '–' : `${v < 0.01 ? v.toFixed(3) : v.toFixed(2)} s`);
const times = (v: number | null) => {
  if (v == null) return { x: '', band: '' };
  const x = v / BASE_S;
  const text = x < 0.1 ? x.toFixed(2) : x < 10 ? String(Math.round(x * 10) / 10) : String(Math.round(x));
  return { x: `×${text}`, band: x < 10 ? 'low' : x <= 50 ? 'mid' : 'high' };
};
const rowOf = (id: SolverId, rev: Rev) => ROWS.find((r) => r.id === id && (!VERSIONED.includes(id) || r.rev === rev)) ?? ROWS.find((r) => r.id === id)!;
const parts = (id: SolverId) => {
  const name = SOLVERS.find((o) => o.id === id)?.name ?? id;
  const [tier, method] = name.split(' · ');
  return { tier, method: method ?? '' };
};

/** The solver's name as shown (file overview, AI answers). */
export function solverLabel(id: SolverId, rev: Rev = 'A'): string {
  const r = rowOf(id, rev);
  const { tier, method } = parts(id);
  return `${tier} · ${r.method ?? method}${r.v ? ` ${vText(r)}` : ''}`;
}

/** Solvers that keep areas flat and take shaped clamps (Fast and Steel, session 29). */
export const KNOWS_AREAS: SolverId[] = ['fast', 'steel'];

export function SolverPicker({
  value,
  rev = 'A',
  onChange,
  onReset,
  areas,
}: {
  value: SolverId;
  rev?: Rev;
  onChange: (v: SolverId, rev: Rev) => void;
  onReset?: () => void;
  /** The piece has flat areas or clamps: only Fast and Steel can solve it yet. */
  areas?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const about = ABOUT[value];
  const referenceHere = useReferenceHere();
  const macWithout = isMac && referenceHere === false;
  const current = rowOf(value, rev);
  const [listOpen, setListOpen] = useState(false);
  const [hover, setHover] = useState(-1);
  const listBox = useRef<HTMLDivElement>(null);
  /** Why a solver can't be picked here, or ''. */
  const blocked = (id: SolverId) =>
    !SOLVERS.find((o) => o.id === id)?.ready
      ? 'Not ready yet'
      : usesReference(id) && macWithout
        ? 'Not on this Mac yet'
        : usesReference(id) && !referenceHere
          ? 'Desktop app only'
          : areas && !KNOWS_AREAS.includes(id)
            ? 'Not with flat or clamp areas yet'
            : '';
  const pick = (r: Row) => {
    if (blocked(r.id)) return;
    onChange(r.id, r.rev);
    setListOpen(false);
  };
  // The list: closes on a click elsewhere; arrows move, Enter picks, Escape closes.
  useEffect(() => {
    if (!listOpen) return;
    setHover(ROWS.indexOf(current));
    const down = (e: PointerEvent) => {
      if (listBox.current && !listBox.current.contains(e.target as Node)) setListOpen(false);
    };
    window.addEventListener('pointerdown', down);
    return () => window.removeEventListener('pointerdown', down);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listOpen]);
  const onListKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') setListOpen(false);
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!listOpen) return setListOpen(true);
      const d = e.key === 'ArrowDown' ? 1 : -1;
      setHover((h) => (h + d + ROWS.length) % ROWS.length);
    } else if (e.key === 'Enter' && listOpen && hover >= 0) {
      e.preventDefault();
      pick(ROWS[hover]);
    }
  };

  // A form or project saved on Windows may bring Reference to a Mac without it: fall back to Fast.
  useEffect(() => {
    if (macWithout && usesReference(value)) onChange('fast', 'C');
  }, [macWithout, value, onChange]);

  // Flat areas or clamps on a solver that can't do them: fall back to Fast (the drawing says what it needs).
  useEffect(() => {
    if (areas && !KNOWS_AREAS.includes(value)) onChange('fast', 'C');
  }, [areas, value, onChange]);

  // Close on a click elsewhere or Escape.

  useEffect(() => {
    if (!open) return;
    // The panel is on top of everything (portal): its shade closes it on a click outside.
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [open]);

  return (
    <div className="solver-picker" ref={box}>
      <header className="panel-head">
        <h2>Solver</h2>
        <span className="solver-head-btns">
          {onReset && (
            <button className="reset-btn" onClick={onReset} title="Put every setting back to its starting value (keeps the solver and mesh). Undo in the message." data-testid="reset-settings">
              <RotateCcw size={12} />
              Reset
            </button>
          )}
          <button className={`info-btn${open ? ' on' : ''}`} onClick={() => setOpen(!open)} title={`${SOLVERS.find((o) => o.id === value)?.note ?? ''} (click for more)`} aria-expanded={open} data-testid="solver-info">
            <Info size={14} />
          </button>
        </span>
      </header>
      <div className="solver-list-wrap" ref={listBox}>
        <button className="solver-select" onClick={() => setListOpen(!listOpen)} onKeyDown={onListKey} aria-haspopup="listbox" aria-expanded={listOpen} data-testid="solver">
          <SolverCols row={current} />
          <ChevronDown size={14} className="solver-chev" />
        </button>
        {listOpen && (
          <div className="solver-list" role="listbox" data-testid="solver-list">
            {ROWS.map((r, k) => {
              const why = blocked(r.id);
              return (
                <div
                  key={`${r.id}@${r.rev}`}
                  role="option"
                  aria-selected={r === current}
                  aria-disabled={!!why}
                  className={`solver-opt${r === current ? ' on' : ''}${k === hover ? ' hover' : ''}${why ? ' off' : ''}`}
                  title={why || (r.note ?? SOLVERS.find((o) => o.id === r.id)?.note)}
                  onMouseEnter={() => setHover(k)}
                  onClick={() => pick(r)}
                  data-testid={`solver-${r.id}${r.v ? `-${r.rev === 'C' ? 'v3' : r.v.toLowerCase()}` : ''}`}
                >
                  <SolverCols row={r} />
                </div>
              );
            })}
          </div>
        )}
      </div>
      {open &&
        createPortal(
          // Session 48 (Guy): the solvers side by side in the middle of the
          // screen; ⓘ again, the X, Esc or a click outside closes it.
          <div className="solvers-shade" onPointerDown={(e) => e.target === e.currentTarget && setOpen(false)}>
            <section className="solvers-panel" role="dialog" aria-label="Solvers" data-testid="solver-about">
              <header className="solvers-head">
                <h2>Solvers</h2>
                <button className="solvers-x" onClick={() => setOpen(false)} aria-label="Close" title="Close (Esc)">
                  <X size={16} />
                </button>
              </header>
              <div className="solvers-grid" data-testid="solver-times">
                <div />
                <div />
                <div className="sg-group" style={{ gridColumn: 'span 4' }}>Time per frame, by Mesh setting</div>
                <div />
                <div className="sg-group" style={{ gridColumn: 'span 4' }}>Time to rest, by Mesh setting</div>
                <div className="sg-h">Solver</div>
                <div className="sg-h">What it is</div>
                {MESHES.map(([m, tri]) => (
                  <div key={`f${m}`} className="sg-h num">
                    {m}
                    <small>{tri}</small>
                  </div>
                ))}
                <div />
                {MESHES.map(([m]) => (
                  <div key={`r${m}`} className="sg-h">
                    {m}
                  </div>
                ))}
                {ROWS.map((r) => {
                  const t = RUN_TIMES[`${r.id}@${r.rev}`];
                  const { tier, method } = parts(r.id);
                  const on = r === current ? ' on' : '';
                  return (
                    <Fragment key={`${r.id}@${r.rev}`}>
                      <div className={`sg-name${on}`}>
                        <b>
                          {tier} {vText(r)}
                        </b>
                        <small>{r.method ?? method}</small>
                      </div>
                      <div className={`sg-note${on}`}>{r.note ?? SOLVERS.find((o) => o.id === r.id)?.note}</div>
                      {(t?.frame ?? [null, null, null, null]).map((v, i) => (
                        <div key={`f${i}`} className={`sg-cell num${on}`}>
                          {frameText(v)}
                        </div>
                      ))}
                      <div className={`sg-cell${on}`} />
                      {(t?.rest ?? [null, null, null, null]).map((v, i) => {
                        const x = times(v);
                        return (
                          <div key={`r${i}`} className={`sg-cell sg-rest${on}`}>
                            <span className={`sg-x ${x.band}`}>{x.x}</span>
                            <span className="sg-t">{restText(v)}</span>
                          </div>
                        );
                      })}
                    </Fragment>
                  );
                })}
              </div>
              <footer className="solvers-foot">
                <div className="sf-formula">
                  <span>
                    <b>Time per frame</b>
                    <small>solver and mesh, from the table</small>
                  </span>
                  <i>×</i>
                  <span>
                    <b>Frames to rest</b>
                    <small>your shape: about 100 to 400</small>
                  </span>
                  <i>=</i>
                  <span>
                    <b className="accent">Time to rest</b>
                    <small>&nbsp;</small>
                  </span>
                </div>
                <div className="sf-key">
                  <span>
                    <em className="sg-x low">×</em> under 10
                  </span>
                  <span>
                    <em className="sg-x mid">×</em> 10 to 50
                  </span>
                  <span>
                    <em className="sg-x high">×</em> over 50
                  </span>
                </div>
                <p>Every drawing gets the same triangles per mesh, so time per frame stays close for any drawing. Frames to rest change with the shape.</p>
              </footer>
              {about.links.length > 0 && (
                <div className="bubble-links">
                  {about.links.map((l) => (
                    <button key={l.url} className="link-btn" onClick={() => void openLink(l.url)} title={l.url}>
                      <ExternalLink size={12} /> {l.label}
                    </button>
                  ))}
                </div>
              )}
            </section>
          </div>,
          document.body,
        )}
    </div>
  );
}

/** One solver as three columns: Tier | Method | Version. */
function SolverCols({ row }: { row: Row }) {
  const { tier, method } = parts(row.id);
  return (
    <span className="solver-cols">
      <span className="sc-tier">{tier}</span>
      <span className="sc-method">{`${row.method ?? method}${row.plus ? ' + collisions' : ''}`}</span>
      <span className="sc-v">{row.v ?? ''}</span>
    </span>
  );
}
