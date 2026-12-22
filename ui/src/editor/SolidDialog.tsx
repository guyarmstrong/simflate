// Click once with a solid tool → type its exact size, like the 2D shapes
// (ShapeDialog). The board shows the solid as you type (ghost preview).
// The Ball tool's is a wizard (Guy, s66): first how the ball is cut from
// flat sheet, then that method's numbers.

import { useDragDialog } from '../ui/dragDialog';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { Segmented, Toggle } from '../ui/controls';
import { MAX_SIDES, MIN_ROUND_SIDES, POLY_FACES, type BallMethod, type Solid } from '../model/solids';
import { BALL_CHOICES, BALL_METHODS, type BallField } from './ballMethods';
import { ballIcon } from './ballIcon';

export type ShapeKind = 'box' | 'prism' | 'pyramid' | 'polyhedron' | 'cylinder' | 'cone' | 'ball' | 'plane';

const TITLES: Record<ShapeKind, string> = { box: 'Box', prism: 'Prism', pyramid: 'Pyramid', polyhedron: 'Polyhedron', cylinder: 'Cylinder', cone: 'Cone', ball: 'Ball', plane: 'Plane' };

/** The Plane's own choices (s66): its type, and how far off a face it sits. */
export interface PlaneOpts {
  role: 'rigid' | 'construction';
  /** mm off the face, 0 or more; Flip puts it the other side. */
  dist: number;
  flip: boolean;
  /** Its size off a face: the face's, the face's grown (or shrunk) all round, or typed. */
  size: PlaneSize;
  /** Size 'grow': mm each edge moves out; growIn pulls them in instead. */
  grow: number;
  growIn: boolean;
  /** A grid of lines on it (Guy s70), like a table: the length in `cols`
   *  parts and the width in `rows`; the lines Clamp bars or Construction. */
  grid?: boolean;
  cols?: number;
  rows?: number;
  gridRole?: 'rigid' | 'construction';
}
export type PlaneSize = 'same' | 'grow' | 'custom';

function FieldTag({ label, children, ...rest }: { label: boolean; children: ReactNode; className: string; title?: string }) {
  return label ? <label {...rest}>{children}</label> : <div {...rest}>{children}</div>;
}

/** A plane with an arrow off it: up, or down when flipped (s66). */
function OffsetIcon({ down }: { down: boolean }) {
  const y = down ? 7 : 17;
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={`M12 ${y - 3.5} L21 ${y} L12 ${y + 3.5} L3 ${y} Z`} />
      {down ? <path d="M12 12 V21 M8.5 17.5 L12 21 L15.5 17.5" /> : <path d="M12 12 V3 M8.5 6.5 L12 3 L15.5 6.5" />}
    </svg>
  );
}
/** A square with one arrow off its corner: out (bigger), or in (smaller) (s66). */
function GrowIcon({ inward }: { inward: boolean }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      {/* The arrow stays off the square: no lines cross (Guy, s66). */}
      <rect x="2.5" y="10" width="11.5" height="11.5" rx="1" />
      <path d="M16.5 7.5 L21.5 2.5" />
      {inward ? <path d="M16.5 3 V7.5 H21" /> : <path d="M17 2.5 H21.5 V7" />}
    </svg>
  );
}
/** The face a plane is offset from: its name and own size, mm. */
export interface PlaneFace {
  name: string;
  l: number;
  w: number;
}
export type DialogResult = Partial<Solid> & { plane?: PlaneOpts };

interface Props {
  kind: ShapeKind;
  screen: [number, number];
  initial: Partial<Solid>;
  /** Every change, for the preview on the board. */
  onChange: (s: DialogResult) => void;
  onOk: (s: DialogResult) => void;
  onCancel: () => void;
  /** Plane: its choices so far, the face it is offset from, and picking one. */
  planeOpts?: PlaneOpts;
  planeFace?: PlaneFace | null;
  onPickFace?: () => void;
  onClearFace?: () => void;
  /** Waiting for a face click on the board: the popup stays, the board takes clicks. */
  picking?: boolean;
  onStopPicking?: () => void;
}

