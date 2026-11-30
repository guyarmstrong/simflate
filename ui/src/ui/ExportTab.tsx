// Export tab: the last tab on the right panel in Draft, Inflate and Forms, so
// every export is two clicks away in one place (Guy, session 34: replaces the
// Quick export PNG and Export outline buttons on the top bar).

import { useEffect, useState } from 'react';
import { useApp } from '../state/store';
import { useLibrary } from '../library/library';
import { InfoTip, Segmented, Toggle } from './controls';
import { ExportRows, exportItems, onPackTextures, packTextures, setPackTextures, type ExportItem, type OnScreen } from './exports';
import { PNG_SIZES, picFormat, pngSize, quickPng, setPicFormat, setPngSize, type PicFormat, type PngSize } from './quickPng';
import { buildDxf, buildSvg } from '../io/flatExport';
import { saveFiles } from '../io/files';
import { WebPreview } from './WebPreview';
import { AnimationExport } from './AnimationExport';
import { exportForm } from './FormCard';

/** The tab row at the top of the right panel (same look in every mode). */
export function PanelTabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string }[]; value: T; onChange: (t: T) => void }) {
  return (
    <nav className="panel-tabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={value === t.id} className={value === t.id ? 'on' : ''} onClick={() => onChange(t.id)} data-testid={`tab-${t.id}`}>
          {t.label}
        </button>
      ))}
    </nav>
  );
}

type Where = 'draft' | 'inflate' | 'forms' | 'render';

const VIEW_NAME: Record<Where, string> = { draft: 'the Draw board', inflate: 'the 3D view', forms: 'the 3D view', render: 'the scene' };

export function ExportTab({ where, onScreen }: { where: Where; onScreen?: () => OnScreen | null }) {
  const showToast = useApp((s) => s.showToast);
  useApp((s) => s.shapes); // outline buttons follow the board
  useApp((s) => s.selected);
  useLibrary((s) => s.view); // Forms: ready once a form is open
  const [size, setSize] = useState<PngSize>(pngSize);
  const [fmt, setFmt] = useState<PicFormat>(picFormat);
  const [tex, setTex] = useState(packTextures);
  useEffect(() => onPackTextures(() => setTex(packTextures())), []);
  const [busy, setBusy] = useState(false);

  const png = async () => {
    setBusy(true);
    try {
      const at = await quickPng(Number(size), fmt);
      showToast(at ? `Saved to ${at}` : 'Nothing on screen to save yet.');
    } catch (e) {
      showToast(`Could not save the picture: ${String((e as Error)?.message ?? e)}`);
    } finally {
      setBusy(false);
    }
  };

  const models: ExportItem[] = where === 'draft' || where === 'render' || !onScreen ? [] : exportItems(onScreen, showToast).filter((it) => it.label !== 'PNG image');
  const outline = where === 'forms' || where === 'render' ? [] : outlineItems(where === 'draft');
  const label = PNG_SIZES.find((o) => o.value === size)!.label;

  // Session 48 (Guy): the open form as its own Simflate file (welds and materials kept).
  const view = useLibrary.getState().view;
  const openForm = view?.kind === 'snapshot' ? useLibrary.getState().snapshots.find((s) => s.id === view.id) : undefined;
  const simform: ExportItem[] = [
    {
      label: 'Simflate form',
      hint: '.simform · welds, materials',
      title: 'This form as its own Simflate file. Bring it back into any project with its weld, finish and material exactly as here.',
      disabled: !openForm,
      run: () => {
        if (openForm) void exportForm(openForm);
      },
    },
  ];

  return (
    <section className="export-section export-split" data-testid={`export-${where}`}>
      {where === 'forms' && (
        <div className="export-block">
          <h3 className="export-head">Simflate file</h3>
          <ExportRows items={simform} showToast={showToast} testPrefix="simform-export" />
        </div>
      )}
      {(where === 'forms' || models.length > 0) && (
        <div className="export-block">
          <h3 className="export-head">3D files</h3>
          {where === 'forms' && <WebPreview mode="form" />}
          {models.length > 0 && (
            <>
              <ExportRows items={models} showToast={showToast} />
              {onScreen && <AnimationExport onScreen={onScreen} />}
              <span title="The finish and TIG weld baked into image maps, saved with KeyShot, SketchUp, Rhino and OBJ files. Off: plain stainless materials, quicker.">
                <Toggle checked={tex} onChange={setPackTextures} label="Package textures" testId="pack-textures" />
              </span>
              {models.every((it) => it.disabled) && <p className="muted small">{where === 'forms' ? 'Pick a form first.' : 'Inflate the shape first.'}</p>}
            </>
          )}
        </div>
      )}

      {outline.length > 0 && (
        <div className="export-block">
          <h3 className="export-head">
            Flat outline <InfoTip text="Real size in mm; Outline, Weld and Construction on their own layers. For DWG: open the DXF in AutoCAD and Save as DWG." />
          </h3>
          <ExportRows items={outline} showToast={showToast} />
        </div>
      )}

      <div className="export-block export-pictures">
        <h3 className="export-head">Picture</h3>
        <div className="export-row">
          <span className="sub-label">Size</span>
          <Segmented
            small
            value={size}
            options={PNG_SIZES.map((o) => ({ value: o.value, label: o.label, title: `${o.value} px on the long side` }))}
            onChange={(v) => {
              setSize(v);
              setPngSize(v);
            }}
          />
        </div>
        <div className="export-row">
          <span className="sub-label">Format</span>
          <Segmented
            small
            value={fmt}
            options={[
              { value: 'png', label: 'PNG', title: 'Sharp, no loss; bigger files' },
              { value: 'jpg', label: 'JPEG', title: 'Small files, for email and the web' },
            ]}
            onChange={(v) => {
              setFmt(v);
              setPicFormat(v);
            }}
          />
        </div>
        <button className="export-item" disabled={busy} onClick={() => void png()} data-testid="export-png" title={`${VIEW_NAME[where]}, exactly as on screen`}>
          <span>{busy ? 'Saving…' : fmt === 'jpg' ? 'JPEG image' : 'PNG image'}</span>
          <em>{label} · as on screen</em>
        </button>
      </div>
    </section>
  );
}

