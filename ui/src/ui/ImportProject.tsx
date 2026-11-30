// File → Import of a .simflate (session 48, Guy): pick what joins the open
// file. Everything starts ticked; each form shows its card (preview and facts)
// so a badly named one is still recognisable. A ticked scene brings the forms
// and CAD models it uses. A drawing is offered only when it isn't already a form.

import { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { useApp } from '../state/store';
import type { Shape } from '../model/shapes';
import { FormScreen } from './FormCard';
import { DrawingThumb } from './FileOverview';
import { drawingAlreadyHere, formStatus, importProjectParts, type ProjectParts } from '../io/simfiles';

export function ImportProjectDialog({ parts, onClose }: { parts: ProjectParts; onClose: () => void }) {
  const status = useMemo(() => new Map(parts.forms.map((f) => [f.id, formStatus(f)])), [parts]);
  const [forms, setForms] = useState(() => new Set(parts.forms.filter((f) => status.get(f.id) !== 'already').map((f) => f.id)));
  const [sceneIds, setSceneIds] = useState(() => new Set(parts.scenes.map((s) => s.id)));
  const drawingHere = useMemo(() => drawingAlreadyHere(parts.shapes), [parts]);
  const [drawing, setDrawing] = useState(parts.shapes.length > 0 && !drawingHere);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const flip = (set: Set<string>, id: string) => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  };
  const count = forms.size + sceneIds.size + (drawing ? 1 : 0);
  const formName = (id: string) => parts.forms.find((f) => f.id === id)?.name ?? 'missing form';
  const go = async () => {
    setBusy(true);
    try {
      const msg = await importProjectParts(parts, { forms, scenes: sceneIds, drawing });
      useApp.getState().showToast(msg);
      onClose();
    } catch (e) {
      useApp.getState().showToast(`Could not import: ${String((e as Error)?.message ?? e)}`);
      setBusy(false);
    }
  };

  return (
    <div className="solvers-shade" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className="solvers-panel import-panel" role="dialog" aria-label="Import from a project" data-testid="import-project">
        <header className="solvers-head">
          <div>
            <h2>Import from {parts.file}.simflate</h2>
            <p className="import-sub">Untick anything you don't want in this project. Forms already here, unchanged, are greyed out.</p>
          </div>
          <button className="solvers-x" onClick={onClose} aria-label="Close" title="Close (Esc)">
            <X size={16} />
          </button>
        </header>

        <div className="import-cols">
          {parts.shapes.length > 0 && (
            <section className="import-col">
              <h3>Drawing <small>not yet a form</small></h3>
              <label className={`import-item${drawing ? ' on' : ''}${drawingHere ? ' off' : ''}`}>
                <input type="checkbox" checked={drawing} disabled={drawingHere} onChange={() => setDrawing(!drawing)} />
                <span className="import-body">
                  <DrawingThumb shapes={parts.shapes as Shape[]} />
                  {drawingHere ? <small className="import-tag">Already in your drawing, unchanged</small> : <small>Added to your drawing, selected, ready to move</small>}
                </span>
              </label>
            </section>
          )}

          <section className="import-col wide">
            <h3>
              Forms <small>{[...forms].length} of {parts.forms.length} ticked</small>
            </h3>
            {parts.forms.length === 0 && <small className="import-note">No forms in this file.</small>}
            <div className="import-list">
              {parts.forms.map((f) => {
                const st = status.get(f.id);
                const on = forms.has(f.id);
                return (
                  <label key={f.id} className={`import-item${on ? ' on' : ''}${st === 'already' ? ' off' : ''}`} data-testid="import-form">
                    <input type="checkbox" checked={on} disabled={st === 'already'} onChange={() => setForms(flip(forms, f.id))} />
                    <span className="import-body">
                      <FormScreen snap={f} fromFile hideActions onDelete={() => {}} />
                      {st === 'already' && <small className="import-tag">Already in this file, unchanged</small>}
                      {st === 'renamed' && <small className="import-tag warn">Same name as one of yours: comes in as “{f.name} (2)”</small>}
                    </span>
                  </label>
                );
              })}
            </div>
          </section>

          <section className="import-col">
            <h3>
              Scenes <small>{sceneIds.size} of {parts.scenes.length} ticked</small>
            </h3>
            {parts.scenes.length === 0 && <small className="import-note">No scenes in this file.</small>}
            <div className="import-list">
              {parts.scenes.map((sc) => {
                const on = sceneIds.has(sc.id);
                const formsUsed = sc.items.filter((p) => p.kind === 'form').map((p) => formName(p.formId ?? ''));
                return (
                  <label key={sc.id} className={`import-item${on ? ' on' : ''}`} data-testid="import-scene">
                    <input type="checkbox" checked={on} onChange={() => setSceneIds(flip(sceneIds, sc.id))} />
                    <span className="import-body">
                      <span className="scene-pic big">{sc.thumbnail ? <img src={sc.thumbnail} alt="" /> : null}</span>
                      <b>{sc.name}</b>
                      <small>
                        {sc.items.length} item{sc.items.length === 1 ? '' : 's'} · {[...new Set(formsUsed)].join(', ') || 'no forms'}
                      </small>
                      <small>Comes in as a new scene, with the forms and CAD models it uses.</small>
                    </span>
                  </label>
                );
              })}
            </div>
          </section>
        </div>

        <footer className="import-foot">
          <span>Nothing is left out without saying so.</span>
          <span className="grow" />
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!count || busy} onClick={() => void go()} data-testid="import-go">
            {busy ? 'Importing…' : `Import ${count} item${count === 1 ? '' : 's'}`}
          </button>
        </footer>
      </section>
    </div>
  );
}
