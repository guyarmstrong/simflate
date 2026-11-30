// File overview (Guy, session 35): click the project name. One screen that
// shows what the open .simflate holds, left to right as the work flows:
// Drawing → Inflation → Forms → Scenes, with the size each part adds.
// Also the place newcomers learn how a file is put together.

import { useEffect, useMemo, useState } from 'react';
import { Clapperboard, SplinePointer, X } from 'lucide-react';
import { FormIcon, PressureDialIcon } from './icons';
import { useApp } from '../state/store';
import { fileSnapshots, useLibrary } from '../library/library';
import { DeleteFormDialog, FormScreen, bytesOf, sizeText } from './FormCard';
import { scenes as sceneActions, useScenes, type SimScene } from '../state/scenes';
import { DeleteSceneDialog } from './RenderPanel';
import { Download, Trash2 } from 'lucide-react';
import { exportScene, SCENE_EXT } from '../io/simfiles';
import type { Snapshot } from '../library/db';
import { roleOf, worldContours, clampSideOf, type Shape } from '../model/shapes';
import { boxOf, fmt } from '../model/geometry';
import { COATS, LOOKS } from '../viewer/materials';
import { guardFormFinish, openForm } from '../state/formFinish';
import { PROJECT_EXT } from '../io/project';
import { solverLabel } from './SolverPicker';

const STROKE: Record<string, string> = {
  outline: 'var(--shape)',
  weld: 'var(--weldline)',
  construction: 'var(--text-3)',
  'clamp-top': 'var(--clamp-top)',
  'clamp-bottom': 'var(--clamp-bottom)',
  'clamp-both': 'var(--clamp-both)',
};
const strokeOf = (s: Shape) => {
  const r = roleOf(s);
  return r === 'clamp' ? STROKE[`clamp-${clampSideOf(s)}`] : STROKE[r] ?? 'var(--shape)';
};

