import type React from 'react';
import { useState } from 'react';
// Flat pattern wizard (session 57): the Export panel becomes this while a
// pattern is set up. Pick a face, click edges to bend, set seam corners, check
// the flat preview, export the DXF. Saved on the solid as you go.

import { Info, Plus, Trash2, Wand2, X } from 'lucide-react';
import { useFlat, flat, editingPattern, customSeams, withDraft } from '../state/flat';
import { solids, useSolids } from '../state/solids';
import { useApp } from '../state/store';
import { unfold, SHEET_SIZES, type FlatResult, type FlatSettings } from '../model/unfold';
import { solidGeom } from '../model/solids';
import { InfoTip, NumField, Segmented, Toggle } from './controls';
import { nest, nestPatterns, placer } from '../io/flatDxf';
import { saveAsChoice } from '../io/files';

/** Piece colours: the board and the preview use the same ones. */
export const PIECE_COLOURS = ['#3d7ab8', '#3ba272', '#c98a2b', '#8a5bc4', '#c45b7a', '#4fa3a5', '#9aa23b', '#b5654a'];
export const pieceColour = (i: number) => PIECE_COLOURS[i % PIECE_COLOURS.length];

/** The pattern being edited as a DXF (the panel's main button while the wizard is open). */
/** Save the pattern being edited: all of it, or just the piece picked in
 *  the wizard's list (Guy, s57: Export selected / Export all). */
export async function exportFlatDxf(selected = false) {
  const cur = editingPattern();
  if (!cur) return;
  const { buildFlatDxf, buildFlatSvg, flatSavedNote } = await import('../io/flatDxf');
  const p = useApp.getState().project;
  const st = useFlat.getState();
  const piece = selected && !st.newPiece ? unfold(cur.solid, cur.pattern).pieces[st.active] : undefined;
  if (selected && !piece) return;
  const job = [{ ...cur, only: piece ? [piece.index] : undefined }];
  const at = await saveAsChoice(`${p.name} Rev ${p.rev} ${cur.solid.name} ${cur.pattern.name}${piece ? ` ${piece.name}` : ''}`, [
    { ext: 'dxf', label: 'DXF (laser, CAD)', type: 'application/dxf', build: () => buildFlatDxf(job) },
    { ext: 'svg', label: 'SVG (Illustrator)', type: 'image/svg+xml', build: () => buildFlatSvg(job) },
  ]);
  if (at) useApp.getState().showToast(flatSavedNote(at, job));
}

/** The whole how-to, on the heading's ⓘ (Guy, s57: the step tip is in the hint line). */
const FLAT_HELP =
  'Pick the face to start from: it is copied flat above the shape. Click a white edge to unfold the panel beyond it; click a yellow fold to fold it back. Edges you leave are welds (red); Edit overlaps shows the pieces wrapped on the shape, where clicking the arrow on a seam changes which panel runs over (or a mitre). New piece starts another part; Collect all bends unfolds everything it can.';

const SEAM_TIP =
  'How the panels meet at every weld seam. Over: a panel folded up runs over one folded down, and a flat panel sits on top like a lid. Under: the other way round. Mitre: both cut square and back until their back edges touch, leaving a V for the weld. To change single seams, Edit overlaps: the switch shows Custom.';

/** The step tip for the 3D view's hint line while the wizard is open. */
export function useFlatTip(): string | null {
  useSolids((s) => s.solids);
  const st = useFlat();
  if (!st.editing) return null;
  const cur = editingPattern();
  if (!cur) return 'Pick the face to start from';
  if (st.corners) return 'Click a seam or its arrow to change it (the arrow is on the panel that runs over), or the switch for all. Save keeps, Cancel drops';
  if (st.newPiece) return 'Pick a face for the new piece';
  const res = unfold(cur.solid, cur.pattern);
  const n = cur.pattern.pieces.length;
  if (!res.pieces[st.active]?.bends.length) return 'Click a white edge to unfold its panel';
  if (res.pieces.slice(n).some((p) => !p.rolled)) return 'Click more white edges, or Collect all bends';
  return 'All panels placed. Edit overlaps to check the seam corners';
}

