// Draw in 3D (Simflate 2.0): the 2D / 3D switch, the solid tools on the
// left, the numbers bar along the top and the Solids panel on the right.

import { AlignEndHorizontal, AlertTriangle, Check, Link, Unlink, ArrowRight, ArrowUpFromLine, Box, ChevronDown, ChevronRight, Cone, Copy, Cylinder, Download, Eye, EyeOff, MousePointer2, Pyramid, Slash, Trash2 } from 'lucide-react';
import { AlignCentre3D, DimsEye, Ball3D, Plane3D, Polyhedron3D, Prism3D } from './icons3d';
import { SqueezeBar } from './squeeze';
import { useApp } from '../state/store';
import { parsePick, pickKey, solids, type PickKey, solidsOfPick, useSolids, type Dim, type PickFilter } from '../state/solids';
import { bodyBox, bodyOfPlane, movedBody, scaledBody, type Body } from '../model/bodies';
import { checkSolids, STIFF_HELD, stiffOf, panelType, type PanelType, edgeKey, edgesOf, MAX_FACES, MAX_INFLATING, MAX_SIDES, MIN_ROUND_SIDES, POLY_FACES, scaled, simplifyLoop, solidGeom, type Solid, type SolidCheck, type V3 } from '../model/solids';
import { importSetFromFile } from '../model/import3d';
import { openImport3d } from './Import3DDialog';
import { canReadSkp } from '../io/skp';
import { buildPieces } from '../model/pieces';
import { NumField, Segmented, Select } from './controls';
import { BALL_METHODS, ballMethod } from '../editor/ballMethods';
import { Fragment, useEffect, useRef, useState } from 'react';
import { FitViewButton } from './FitViewButton';
import { useView3d } from '../state/view3d';
import { ExportTab, PanelTabs } from './ExportTab';
import { useFitColumn } from './fitColumn';
import { STAINLESS_DENSITY, fmtWeight } from '../model/weight';
import { flat, useFlat, viewKey } from '../state/flat';
import { FlatWizard, exportFlatDxf, useFlatTip } from './FlatWizard';
import { unfold } from '../model/unfold';
import { saveAsChoice } from '../io/files';

/** A tool icon: lucide's or our own 3D ones (icons3d). */
type Icon3D = React.ComponentType<{ size?: number; strokeWidth?: number }>;

/** Flat / solid drawing: two drawings in one project, the switch flips between them. */
export function DimSwitch() {
  const dim = useSolids((s) => s.dim);
  return (
    <Segmented
      small
      value={dim}
      onChange={(v: Dim) => solids.setDim(v)}
      options={[
        { value: '2d', label: '2D', title: 'Flat drawing: two welded sheets' },
        { value: '3d', label: '3D', title: 'Solid drawing: closed shapes of flat panels, every edge welded' },
      ]}
    />
  );
}


function pickSolidFile() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = `.stl,.obj,.step,.stp,.iges,.igs,.3mf,.ply,.glb,.gltf${canReadSkp() ? ',.skp' : ''}`;
  input.onchange = async () => {
    const f = input.files?.[0];
    if (!f) return;
    try {
      openImport3d(await importSetFromFile(f.name, await f.arrayBuffer()));
    } catch (e) {
      useApp.getState().showToast(`${f.name}: could not be read (${e instanceof Error ? e.message : String(e)})`);
    }
  };
  input.click();
}

/** Push the 2D outlines (the picked ones, or all) out into solids. */
function fromFlat() {
  const app = useApp.getState();
  const shapes = app.selected.length ? app.shapes.filter((s) => app.selected.includes(s.id)) : app.shapes;
  const { pieces } = buildPieces(shapes);
  if (!pieces.length) {
    app.showToast('Draw or pick a closed outline in 2D first, then press From 2D here.');
    return;
  }
  for (const p of pieces) {
    const loop = simplifyLoop(p.outer as [number, number][], p.outer.length > 40 ? 16 : 22);
    let cx = 0;
    let cy = 0;
    for (const [x, y] of loop) {
      cx += x / loop.length;
      cy += y / loop.length;
    }
    const outline = loop.map(([x, y]) => [x - cx, y - cy] as [number, number]);
    const xs = outline.map((q) => q[0]);
    const ys = outline.map((q) => q[1]);
    solids.add('extrude', { outline, x: Math.round(cx), y: Math.round(cy), l: Math.max(...xs) - Math.min(...xs), w: Math.max(...ys) - Math.min(...ys), h: 100 });
  }
  app.showToast(`${pieces.length} outline${pieces.length > 1 ? 's' : ''} pushed out 100 mm (curves made of flat panels). Undo takes it back.`);
}

export function SolidTools() {
  const fitRef = useFitColumn<HTMLElement>();
  const tool = useSolids((s) => s.tool);
  // Shape tools: pick, then drag on the floor or click once to type sizes (like 2D).
  const add = (kind: 'box' | 'prism' | 'pyramid' | 'polyhedron' | 'cylinder' | 'cone' | 'ball' | 'plane') => () => solids.setTool(tool === kind ? 'select' : kind);
  const btn = (id: string, Icon: Icon3D, label: string, title: string, onClick: () => void, on = false) => (
    <button key={id} className={`tool${on ? ' on' : ''}`} onClick={onClick} title={title} data-testid={`tool3d-${id}`}>
      <Icon size={22} strokeWidth={1.5} />
      <span className="tool-label">{label}</span>
    </button>
  );
  return (
    <nav className="palette" aria-label="Solid tools" ref={fitRef}>
      <div className="palette-dim"><DimSwitch /></div>
      {btn('import', Download, 'Import', `Import a model: STL, OBJ, STEP, IGES, 3MF, PLY, glTF${canReadSkp() ? ' or SketchUp (.skp)' : ''} (mm). Say what each part is: Inflate, Rigid or Construction. Or copy in SketchUp and press ${/Mac/.test(navigator.platform || navigator.userAgent) ? 'Cmd' : 'Ctrl'}+V here.`, pickSolidFile)}
      {btn('select', MousePointer2, 'Select', 'Select (V)', () => solids.setTool('select'), tool === 'select')}
      <h3>Draw</h3>
      <div className="tool-grid">
        {btn('line', Slash, 'Line', 'Line on a face: Rigid (held in place, sets a crease in a vacuum dip) or Construction (a dashed reference, ignored when inflating)', () => solids.setTool(tool === 'rigidLine' ? 'select' : 'rigidLine'), tool === 'rigidLine')}
        {btn('plane', Plane3D, 'Plane', 'Plane: a flat sheet on the floor (a clamp plate to start with; make it Construction in the tree). Drag corner to corner, or click once to type its size. With a panel picked: a plane offset off that panel', add('plane'), tool === 'plane')}
        {btn('from2d', ArrowUpFromLine, 'From 2D', 'Push the 2D outlines (the picked ones, or all) out into solids', fromFlat)}
        {btn('prism', Prism3D, 'Prism', 'Prism: drag out from the centre (arrow keys: sides), or click once to type sides and size', add('prism'), tool === 'prism')}
        {btn('pyramid', Pyramid, 'Pyramid', 'Pyramid: drag out from the centre (arrow keys: sides), or click once to type sides, size and top', add('pyramid'), tool === 'pyramid')}
        {btn('cylinder', Cylinder, 'Cylinder', 'Cylinder: smooth sides, one curved sheet with no seams down it. Drag out from the centre (arrow keys: sides), or click once to type sides (12 to 64) and size', add('cylinder'), tool === 'cylinder')}
        {btn('cone', Cone, 'Cone', 'Cone: smooth sides, one curved sheet. Drag out from the centre, or click once to type sides (12 to 64), size and top for a cut-off cone', add('cone'), tool === 'cone')}
        {btn('ball', Ball3D, 'Ball', 'Ball: the flat panels a stainless ball is cut from before it inflates. Drag out from the centre, or click once to pick how it is cut (circles, drum, rings, world map, quarters, tennis ball, football, geodesic) and type its size', add('ball'), tool === 'ball')}
        {btn('box', Box, 'Box', 'Box: drag corner to corner on the floor, or click once to type length, width and height', add('box'), tool === 'box')}
        {btn('polyhedron', Polyhedron3D, 'Polyhedron', 'Polyhedron: drag out from the centre (arrow keys: 4, 6, 8, 12 or 20 faces), or click once to type', add('polyhedron'), tool === 'polyhedron')}
      </div>
    </nav>
  );
}

/** Numbers along the top: the picked solid's place and size, and the Pick filter. */
/** The 3D top bar: size fields, then Pick and Fit at the right. The fields
 *  move to a row of their own only when they really do not fit (measured). */
export function SolidTopRow() {
  return (
    <SqueezeBar className="controlbar-row solid-row">
      <SolidBar />
      <FaceStyle />
      <SolidPick />
      <FitViewButton />
    </SqueezeBar>
  );
}

