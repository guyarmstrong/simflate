// Right panel in Shape mode: the shapes on the board, weld check, and "Inflate".

import { useRef, useState } from 'react';
import { AlertTriangle, ArrowRight, Check, Copy, Layers, Trash2 } from 'lucide-react';
import { ShapeTree } from './ShapeTree';
import { useApp } from '../state/store';
import { multiply, translate } from '../model/geometry';
import { isClosed, newId, roleOf, withRole, ROLE_NAMES, type LineRole } from '../model/shapes';
import { board } from '../editor/Editor2D';
import { currentChoices, remember, sourcesOf } from '../io/lineTypes';
import { LineTypesDialog, applyChoices } from './LineTypesDialog';
import { tidiedText, type PieceReport, type Problem } from '../model/pieces';
import type { Shape } from '../model/shapes';

/** The Weld check's problems, the same problem on several lines told once
 *  (session 46, Guy: a messy import can give dozens). `rest`: the message
 *  after the line's name, e.g. " is a weld line outside any outline: …". */
function problemGroups(problems: Problem[], shapes: Shape[]): { rest: string; items: Problem[] }[] {
  const seen = new Set<string>();
  const groups = new Map<string, Problem[]>();
  for (const p of problems) {
    if (seen.has(p.message)) continue;
    seen.add(p.message);
    const name = shapes.find((s) => s.id === p.shapeId)?.name;
    const rest = name && p.message.startsWith(name) ? p.message.slice(name.length) : `\u0000${p.message}`;
    groups.set(rest, [...(groups.get(rest) ?? []), p]);
  }
  return [...groups].map(([rest, items]) => ({ rest, items }));
}
import { fmtWeight, weightKg, weightNote } from '../model/weight';
import { ExportTab, PanelTabs } from './ExportTab';

