// The Shapes list as layers (session 30, Guy; KeyShot's scene tree and
// Illustrator's layers): one layer per line type, the lines inside it.
//  - Eyes: a layer's hides the whole type, a line's just that line. View
//    only: hidden lines still count when inflating. To keep a line in the
//    drawing but leave it out of the inflation, make it Construction.
//  - Every on/off choice is the same tick, no box (a box read as another
//    rectangle icon): faint grey off, lit on (Top orange, Bot yellow,
//    Inflate and Hole white), like the eye.
//  - Open, a layer's column names are labels for columns you can use, so
//    always lit. Collapsed, they become indicators: lit if any line in the
//    layer has it ticked (hidden lines too: they still inflate), faint if
//    none, so a closed Clamps layer still shows there's no top clamp.
//  - Each layer shows only its own columns: Inflate for welds; Top, Bot and
//    Hole for clamps.
//  - Drag a line within its layer to reorder it, or into another layer to
//    change its type (an open line can't be an Outline or a Clamp).

import { useState, type CSSProperties, type Ref } from 'react';
import { AlertTriangle, Check, ChevronDown, ChevronRight, Circle, Diamond, Egg, Ellipse, Eye, EyeOff, Hexagon, Octagon, Pentagon, PenTool, RectangleHorizontal, Slash, Spline, Square, SquareRoundCorner, SquaresUnite, Star, Triangle } from 'lucide-react';
import { PillIcon, TextIcon } from './icons';
import { useApp } from '../state/store';
import { boxHeight, boxWidth, fmt } from '../model/geometry';
import { clampHeld, displayName, shapeLook, isClosed, roleOf, shapeBox, withClampHeld, worldContours, ROLE_NAMES, type LineRole, type LookIcon, type Shape, type ShapeKind } from '../model/shapes';
import type { PieceReport } from '../model/pieces';
import { board } from '../editor/Editor2D';
import { canMoveTo, moveShapes, type TreeTarget } from '../model/treeMove';

const ICONS: Record<ShapeKind, (p: { size?: number; strokeWidth?: number }) => React.ReactNode> = {
  rect: RectangleHorizontal,
  circle: Circle,
  ellipse: Ellipse,
  polygon: Hexagon,
  triangle: Triangle,
  scalene: Triangle,
  diamond: Diamond,
  pill: PillIcon,
  body: Egg,
  star: Star,
  text: TextIcon,
  path: Spline,
  pen: PenTool,
  line: Slash,
};

type IconC = (p: { size?: number; strokeWidth?: number }) => React.ReactNode;
const LOOK_ICONS: Record<LookIcon, IconC> = {
  rect: RectangleHorizontal,
  square: Square,
  circle: Circle,
  ellipse: Ellipse,
  triangle: Triangle,
  diamond: Diamond,
  roundSquare: SquareRoundCorner,
  pill: PillIcon,
  pentagon: Pentagon,
  hexagon: Hexagon,
  octagon: Octagon,
  polygon: Hexagon,
};
const LOOKS = new Set<ShapeKind>(['rect', 'ellipse', 'circle', 'pill', 'diamond', 'triangle', 'scalene', 'polygon']);
/** The icon follows the shape's proportions (a square gets a square). */
const iconFor = (s: Shape): IconC =>
  s.built || (s.kind === 'path' && s.name === 'Built shape') ? SquaresUnite : LOOKS.has(s.kind) ? LOOK_ICONS[shapeLook(s).icon] : ICONS[s.kind];

const LAYERS: LineRole[] = ['outline', 'weld', 'clamp', 'construction'];
const LAYER_NAMES: Record<LineRole, string> = { outline: 'Outline', weld: 'Weld lines', clamp: 'Clamps', construction: 'Construction' };

/** Size text: a line's length, otherwise width × length. */
function sizeText(s: Shape): string {
  if (s.kind === 'line') {
    const [a, b] = worldContours(s)[0].pts;
    return `${fmt(Math.hypot(b[0] - a[0], b[1] - a[1]))} long`;
  }
  const b = shapeBox(s);
  return `${fmt(boxWidth(b))} × ${fmt(boxHeight(b))}`;
}

/** The one tick used for every on/off column. */
function Box({ on, onToggle, title, disabled, testId }: { on: boolean; onToggle: () => void; title: string; disabled?: boolean; testId?: string }) {
  return (
    <button
      className={`box${on ? ' on' : ''}`}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      title={title}
      aria-pressed={on}
      data-testid={testId}
    >
      <Check size={15} strokeWidth={3.4} />
    </button>
  );
}

type Drop = TreeTarget;

function loadCollapsed(): LineRole[] {
  try {
    return JSON.parse(localStorage.getItem('simflate.treeCollapsed') ?? '[]');
  } catch {
    return [];
  }
}