export function FlatWizard() {
  useSolids((s) => s.solids); // follow edits
  const st = useFlat();
  const cur = editingPattern();
  const res: FlatResult | null = cur ? unfold(cur.solid, cur.pattern) : null;
  const names = cur ? solidGeom(cur.solid).names : [];
  const explicit = cur?.pattern.pieces.length ?? 0;

  const s = cur?.pattern.settings;
  const set = (patch: Partial<FlatSettings>) => flat.settings(patch);
  const sheetKey = s ? `${s.sheetW}x${s.sheetH}` : '';
  const known = SHEET_SIZES.some(([w, h]) => `${w}x${h}` === sheetKey);
  const sheets = cur ? nestPatterns([cur]) : null;
  const showSheets = st.sheets;
  const [notice, setNotice] = useState<string | null>(null);
  // Inside Edit overlaps the switch shows the draft (Guy, s57: it works live there).
  const shown = cur ? withDraft(cur.pattern, st.corners) : null;
  const custom = cur && shown ? customSeams(cur.solid, shown) : 0;
  const seamSwitch = (
    <Segmented
      small
      value={custom ? 'custom' : (shown?.settings.seamDefault ?? 'over')}
      onChange={(v) => {
        if (v === 'custom') {
          if (!st.corners) flat.editCorners();
          return;
        }
        const cleared = flat.seamRule(v);
        setNotice(!st.corners && cleared ? (cleared > 1 ? `${cleared} seams set by hand now follow the rule` : '1 seam set by hand now follows the rule') : null);
      }}
      options={[
        { value: 'over', label: <span className="flat-big"><OverlapIcon big />Over</span>, title: 'A panel folded up runs over one folded down; a flat panel sits on top like a lid; else the bigger piece, then the bigger panel' },
        { value: 'under', label: <span className="flat-big"><UnderlapIcon big />Under</span>, title: 'Over the other way round' },
        { value: 'mitre', label: <span className="flat-big"><MitreIcon big />Mitre</span>, title: 'Both panels cut square and back until their back edges touch, a V channel outside for the weld' },
        { value: 'custom', label: <span className="flat-big"><CustomIcon />Custom</span>, title: custom ? `${custom} seam${custom > 1 ? 's' : ''} set by hand. Pick a rule to put them all back on it` : 'Set single seams by hand in Edit overlaps' },
      ]}
    />
  );

  return (
    <section className="export-section flat-wizard" data-testid="flat-wizard">
      <header className="panel-head">
        <h2 className="flat-title">
          Flat pattern{cur ? ` · ${cur.solid.name}` : ''}
          <InfoTip text={FLAT_HELP} />
        </h2>
        <div className="panel-actions">
          <button className="icon-btn" onClick={() => flat.close()} title="Close the flat pattern (it is kept in the tree)" data-testid="flat-close">
            <X size={14} />
          </button>
        </div>
      </header>

      {cur && (
        <>
          {res?.warnings.map((w) => (
            <p key={w} className="bad small">
              {w}
              {w.includes('needs redoing') && (
                <button className="btn small" onClick={() => flat.redo()} style={{ marginLeft: 8 }}>
                  Start again
                </button>
              )}
            </p>
          ))}
          <div className="export-block">
            <h3 className="export-head">Pieces</h3>
            {/* Scrolls on its own past about five pieces (Guy, s58), so the
                settings below stay put. */}
            <div className="flat-pieces">
            {res?.pieces.map((p, i) => (i < explicit || p.rolled) && (
              <div
                key={i}
                className={`tree-row flat-piece${i === st.active && !st.newPiece ? ' on' : ''}`}
                onClick={() => i < explicit && useFlat.setState({ active: i, newPiece: false })}
                data-testid={`flat-piece-${i}`}
              >
                <span className="name">
                  <i className="swatch" style={{ background: '#ff9d3c' }} />
                  <span>
                    {p.name} · {p.rolled ? `${(names[p.base] ?? 'curved panels').replace(/\s+\d+$/, '')} ${p.rolled}` : i < explicit ? `from ${names[p.base] ?? `face ${p.base + 1}`}` : `${names[p.base] ?? 'panel'} on its own`}{p.rolled ? '' : ` · ${p.bends.length} bend${p.bends.length === 1 ? '' : 's'}`}
                    {p.overlaps ? ' · overlaps' : ''}
                  </span>
                </span>
                <span className="size">
                  {Math.round(p.w)} × {Math.round(p.h)}
                </span>
                {i < explicit && (
                  <button
                    className="icon-btn"
                    title="Remove this piece (its panels go back to being on their own)"
                    onClick={(e) => {
                      e.stopPropagation();
                      flat.removePiece(i);
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
            ))}
            </div>
            {res && res.pieces.slice(explicit).some((p) => !p.rolled) && (
              <p className="small muted flat-left" title="Panels no piece has bent in yet: each is cut as its own part unless you bend it in">
                {res.pieces.slice(explicit).filter((p) => !p.rolled).length} panel{res.pieces.slice(explicit).filter((p) => !p.rolled).length === 1 ? '' : 's'} not in a piece yet (each cut on its own)
              </p>
            )}
            <div className="flat-pair">
              <button
                className="btn small"
                disabled={st.newPiece || st.active >= explicit}
                onClick={() => flat.collectAll()}
                title="Bend every panel this piece can reach, with the least welding, nothing overlapping, and fitting the sheet where it can. Click a fold after to make it a weld"
                data-testid="flat-collect-all"
              >
                <Wand2 size={13} /> Collect all bends
              </button>
              <button className="btn small" onClick={() => flat.startNewPiece()} data-testid="flat-new-piece">
                <Plus size={13} /> New piece
              </button>
            </div>
          </div>

          {/* Settings stacked, one tight list (Guy, s57). */}
          <div className="export-block flat-props">
            <h3 className="export-head">Settings</h3>
            <Tip text="Which side of the steel your drawing measures: Outside (what a frame or jig fits round) or Inside">Drawn size</Tip>
            <Segmented
              small
              value={s!.drawn}
              onChange={(v) => set({ drawn: v })}
              options={[
                { value: 'outside', label: 'Outside', title: 'The drawing is the outside of the steel (what a frame or jig fits round)' },
                { value: 'inside', label: 'Inside', title: 'The drawing is the inside of the steel' },
              ]}
            />
            <Tip icon={<ThicknessIcon />} text="The steel's thickness">Thickness</Tip>
            <NumField value={s!.thickness} digits={2} min={0.1} width={56} onCommit={(v) => v > 0 && set({ thickness: v })} step={0.1} testId="flat-thickness" />
            <Tip icon={<RadiusIcon />} text="Inside radius of each bend">Bend radius</Tip>
            <NumField value={s!.radius} digits={2} min={0} width={56} onCommit={(v) => v >= 0 && set({ radius: v })} step={0.5} testId="flat-radius" />
            <Tip icon={<KFactorIcon />} text="Where the steel neither stretches nor squashes in a bend (the dashed line), as a share of the thickness from the inside. Sets how much length each bend takes. 0.44 suits stainless; 0.3 to 0.5 usual">K-factor</Tip>
            <NumField unit="" value={s!.kFactor} digits={2} min={0} max={1} width={56} onCommit={(v) => v >= 0 && v <= 1 && set({ kFactor: v })} step={0.01} />
            <Tip icon={<ReliefIcon />} text="A small hole cut where a bend ends at a seam, so the corner folds without tearing or bunching">Corner relief</Tip>
            <span className="flat-pair">
              <Toggle checked={s!.relief} onChange={(b) => set({ relief: b })} label="" testId="flat-relief" />
              <NumField label="Ø" value={s!.reliefD} digits={1} min={1} width={48} disabled={!s!.relief} onCommit={(v) => set({ reliefD: Math.max(1, v) })} step={0.5} testId="flat-relief-d" />
            </span>
            <Tip icon={<GapIcon />} text="A gap left between panels at each weld seam, for the weld to fill">Weld gap</Tip>
            <NumField value={s!.weldGap} digits={2} min={0} width={56} onCommit={(v) => v >= 0 && set({ weldGap: v })} step={0.1} testId="flat-weld-gap" />
            {/* Seam corners (Guy, s57): one rule for every seam, Custom when
                some were set by hand; Edit overlaps under the label. */}
            <span className="flat-stack noico">
              <span className="flat-label" title={SEAM_TIP}>
                Seam corners
                <InfoTip text={SEAM_TIP} />
              </span>
              {st.corners ? (
                <span className="flat-pair">
                  <button className="btn small primary" onClick={() => flat.saveCorners()} data-testid="flat-corners-save">
                    Save
                  </button>
                  <button className="btn small" onClick={() => flat.cancelCorners()} data-testid="flat-corners-cancel">
                    Cancel
                  </button>
                </span>
              ) : (
                <button className="btn small" onClick={() => flat.editCorners()} disabled={!cur} title="Show the cut pieces folded up on the shape, in steel, to see and change single seams" data-testid="flat-corners-edit">
                  Edit overlaps
                </button>
              )}
            </span>
            {seamSwitch}
            {notice && (
              <span className="flat-notice" data-testid="flat-seam-notice">
                {notice}
                <button
                  className="link-btn"
                  onClick={() => {
                    solids.undo();
                    setNotice(null);
                  }}
                >
                  Undo
                </button>
              </span>
            )}
            <Tip text="The width the laser burns away. The outline grows by half of it. Leave 0 if the laser allows for it">Kerf</Tip>
            <NumField value={s!.kerf} digits={2} min={0} width={56} onCommit={(v) => v >= 0 && set({ kerf: v })} step={0.05} testId="flat-kerf" />
            <Tip text="Rigid lines from the drawing etched on the panels, not cut through">Etch rigid lines</Tip>
            <Toggle checked={s!.rigidLines} onChange={(b) => set({ rigidLines: b })} label="" />
            {/* One row for the sheet (Guy, s58): type any size, or pick a preset. */}
            <Tip text={`Sheet size in mm, width × height. Presets: ${SHEET_SIZES.map(([w, h]) => `${w} × ${h}`).join(', ')}`}>Sheet</Tip>
            <span className="flat-pair">
              <NumField value={s!.sheetW} unit="" digits={0} min={10} width={50} onCommit={(v) => v > 0 && set({ sheetW: v })} step={10} />
              <span className="muted">×</span>
              <NumField value={s!.sheetH} unit="" digits={0} min={10} width={50} onCommit={(v) => v > 0 && set({ sheetH: v })} step={10} />
              <select
                className="flat-presets"
                value=""
                title={known ? 'A standard sheet size' : 'Custom size: pick a standard one'}
                onChange={(e) => {
                  if (!e.target.value) return;
                  const [w, h] = e.target.value.split('x').map(Number);
                  set({ sheetW: w, sheetH: h });
                }}
              >
                <option value="" disabled hidden>
                  {known ? 'Presets' : 'Custom'}
                </option>
                {SHEET_SIZES.map(([w, h]) => (
                  <option key={`${w}x${h}`} value={`${w}x${h}`}>
                    {w} × {h}{`${w}x${h}` === sheetKey ? '  ✓' : ''}
                  </option>
                ))}
              </select>
            </span>
            <Tip text="Space left between parts, and from the sheet edge, when they are nested on the sheets">Nesting part gap</Tip>
            <NumField value={s!.partGap} digits={0} min={0} width={56} onCommit={(v) => v >= 0 && set({ partGap: v })} step={1} />
            <Tip>Copies</Tip>
            <NumField unit="" value={s!.copies} digits={0} min={1} width={56} onCommit={(v) => v >= 1 && set({ copies: Math.round(v) })} step={1} />
            <Tip text="Each piece on its own sheet outline, turned to fit as best it can. Red hatching: the part that hangs over the sheet">Show sheets</Tip>
            <span className="flat-pair">
              <Toggle checked={showSheets} onChange={(b) => useFlat.setState({ sheets: b })} label="" testId="flat-show-sheets" />
              {sheets && (
                <span className="small muted flat-sheet-count">
                  {sheets.sheets} sheet{sheets.sheets === 1 ? '' : 's'}
                  {sheets.tooBig.length ? <span className="flat-warn" title={`${sheets.tooBig.length} piece${sheets.tooBig.length === 1 ? '' : 's'} bigger than the sheet`}> · {sheets.tooBig.length} too big</span> : ''}
                </span>
              )}
            </span>
            <Tip text="What the DXF and SVG carry. Cut lines always go">Export</Tip>
            <span className="flat-checks">
              <label><input type="checkbox" checked={s!.exportBends !== false} onChange={(e) => set({ exportBends: e.target.checked })} />Bend lines</label>
              <label><input type="checkbox" checked={s!.exportBendNotes !== false} onChange={(e) => set({ exportBendNotes: e.target.checked })} />Bend notes</label>
              <label><input type="checkbox" checked={s!.exportSheets !== false} onChange={(e) => set({ exportSheets: e.target.checked })} />Sheets</label>
            </span>
          </div>

        </>
      )}
    </section>
  );
}

/** A settings label with its picture (where words aren't enough) and ⓘ. */
function Tip({ text, icon, children }: { text?: string; icon?: React.ReactNode; children: React.ReactNode }) {
  // Pictures between the label and its entry (Guy, s58): only rows with a
  // picture have one; their entries sit that much further right.
  return (
    <>
      <span className={`flat-label${icon ? '' : ' noico'}`}>
        {children}
        {text && (icon ? <PicTip text={text} icon={icon} /> : <InfoTip text={text} />)}
      </span>
      {icon && <span className="flat-ico">{icon}</span>}
    </>
  );
}

/** The ⓘ with a picture: a small card on hover, picture over the words. */
function PicTip({ text, icon }: { text: string; icon: React.ReactNode }) {
  const [at, setAt] = useState<{ x: number; y: number; up: boolean } | null>(null);
  return (
    <span
      className="info-tip"
      aria-label={text}
      onMouseEnter={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        const up = r.bottom > window.innerHeight - 160;
        setAt({ x: Math.max(8, Math.min(r.left - 20, window.innerWidth - 268)), y: up ? r.top - 6 : r.bottom + 6, up });
      }}
      onMouseLeave={() => setAt(null)}
    >
      <Info size={12} />
      {at && (
        <span className={`flat-pop${at.up ? ' up' : ''}`} style={{ left: at.x, top: at.y }}>
          <span className="flat-pop-pic">{icon}</span>
          <span>{text}</span>
        </span>
      )}
    </span>
  );
}

// Small pictures, 16 px, in the current text colour (Guy, s57).
const pic = { width: 20, height: 20, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.1, className: 'flat-pic' } as const;
/** Sheet thickness: a slab with arrows across it. */
function ThicknessIcon() {
  return (
    <svg {...pic}>
      <rect x="1.5" y="6" width="9" height="4" fill="currentColor" fillOpacity={0.5} />
      <path d="M13.5 2 V14 M12 4 L13.5 2 L15 4 M12 12 L13.5 14 L15 12" />
    </svg>
  );
}
/** Bend radius: a bent sheet with the radius arrow inside the bend. */
function RadiusIcon() {
  return (
    <svg {...pic}>
      <path d="M1.5 3 H6 A7 7 0 0 1 13 10 V14.5 H10 V10 A4 4 0 0 0 6 6 H1.5 Z" fill="currentColor" fillOpacity={0.5} />
      <path d="M6 10 L8.8 7.2 M7.2 7.4 L8.8 7.2 L8.6 8.8" />
    </svg>
  );
}
/** Weld gap: two plate ends with a gap between. */
function GapIcon() {
  return (
    <svg {...pic}>
      <rect x="1" y="6" width="5.5" height="4" fill="currentColor" fillOpacity={0.5} />
      <rect x="9.5" y="6" width="5.5" height="4" fill="currentColor" fillOpacity={0.5} />
      <path d="M8 2.5 V13.5" stroke="#ff5252" />
    </svg>
  );
}
/** A bent sheet in section, the neutral line dashed inside its thickness. */
function KFactorIcon() {
  return (
    <svg {...pic}>
      <path d="M1.5 3 H6 A7 7 0 0 1 13 10 V14.5 H10 V10 A4 4 0 0 0 6 6 H1.5 Z" fill="currentColor" fillOpacity={0.5} />
      <path d="M1.5 4.7 H6 A5.3 5.3 0 0 1 11.3 10 V14.5" stroke="#f2d43f" strokeDasharray="2 1.5" />
    </svg>
  );
}
/** Box corner from above: one wall runs over the other's end. */
function OverlapIcon({ big }: { big?: boolean }) {
  return (
    <svg {...pic} width={big ? 30 : 18} height={big ? 30 : 18}>
      <path d={CORNER} fill="currentColor" fillOpacity={0.5} />
      <path d="M7.5 8.5 H11" />
    </svg>
  );
}
/** The four Seam corners pictures share one corner, the same size and place
 *  (Guy, s57), leaving room top right for Custom's dimension arrows. */
const CORNER = 'M1 5 H11 V15 H7.5 V8.5 H1 Z';
/** Seams set one by one (Guy, s57): the corner, with the smallest kind of
 *  dimension across it: two arrowheads outside, pointing in at the corner
 *  from opposite sides (over one way, or the other). */
function CustomIcon() {
  return (
    <svg {...pic} width={30} height={30}>
      <path d={CORNER} fill="currentColor" fillOpacity={0.5} />
      <path d="M10.36 4.36 L9.62 1.99 L7.99 3.62 Z M11.64 5.64 L14.01 6.38 L12.38 8.01 Z" fill="#ffffff" stroke="none" />
    </svg>
  );
}
/** Box corner from above: the other wall runs over. */
function UnderlapIcon({ big }: { big?: boolean }) {
  return (
    <svg {...pic} width={big ? 30 : 18} height={big ? 30 : 18}>
      <path d={CORNER} fill="currentColor" fillOpacity={0.5} />
      <path d="M7.5 5 V8.5" />
    </svg>
  );
}
/** Box corner from above: square cuts, back edges touching, a V outside. */
function MitreIcon({ big }: { big?: boolean }) {
  return (
    <svg {...pic} width={big ? 30 : 18} height={big ? 30 : 18}>
      {/* Square cuts, back corners touching, the V open outside (Guy, s57). */}
      <path d="M1 5 H7.5 V8.5 H1 Z" fill="currentColor" fillOpacity={0.5} />
      <path d="M7.5 8.5 H11 V15 H7.5 Z" fill="currentColor" fillOpacity={0.5} />
    </svg>
  );
}
/** Flat pattern corner in plan: two flanges, their bend lines dashed, and
 *  the round relief cut where the bend lines meet. */
function ReliefIcon() {
  return (
    <svg {...pic}>
      <path d="M1 1 H8.5 V3.5 A4 4 0 1 0 12.5 7.5 H15 V15 H1 Z" fill="currentColor" fillOpacity={0.5} />
      <path d="M1 7.5 H4.5 M8.5 11.5 V15" stroke="#f2d43f" strokeDasharray="2 1.5" />
    </svg>
  );
}

/** The pieces laid out side by side, as they will be cut. */
export function FlatPreview({ res, active }: { res: FlatResult; active: number }) {
  if (!res.pieces.length) return null;
  const n = nest(res.pieces.map((p) => ({ label: p.name, piece: p })), 1e9, 1e9, 30);
  const placed = n.parts.map((p) => ({ p, at: placer(p, n) }));
  let x1 = 0;
  let y1 = 0;
  for (const { p, at } of placed)
    for (const ring of p.piece.outline)
      for (const q of ring) {
        const [x, y] = at(q);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
      }
  const W = x1 + 30;
  const H = y1 + 30;
  const sw = Math.max(W, H) / 300; // ~1 px lines
  const idx = (label: string) => res.pieces.findIndex((q) => q.name === label);
  return (
    <svg className="flat-preview" viewBox={`0 ${-H} ${W} ${H}`} preserveAspectRatio="xMidYMid meet" data-testid="flat-preview">
      <g transform="scale(1,-1)">
        {placed.map(({ p, at }) => {
          const i = idx(p.label);
          const col = p.piece.overlaps ? '#ff5252' : pieceColour(i);
          const d = p.piece.outline.map((r) => 'M' + r.map((q) => at(q).join(',')).join('L') + 'Z').join('');
          return (
            <g key={p.label}>
              <path d={d} fill={col} fillOpacity={i === active ? 0.45 : 0.22} stroke={col} strokeWidth={sw * (i === active ? 2 : 1.2)} fillRule="evenodd" />
              {p.piece.bends.map((b, k) => {
                const a = at(b.a);
                const c = at(b.b);
                return <line key={k} x1={a[0]} y1={a[1]} x2={c[0]} y2={c[1]} stroke="#e6e8eb" strokeWidth={sw} strokeDasharray={`${sw * 6} ${sw * 4}`} />;
              })}
            </g>
          );
        })}
      </g>
      {placed.map(({ p, at }) =>
        p.piece.marks.map((m, k) => {
          const [x, y] = at(m.at);
          return (
            <text key={`${p.label}-${k}`} x={x} y={-y} fontSize={sw * 11} fill="#c8ccd2" textAnchor="middle" dominantBaseline="middle">
              {m.text}
            </text>
          );
        }),
      )}
    </svg>
  );
}