function SolidBar() {
  const list = useSolids((s) => s.solids);
  const picked = useSolids((s) => s.picked);
  const ids = solidsOfPick(picked);
  const s = ids.length === 1 ? list.find((q) => q.id === ids[0]) : undefined;
  const bodies = useSolids((q) => q.bodies);
  const body = !s && ids.length === 1 ? bodies.find((q) => q.id === ids[0]) : undefined;
  const set = (patch: Partial<Solid>) => s && solids.update(s.id, patch);
  const lock = useApp((q) => q.lockProportions);
  // The flat pattern wizard's step tip takes the hint line (Guy, s57).
  const tip = useFlatTip();
  // One size typed: with the chain linked all three scale together.
  const sizeTo = (axis: 'l' | 'w' | 'h', v: number) => {
    if (!s || !(v > 0)) return;
    const k = v / s[axis];
    if (lock) set(scaled(s, k, k, k));
    else set(scaled(s, axis === 'l' ? k : 1, axis === 'w' ? k : 1, axis === 'h' ? k : 1));
  };
  return (
    <div className="controlbar">
      {tip ? (
        <span className="cb-title muted" data-testid="flat-step">{tip}</span>
      ) : s ? (
        <>
          <span className="cb-title s3-name">{s.name}</span>
          <NumField label="X" unit="" digits={2} width={64} title="mm" value={s.x} onCommit={(v) => set({ x: v })} step={1} testId="s3-x" />
          <NumField label="Y" digits={2} width={64} value={s.y} onCommit={(v) => set({ y: v })} step={1} testId="s3-y" />
          <NumField label="Turn" unit="°" digits={1} disabled={!!s.q} title={s.q ? 'Tilted: turn it with the rings on the board' : 'Turned about the vertical, anticlockwise from above (or drag the rings on the board; Shift: 15° steps)'} value={s.q ? 0 : s.rot ?? 0} width={44} onCommit={(v) => set({ rot: ((((v % 360) + 360) % 360) || undefined) })} step={1} testId="s3-rot" />
          <span className="cb-sep" />
          {s.kind === 'polyhedron' ? (
            <>
              <NumField label="Size" digits={2} width={64} title="Across, corner to corner" value={s.l} min={10} onCommit={(v) => set({ l: v })} step={1} testId="s3-size" />
              <span className="cb-label">Faces</span>
              <Segmented small value={String(s.faces)} onChange={(v) => set({ faces: Number(v) })} options={POLY_FACES.map((n) => ({ value: String(n), label: String(n) }))} />
            </>
          ) : (
            <>
              <NumField label="L" unit="" digits={2} width={64} title="Length (x), mm" value={s.l} min={1} onCommit={(v) => sizeTo('l', v)} step={1} testId="s3-l" />
              <NumField label="W" unit="" digits={2} width={64} title="Width (y), mm" value={s.w} min={1} onCommit={(v) => sizeTo('w', v)} step={1} testId="s3-w" />
              <NumField label="H" digits={2} width={64} title="Height (z)" value={s.h} min={1} onCommit={(v) => sizeTo('h', v)} step={1} testId="s3-h" />
              <button
                className={`icon-btn${lock ? ' on' : ''}`}
                onClick={() => useApp.getState().setLock(!lock)}
                title={lock ? 'Length, width and height linked: typing one scales all three' : 'Unlinked: each size changes on its own'}
                data-testid="s3-lock"
              >
                {lock ? <Link size={17} /> : <Unlink size={17} />}
              </button>
              <span className="s3-scale-f"><NumField label="Scale" unit="%" digits={0} width={44} title="Scale the whole solid by this much (100 keeps it), like SketchUp's Scale typed in" value={100} min={1} onCommit={(v) => v > 0 && v !== 100 && set(scaled(s, v / 100, v / 100, v / 100))} step={1} testId="s3-scale" /></span>
              {(s.kind === 'prism' || s.kind === 'pyramid') && (() => {
                const lo = s.soft?.length ? MIN_ROUND_SIDES : 3;
                return <NumField label="Sides" unit="" digits={0} title={s.soft?.length ? `Smooth sides: ${MIN_ROUND_SIDES} to ${MAX_SIDES}` : `3 to ${MAX_SIDES}`} value={s.sides} min={lo} max={MAX_SIDES} width={36} onCommit={(v) => set({ sides: Math.round(Math.min(MAX_SIDES, Math.max(lo, v))) })} step={1} testId="s3-sides" />;
              })()}
              {s.kind === 'ball' && (
                <span title="How the ball is cut from flat sheet">
                  <Select value={s.method ?? 'drum'} options={BALL_METHODS.filter((m) => !m.retired || m.id === s.method).map((m) => ({ value: m.id, label: m.name }))} onChange={(v) => { const m = BALL_METHODS.find((x) => x.id === v)!; set({ method: v, ...m.start, h: m.tall ? Math.round(s.l * m.tall) : s.l }); }} testId="s3-ball-method" />
                </span>
              )}
              {s.kind === 'ball' && ballMethod(s).fields.map((f) => {
                const raw = (s[f.key] as number | undefined) ?? 0;
                const k = f.pct ? 100 : 1;
                return <NumField key={f.key} label={f.label} unit={f.unit} digits={0} title={f.title} value={Math.round(raw * k)} min={f.lo} max={f.hi} width={36} onCommit={(v) => { const c = Math.min(f.hi, Math.max(f.lo, v)); set({ [f.key]: f.pct ? c / 100 : Math.round(c) } as Partial<Solid>); }} step={1} testId={`s3-ball-${f.key}`} />;
              })}
              {s.kind === 'pyramid' && <NumField label="Top" unit="%" digits={0} title="Top size, as a share of the base: 0 makes a point" value={Math.round(s.top * 100)} min={0} max={95} width={36} onCommit={(v) => set({ top: Math.min(0.95, Math.max(0, v / 100)) })} step={1} testId="s3-top" />}
            </>
          )}
        </>
      ) : body ? (
        <BodyFields b={body} lock={lock} />
      ) : ids.length > 1 && picked.every((k) => !k.includes(':')) ? (
        <ManyFields ids={ids} />
      ) : (
        <span className="cb-title muted">{list.length ? 'Pick a solid to type its size' : 'No solids yet'}</span>
      )}
    </div>
  );
}