export function ShapePanel({ report, onInflate }: { report: PieceReport; onInflate: () => void }) {
  const shapes = useApp((s) => s.shapes);
  const selected = useApp((s) => s.selected);
  const { select, commit, deleteSelected } = useApp.getState();
  const ok = report.pieces.length > 0 && report.problems.length === 0;
  const thickness = useApp((s) => s.settings.thicknessMm);
  // Shapes | Export; back to Shapes whenever Draft is opened again.
  const [tab, setTab] = useState<'shapes' | 'export'>('shapes');
  const sel = shapes.filter((s) => selected.includes(s.id));
  const roles = new Set(sel.map(roleOf));
  const hasClosed = sel.some(isClosed);
  const focusProblem = (p: Problem) => {
    select([p.shapeId]);
    if (p.at) board.focus?.(p.at);
  };
  // Outline and Clamp only make sense for closed loops; open lines stay weld lines.
  const setRole = (role: LineRole) =>
    commit(shapes.map((s) => (!selected.includes(s.id) ? s : (role === 'outline' || role === 'clamp') && !isClosed(s) ? s : withRole(s, role))));
  // Shapes list height: fills the free space by itself; drag the grip to set it, double-click for auto.
  const [listH, setListH] = useState<number | null>(() => {
    try {
      const v = Number(localStorage.getItem('simflate.shapeListHeight'));
      return v > 0 ? v : null;
    } catch {
      return null;
    }
  });
  const listRef = useRef<HTMLDivElement>(null);
  const keepListH = (h: number | null) => {
    setListH(h);
    try {
      if (h) localStorage.setItem('simflate.shapeListHeight', String(Math.round(h)));
      else localStorage.removeItem('simflate.shapeListHeight');
    } catch {
      /* private window: just not remembered */
    }
  };
  const dragGrip = (e: React.PointerEvent) => {
    const el = listRef.current;
    if (!el) return;
    e.preventDefault();
    const y0 = e.clientY;
    const h0 = el.getBoundingClientRect().height;
    let h = h0;
    const move = (ev: PointerEvent) => {
      h = Math.max(90, h0 + ev.clientY - y0);
      setListH(h);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      keepListH(h);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  // The imported group (with file layers) the selection belongs to.
  const groupId = sel.find((s) => s.src && s.group)?.group;
  const groupShapes = groupId ? shapes.filter((s) => s.group === groupId) : [];
  const [lineTypes, setLineTypes] = useState(false);
  const sameLayer = () => {
    const keys = new Set(sel.map((s) => s.src).filter(Boolean));
    select(shapes.filter((s) => s.src && keys.has(s.src) && (!groupId || s.group === groupId)).map((s) => s.id));
  };

  const duplicate = () => {
    const sel = shapes.filter((s) => selected.includes(s.id));
    const copies = sel.map((s) => ({ ...s, id: newId(), name: `${s.name} copy`, matrix: multiply(translate(20, -20), s.matrix) }));
    commit([...shapes, ...copies]);
    select(copies.map((c) => c.id));
  };

  return (
    <aside className="panel draft-panel">
      <PanelTabs tabs={[{ id: 'shapes', label: 'Shapes' }, { id: 'export', label: 'Export' }]} value={tab} onChange={setTab} />
      {tab === 'export' ? <ExportTab where="draft" /> : (<>
      <section className={`shapes-sec${listH ? '' : ' fill'}`}>
        <header className="panel-head">
          <h2>Shapes</h2>
          <div className="panel-actions">
            <button className="icon-btn" disabled={!selected.length} onClick={duplicate} title="Duplicate (Ctrl+D)">
              <Copy size={14} />
            </button>
            <button className="icon-btn" disabled={!selected.length} onClick={deleteSelected} title="Delete (Del)">
              <Trash2 size={14} />
            </button>
          </div>
        </header>
        {/* Always shown (off with nothing selected), so selecting never moves the list. */}
        {shapes.length > 0 && (
          <div className="seg role-seg four" role="group" aria-label="Line type of the selection">
            {(['outline', 'weld', 'clamp', 'construction'] as LineRole[]).map((r) => (
              <button
                key={r}
                className={`${roles.size === 1 && roles.has(r) ? 'on' : ''}${r === 'clamp' ? ' clamp' : ''}`}
                disabled={!sel.length || ((r === 'outline' || r === 'clamp') && !hasClosed)}
                onClick={() => setRole(r)}
                title={
                  r === 'outline'
                    ? 'Outline: the edge of the piece, welded all round. Inside another outline it becomes a welded cut-out.'
                    : r === 'weld'
                      ? 'Weld line: welded seam inside the piece that quilts it. A closed loop is welded round, not cut out; switch on Don’t inflate to keep its inside flat.'
                      : r === 'clamp'
                        ? 'Clamp: an area the plates hold flat (top, bottom or both). Not cut. With clamps drawn, Plates on Inflate takes their shapes; a side with none is a full plate.'
                        : 'Construction: switched off — kept as a dashed reference, ignored when inflating'
                }
                data-testid={`role-${r}`}
              >
                {ROLE_NAMES[r]}
              </button>
            ))}
          </div>
        )}
        {groupShapes.length > 0 && (
          <div className="role-tools">
            <button className="btn ghost small" onClick={() => setLineTypes(true)} title="Set the line type for each layer / colour of this import" data-testid="open-line-types">
              <Layers size={13} /> Line types…
            </button>
            <button className="btn ghost small" onClick={sameLayer} title="Select every line on the same layer / colour as the selection">
              Same layer
            </button>
          </div>
        )}
        {lineTypes && groupShapes.length > 0 && (
          <LineTypesDialog
            title="Line types"
            okLabel="Apply"
            shapes={groupShapes}
            sources={sourcesOf(groupShapes)}
            initial={currentChoices(groupShapes)}
            onCancel={() => setLineTypes(false)}
            onApply={(choices) => {
              remember(choices);
              setLineTypes(false);
              const done = applyChoices(groupShapes, choices);
              const keep = new Set(done.map((s) => s.id));
              const byId = new Map(done.map((s) => [s.id, s]));
              commit(shapes.filter((s) => s.group !== groupId || keep.has(s.id)).map((s) => byId.get(s.id) ?? s));
              select(done.map((s) => s.id));
            }}
          />
        )}
        {shapes.length === 0 ? (
          <p className="muted">Nothing drawn yet.</p>
        ) : (
          <>
            <ShapeTree report={report} listRef={listRef} style={listH ? { height: listH, maxHeight: 'none' } : undefined} />
            <div
              className="list-grip"
              onPointerDown={dragGrip}
              onDoubleClick={() => keepListH(null)}
              title={listH ? 'Drag to resize the list · double-click to fit the panel again' : 'Drag to resize the list (it fits the panel by itself)'}
            />
          </>
        )}
      </section>

      <section>
        <header className="panel-head">
          <h2>Weld check</h2>
        </header>
        {(() => {
          const ps = report.pieces;
          const sum = (f: (p: (typeof ps)[number]) => number) => ps.reduce((n, p) => n + f(p), 0);
          const holes = sum((p) => p.holes.length);
          const seams = sum((p) => p.seams.length);
          const flats = sum((p) => p.flats?.length ?? 0);
          const clamps = ps.flatMap((p) => p.clamps ?? []);
          const clampHoles = clamps.filter((c) => c.hole).length;
          const tidied = tidiedText(report.tidied);
          const groups = problemGroups(report.problems, shapes);
          const problems = groups.length;
          if (!ps.length && !problems) return <p className="muted">Draw or import a closed outline.</p>;
          const canClean = problems > 0 && shapes.some((s) => roleOf(s) !== 'construction');
          return (
            <>
              {problems ? (
                <p className="check bad check-head">
                  <AlertTriangle size={14} />
                  {problems === 1 ? 'One thing to fix' : `${problems} things to fix`} before inflating
                </p>
              ) : (
                <p className="check ok check-head">
                  <Check size={14} />
                  Sealed: ready to inflate
                </p>
              )}
              {problems > 0 && ps.length > 0 && (
                // With problems the numbers take one line, so the fix and the list stay in view.
                <p className="check-line sub" title={weightNote(ps, thickness)} data-testid="draft-weight">
                  {[`Pieces ${ps.length}`, holes > 0 && `Cut-outs ${holes} welded`, seams > 0 && `Weld lines ${seams}`, `Weight ${fmtWeight(weightKg(ps, thickness))} at ${thickness} mm`].filter(Boolean).join(' · ')}
                </p>
              )}
              {canClean && (
                // Session 46 (Guy): a messy import can hide stray or stacked lines; start clean.
                <div className="check-clean">
                  <p>Hidden or stacked lines can cause this. Start clean: set every line to Construction, then pick the ones you need.</p>
                  <button
                    className="btn"
                    data-testid="all-to-construction"
                    title="Every line becomes Construction (ignored). Undo puts them back."
                    onClick={() => commit(shapes.map((s) => (roleOf(s) === 'construction' ? s : withRole(s, 'construction'))))}
                  >
                    All to Construction
                  </button>
                </div>
              )}
              {problems > 0 && (
                <div className="check-problems" data-testid="check-problems">
                  {groups.map((g, i) =>
                    g.items.length === 1 ? (
                      <p key={i} className="check bad" title="Click to select it and zoom to the spot" onClick={() => focusProblem(g.items[0])}>
                        <AlertTriangle size={14} />
                        {g.items[0].message}
                      </p>
                    ) : (
                      <div key={i} className="check bad check-group">
                        <AlertTriangle size={14} />
                        <div>
                          {g.items.length} lines: each{g.rest}
                          <div className="check-names">
                            {g.items.map((p) => (
                              <button key={p.shapeId} className="link" title="Select it and zoom to the spot" onClick={() => focusProblem(p)}>
                                {shapes.find((s) => s.id === p.shapeId)?.name ?? 'Line'}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    ),
                  )}
                </div>
              )}
              {problems === 0 && ps.length > 0 && (
                <dl className="check-grid">
                  <dt>Pieces</dt>
                  <dd>{ps.length}</dd>
                  {holes > 0 && (
                    <>
                      <dt>Cut-outs</dt>
                      <dd>{holes} welded</dd>
                    </>
                  )}
                  {seams > 0 && (
                    <>
                      <dt>Weld lines</dt>
                      <dd>
                        {seams}
                        {flats > 0 && <span className="sub"> · {flats} kept flat</span>}
                      </dd>
                    </>
                  )}
                  {clamps.length > 0 && (
                    <>
                      <dt>Clamps</dt>
                      <dd>
                        {clamps.length - clampHoles}
                        {clampHoles > 0 && <span className="sub"> · {clampHoles} hole{clampHoles > 1 ? 's' : ''}</span>}
                      </dd>
                    </>
                  )}
                  <dt>Weight</dt>
                  <dd title={weightNote(ps, thickness)} data-testid="draft-weight">
                    {fmtWeight(weightKg(ps, thickness))} <span className="sub">at {thickness} mm</span>
                  </dd>
                  {tidied && (
                    <>
                      <dt>Tidied</dt>
                      <dd className="sub" title="Outlines that touch were joined exactly at those points, and copies and tiny strays dropped. The lines on the board are unchanged.">
                        {tidied.replace(/^Tidied: /, '')}
                      </dd>
                    </>
                  )}
                </dl>
              )}
            </>
          );
        })()}
        <details className="check-help">
          <summary>How lines work</summary>
          <ul>
            <li>Every line is welded unless it's a Clamp or Construction.</li>
            <li>An outline inside an outline becomes a welded cut-out.</li>
            <li>Weld lines inside an outline quilt it; a closed one can keep its inside flat (untick Inflate).</li>
            <li>Clamp areas shape the plates on Inflate.</li>
            <li>Double-click an imported line to pick it out; Shift+double-click or drag a box for more; Delete removes.</li>
          </ul>
        </details>
      </section>

      </>)}

      <div className="panel-foot">
        <button className="btn primary big" disabled={!ok} onClick={onInflate} data-testid="go-inflate">
          Inflate <ArrowRight size={16} />
        </button>
      </div>
    </aside>
  );
}
