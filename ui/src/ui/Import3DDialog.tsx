// 3D import: say what each item is (Guy, s65; mock approved), as 2D's Line
// types dialog: Inflate (steel), Rigid (a clamp: not part of any steel),
// Construction (for drawing on) or Leave out. One compact row per item in a
// box that scrolls (imports of hundreds of parts, or an AI's), and a 3D
// picture that turns, with Fit back to iso (s66).

import { useState } from 'react';
import { ImportPreview3D } from './ImportPreview3D';
import { useApp } from '../state/store';
import { solids, useSolids } from '../state/solids';
import { solidGeom } from '../model/solids';
import { bodyBox } from '../model/bodies';
import { itemMeta, itemsToDrawing, rememberChoices, useImport3d, type ImportChoice, type ImportItem, type ImportSet } from '../model/import3d';
import { useDragOffset } from './dragDialog';

const OPTS: { id: ImportChoice; label: string; title: string }[] = [
  { id: 'inflate', label: 'Inflate', title: 'Steel: inflates' },
  { id: 'rigid', label: 'Rigid', title: 'Held still in space, not part of any steel: a clamp the steel stops on' },
  { id: 'construction', label: 'Construction', title: 'Construction: for drawing on, ignored when inflating' },
  { id: 'leave', label: 'Leave out', title: 'Not brought in' },
];
const SWATCH: Record<ImportChoice, string> = { inflate: '#4a525c', rigid: '#f2d43f', construction: '#8a929c66', leave: '#ffffff14' };

/** Right edge of what is drawn already (mm), or null with nothing drawn. */
function rightEdge(): number | null {
  const st = useSolids.getState();
  const xs = [...st.solids.flatMap((s) => solidGeom(s).verts.map((v) => v[0])), ...st.bodies.map((b) => bodyBox(b).hi[0])];
  return xs.length ? Math.max(...xs) : null;
}

/** Bring a read file or copy in: one item goes straight in, more ask first. */
export function openImport3d(set: ImportSet) {
  const app = useApp.getState();
  if (!set.items.length) {
    app.showToast(`${set.name}: nothing to bring in${set.hidden ? ` (${set.hidden} hidden in SketchUp)` : ''}.`);
    return;
  }
  if (set.items.length === 1) return applyImport3d(set, {});
  useImport3d.setState({ pending: set });
}

export function applyImport3d(set: ImportSet, choices: Record<string, ImportChoice>) {
  const all = Object.fromEntries(set.items.map((it) => [it.key, choices[it.key] ?? it.guess]));
  rememberChoices(set.items, all);
  const { steel, bodies } = itemsToDrawing(set, all, rightEdge());
  if (!steel.length && !bodies.length) return;
  solids.addItems(steel, bodies);
  const rigid = bodies.filter((b) => b.role === 'rigid').length;
  const cons = bodies.length - rigid;
  const parts = [steel.length && `${steel.length} to inflate`, rigid && `${rigid} clamp${rigid > 1 ? 's' : ''}`, cons && `${cons} construction`].filter(Boolean).join(' · ');
  const open = set.items.filter((it) => all[it.key] === 'inflate' && it.poly?.open?.length).length;
  useApp
    .getState()
    .showToast(`${set.name}: ${parts}.${open ? ` ${open === 1 ? 'An open side' : `${open} open sides`} closed with a steel face (tag it Open in the tree to leave it out).` : ''}${set.hidden ? ` ${set.hidden} hidden in SketchUp left out.` : ''} Change types in the tree.`);
}

export function Import3DDialog() {
  const set = useImport3d((s) => s.pending);
  if (!set) return null;
  return <Body set={set} />;
}

function Body({ set }: { set: ImportSet }) {
  const drag = useDragOffset();
  const [choices, setChoices] = useState<Record<string, ImportChoice>>({});
  const [hover, setHover] = useState<string | null>(null);
  const of = (it: ImportItem) => choices[it.key] ?? it.guess;
  const close = () => useImport3d.setState({ pending: null });

  const n = (c: ImportChoice) => set.items.filter((it) => of(it) === c).length;
  const summary = `${n('inflate')} to inflate · ${n('rigid')} clamp${n('rigid') === 1 ? '' : 's'} · ${n('construction')} construction · ${n('leave')} left out`;

  return (
    <div className="dialog-backdrop dim" onPointerDown={close}>
      <div className="dialog line-types import3d" style={drag.style} onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Escape' && close()} data-testid="import3d">
        <h3 {...drag.handle}>Import {set.name}</h3>
        <p className="muted small">
          {set.items.length} items. Say what each one is; change it later in the tree.{set.hidden ? ` ${set.hidden} hidden in SketchUp left out.` : ''}
        </p>
        <div className="lt-body">
          <ImportPreview3D items={set.items} choice={of} hover={hover} onHover={setHover} />
          <div className="i3-list">
            {set.items.map((it) => {
              const c = of(it);
              return (
                <div key={it.key} className={`i3-row${hover === it.key ? ' hot' : ''}`} title={[it.name, it.kind, it.tag && `tag ${it.tag}`, itemMeta(it)].filter(Boolean).join(' · ')} onPointerEnter={() => setHover(it.key)} onPointerLeave={() => setHover(null)}>
                  <i className="i3-sw" style={{ background: SWATCH[c] }} />
                  <span className="i3-name">
                    {it.name} <span className="i3-meta">{itemMeta(it)}</span>
                  </span>
                  <span className="i3-seg">
                    {OPTS.map((o) => {
                      const off = o.id === 'inflate' && !it.poly;
                      return (
                        <button key={o.id} className={`${c === o.id ? 'on' : ''}${o.id === 'rigid' ? ' clampy' : ''}`} disabled={off} title={off ? it.why ?? '' : o.title} onClick={() => setChoices((q) => ({ ...q, [it.key]: o.id }))} data-testid={`i3-${o.id}`}>
                          {o.label}
                        </button>
                      );
                    })}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
        <div className="i3-foot">
          <span className="muted small">{summary}</span>
          <button className="btn" onClick={close}>
            Cancel
          </button>
          <button
            className="btn primary"
            onClick={() => {
              close();
              applyImport3d(set, choices);
            }}
            data-testid="i3-ok"
          >
            Import
          </button>
        </div>
      </div>
    </div>
  );
}