export function ShapeTree({ report, listRef, style }: { report: PieceReport; listRef: Ref<HTMLDivElement>; style?: CSSProperties }) {
  const shapes = useApp((s) => s.shapes);
  const selected = useApp((s) => s.selected);
  const hiddenRoles = useApp((s) => s.hiddenRoles);
  const { select, commit } = useApp.getState();
  const [collapsed, setCollapsed] = useState<LineRole[]>(loadCollapsed);
  const [drag, setDrag] = useState<string[] | null>(null);
  const [drop, setDrop] = useState<Drop | null>(null);

  const toggleCollapsed = (r: LineRole) => {
    const next = collapsed.includes(r) ? collapsed.filter((x) => x !== r) : [...collapsed, r];
    setCollapsed(next);
    try {
      localStorage.setItem('simflate.treeCollapsed', JSON.stringify(next));
    } catch {
      /* private window: just not remembered */
    }
  };
  const setOne = (id: string, f: (s: Shape) => Shape) => commit(shapes.map((s) => (s.id === id ? f(s) : s)));
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const shown = (s: Shape) => !s.hidden && !hiddenRoles.includes(roleOf(s));

  // Dragging: the selection if the row is in it, otherwise just that row.
  const canDrop = (layer: LineRole) => !!drag && canMoveTo(shapes, drag, layer);
  const doDrop = (target: Drop) => {
    if (!drag) return;
    const r = moveShapes(shapes, drag, target);
    if (!r) return;
    commit(r.shapes);
    select(r.moved);
  };
  const endDrag = () => {
    setDrag(null);
    setDrop(null);
  };

  return (
    <div className="shape-tree" ref={listRef} style={style} role="tree" onDragEnd={endDrag}>
      {LAYERS.map((layer) => {
        const rows = [...shapes].reverse().filter((s) => roleOf(s) === layer);
        if (!rows.length && !(drag && canDrop(layer))) return null;
        const open = !collapsed.includes(layer);
        const layerHidden = hiddenRoles.includes(layer);
        const layerProblems = report.problems.filter((p) => rows.some((s) => s.id === p.shapeId));
        const into = drop && 'layer' in drop && drop.layer === layer;
        return (
          <div key={layer} className={`tree-layer t-${layer}`} role="group">
            <div
              className={`tree-head${into ? ' drop-into' : ''}`}
              data-layer={layer}
              onDragOver={(e) => {
                if (!canDrop(layer)) return;
                e.preventDefault();
                setDrop({ layer });
              }}
              onDrop={(e) => {
                e.preventDefault();
                doDrop({ layer });
                endDrag();
              }}
            >
              <span className="status">
                {!open && layerProblems.length > 0 && (
                  <span className="warn-badge" title={layerProblems.map((p) => p.message).join('\n')}>
                    <AlertTriangle size={9} strokeWidth={2.4} />
                  </span>
                )}
              </span>
              <button className="caret" onClick={() => toggleCollapsed(layer)} title={open ? 'Collapse' : 'Expand'}>
                {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              </button>
              <button
                className={`eye${layerHidden ? ' off' : ''}`}
                onClick={() => useApp.getState().toggleRole(layer)}
                title={
                  layer === 'construction'
                    ? layerHidden
                      ? 'Show construction lines on the board'
                      : 'Hide construction lines on the board (they never count when inflating)'
                    : layerHidden
                      ? `Show ${LAYER_NAMES[layer].toLowerCase()} on the board`
                      : `Hide ${LAYER_NAMES[layer].toLowerCase()} on the board. View only: they still count when inflating (Construction leaves a line out)`
                }
                data-testid={`eye-${layer}`}
              >
                {layerHidden ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
              <button
                className="layer-name"
                onClick={() => !layerHidden && select(rows.filter(shown).map((s) => s.id))}
                title={`Select every ${ROLE_NAMES[layer].toLowerCase()} line`}
              >
                {LAYER_NAMES[layer]} <span className="count">{rows.length}</span>
              </button>
              {layer === 'clamp' ? (
                <>
                  <span className={`col side-top${open || rows.some((s) => clampHeld(s).top) ? ' lit' : ''}`} title="Held by the top plate (lit: at least one clamp here is on it)">Top</span>
                  <span className={`col side-bottom${open || rows.some((s) => clampHeld(s).bottom) ? ' lit' : ''}`} title="Held by the bottom plate (lit: at least one clamp here is on it)">Bot</span>
                  <span className={`col${open || rows.some((s) => s.clampHole) ? ' lit' : ''}`} title="A hole: cut out of the plates it's ticked for (clamp areas without it join together). Lit: at least one hole here">Hole</span>
                </>
              ) : layer === 'weld' ? (
                <>
                  <span />
                  <span />
                  <span className={`col${open || rows.some((s) => isClosed(s) && !s.flat) ? ' lit' : ''}`} title="Closed weld loops: ticked inflates, unticked keeps the inside flat (light red on the board). Lit: at least one loop here inflates">Inflate</span>
                </>
              ) : layer === 'construction' ? (
                <span className="col note" title="Construction lines stay in the drawing but never count when inflating">not inflated</span>
              ) : (
                <>
                  <span />
                  <span />
                  <span />
                </>
              )}
              <span />
            </div>
            {open &&
              rows.map((s) => {
                const Icon = iconFor(s);
                const probs = report.problems.filter((p) => p.shapeId === s.id);
                const visible = shown(s);
                const held = clampHeld(s);
                const closed = isClosed(s);
                const d = drop && 'id' in drop && drop.id === s.id ? drop.pos : null;
                return (
                  <div
                    key={s.id}
                    role="treeitem"
                    aria-selected={selected.includes(s.id)}
                    className={`tree-row${selected.includes(s.id) ? ' on' : ''}${visible ? '' : ' hidden'}${d ? ` drop-${d}` : ''}${drag?.includes(s.id) ? ' dragging' : ''}`}
                    draggable
                    data-shape-id={s.id}
                    onDragStart={(e) => {
                      const ids = selected.includes(s.id) ? selected : [s.id];
                      setDrag(ids);
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', ids.join(','));
                    }}
                    onDragOver={(e) => {
                      if (!drag || drag.includes(s.id) || !canDrop(layer)) return;
                      e.preventDefault();
                      const r = e.currentTarget.getBoundingClientRect();
                      setDrop({ id: s.id, pos: e.clientY < r.top + r.height / 2 ? 'before' : 'after' });
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (drop && 'id' in drop) doDrop(drop);
                      endDrag();
                    }}
                    onClick={(e) => visible && select(e.shiftKey ? [...new Set([...selected, s.id])] : [s.id])}
                  >
                    <span className="status">
                      {probs.length > 0 && (
                        <button
                          className="warn-badge"
                          title={`${probs.map((p) => p.message).join('\n')}\n(click to zoom to it)`}
                          onClick={(e) => {
                            stop(e);
                            select([s.id]);
                            const at = probs.find((p) => p.at)?.at;
                            if (at) board.focus?.(at);
                          }}
                          data-testid="row-problem"
                        >
                          <AlertTriangle size={9} strokeWidth={2.4} />
                        </button>
                      )}
                    </span>
                    <span className="guide" />
                    <button
                      className={`eye${s.hidden ? ' off' : ''}${layerHidden ? ' dim' : ''}`}
                      onClick={(e) => {
                        stop(e);
                        setOne(s.id, (x) => ({ ...x, hidden: x.hidden ? undefined : true }));
                        if (!s.hidden) select(selected.filter((id) => id !== s.id));
                      }}
                      title={s.hidden ? 'Show this line on the board' : layer === 'construction' ? 'Hide this line on the board' : 'Hide this line on the board. View only: it still counts when inflating (make it Construction to leave it out)'}
                      data-testid="row-eye"
                    >
                      {s.hidden ? <EyeOff size={13} /> : <Eye size={13} />}
                    </button>
                    <span className="name" title={displayName(s)}>
                      <Icon size={13} strokeWidth={1.6} />
                      <span>{displayName(s)}</span>
                    </span>
                    {layer === 'clamp' ? (
                      <>
                        {(['top', 'bottom'] as const).map((pl) => (
                          <span key={pl} className={`c side-${pl}`}>
                            <Box
                              on={held[pl]}
                              disabled={held[pl] && !held[pl === 'top' ? 'bottom' : 'top']}
                              onToggle={() => setOne(s.id, (x) => withClampHeld(x, pl, !held[pl]))}
                              title={held[pl] ? `On the ${pl} plate. Click to take it off (it must be on one)` : `Not on the ${pl} plate. Click to put it on`}
                              testId={`cell-${pl}`}
                            />
                          </span>
                        ))}
                        <span className="c">
                          <Box
                            on={!!s.clampHole}
                            onToggle={() => setOne(s.id, (x) => ({ ...x, clampHole: x.clampHole ? undefined : true }))}
                            title={s.clampHole ? 'A hole, cut out of its plates. Click to make it a clamp area again' : 'A clamp area. Tick to make it a hole cut out of its plates (e.g. a ring clamp)'}
                            testId="cell-hole"
                          />
                        </span>
                      </>
                    ) : (
                      <>
                        <span />
                        <span />
                        <span className="c">
                          {layer === 'weld' && closed && (
                            <Box
                              on={!s.flat}
                              onToggle={() => setOne(s.id, (x) => ({ ...x, flat: x.flat ? undefined : true }))}
                              title={s.flat ? 'Not inflated: the inside stays flat (light red on the board). Tick to inflate it' : 'Inflates. Untick to keep the inside flat (a sealed, laser-welded area)'}
                              testId="cell-inflate"
                            />
                          )}
                        </span>
                      </>
                    )}
                    <span className="size" title={layer === 'construction' ? undefined : `${sizeText(s)} mm`}>
                      {layer === 'construction' ? '' : sizeText(s)}
                    </span>
                  </div>
                );
              })}
          </div>
        );
      })}
    </div>
  );
}