/** Several items picked (s66): scale them together, and line them up (like 2D). */
function ManyFields({ ids }: { ids: string[] }) {
  const [open, setOpen] = useState(false);
  const centre = () => solids.alignMany(ids, 'all', 0);
  const AXES: { axis: 0 | 1 | 2; name: string; ends: [string, string, string] }[] = [
    { axis: 0, name: 'X', ends: ['Left', 'Centre', 'Right'] },
    { axis: 1, name: 'Y', ends: ['Front', 'Centre', 'Back'] },
    { axis: 2, name: 'Z', ends: ['Bottom', 'Centre', 'Top'] },
  ];
  return (
    <>
      <span className="cb-title s3-name">{ids.length} items</span>
      <span className="s3-scale-f">
        <NumField label="Scale" unit="%" digits={0} width={44} title="Scale them all together about their shared middle (100 keeps them)" value={100} min={1} onCommit={(v) => v > 0 && v !== 100 && solids.scaleMany(ids, v / 100)} step={1} testId="m3-scale" />
      </span>
      <span className="cb-sep" />
      <div className="cb-align" role="group" aria-label="Align">
        <button className="icon-btn" onClick={centre} title="Align centres: X, Y and Z" data-testid="m3-align-centre">
          <AlignCentre3D size={18} strokeWidth={1.4} />
        </button>
        <button className="icon-btn" onClick={() => solids.alignMany(ids, 2, -1)} title="Align bottoms (Z)" data-testid="m3-align-bottom">
          <AlignEndHorizontal size={15} strokeWidth={1.6} />
        </button>
        <span className="align-more">
          <button className={`icon-btn${open ? ' on' : ''}`} onClick={() => setOpen(!open)} title="More ways to align" data-testid="m3-align-more">
            <ChevronDown size={14} />
          </button>
          {open && (
            <>
              <div className="align-menu-catch" onPointerDown={() => setOpen(false)} />
              <div className="align-menu" role="menu">
                {AXES.map((a) => (
                  <div className="align-row" key={a.name}>
                    <span>{a.name}</span>
                    {a.ends.map((e, i) => (
                      <button
                        key={e}
                        className="btn small"
                        onClick={() => {
                          solids.alignMany(ids, a.axis, (i - 1) as -1 | 0 | 1);
                          setOpen(false);
                        }}
                        data-testid={`m3-align-${a.name}-${i}`}
                      >
                        {e}
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            </>
          )}
        </span>
      </div>
    </>
  );
}

/** A Rigid (clamp) or Construction item's place and size (Guy, s66): the
 *  middle of its box on the floor plan, its bottom, and the box's sizes.
 *  Sizes and Scale stretch it about that point; it does not turn. */
function BodyFields({ b, lock }: { b: Body; lock: boolean }) {
  if (b.plane) return <PlaneFields b={b} lock={lock} />;
  const bx = bodyBox(b);
  const at: V3 = [(bx.lo[0] + bx.hi[0]) / 2, (bx.lo[1] + bx.hi[1]) / 2, bx.lo[2]];
  const size: V3 = [bx.hi[0] - bx.lo[0], bx.hi[1] - bx.lo[1], bx.hi[2] - bx.lo[2]];
  const move = (i: number, v: number) => {
    const d: V3 = [0, 0, 0];
    d[i] = v - at[i];
    if (d[i]) solids.updateBody(b.id, movedBody(b, d));
  };
  const stretch = (k: V3) => solids.updateBody(b.id, scaledBody(b, k, at));
  const sizeTo = (i: number, v: number) => {
    if (!(v > 0)) return;
    // A flat item (no size along an axis) keeps that axis.
    if (size[i] < 1e-6) return;
    const r = v / size[i];
    stretch(lock ? [size[0] > 1e-6 ? r : 1, size[1] > 1e-6 ? r : 1, size[2] > 1e-6 ? r : 1] : (i === 0 ? [r, 1, 1] : i === 1 ? [1, r, 1] : [1, 1, r]));
  };
  const flat = (i: number) => size[i] < 1e-6;
  return (
    <>
      <span className="cb-title s3-name">{b.name}</span>
      <NumField label="X" unit="" digits={2} width={64} title="Middle of its box (x), mm" value={at[0]} onCommit={(v) => move(0, v)} step={1} testId="b3-x" />
      <NumField label="Y" unit="" digits={2} width={64} title="Middle of its box (y), mm" value={at[1]} onCommit={(v) => move(1, v)} step={1} testId="b3-y" />
      <NumField label="Z" digits={2} width={64} title="Its bottom (z)" value={at[2]} onCommit={(v) => move(2, v)} step={1} testId="b3-z" />
      <span className="cb-sep" />
      {(['L', 'W', 'H'] as const).map((n, i) => (
        <NumField key={n} label={n} unit={i === 2 ? 'mm' : ''} digits={2} width={64} title={flat(i) ? 'Flat this way: no size to change' : ['Length (x)', 'Width (y)', 'Height (z)'][i]} value={size[i]} min={flat(i) ? 0 : 1} onCommit={(v) => sizeTo(i, v)} step={1} testId={`b3-${n.toLowerCase()}`} />
      ))}
      <button className={`icon-btn${lock ? ' on' : ''}`} onClick={() => useApp.getState().setLock(!lock)} title={lock ? 'Length, width and height linked: typing one scales all three' : 'Unlinked: each size changes on its own'} data-testid="b3-lock">
        {lock ? <Link size={17} /> : <Unlink size={17} />}
      </button>
      <span className="s3-scale-f">
        <NumField label="Scale" unit="%" digits={0} width={44} title="Scale it by this much (100 keeps it)" value={100} min={1} onCommit={(v) => v > 0 && v !== 100 && stretch([v / 100, v / 100, v / 100])} step={1} testId="b3-scale" />
      </span>
    </>
  );
}

/** A Plane's place and its own size (s66): L and W along its own edges,
 *  even tilted off a face; it grows from its middle. Lines on it stay put. */
function PlaneFields({ b, lock }: { b: Body; lock: boolean }) {
  const p = b.plane!;
  const bx = bodyBox(b);
  const at: V3 = [p.o[0], p.o[1], bx.lo[2]];
  const move = (i: number, v: number) => {
    const d: V3 = [0, 0, 0];
    d[i] = v - at[i];
    if (d[i]) solids.updateBody(b.id, movedBody(b, d));
  };
  const size = (l: number, w: number) => l >= 1 && w >= 1 && solids.updateBody(b.id, bodyOfPlane(b, { ...p, l, w }));
  const sizeTo = (i: 0 | 1, v: number) => {
    if (!(v >= 1)) return;
    const r = v / (i ? p.w : p.l);
    if (lock) size(p.l * r, p.w * r);
    else size(i ? p.l : v, i ? v : p.w);
  };
  return (
    <>
      <span className="cb-title s3-name">{b.name}</span>
      <NumField label="X" unit="" digits={2} width={64} title="Its middle (x), mm" value={at[0]} onCommit={(v) => move(0, v)} step={1} testId="b3-x" />
      <NumField label="Y" unit="" digits={2} width={64} title="Its middle (y), mm" value={at[1]} onCommit={(v) => move(1, v)} step={1} testId="b3-y" />
      <NumField label="Z" digits={2} width={64} title="Its lowest point (z), mm" value={at[2]} onCommit={(v) => move(2, v)} step={1} testId="b3-z" />
      <span className="cb-sep" />
      <NumField label="L" unit="" digits={2} width={64} title="Length along its own edge, mm" value={p.l} min={1} onCommit={(v) => sizeTo(0, v)} step={1} testId="b3-l" />
      <NumField label="W" digits={2} width={64} title="Width along its own edge, mm" value={p.w} min={1} onCommit={(v) => sizeTo(1, v)} step={1} testId="b3-w" />
      <button className={`icon-btn${lock ? ' on' : ''}`} onClick={() => useApp.getState().setLock(!lock)} title={lock ? 'Length and width linked: typing one scales both' : 'Unlinked: each size changes on its own'} data-testid="b3-lock">
        {lock ? <Link size={17} /> : <Unlink size={17} />}
      </button>
      <span className="s3-scale-f">
        <NumField label="Scale" unit="%" digits={0} width={44} title="Scale it by this much (100 keeps it)" value={100} min={1} onCommit={(v) => v > 0 && v !== 100 && size((p.l * v) / 100, (p.w * v) / 100)} step={1} testId="b3-scale" />
      </span>
    </>
  );
}

/** X-ray (Guy, s66): see through the panels, colours kept, like SketchUp. */
// Face style (Guy, s66, after SketchUp's Styles toolbar): two cube icons,
// Shaded and X-ray, drawn from a slightly turned iso view so the edges
// behind the X-ray cube show beside the front ones.
const CUBE = (() => {
  const a = (35 * Math.PI) / 180;
  const e = (28 * Math.PI) / 180;
  const d = [Math.cos(e) * Math.sin(a), -Math.cos(e) * Math.cos(a), Math.sin(e)];
  const r = [Math.cos(a), Math.sin(a), 0];
  const u = [d[1] * r[2] - d[2] * r[1], d[2] * r[0] - d[0] * r[2], d[0] * r[1] - d[1] * r[0]];
  const pts: [number, number][] = [];
  for (let i = 0; i < 8; i++) {
    const v = [i & 1 ? 1 : -1, i & 2 ? 1 : -1, i & 4 ? 1 : -1];
    const dot = (q: number[]) => v[0] * q[0] + v[1] * q[1] + v[2] * q[2];
    pts.push([11 + dot(r) * 5.6, 11 - dot(u) * 5.6]);
  }
  const P = (i: number) => pts[i].map((x) => x.toFixed(2)).join(',');
  // Faces: corners in order, normal axis and sign, shade.
  const faces: { c: number[]; n: [number, number] }[] = [
    { c: [4, 5, 7, 6], n: [2, 1] },
    { c: [0, 1, 5, 4], n: [1, -1] },
    { c: [1, 3, 7, 5], n: [0, 1] },
    { c: [0, 2, 3, 1], n: [2, -1] },
    { c: [2, 6, 7, 3], n: [1, 1] },
    { c: [0, 4, 6, 2], n: [0, -1] },
  ];
  const seen = (f: { n: [number, number] }) => d[f.n[0]] * f.n[1] > 0;
  const shade: Record<string, number> = { '2': 0.75, '1': 0.45, '0': 0.25 };
  const front = faces.filter(seen).map((f) => ({ d: `M${f.c.map(P).join('L')}Z`, o: shade[f.n[0]] }));
  const edges: { d: string; back: boolean }[] = [];
  for (let i = 0; i < 8; i++)
    for (const bit of [1, 2, 4]) {
      const j = i | bit;
      if (j === i) continue;
      const on = faces.filter((f) => f.c.includes(i) && f.c.includes(j));
      edges.push({ d: `M${P(i)}L${P(j)}`, back: !on.some(seen) });
    }
  return { front, edges };
})();

function CubeIcon({ xray }: { xray: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 22 22" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round" aria-hidden="true">
      {CUBE.front.map((f, i) => (
        <path key={i} d={f.d} fill="currentColor" fillOpacity={xray ? f.o * 0.35 : f.o} stroke="none" />
      ))}
      {CUBE.edges.filter((e) => xray || !e.back).map((e, i) => (
        <path key={i} d={e.d} strokeOpacity={e.back ? 0.75 : 1} />
      ))}
    </svg>
  );
}

function FaceStyle() {
  const on = useView3d((s) => s.xray);
  const dims = useView3d((s) => s.dims);
  const set = (x: boolean) => useView3d.getState().setXray(x);
  return (
    <span className="face-style" role="radiogroup" aria-label="Face style">
      <button className={`icon-btn${on ? '' : ' on'}`} role="radio" aria-checked={!on} onClick={() => set(false)} title="Shaded: solid panels" data-testid="s3-shaded">
        <CubeIcon xray={false} />
      </button>
      <button className={`icon-btn${on ? ' on' : ''}`} role="radio" aria-checked={on} onClick={() => set(true)} title="X-ray: see through the panels (colours kept), edges behind them show" data-testid="s3-xray">
        <CubeIcon xray />
      </button>
      <button className={`icon-btn${dims ? ' on' : ''}`} aria-pressed={dims} onClick={() => useView3d.getState().setDims(!dims)} title={dims ? 'Dimensions on: the picked item shows its sizes, click one to type (click to hide)' : 'Dimensions off (click to show)'} data-testid="s3-dims">
        <DimsEye off={!dims} />
      </button>
    </span>
  );
}

/** Pick filter: its own place at the top bar's right, before Fit, so the size fields never push it off. */
export function SolidPick() {
  const filter = useSolids((s) => s.filter);
  // The flat pattern wizard picks faces and edges its own way: the filter has
  // no say there, so it steps aside (Guy, s57: it looked greyed yet changed).
  const wizard = useFlat((s) => !!s.editing);
  if (wizard) return null;
  return (
    <div className="solid-pick">
      <span className="cb-label sq-word">Pick</span>
      <Segmented
        small
        value={filter}
        onChange={(v: PickFilter) => solids.setFilter(v)}
        options={[
          { value: 'all', label: 'All', title: 'Click picks a line, edge or panel, whichever is under the pointer' },
          { value: 'panels', label: 'Panels' },
          { value: 'edges', label: 'Edges' },
          { value: 'lines', label: 'Lines' },
        ]}
      />
    </div>
  );
}


/** Right panel in 3D: type of what is picked, the tree, and the Closed check. */
export function SolidPanel({ onInflate }: { onInflate: () => void }) {
  const list = useSolids((s) => s.solids);
  const bodies = useSolids((s) => s.bodies);
  const picked = useSolids((s) => s.picked);
  const thickness = useApp((s) => s.settings.thicknessMm);
  const check = checkSolids(list, bodies);
  const pickSet = new Set(picked);
  // Every panel once, stainless: area (cm²) × thickness (cm) × g/cm³.
  const kg = ((check.areaMm2 / 100) * (thickness / 10) * STAINLESS_DENSITY) / 1000;
  const [tab, setTab] = useState<'shapes' | 'export'>('shapes');
  const editingFlat = useFlat((s) => !!s.editing);
  const flatReady = useFlat((s) => !!s.editing?.pattern);
  const flatNoPiece = useFlat((s) => s.newPiece);
  const viewing = useFlat((s) => s.viewing);
  return (
    <aside className="panel draft-panel">
      <PanelTabs
        tabs={[{ id: 'shapes', label: 'Shapes' }, { id: 'export', label: 'Export' }]}
        value={editingFlat ? 'export' : tab}
        onChange={(t) => {
          if (editingFlat) flat.close();
          setTab(t);
        }}
      />
      {editingFlat ? <FlatWizard /> : tab === 'export' ? <ExportTab where="draft" /> : (<>
      <section className="shapes-sec fill">
        <header className="panel-head">
          <h2>Solids</h2>
          <div className="panel-actions">
            <button className="icon-btn" disabled={!solidsOfPick(picked).length} onClick={() => solids.duplicatePicked()} title="Duplicate the picked solid (Ctrl+D)">
              <Copy size={14} />
            </button>
            <button className="icon-btn" disabled={!viewing.length && !picked.some((k) => !k.includes(':') || k.includes(':l:'))} onClick={() => flat.deleteViewed() || solids.deletePicked()} title="Delete the picked solid, line or flat pattern (Delete)">
              <Trash2 size={14} />
            </button>
          </div>
        </header>
        {/* The same switch as 2D's line types, always shown (off with nothing
            picked) so picking never moves the list. Its choices follow what
            is picked: panels, edges or lines (or new lines, with Line on). */}
        {list.length + bodies.length > 0 && <TypeSwitch />}
        <SolidTree list={list} pickSet={pickSet} bad={check.ok ? undefined : check} />
      </section>
      <section className="check-box">
        <header className="panel-head">
          <h2>Closed check</h2>
        </header>
        {/* As 2D's warning look (s66); the problem picks what it is about when clicked. */}
        {check.ok ? (
          <p className="check ok check-head" data-testid="closed-check">
            <Check size={14} />
            {check.message}
          </p>
        ) : (
          // 3D has one problem at a time: just the red line, no head line or box (Guy, s66).
          <p className="check bad" data-testid="closed-check" title={check.ids ? 'Click to pick them' : undefined} onClick={() => check.ids && solids.pick(check.ids)}>
            <AlertTriangle size={14} />
            {check.message}
          </p>
        )}
        <dl className="facts">
          <dt>Solids</dt>
          <dd>{list.length}</dd>
          <dt>Inflating panels</dt>
          <dd>
            {check.inflating} <span className="sub">of {MAX_INFLATING} per solid</span>
          </dd>
          <dt>Faces</dt>
          <dd>
            {check.faces} <span className="sub">of {MAX_FACES}</span>
          </dd>
          <dt>Weight</dt>
          <dd>
            {fmtWeight(kg)} <span className="sub">at {thickness} mm</span>
          </dd>
        </dl>
      </section>
      </>)}
      <div className="panel-foot">
        {editingFlat ? (
          <div className="flat-foot">
            <button className="btn primary big" disabled={!flatReady || flatNoPiece} onClick={() => void exportFlatDxf(true)} title="Save just the piece picked in the list: DXF or SVG, chosen in the Save dialog" data-testid="flat-export-selected">
              Export selected
            </button>
            <button className="btn primary big" disabled={!flatReady} onClick={() => void exportFlatDxf()} title="Save every piece of this flat pattern, nested: DXF or SVG, chosen in the Save dialog" data-testid="flat-export">
              Export all
            </button>
          </div>
        ) : (
          <button className="btn primary big" disabled={!check.ok} onClick={onInflate} data-testid="go-inflate-3d">
            Inflate <ArrowRight size={16} />
          </button>
        )}
      </div>
    </aside>
  );
}

const KIND_ICONS: Record<Solid['kind'], Icon3D> = { box: Box, prism: Prism3D, pyramid: Pyramid, polyhedron: Polyhedron3D, extrude: ArrowUpFromLine, poly: Box, ball: Ball3D };

/** The solids, laid out like the 2D Shapes tree: each solid a group (caret,
 *  eye, its shape, size), and under it what it is made of, by type. */
function SolidTree({ list, pickSet, bad }: { list: Solid[]; pickSet: Set<string>; bad?: SolidCheck }) {
  const [shut, setShut] = useState<Set<string>>(new Set());
  // The stiffness being edited in place (s71): which row, the items it sets, and the value so far.
  const [edit, setEdit] = useState<StiffEdit | null>(null);
  // Rigid groups opened by their chevron (s71).
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());
  const [stiffMenu, setStiffMenu] = useState<{ keys: PickKey[]; x: number | undefined; at: [number, number] } | null>(null);
  const picked = useSolids((q) => q.picked);
  // One item picked on the board: its row shows (its group opens) and scrolls into view.
  useEffect(() => {
    if (picked.length !== 1) return;
    requestAnimationFrame(() => document.querySelector(`[data-testid="tree-item-${CSS.escape(picked[0])}"]`)?.scrollIntoView({ block: 'nearest' }));
  }, [picked]);
  /** A row's items, and every other picked one when the row is picked too (edit many at once). */
  const editKeys = (keys: PickKey[]) => (keys.every((k) => pickSet.has(k)) ? [...new Set([...keys, ...picked.filter((k) => k.includes(':'))])] : keys);
  const startEdit = (row: string, keys: PickKey[], x: number | undefined) => {
    const all = editKeys(keys);
    const st = useSolids.getState();
    // What each had, for Esc.
    const was = all.map((k) => {
      const q = parsePick(k);
      const s = st.solids.find((z) => z.id === q.solid);
      return { k, x: s ? stiffOf(s, q.kind, q.ref) : undefined };
    });
    setEdit({ row, keys: all, v: x ?? STIFF_HELD, was });
  };
  /** The number cell: ∞ (grey) or 4.2x; click to type in place. */
  const stiffCell = (row: string, keys: PickKey[], x: number | undefined | 'mixed', testId: string) =>
    edit?.row === row ? (
      <StiffInput key={row} edit={edit} setEdit={setEdit} testId={`${testId}-input`} />
    ) : (
      <button
        className={`stiff-x${x === undefined ? ' held' : x === 'mixed' ? ' mixed' : ''}`}
        title="Stiffness, 1 to 10: 2 moves about half as far as plain sheet, 10 is Rigid (held). Click to type; Up / Down to step. Right-click: copy, paste"
        onClick={(e) => {
          e.stopPropagation();
          startEdit(row, keys, x === 'mixed' ? undefined : x);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setStiffMenu({ keys: editKeys(keys), x: x === 'mixed' ? undefined : x, at: [e.clientX, e.clientY] });
        }}
        data-testid={testId}
      >
        {x === undefined ? '∞' : x === 'mixed' ? 'Mixed' : `${x}x`}
      </button>
    );
  const bodies = useSolids((q) => q.bodies);
  if (!list.length && !bodies.length) return <p className="sub">No solids yet: draw one with the tools on the left, or push out the 2D drawing (From 2D).</p>;
  return (
    <div className="shape-tree solids" role="tree">
      {list.map((s) => {
        const g = solidGeom(s);
        const es = edgesOf(g);
        const open = !shut.has(s.id);
        const Icon = s.soft?.length && s.kind === 'prism' ? Cylinder : s.soft?.length && s.kind === 'pyramid' ? Cone : (KIND_ICONS[s.kind] ?? Box);
        const panels = (t: PanelType) => g.faces.map((_, i) => i).filter((i) => panelType(s, i) === t).map((i) => pickKey(s.id, 'p', i));
        const soft = new Set((s.soft ?? []).filter((k) => !s.framed.includes(k)));
        const edges = (framed: boolean) => es.filter(([a, b]) => s.framed.includes(edgeKey(a, b)) === framed && (framed || !soft.has(edgeKey(a, b)))).map(([a, b]) => pickKey(s.id, 'e', edgeKey(a, b)));
        const lines = (cons: boolean) => s.lines.map((ln, i) => ({ ln, i })).filter(({ ln }) => !!ln.construction === cons).map(({ i }) => pickKey(s.id, 'l', i));
        const parts: { label: string; one: string; keys: string[]; swatch: string; test: string; rigid?: boolean; stiff?: number | 'mixed' }[] = [
          { label: 'Inflating panels', one: 'Inflating panel', keys: panels('inflates'), swatch: 'sw-inflates', test: `tree-inflates-${s.id}` },
          { label: 'Rigid panels', one: 'Rigid panel', keys: panels('rigid'), swatch: 'sw-rigid', test: `tree-rigid-${s.id}`, rigid: true },
          { label: 'Open panels', one: 'Open panel', keys: panels('open'), swatch: 'sw-open', test: `tree-open-${s.id}` },
          { label: 'Welded edges', one: 'Welded edge', keys: edges(false), swatch: 'sw-weld', test: `tree-welded-${s.id}` },
          { label: 'Smooth edges', one: 'Smooth edge', keys: [...soft].map((k) => pickKey(s.id, 'e', k)), swatch: 'sw-smooth', test: `tree-smooth-${s.id}` },
          { label: 'Rigid edges', one: 'Rigid edge', keys: edges(true), swatch: 'sw-framed', test: `tree-framed-${s.id}`, rigid: true },
          { label: 'Rigid lines', one: 'Rigid line', keys: lines(false), swatch: 'sw-framed', test: `tree-lines-${s.id}`, rigid: true },
          { label: 'Construction lines', one: 'Construction line', keys: lines(true), swatch: 'sw-cons', test: `tree-cons-${s.id}` },
        ]
          .filter((p) => p.keys.length > 0)
          // Rigid groups (Guy s71): one row per type showing the shared value
          // (or Mixed), opened by its chevron to set each item on its own.
          .map((p) => {
            if (!p.rigid) return p;
            const vals = new Set(p.keys.map((k) => { const q = parsePick(k); return stiffOf(s, q.kind, q.ref); }));
            return { ...p, stiff: vals.size === 1 ? [...vals][0] : ('mixed' as const) };
          });
        return (
          <div key={s.id} className="tree-layer" role="group">
            <div className={`tree-head${pickSet.has(s.id) ? ' on' : ''}`}>
              <span className="status"><Warn bad={bad} ids={[s.id]} /></span>
              <button className="caret" onClick={() => setShut((q) => { const n = new Set(q); if (n.has(s.id)) n.delete(s.id); else n.add(s.id); return n; })} title={open ? 'Collapse' : 'Expand'}>
                {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              </button>
              <button className={`eye${s.hidden ? ' off' : ''}`} onClick={() => solids.update(s.id, { hidden: s.hidden ? undefined : true })} title={s.hidden ? 'Show this solid on the board' : 'Hide this solid: left out when inflating'} data-testid={`solid-eye-${s.id}`}>
                {s.hidden ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
              <button className="layer-name" onClick={() => solids.pick([s.id])} title="Pick the whole solid" data-testid={`tree-solid-${s.id}`}>
                <Icon size={14} strokeWidth={1.6} />
                <span>{s.name}</span>
              </button>
              <span className="stiff-col">
                {(() => {
                  // The whole solid's stiffness (s71): its rigid parts' value, or Mixed.
                  const keys = rigidKeys(s, g);
                  if (!keys.length) return null;
                  const vals = new Set(keys.map((k) => { const q = parsePick(k); return stiffOf(s, q.kind, q.ref); }));
                  return stiffCell(`head-${s.id}`, keys, vals.size === 1 ? [...vals][0] : 'mixed', `tree-solid-stiff-${s.id}`);
                })()}
              </span>
              <span className="size" title="Length × width × height, mm">
                {s.kind === 'polyhedron' ? `${Math.round(s.l)} across` : `${Math.round(s.l)} × ${Math.round(s.w)} × ${Math.round(s.h)}`}
              </span>
            </div>
            {open &&
              parts.map((p) => {
                const on = p.keys.every((k) => pickSet.has(k));
                const gid = `grp:${p.test}`;
                const many = !!p.rigid && p.keys.length > 1;
                // Open by its chevron, or for now while one of its items is picked on its own.
                const auto = many && !on && p.keys.some((k) => pickSet.has(k));
                const grpOpen = many && (openGroups.has(gid) || auto);
                const editing = !!p.rigid && edit?.row === gid;
                return (
                  <Fragment key={p.test}>
                    <div role="treeitem" aria-selected={on} aria-expanded={many ? grpOpen : undefined} className={`tree-row roled${on ? ' on' : ''}${s.hidden ? ' hidden' : ''}`} onClick={(e) => solids.pick(p.keys, e.ctrlKey || e.metaKey || e.shiftKey ? 'toggle' : 'replace')} title={`Pick every ${p.one.toLowerCase()} of ${s.name}`} data-testid={p.test}>
                      <span className="status" />
                      <span className="guide" />
                      {many ? (
                        <button
                          className="caret"
                          onClick={(e) => {
                            e.stopPropagation();
                            setOpenGroups((q) => { const n = new Set(q); if (grpOpen) n.delete(gid); else n.add(gid); return n; });
                          }}
                          title={grpOpen ? 'Collapse' : 'Show each one'}
                          data-testid={`${p.test}-caret`}
                        >
                          {grpOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                        </button>
                      ) : (
                        <span />
                      )}
                      <span className={`name${p.swatch === 'sw-cons' || p.swatch === 'sw-open' ? ' faint' : ''}`}>
                        <i className={`swatch ${p.swatch}`} />
                        <span>{p.keys.length === 1 ? (p.rigid ? itemName(s, g, p.keys[0]) : p.one) : p.label}</span>
                      </span>
                      <span className="stiff-col">{p.rigid && stiffCell(gid, p.keys, p.stiff, `${p.test}-stiff`)}</span>
                      <span className={`role-col${editing ? ' editing' : ''}`}>
                        {editing ? (
                          <StiffBar edit={edit!} setEdit={setEdit} />
                        ) : (
                          // All held: Rigid; any partly rigid (Mixed too): Stiff (Guy s71).
                          p.rigid && (
                            <i className="role-tag rigid" title={p.stiff === undefined ? RIGID_TIP : STIFF_TIP}>
                              {p.stiff === undefined ? 'Rigid' : 'Stiff'}
                            </i>
                          )
                        )}
                      </span>
                      {!editing && <span className="size">{p.keys.length}</span>}
                    </div>
                    {grpOpen &&
                      p.keys.map((k) => {
                        const q = parsePick(k);
                        const x = stiffOf(s, q.kind, q.ref);
                        const ion = pickSet.has(k);
                        const ied = edit?.row === k;
                        return (
                          <div key={k} role="treeitem" aria-selected={ion} className={`tree-row roled item${ion ? ' on' : ''}${s.hidden ? ' hidden' : ''}`} onClick={(e) => solids.pick([k], e.ctrlKey || e.metaKey || e.shiftKey ? 'toggle' : 'replace')} data-testid={`tree-item-${k}`}>
                            <span className="status" />
                            <span className="guide" />
                            <span className="guide" />
                            <ItemName s={s} g={g} k={k} />
                            <span className="stiff-col">{stiffCell(k, [k], x, `tree-item-stiff-${k}`)}</span>
                            <span className={`role-col${ied ? ' editing' : ''}`}>
                              {ied ? (
                                <StiffBar edit={edit!} setEdit={setEdit} />
                              ) : (
                                <i className="role-tag rigid" title={x === undefined ? RIGID_TIP : STIFF_TIP}>
                                  {x === undefined ? 'Rigid' : 'Stiff'}
                                </i>
                              )}
                            </span>
                            {!ied && <span className="size" />}
                          </div>
                        );
                      })}
                  </Fragment>
                );
              })}
            {open && (s.patterns ?? []).map((pt) => <PatternRow key={pt.id} s={s} pt={pt} />)}
          </div>
        );
      })}
      <BodyLayer title="Clamps" role="rigid" bodies={bodies} pickSet={pickSet} bad={bad} />
      <BodyLayer title="Construction" role="construction" bodies={bodies} pickSet={pickSet} bad={bad} />
      {stiffMenu && <StiffMenu {...stiffMenu} close={() => setStiffMenu(null)} />}
    </div>
  );
}

const RIGID_TIP = 'Rigid: part of the inflating piece, held still';
const STIFF_TIP = 'Stiff: part of the inflating piece, moves about 1/x as far as plain sheet';

/** An item's name in the tree (s71): its own, else Top / Front, Edge 3, Line 2. */
function itemName(s: Solid, g: ReturnType<typeof solidGeom>, k: PickKey): string {
  const q = parsePick(k);
  const own = q.kind === 'l' ? s.lines[Number(q.ref)]?.name : s.partNames?.[`${q.kind}:${q.ref}`];
  if (own) return own;
  if (q.kind === 'p') return g.names[Number(q.ref)] ?? `Panel ${Number(q.ref) + 1}`;
  if (q.kind === 'e') return `Edge ${edgesOf(g).findIndex(([a, b]) => edgeKey(a, b) === q.ref) + 1}`;
  return `Line ${Number(q.ref) + 1}`;
}

/** An item row's name: double-click to rename (s71). */
function ItemName({ s, g, k }: { s: Solid; g: ReturnType<typeof solidGeom>; k: PickKey }) {
  const [typing, setTyping] = useState<string | null>(null);
  const q = parsePick(k);
  const id = `${q.kind}:${q.ref}`;
  const save = () => {
    const t = (typing ?? '').trim();
    // A line keeps its own name (its number moves when lines are deleted).
    if (q.kind === 'l') {
      solids.update(s.id, { lines: s.lines.map((ln, i) => (i === Number(q.ref) ? { ...ln, name: t || undefined } : ln)) });
      setTyping(null);
      return;
    }
    const names = { ...(s.partNames ?? {}) };
    if (t) names[id] = t;
    else delete names[id];
    solids.update(s.id, { partNames: Object.keys(names).length ? names : undefined });
    setTyping(null);
  };
  return (
    <span className="name" onDoubleClick={(e) => { e.stopPropagation(); setTyping(itemName(s, g, k)); }} title="Double-click to rename">
      <i className={`swatch ${q.kind === 'p' ? 'sw-rigid' : 'sw-framed'}`} />
      {typing === null ? (
        <span>{itemName(s, g, k)}</span>
      ) : (
        <input
          className="rename-input"
          autoFocus
          value={typing}
          onFocus={(e) => e.target.select()}
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => setTyping(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') save();
            if (e.key === 'Escape') setTyping(null);
          }}
          data-testid={`tree-item-name-${k}`}
        />
      )}
    </span>
  );
}

/** Every rigid panel, edge and line of a solid, as pick keys (s71). */
function rigidKeys(s: Solid, g: ReturnType<typeof solidGeom>): PickKey[] {
  return [
    ...g.faces.map((_, i) => i).filter((i) => panelType(s, i) === 'rigid').map((i) => pickKey(s.id, 'p', i)),
    ...s.framed.map((k) => pickKey(s.id, 'e', k)),
    ...s.lines.map((ln, i) => ({ ln, i })).filter(({ ln }) => !ln.construction).map(({ i }) => pickKey(s.id, 'l', i)),
  ];
}

type StiffEdit = { row: string; keys: PickKey[]; v: number; was: { k: PickKey; x: number | undefined }[] };
const clampStiff = (n: number) => Math.min(STIFF_HELD, Math.max(1, Math.round(n * 10) / 10));
const setStiffNow = (keys: PickKey[], v: number) => solids.setStiff(keys, v >= STIFF_HELD ? undefined : v);

/** Typing a stiffness in place (s71): selected at once; Up / Down 0.1 (Shift 1),
 *  live; Enter or a click away keeps it, Esc puts it back. 10 = Rigid. */
function StiffInput({ edit, setEdit, testId }: { edit: StiffEdit; setEdit: (e: StiffEdit | null) => void; testId: string }) {
  const [text, setText] = useState(edit.v >= STIFF_HELD ? '10' : String(edit.v));
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  // The bar beside it moved the value: show it here too.
  useEffect(() => {
    const n = Number(text.replace(',', '.'));
    if (n !== edit.v) setText(edit.v >= STIFF_HELD ? '10' : String(edit.v));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [edit.v]);
  const keep = () => {
    const n = Number(text.replace(',', '.'));
    if (Number.isFinite(n) && n > 0) setStiffNow(edit.keys, clampStiff(n));
    setEdit(null);
  };
  return (
    <input
      ref={ref}
      className="stiff-input"
      value={text}
      inputMode="decimal"
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => setText(e.target.value)}
      onBlur={(e) => {
        // Onto the bar beside it: still editing.
        if ((e.relatedTarget as HTMLElement | null)?.closest?.('.stiff-bar')) return;
        keep();
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') keep();
        if (e.key === 'Escape') {
          for (const w of edit.was) solids.setStiff([w.k], w.x);
          setEdit(null);
        }
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          const n = Number(text.replace(',', '.')) || STIFF_HELD;
          const v = clampStiff(n + (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 1 : 0.1));
          setText(String(v));
          setEdit({ ...edit, v });
          setStiffNow(edit.keys, v);
        }
      }}
      data-testid={testId}
    />
  );
}

/** The bar shown where Rigid / Stiff was while editing (s71): drag 1 to 10. */
function StiffBar({ edit, setEdit }: { edit: StiffEdit; setEdit: (e: StiffEdit | null) => void }) {
  // The app's own slider look (Guy s71: same as Pressure, Thickness).
  return (
    <span className="slider stiff-bar-wrap">
    <input
      type="range"
      className="stiff-bar"
      min={1}
      max={STIFF_HELD}
      step={0.1}
      value={edit.v}
      style={{ ['--fill' as string]: `${((edit.v - 1) / (STIFF_HELD - 1)) * 100}%` }}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onChange={(e) => setEdit({ ...edit, v: Number(e.target.value) })}
      onPointerUp={(e) => setStiffNow(edit.keys, clampStiff(Number((e.target as HTMLInputElement).value)))}
      onKeyUp={(e) => setStiffNow(edit.keys, clampStiff(Number((e.target as HTMLInputElement).value)))}
      onBlur={() => setEdit(null)}
      title="Drag: 1 moves like plain sheet, 10 is Rigid"
      data-testid="stiff-bar"
    />
    </span>
  );
}

/** Right-click on a stiffness (s71): copy it, or paste the copied one. */
function StiffMenu({ keys, x, at, close }: { keys: PickKey[]; x: number | undefined; at: [number, number]; close: () => void }) {
  const clip = useSolids((q) => q.stiffClip);
  const word = (v: number | null) => (v === null ? 'Rigid' : `${v}x`);
  return (
    <>
      <div className="align-menu-catch" onPointerDown={close} onContextMenu={(e) => { e.preventDefault(); close(); }} />
      <div className="pick-menu" style={{ left: Math.min(at[0], window.innerWidth - 200), top: Math.min(at[1], window.innerHeight - 80), position: 'fixed' }} data-testid="stiff-menu">
        <button className="menu-item" onClick={() => { solids.copyStiff(x); close(); }} data-testid="stiff-copy">
          Copy stiffness ({word(x ?? null)})
        </button>
        {clip !== undefined && (
          <button className="menu-item" onClick={() => { solids.setStiff(keys, clip ?? undefined); close(); }} data-testid="stiff-paste">
            Paste stiffness ({word(clip)}){keys.length > 1 ? ` to ${keys.length}` : ''}
          </button>
        )}
      </div>
    </>
  );
}
const CLAMP_TIP = 'Clamp: rigid, not part of the inflating piece. The steel stops on it';

/** Rigid items not part of any steel (Clamps), or Construction items: one
 *  layer each, like the 2D clamp layer. The tag says what it is; it follows
 *  from how the item sits, so it can't be clicked. */
function BodyLayer({ title, role, bodies, pickSet, bad }: { title: string; role: 'rigid' | 'construction'; bodies: Body[]; pickSet: Set<string>; bad?: SolidCheck }) {
  const [open, setOpen] = useState(true);
  const mine = bodies.filter((b) => b.role === role);
  if (!mine.length) return null;
  const allHidden = mine.every((b) => b.hidden);
  return (
    <div className="tree-layer" role="group" data-testid={`tree-${role === 'rigid' ? 'clamps' : 'construction'}`}>
      <div className={`tree-head${mine.every((b) => pickSet.has(b.id)) ? ' on' : ''}`}>
        <span className="status">{!open && <Warn bad={bad} ids={mine.map((b) => b.id)} />}</span>
        <button className="caret" onClick={() => setOpen(!open)} title={open ? 'Collapse' : 'Expand'}>
          {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </button>
        <button className={`eye${allHidden ? ' off' : ''}`} onClick={() => mine.forEach((b) => solids.updateBody(b.id, { hidden: allHidden ? undefined : true }))} title={allHidden ? 'Show them' : role === 'rigid' ? 'Hide them: left out when inflating' : 'Hide them'}>
          {allHidden ? <EyeOff size={14} /> : <Eye size={14} />}
        </button>
        <button className="layer-name" onClick={() => solids.pick(mine.map((b) => b.id))} title={`Pick every ${role === 'rigid' ? 'clamp' : 'construction item'}`}>
          <i className={`swatch ${role === 'rigid' ? 'sw-clamp' : 'sw-cons-face'}`} />
          <span>{title}</span>
        </button>
        <span className="size">{mine.length}</span>
      </div>
      {open &&
        mine.map((b) => {
          const on = pickSet.has(b.id);
          // Its lines, by type (Guy, s66): a Rigid line on an item is a bar the
          // steel stops on (a clamp line), whatever the item is.
          const lineRows = [
            { label: 'Clamp lines', one: 'Clamp line', keys: b.lines.flatMap((l, i) => (l.construction ? [] : [pickKey(b.id, 'l', i)])), swatch: 'sw-clamp-line', clamp: true },
            { label: 'Construction lines', one: 'Construction line', keys: b.lines.flatMap((l, i) => (l.construction ? [pickKey(b.id, 'l', i)] : [])), swatch: 'sw-cons', clamp: false },
          ].filter((r) => r.keys.length > 0 && b.faces.length > 0);
          return (
            <Fragment key={b.id}>
            <div role="treeitem" aria-selected={on} className={`tree-row roled${on ? ' on' : ''}${b.hidden ? ' hidden' : ''}`} onClick={(e) => solids.pick([b.id], e.ctrlKey || e.metaKey || e.shiftKey ? 'toggle' : 'replace')} title={b.tag ? `${b.name} (tag ${b.tag})` : b.name} data-testid={`tree-body-${b.id}`}>
              <span className="status"><Warn bad={bad} ids={[b.id]} /></span>
              <button
                className={`eye${b.hidden ? ' off' : ''}`}
                onClick={(e) => {
                  e.stopPropagation();
                  solids.updateBody(b.id, { hidden: b.hidden ? undefined : true });
                }}
                title={b.hidden ? 'Show it' : 'Hide it: left out when inflating'}
              >
                {b.hidden ? <EyeOff size={13} /> : <Eye size={13} />}
              </button>
              <span />
              <span className={`name${role === 'construction' ? ' faint' : ''}`}>
                {/* What it is at a glance (s66): a sheet, or just lines. */}
                <i className={`swatch ${b.faces.length ? (role === 'rigid' ? 'sw-clamp' : 'sw-cons-face') : role === 'rigid' ? 'sw-clamp-line' : 'sw-cons'}`} />
                <span>{b.name}</span>
              </span>
              <span className="stiff-col" />
              <span className="role-col">
                {role === 'rigid' && (
                  <i className="role-tag clamp" title={CLAMP_TIP}>
                    Clamp
                  </i>
                )}
              </span>
              <span className="size">
                {b.faces.length ? `${b.faces.length} face${b.faces.length === 1 ? '' : 's'}` : `${b.lines.length} line${b.lines.length === 1 ? '' : 's'}`}
              </span>
            </div>
            {lineRows.map((r) => {
              const lon = r.keys.every((k) => pickSet.has(k));
              return (
                <div key={r.swatch} role="treeitem" aria-selected={lon} className={`tree-row roled sub${lon ? ' on' : ''}${b.hidden ? ' hidden' : ''}`} onClick={(e) => solids.pick(r.keys, e.ctrlKey || e.metaKey || e.shiftKey ? 'toggle' : 'replace')} title={`Pick every ${r.one.toLowerCase()} on ${b.name}`} data-testid={`tree-body-lines-${b.id}-${r.clamp ? 'clamp' : 'cons'}`}>
                  <span className="status" />
                  <span className="guide" />
                  <span />
                  <span className={`name${r.clamp ? '' : ' faint'}`}>
                    <i className={`swatch ${r.swatch}`} />
                    <span>{r.keys.length === 1 ? r.one : r.label}</span>
                  </span>
                  <span className="stiff-col" />
              <span className="role-col">
                    {r.clamp && (
                      <i className="role-tag clamp" title={CLAMP_TIP}>
                        Clamp
                      </i>
                    )}
                  </span>
                  <span className="size">{r.keys.length}</span>
                </div>
              );
            })}
            </Fragment>
          );
        })}
    </div>
  );
}

/** A flat pattern under its solid: click shows it (Ctrl+click adds), double-click edits, the icon saves its DXF. */
type Pattern = NonNullable<Solid['patterns']>[number];

// Tree icons for flat patterns in the swatch style of the rows above them
// (solid fills, not line icons), a little bigger (Guy, s57).
/** A box unfolded: the cross of panels, folds as thin dark lines. */
/** The 2D tree's ⚠ (s66): on a row the Closed check's problem is about; click picks what it is about. */
function Warn({ bad, ids }: { bad?: SolidCheck; ids: string[] }) {
  if (!bad?.ids || !ids.some((id) => bad.ids!.includes(id))) return null;
  return (
    <button
      className="warn-badge"
      title={`${bad.message}
(click to pick them)`}
      onClick={(e) => {
        e.stopPropagation();
        solids.pick(bad.ids!);
      }}
    >
      <AlertTriangle size={13} />
    </button>
  );
}

function NetIcon() {
  return (
    <svg className="tree-pic" width="18" height="16" viewBox="0 0 18 16">
      <path d="M6 0.5 H12 V5.5 H17.5 V10.5 H12 V15.5 H6 V10.5 H0.5 V5.5 H6 Z" fill="#ff9d3c" />
      <path d="M6 5.5 H12 M6 10.5 H12 M6 5.5 V10.5 M12 5.5 V10.5" stroke="#08090b" strokeOpacity={0.55} strokeWidth={1} />
    </svg>
  );
}
/** One piece: two panels side by side with the fold between, in the
 *  pattern icon's style (Guy, s57). */
function PieceIcon() {
  return (
    <svg className="tree-pic" width="18" height="14" viewBox="0 0 18 14">
      <rect x="0.5" y="2" width="17" height="10" fill="#ff9d3c" />
      <path d="M9 2 V12" stroke="#08090b" strokeOpacity={0.55} strokeWidth={1} />
    </svg>
  );
}

/** Save a pattern, or some of its pieces: one button, DXF or SVG picked in
 *  the Save dialog's file type list (Guy, s57). */
async function saveFlat(s: Solid, pt: Pattern, only?: number[], label?: string) {
  const { buildFlatDxf, buildFlatSvg, flatSavedNote } = await import('../io/flatDxf');
  const p = useApp.getState().project;
  const job = [{ solid: s, pattern: pt, only }];
  const at = await saveAsChoice(`${p.name} Rev ${p.rev} ${s.name} ${pt.name}${label ? ` ${label}` : ''}`, [
    { ext: 'dxf', label: 'DXF (laser, CAD)', type: 'application/dxf', build: () => buildFlatDxf(job) },
    { ext: 'svg', label: 'SVG (Illustrator)', type: 'image/svg+xml', build: () => buildFlatSvg(job) },
  ]);
  if (at) useApp.getState().showToast(flatSavedNote(at, job));
}

/** One save button (the format is chosen in the Save dialog). */
function SaveAs({ go, what }: { go: () => void; what: string }) {
  return (
    <button
      className="icon-btn"
      onClick={(e) => {
        e.stopPropagation();
        go();
      }}
      title={`Save ${what} (DXF or SVG)`}
    >
      <Download size={12} />
    </button>
  );
}

/** A flat pattern in the tree: opens to list its pieces, each viewable and
 *  saveable on its own (Guy, s57). */
function PatternRow({ s, pt }: { s: Solid; pt: Pattern }) {
  const viewing = useFlat((q) => q.viewing);
  const [open, setOpen] = useState(false);
  const on = viewing.includes(viewKey(s.id, pt.id));
  const res = unfold(s, pt);
  const stale = pt.faceCount !== solidGeom(s).faces.length;
  return (
    <>
      <div
        role="treeitem"
        aria-selected={on}
        aria-expanded={open}
        className={`tree-row${on ? ' on' : ''}${s.hidden ? ' hidden' : ''}`}
        onClick={(e) => flat.view(s.id, pt.id, e.ctrlKey || e.metaKey || e.shiftKey)}
        onDoubleClick={() => flat.open(s.id, pt.id)}
        title="Click: show this flat pattern on the board (Ctrl+click: several). Double-click: edit it"
        data-testid={`tree-pattern-${pt.id}`}
      >
        <span className="status" />
        <span className="guide" />
        <button
          className="caret"
          onClick={(e) => {
            e.stopPropagation();
            setOpen(!open);
          }}
          title={open ? 'Hide its pieces' : 'Show its pieces'}
        >
          {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </button>
        <span className="name">
          <NetIcon />
          <span>
            {pt.name}
            {stale ? ' · needs redoing' : ''}
          </span>
        </span>
        <span className="size">
          {res.pieces.length} pc · {pt.settings.thickness} mm
          <SaveAs what="the whole flat pattern" go={() => void saveFlat(s, pt)} />
        </span>
      </div>
      {open &&
        res.pieces.map((pc) => {
          const k = viewKey(s.id, pt.id, pc.index);
          const pon = viewing.includes(k);
          return (
            <div
              key={k}
              role="treeitem"
              aria-selected={pon}
              className={`tree-row flat-piece-row${pon ? ' on' : ''}${s.hidden ? ' hidden' : ''}`}
              onClick={(e) => flat.view(s.id, pt.id, e.ctrlKey || e.metaKey || e.shiftKey, pc.index)}
              onDoubleClick={() => flat.open(s.id, pt.id)}
              title="Click: show just this piece (Ctrl+click: several). Double-click: edit the pattern"
              data-testid={`tree-piece-${pt.id}-${pc.index}`}
            >
              <span className="status" />
              <span className="guide" />
              <span />
              <span className="name">
                <PieceIcon />
                <span>{pc.name}</span>
              </span>
              <span className="size">
                {Math.round(pc.w)} × {Math.round(pc.h)}
                <SaveAs what={pc.name} go={() => void saveFlat(s, pt, [pc.index], pc.name)} />
              </span>
            </div>
          );
        })}
    </>
  );
}

/** Type of what is picked, as one segmented switch (2D's line type switch). */
function TypeSwitch() {
  const list = useSolids((s) => s.solids);
  const bodies = useSolids((s) => s.bodies);
  const picked = useSolids((s) => s.picked);
  const tool = useSolids((s) => s.tool);
  const lineType = useSolids((s) => s.lineType);
  const parts = picked.filter((k) => k.includes(':')).map(parsePick);
  const of = (p: { solid: string }) => list.find((q) => q.id === p.solid);
  const panels = parts.filter((p) => p.kind === 'p');
  const edges = parts.filter((p) => p.kind === 'e');
  const lines = parts.filter((p) => p.kind === 'l');
  type Opt = { label: string; title: string; on: boolean; go: () => void; test: string; red?: boolean };
  let opts: Opt[];
  let what: string;
  const all = <T,>(xs: T[], f: (x: T) => boolean) => xs.length > 0 && xs.every(f);
  if (lines.length) {
    const cons = (p: (typeof lines)[number]) => !!(of(p) ?? bodies.find((b) => b.id === p.solid))?.lines[Number(p.ref)]?.construction;
    what = 'Type of the picked lines';
    opts = [
      { label: 'Rigid line', title: 'Held still: the line can not move or bend', on: all(lines, (p) => !cons(p)), go: () => solids.setLineType('rigid'), test: 'line-rigid', red: true },
      { label: 'Construction', title: 'A dashed reference: ignored when inflating', on: all(lines, cons), go: () => solids.setLineType('construction'), test: 'line-construction' },
    ];
  } else if (edges.length) {
    const framed = (p: (typeof edges)[number]) => !!of(p)?.framed.includes(p.ref);
    const smooth = (p: (typeof edges)[number]) => !framed(p) && !!of(p)?.soft?.includes(p.ref);
    what = 'Type of the picked edges';
    opts = [
      { label: 'Welded', title: 'Welded: a seam, the edge bends and moves with the panels', on: all(edges, (p) => !framed(p) && !smooth(p)), go: () => solids.setEdgesFramed(false), test: 'edge-welded' },
      // Rigid second, as for panels (Guy s71).
      { label: 'Rigid', title: 'Held still: the edge can not move or bend', on: all(edges, framed), go: () => solids.setEdgesFramed(true), test: 'edge-framed', red: true },
      { label: 'Smooth', title: 'Smooth: no seam, the panels either side bend as one curved sheet (a cylinder or cone)', on: all(edges, smooth), go: () => solids.setEdgesSmooth(), test: 'edge-smooth' },
    ];
  } else if (!panels.length && tool !== 'rigidLine' && picked.some((k) => !k.includes(':'))) {
    // Whole items: Inflate (steel) | Rigid | Construction, as at import.
    const ids = picked.filter((k) => !k.includes(':'));
    const roleOfId = (id: string) => (list.some((q) => q.id === id) ? 'inflate' : bodies.find((b) => b.id === id)?.role);
    what = 'Type of the picked items';
    const set = (r: 'inflate' | 'rigid' | 'construction') => () => {
      const why = solids.setItemRole(ids, r);
      if (why.length) useApp.getState().showToast(`Can't inflate ${why.join('; ')}`);
    };
    opts = [
      { label: 'Inflate', title: 'Steel that inflates or vacuums', on: all(ids, (id) => roleOfId(id) === 'inflate'), go: set('inflate'), test: 'item-inflate' },
      { label: 'Rigid', title: 'Held still. Not part of any steel it is a Clamp: the steel stops on it', on: all(ids, (id) => roleOfId(id) === 'rigid'), go: set('rigid'), test: 'item-rigid', red: true },
      { label: 'Construction', title: 'For drawing on: left out when inflating, may pass through anything', on: all(ids, (id) => roleOfId(id) === 'construction'), go: set('construction'), test: 'item-construction' },
    ];
  } else if (tool === 'rigidLine') {
    what = 'Type of the lines you draw';
    opts = [
      { label: 'Rigid line', title: 'New lines are held still: they can not move or bend', on: lineType === 'rigid', go: () => solids.setNewLineType('rigid'), test: 'new-line-rigid', red: true },
      { label: 'Construction', title: 'New lines are a dashed reference: ignored when inflating', on: lineType === 'construction', go: () => solids.setNewLineType('construction'), test: 'new-line-construction' },
    ];
  } else {
    const type = (p: (typeof panels)[number]) => {
      const s = of(p);
      return s ? panelType(s, Number(p.ref)) : 'inflates';
    };
    what = panels.length ? 'Type of the picked panels' : 'Pick panels, edges or lines to set their type';
    opts = (
      [
        ['inflates', 'Inflates', 'Steel that inflates or vacuums'],
        ['rigid', 'Rigid', 'Steel held still: it can not move or bend'],
        ['open', 'Open', 'No steel: an open side, sealed and held by the mat (e.g. a box open at the bottom on a vacuum mat)'],
      ] as [PanelType, string, string][]
    ).map(([t, label, title]) => ({ label, title, on: all(panels, (p) => type(p) === t), go: () => solids.setPanelType(t), test: `panel-${t}`, red: t === 'rigid' }));
  }
  const off = !lines.length && !edges.length && !panels.length && tool !== 'rigidLine' && !picked.some((k) => !k.includes(':'));
  return (
    <div className={`seg role-seg${opts.length === 3 ? ' three' : ''}`} role="group" aria-label={what} title={off ? what : undefined}>
      {opts.map((o) => (
        <button key={o.test} className={`${o.on ? 'on' : ''}${o.red ? ' rigid' : ''}`} disabled={off} onClick={o.go} title={o.title} data-testid={o.test}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