export function SolidDialog({ kind, screen, initial, onChange, onOk, onCancel, planeOpts, planeFace, onPickFace, onClearFace, picking, onStopPicking }: Props) {
  const round = kind === 'cylinder' || kind === 'cone';
  const loSides = round ? MIN_ROUND_SIDES : 3;
  const [v, setV] = useState({
    l: String(initial.l ?? 200),
    w: String(initial.w ?? 200),
    h: String(initial.h ?? 200),
    sides: String(initial.sides ?? 6),
    top: String(Math.round((initial.top ?? 0) * 100)),
    faces: String(initial.faces ?? 12),
    rows: String(initial.rows ?? 8),
    chamfer: String(Math.round((initial.chamfer ?? 0.25) * 100)),
    dist: String(planeOpts?.dist ?? 0),
    grow: String(planeOpts?.grow ?? 20),
    gcols: String(planeOpts?.cols ?? 4),
    grows: String(planeOpts?.rows ?? 4),
  });
  const [grid, setGrid] = useState(!!planeOpts?.grid);
  const [gridRole, setGridRole] = useState<'rigid' | 'construction'>(planeOpts?.gridRole ?? 'rigid');
  const [role, setRole] = useState<PlaneOpts['role']>(planeOpts?.role ?? 'rigid');
  const [flip, setFlip] = useState(!!planeOpts?.flip);
  const [size, setSize] = useState<PlaneSize>(planeOpts?.size ?? 'same');
  const [growIn, setGrowIn] = useState(!!planeOpts?.growIn);
  const [method, setMethod] = useState<BallMethod>(BALL_CHOICES.some((m) => m.id === initial.method) ? initial.method! : 'map');
  const info = BALL_METHODS.find((m) => m.id === method)!;
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => {
    first.current?.focus();
    first.current?.select();
  }, [method]);
  const n = (s: string) => {
    const x = Number(s.replace(',', '.'));
    return Number.isFinite(x) && x <= 100_000 ? x : NaN;
  };
  const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
  const result = (): DialogResult | null => {
    if (kind === 'polyhedron') {
      const size = n(v.l);
      return size > 0 ? { l: size, w: size, h: size, faces: Number(v.faces) } : null;
    }
    if (kind === 'ball') {
      const d = n(v.l);
      const h = info.flat ? d : n(v.h);
      if (!(d > 0 && h > 0)) return null;
      const out: Partial<Solid> = { method, l: d, w: d, h };
      for (const f of info.fields) {
        const x = clamp(Math.round(n(v[f.key]) || f.lo), f.lo, f.hi);
        out[f.key] = f.pct ? x / 100 : x;
      }
      return out;
    }
    if (kind === 'plane') {
      const g = n(v.grow);
      const by = (growIn ? -2 : 2) * g;
      const [l, w] = !planeFace || size === 'custom' ? [n(v.l), n(v.w)] : size === 'same' ? [planeFace.l, planeFace.w] : [planeFace.l + by, planeFace.w + by];
      const dist = planeFace ? n(v.dist) : 0;
      // Under 1 mm is not real (Guy's rule): nor a plane shrunk away.
      if (!(l >= 1 && w >= 1 && dist >= 0 && g >= 0)) return null;
      const cols = clamp(Math.round(n(v.gcols) || 1), 1, 100);
      const rows = clamp(Math.round(n(v.grows) || 1), 1, 100);
      return { l, w, h: 1, plane: { role, dist, flip, size, grow: g, growIn, grid, cols, rows, gridRole } };
    }
    const l = n(v.l);
    const w = kind === 'box' ? n(v.w) : l;
    const h = n(v.h);
    if (!(l > 0 && w > 0 && h > 0)) return null;
    const out: Partial<Solid> = { l, w, h };
    if (kind !== 'box') out.sides = Math.round(clamp(n(v.sides) || 6, loSides, MAX_SIDES));
    if (kind === 'pyramid' || kind === 'cone') out.top = clamp((n(v.top) || 0) / 100, 0, 0.95);
    return out;
  };
  useEffect(() => {
    const r = result();
    if (r) onChange(r);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v, method, role, flip, size, growIn, planeFace, grid, gridRole]);

  /** A method picked: its own starting numbers (the size stays). */
  const pick = (m: BallMethod) => {
    const to = BALL_METHODS.find((q) => q.id === m)!;
    const from = BALL_METHODS.find((q) => q.id === method)!;
    setMethod(m);
    setV((q) => {
      const next = { ...q };
      for (const [k, x] of Object.entries(to.start) as [keyof typeof q, number][]) next[k] = String(k === 'top' || k === 'chamfer' ? Math.round(x * 100) : x);
      if (to.tall) next.h = String(Math.round((n(q.l) || 600) * to.tall));
      else if (from.tall || from.flat) next.h = q.l;
      return next;
    });
  };

  type Key = keyof typeof v;
  const set = (k: Key) => (s: string) => setV((q) => ({ ...q, [k]: s }));
  const field = (label: string, k: Key, unit = 'mm', isFirst = false, title?: string, lo = 1, hi = 100_000, lead?: ReactNode) => {
    const input = (
    // A label with a button in it: a div, so a click on the word or "mm" does not press the button.
      <input
        ref={isFirst ? first : undefined}
        value={v[k]}
        onChange={(e) => set(k)(e.target.value)}
        onKeyDown={(e) => {
          // ↑ / ↓: one more or less (Shift: ten), like the size boxes along the top.
          if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
          e.preventDefault();
          const step = (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1);
          const now = n(v[k]);
          set(k)(String(clamp(Math.round((Number.isFinite(now) ? now : lo) + step), lo, hi)));
        }}
        inputMode="decimal"
        data-testid={`sd-${k}`}
      />
    );
    return (
      <FieldTag className="field" title={title} key={k} label={!lead}>
        <span>{label}</span>
        {lead ? (
          <div className="lead-input">
            {lead}
            {input}
          </div>
        ) : (
          input
        )}
        <em>{unit}</em>
      </FieldTag>
    );
  };
  const ballField = (f: BallField) => field(f.label, f.key, f.unit, false, f.title, f.lo, f.hi);
  const wide = kind === 'ball';
  const left0 = Math.max(8, Math.min(screen[0] + 12, window.innerWidth - (wide ? 620 : 260)));
  const top0 = Math.max(8, Math.min(screen[1] + 12, window.innerHeight - (wide ? 560 : 320)));
  const drag = useDragDialog(left0, top0);
  return (
    // See-through (s71): the board turns and zooms under it; Cancel or Esc closes it.
    <div className="dialog-backdrop clear see-through">
      <form
        className={`dialog${wide ? ' ball-wizard' : ''}${kind === 'plane' ? ' plane-dialog' : ''}`}
        style={drag.style}
        onPointerDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          const r = result();
          if (r) onOk(r);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            if (picking) onStopPicking?.();
            else onCancel();
          }
          e.stopPropagation();
        }}
        data-testid="solid-dialog"
      >
        <h3 {...drag.handle}>{TITLES[kind]}</h3>
        {kind === 'plane' && (
          <div className="plane-rows">
            {/* Every row on the one grid: word, then its control (Guy, s66). */}
            <div className="field">
              <span>Type</span>
              <Segmented
                small
                value={role}
                onChange={(r: PlaneOpts['role']) => setRole(r)}
                options={[
                  { value: 'rigid', label: 'Clamp', title: 'Held still: the steel stops on it' },
                  { value: 'construction', label: 'Construction', title: 'For drawing on: ignored when inflating (lines on it can still be Rigid)' },
                ]}
              />
            </div>
            <div className="field">
              <span>Face</span>
              {picking ? (
                <span className="plane-from picking" data-testid="sd-plane-picking">
                  Click a face to select
                  <button type="button" className="icon-btn clear-x" onClick={onStopPicking} title="Stop picking (Esc)">
                    <X size={14} />
                  </button>
                </span>
              ) : planeFace ? (
                <span className="plane-from" title="The face it sits parallel to">
                  <b>{planeFace.name}</b>
                  <button type="button" className="icon-btn clear-x" onClick={onClearFace} title="Not off a face: back on the floor" data-testid="sd-plane-clear">
                    <X size={14} />
                  </button>
                </span>
              ) : (
                <button type="button" className="btn small" onClick={onPickFace} title="Click a face on the board: the plane sits parallel to it, at the offset you type" data-testid="sd-plane-face">
                  Pick a face to offset from
                </button>
              )}
            </div>
            {!planeFace && (
              <>
                {field('Length', 'l', 'mm', true)}
                {field('Width', 'w')}
              </>
            )}
            {planeFace && (
              <>
                {field('Offset', 'dist', 'mm', true, 'How far off the face, mm (0: on it)', 0, 100_000,
                    <button
                      type="button"
                      className={`flip-btn${flip ? ' on' : ''}`}
                      onClick={(e) => {
                        e.preventDefault();
                        setFlip((f) => !f);
                      }}
                      aria-pressed={flip}
                      title={flip ? 'Below the face (click: above it)' : 'Above the face (click: below it)'}
                      data-testid="sd-plane-flip"
                    >
                      <OffsetIcon down={flip} />
                    </button>,
                )}
                <div className="field">
                  <span>Size</span>
                  <Segmented
                    small
                    value={size}
                    onChange={(z: PlaneSize) => {
                      setSize(z);
                      // Custom: start from the face's size, to type over.
                      if (z === 'custom') setV((q) => ({ ...q, l: String(Math.round(planeFace.l)), w: String(Math.round(planeFace.w)) }));
                    }}
                    options={[
                      { value: 'same', label: 'Same', title: "The face's own size" },
                      { value: 'grow', label: 'Offset', title: 'The face grown (or shrunk) the same mm all round' },
                      { value: 'custom', label: 'Custom', title: 'Type its length and width' },
                    ]}
                  />
                </div>
                {size === 'grow' &&
                  field('Edges', 'grow', 'mm', false, 'How far each edge moves, mm', 0, 100_000,
                      <button
                        type="button"
                        className={`flip-btn${growIn ? ' on' : ''}`}
                        onClick={(e) => {
                          e.preventDefault();
                          setGrowIn((f) => !f);
                        }}
                        aria-pressed={growIn}
                        title={growIn ? 'Edges pulled in: smaller than the face (click: out)' : 'Edges pushed out: bigger than the face (click: in)'}
                        data-testid="sd-plane-grow-in"
                      >
                        <GrowIcon inward={growIn} />
                      </button>,
                  )}
                {size === 'custom' ? (
                  <>
                    {field('Length', 'l', 'mm', false)}
                    {field('Width', 'w')}
                  </>
                ) : (
                  <div className="field">
                    <span />
                    <p className="dialog-note" data-testid="sd-plane-size">
                      {(() => {
                        const by = size === 'grow' ? (growIn ? -2 : 2) * (n(v.grow) || 0) : 0;
                        return `${Math.round(planeFace.l + by)} × ${Math.round(planeFace.w + by)} mm${size === 'same' ? ", the face's size" : ''}`;
                      })()}
                    </p>
                  </div>
                )}
              </>
            )}
            <div className="field">
              <span>Grid</span>
              <Toggle checked={grid} onChange={setGrid} label={grid ? 'On' : 'Off'} testId="sd-plane-grid" />
            </div>
            {grid && (
              <>
                {field('Columns', 'gcols', '', false, 'Parts along its length', 1, 100)}
                {field('Rows', 'grows', '', false, 'Parts along its width', 1, 100)}
                <div className="field">
                  <span>Lines</span>
                  <Segmented
                    small
                    value={gridRole}
                    onChange={(r: 'rigid' | 'construction') => setGridRole(r)}
                    options={[
                      { value: 'rigid', label: 'Clamp', title: 'Clamp bars: the steel stops on them' },
                      { value: 'construction', label: 'Construction', title: 'For drawing on: ignored when inflating' },
                    ]}
                  />
                </div>
              </>
            )}
          </div>
        )}
        {kind === 'box' && (
          <>
            {field('Length', 'l', 'mm', true)}
            {field('Width', 'w')}
            {field('Height', 'h')}
          </>
        )}
        {(kind === 'prism' || kind === 'pyramid' || round) && (
          <>
            {field('Sides', 'sides', '', true, round ? `${MIN_ROUND_SIDES} to ${MAX_SIDES}: smooth, one curved sheet` : `3 to ${MAX_SIDES}: a curve is made of flat panels`, loSides, MAX_SIDES)}
            {field('Across', 'l', 'mm', false, 'Corner to corner across the base')}
            {field('Height', 'h')}
            {(kind === 'pyramid' || kind === 'cone') && field('Top', 'top', '%', false, 'Top size as a share of the base: 0 makes a point', 0, 95)}
          </>
        )}
        {kind === 'polyhedron' && (
          <>
            <span className="sub-label">Faces</span>
            <Segmented small value={v.faces} onChange={set('faces')} options={POLY_FACES.map((f) => ({ value: String(f), label: String(f) }))} />
            {field('Size', 'l', 'mm', true, 'Across, corner to corner')}
          </>
        )}
        {kind === 'ball' && (
          <>
            <span className="muted small">How the panels are cut and welded</span>
            <div className="ball-methods" role="radiogroup" aria-label="How the ball is cut">
              {BALL_CHOICES.map((m) => (
                <button type="button" key={m.id} role="radio" aria-checked={m.id === method} className={`ball-method${m.id === method ? ' on' : ''}`} onClick={() => pick(m.id)} data-testid={`ball-${m.id}`}>
                  <BallPicture method={m.id} />
                  <b>{m.name}</b>
                  <span>{m.line}</span>
                </button>
              ))}
            </div>
            <div className="ball-fields">
              {field('Diameter', 'l', 'mm', true)}
              {!info.flat && field('Height', 'h', 'mm', false, 'The same as the diameter for a round ball')}
              {info.fields.map(ballField)}
            </div>
          </>
        )}
        <div className="dialog-actions">
          <button type="button" className="btn ghost" onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" className="btn primary">
            OK
          </button>
        </div>
      </form>
    </div>
  );
}

/** A method's card picture: the real ball it makes, welds in red (s66). */
function BallPicture({ method }: { method: BallMethod }) {
  const b = ballIcon(method);
  return (
    <svg viewBox="0 0 64 64" width="52" height="52" aria-hidden="true">
      {b.faces.map((f, i) => {
        const v = Math.round(40 + f.shade * 45);
        const col = f.piece ? `rgb(${v + 18},${v + 6},${v - 6})` : `rgb(${v},${v + 4},${v + 10})`;
        return <path key={i} d={f.d} fill={col} stroke={col} strokeWidth={0.4} strokeLinejoin="round" />;
      })}
      <path d={b.outline} stroke="#8a929c" strokeWidth={1} fill="none" strokeLinecap="round" />
      <path d={b.welds} stroke="#ff5252" strokeWidth={1.6} fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