/** The board seen from above, every shape fitted into the box. */
export function DrawingThumb({ shapes }: { shapes: Shape[] }) {
  const paths = useMemo(
    () =>
      shapes
        .filter((s) => !s.hidden)
        .map((s) => ({
          id: s.id,
          stroke: strokeOf(s),
          dashed: roleOf(s) !== 'outline' && roleOf(s) !== 'weld',
          d: worldContours(s)
            .filter((c) => c.pts.length >= 2)
            .map((c) => `M${c.pts.map((p) => `${p[0]},${-p[1]}`).join('L')}${c.closed ? 'Z' : ''}`)
            .join(''),
        })),
    [shapes],
  );
  const pts = useMemo(() => shapes.flatMap((s) => worldContours(s).flatMap((c) => c.pts)), [shapes]);
  if (!pts.length) return <div className="ov-thumb empty">Nothing drawn yet</div>;
  const b = boxOf(pts);
  const w = Math.max(b.maxX - b.minX, 1);
  const h = Math.max(b.maxY - b.minY, 1);
  const pad = Math.max(w, h) * 0.06;
  return (
    <div className="ov-thumb">
      <svg viewBox={`${b.minX - pad} ${-b.maxY - pad} ${w + 2 * pad} ${h + 2 * pad}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
        {paths.map((p) => (
          <path key={p.id} d={p.d} fill="none" stroke={p.stroke} strokeWidth={1.2} vectorEffect="non-scaling-stroke" strokeDasharray={p.dashed ? '4 3' : undefined} />
        ))}
      </svg>
    </div>
  );
}

function finishLabel(look: string, coat: string | null | undefined): string {
  const base = LOOKS.find((l) => l.value === look)?.label ?? look;
  const c = coat ? COATS.find((x) => x.value === coat)?.label : null;
  return c ? `${base} + ${c}` : base;
}

const QUALITY: Record<string, string> = { draft: 'Draft', medium: 'Medium', final: 'Final', xfine: 'X fine' };

export function FileOverview({ onClose }: { onClose: () => void }) {
  const project = useApp((s) => s.project);
  const shapes = useApp((s) => s.shapes);
  const settings = useApp((s) => s.settings);
  // The workbench material (Forms puts it aside while showing a form's own).
  const benchFinish = useApp((s) => s.benchFinish);
  const look = useApp((s) => s.look);
  const finishOpts = useApp((s) => s.finishOpts);
  const bench = benchFinish ?? { look, finishOpts };
  useLibrary((s) => s.snapshots); // re-render when forms change
  const forms = fileSnapshots();
  const [deleting, setDeleting] = useState<Snapshot | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !document.querySelector('.ov-ask') && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const drawingBytes = JSON.stringify(shapes).length;
  const inflationBytes = JSON.stringify(settings).length + 400; // + material and view settings
  const formSizes = forms.map(bytesOf);
  const formsBytes = formSizes.reduce((a, b) => a + b, 0);
  const sceneList = useScenes((s) => s.scenes);
  const sceneSizes = sceneList.map((sc) => JSON.stringify(sc).length);
  const scenesBytes = sceneSizes.reduce((a, b) => a + b, 0);
  const [deletingScene, setDeletingScene] = useState<SimScene | null>(null);
  const formName = (id: string) => forms.find((f) => f.id === id)?.name ?? 'missing form';
  const total = drawingBytes + inflationBytes + formsBytes + scenesBytes;
  const largest = forms.length ? forms[formSizes.indexOf(Math.max(...formSizes))] : null;

  const visible = shapes.filter((s) => !s.hidden);
  const count = (r: string) => visible.filter((s) => roleOf(s) === r).length;
  const pts = visible.flatMap((s) => worldContours(s).flatMap((c) => c.pts));
  const box = pts.length ? boxOf(pts) : null;
  const drawingFacts = [
    `${count('outline')} outline${count('outline') === 1 ? '' : 's'}`,
    count('weld') ? `${count('weld')} weld line${count('weld') === 1 ? '' : 's'}` : null,
    count('clamp') ? `${count('clamp')} clamp area${count('clamp') === 1 ? '' : 's'}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const go = (then: () => void) =>
    guardFormFinish(() => {
      onClose();
      then();
    });
  const pct = (b: number) => `${Math.max((100 * b) / Math.max(total, 1), b ? 0.4 : 0)}%`;

  return (
    <div className="overview" role="dialog" aria-label="File overview" data-testid="file-overview">
      <header className="ov-head">
        <div className="ov-title">
          <h1>
            {project.name} Rev {project.rev}
            {PROJECT_EXT}
            <span>{sizeText(total)}{project.dirty ? ' · unsaved changes' : ''}</span>
          </h1>
          <p>
            <b>{PROJECT_EXT}</b> project file: drawing, inflation, forms and scenes
          </p>
        </div>
        <button type="button" className="icon-btn ov-close" onClick={onClose} aria-label="Close overview" title="Close (Esc)">
          <X size={18} />
        </button>
      </header>

      <div className="ov-body">
        <div className="ov-grid ov-brackets">
          <div className="ov-bracket form" style={{ gridColumn: '1 / span 3' }}>
            <span>
              <b>.simform</b> one form on its own
            </span>
            <i />
          </div>
          <div className="ov-bracket scene" style={{ gridColumn: '4 / span 1' }}>
            <span>
              <b>.simscene</b> one scene plus copies of the forms it uses
            </span>
            <i />
          </div>
        </div>

        <div className="ov-grid ov-flow">
          <div className="ov-stage">
            <SplinePointer size={20} strokeWidth={1.5} />
            <div>
              <strong>Drawing</strong>
              <small>One per file</small>
            </div>
            <span className="ov-arrow">Inflate<svg width="50" height="10" viewBox="0 0 50 10" aria-hidden="true"><path d="M0 5H43" stroke="currentColor" strokeWidth="2" /><path d="M42 0L50 5L42 10Z" fill="currentColor" /></svg></span>
          </div>
          <div className="ov-stage">
            <PressureDialIcon size={20} strokeWidth={1.5} />
            <div>
              <strong>Inflation</strong>
              <small>One per file</small>
            </div>
            <span className="ov-arrow">Save form<svg width="50" height="10" viewBox="0 0 50 10" aria-hidden="true"><path d="M0 5H43" stroke="currentColor" strokeWidth="2" /><path d="M42 0L50 5L42 10Z" fill="currentColor" /></svg></span>
          </div>
          <div className="ov-stage">
            <FormIcon size={20} strokeWidth={1.5} />
            <div>
              <strong>Forms</strong>
              <small>Many per file</small>
            </div>
            <span className="ov-arrow">
              Add to
              <br />
              scene
            <svg width="50" height="10" viewBox="0 0 50 10" aria-hidden="true"><path d="M0 5H43" stroke="currentColor" strokeWidth="2" /><path d="M42 0L50 5L42 10Z" fill="currentColor" /></svg></span>
          </div>
          <div className="ov-stage">
            <Clapperboard size={20} strokeWidth={1.5} />
            <div>
              <strong>Scenes</strong>
              <small>Many per file</small>
            </div>
          </div>
        </div>

        <div className="ov-grid">
          <div className="ov-restore">
            <div className="ov-elbow">
              <svg className="ov-elbow-head" width="10" height="8" viewBox="0 0 10 8" aria-hidden="true"><path d="M0 8L5 0L10 8Z" fill="currentColor" /></svg>
              <span>
                <b>Restore</b> copies a form’s drawing, settings and material back to Draw to make a new version. The form itself is never changed.
              </span>
            </div>
          </div>
        </div>

        <div className="ov-grid ov-cols">
          <section className="ov-col">
            <p>The flat pattern the metal is cut from: outlines, weld lines and clamp areas.</p>
            <div className="ov-list">
              <button type="button" className="ov-card ov-drawing" onClick={() => go(() => useApp.getState().setMode('shape'))} title="Open in Draw">
                <DrawingThumb shapes={shapes} />
                <span>{drawingFacts || 'No shapes'}</span>
                {box && (
                  <small>
                    {fmt(box.maxX - box.minX, 0)} × {fmt(box.maxY - box.minY, 0)} mm
                  </small>
                )}
              </button>
            </div>
            <footer>
              <span>Drawing</span>
              <b>{sizeText(drawingBytes)}</b>
            </footer>
          </section>

          <section className="ov-col">
            <p>The live 3D piece, inflated from the drawing. Changes every time you re-run.</p>
            <div className="ov-list ov-rows" onClick={() => go(() => useApp.getState().setMode('inflate'))} title="Open in Inflate">
              <div className="ov-row">
                <span>Solver</span>
                <b>
                  {solverLabel(settings.solver, settings.solverRev)}
                </b>
              </div>
              <div className="ov-row">
                <span>{settings.inflateBy === 'height' ? 'Target height' : 'Pressure'}</span>
                <b>{settings.inflateBy === 'height' ? `${fmt(settings.heightMm, 0)} mm` : fmt(settings.pressure, 0)}</b>
              </div>
              <div className="ov-row">
                <span>Thickness</span>
                <b>{fmt(settings.thicknessMm ?? 1, 2)} mm</b>
              </div>
              <div className="ov-row">
                <span>Mesh</span>
                <b>{QUALITY[settings.quality] ?? settings.quality}</b>
              </div>
              <div className="ov-row">
                <span>Material</span>
                <b>{finishLabel(bench.look, bench.finishOpts.coat)}</b>
              </div>
            </div>
            <footer>
              <span>Inflation</span>
              <b>{sizeText(inflationBytes)}</b>
            </footer>
          </section>

          <section className="ov-col strong">
            <p>Saved inflations, one shape or many, each with its drawing, settings and material.</p>
            <div className="ov-list">
              {forms.length === 0 && <small className="ov-note">No forms yet. In Inflate, press Save form.</small>}
              <ul className="snap-list">
                {forms.map((f) => (
                  <li
                    key={f.id}
                    className="snap"
                    title="Open in Forms"
                    onClick={() =>
                      go(() => {
                        useApp.getState().setMode('snapshots');
                        openForm(f);
                      })
                    }
                    data-testid="ov-form"
                  >
                    <FormScreen snap={f} fromFile onDelete={() => setDeleting(f)} />
                  </li>
                ))}
              </ul>
            </div>
            <footer>
              <span>
                {forms.length} form{forms.length === 1 ? '' : 's'}
                {forms.length > 1 ? ` · about ${sizeText(formsBytes / forms.length)} each` : ''}
              </span>
              <b>{sizeText(formsBytes)}</b>
            </footer>
          </section>

          <section className="ov-col">
            <p>Render rooms: forms placed in 3D with their own materials, lights and cameras.</p>
            <div className="ov-list">
              {sceneList.length === 0 && <small className="ov-note">No scenes yet. In Scenes, add forms to a scene.</small>}
              <ul className="scene-list">
                {sceneList.map((sc, i) => (
                  <li
                    key={sc.id}
                    className="scene-row"
                    title="Open in Scenes"
                    onClick={() =>
                      go(() => {
                        sceneActions.open(sc.id);
                        useApp.getState().setMode('render');
                      })
                    }
                    data-testid="ov-scene"
                  >
                    <span className="scene-pic">{sc.thumbnail ? <img src={sc.thumbnail} alt="" /> : null}</span>
                    <span className="scene-text">
                      <span className="snap-name">{sc.name}</span>
                      <span className="snap-meta" title={sc.items.filter((p) => p.kind === 'form').map((p) => formName(p.formId ?? '')).join(', ')}>
                        {sc.items.length} item{sc.items.length === 1 ? '' : 's'} · {sizeText(sceneSizes[i])}
                      </span>
                      <span className="snap-meta">{sc.items.filter((p) => p.kind === 'form').map((p) => formName(p.formId ?? '')).join(', ') || 'Empty'}</span>
                    </span>
                    <span className="scene-actions" onClick={(e) => e.stopPropagation()}>
                      <button className="icon-btn" title={`Save this scene and its forms as its own file (${SCENE_EXT})`} onClick={() => void exportScene(sc)}>
                        <Download size={13} />
                      </button>
                      <button className="icon-btn" title="Delete this scene from the file" onClick={() => setDeletingScene(sc)}>
                        <Trash2 size={13} />
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
            <footer>
              <span>
                {sceneList.length} scene{sceneList.length === 1 ? '' : 's'} · use the forms
              </span>
              <b>{sizeText(scenesBytes)}</b>
            </footer>
          </section>
        </div>
      </div>

      <div className="ov-size">
        <div className="ov-size-head">
          <span>What makes up the {sizeText(total)}</span>
          {largest && (
            <span>
              Largest: {largest.name}, {sizeText(bytesOf(largest))}
            </span>
          )}
        </div>
        <div className="ov-bar">
          <i style={{ width: pct(drawingBytes), background: 'var(--shape)' }} />
          <i style={{ width: pct(inflationBytes), background: 'var(--dim)' }} />
          <i style={{ width: pct(formsBytes), background: 'var(--accent)' }} />
          <i style={{ width: pct(scenesBytes), background: 'var(--plate)' }} />
        </div>
        <div className="ov-legend">
          <span>
            <i style={{ background: 'var(--shape)' }} />
            Drawing {sizeText(drawingBytes)}
          </span>
          <span>
            <i style={{ background: 'var(--dim)' }} />
            Inflation {sizeText(inflationBytes)}
          </span>
          <span>
            <i style={{ background: 'var(--accent)' }} />
            Forms {sizeText(formsBytes)}
          </span>
          <span>
            <i style={{ background: 'var(--plate)' }} />
            Scenes {sizeText(scenesBytes)}
          </span>
        </div>
      </div>
      {deletingScene && <DeleteSceneDialog scene={deletingScene} onClose={() => setDeletingScene(null)} />}
      {deleting && <DeleteFormDialog form={deleting} fromFile onClose={() => setDeleting(null)} />}
    </div>
  );
}