/** The flat drawing as DXF / SVG: selected or all in Draft, all in Inflate. */
function outlineItems(withSelected: boolean): ExportItem[] {
  const st = useApp.getState();
  const save = (which: 'selected' | 'all', format: 'dxf' | 'svg') => async (): Promise<string | null> => {
    const s = useApp.getState();
    const shapes = which === 'selected' ? s.shapes.filter((x) => s.selected.includes(x.id)) : s.shapes;
    if (!shapes.length) return null;
    const name = `${s.project.name} Rev ${s.project.rev} ${which === 'selected' ? 'selection' : 'outline'}.${format}`;
    return saveFiles([{ name, data: format === 'dxf' ? buildDxf(shapes) : buildSvg(shapes), type: format === 'dxf' ? 'application/dxf' : 'image/svg+xml' }]);
  };
  const none = !st.shapes.length;
  const noSel = !st.selected.length;
  return [
    ...(withSelected
      ? [
          { label: 'Selected as DXF', hint: '.dxf · AutoCAD, cutting', disabled: noSel, run: save('selected', 'dxf') },
          { label: 'Selected as SVG', hint: '.svg · Illustrator', disabled: noSel, run: save('selected', 'svg') },
        ]
      : []),
    { label: withSelected ? 'All as DXF' : 'Outline as DXF', hint: '.dxf · AutoCAD, cutting', title: 'Everything on the board as DXF, real size in mm.', disabled: none, run: save('all', 'dxf') },
    { label: withSelected ? 'All as SVG' : 'Outline as SVG', hint: '.svg · Illustrator', title: 'Everything on the board as SVG, real size in mm.', disabled: none, run: save('all', 'svg') },
  ];
}
