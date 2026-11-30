// Labels on the picked part (session 39, Guy; KeyShot's labels, simplified):
// "+ Label" picks an image, then a click on the part puts it there. One line
// per label (thumbnail, name, eye, ×); the picked one's settings open under
// it: Mapping (planar / cylinder / sphere / flat sheet), Size, Rotate,
// Finish (print … etched, engraved, embossed) and its colour, and Move.

import { useRef } from 'react';
import { Eye, EyeOff, Move, Plus, X } from 'lucide-react';
import { useApp } from '../state/store';
import { scenes, useScenes, type SceneLabel } from '../state/scenes';
import { useLabelPlace } from '../state/labelPlace';
import { LABEL_FINISHES, LABEL_MAPPINGS, LABEL_MATERIAL_START, labelColour, labelImageFromFile, type LabelFinish, type LabelMapping } from '../viewer/labels';
import { ColorSwatch } from './ColorPicker';
import { Segmented, Select, SliderField } from './controls';

const newId = () => `label-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export function SceneLabels() {
  const part = useScenes((s) => s.scenes.find((x) => x.id === s.activeId)?.items.find((i) => i.id === s.selected) ?? null);
  const placing = useLabelPlace((s) => s.placing);
  const file = useRef<HTMLInputElement>(null);
  // The open label is the picked one (its tree row too): the panel dresses it (session 42).
  const open = useScenes((s) => s.label);
  if (!part || (part.kind !== 'form' && part.kind !== 'model')) return null;
  const labels = part.labels ?? [];
  const setOpen = (id: string | null) => scenes.selectLabel(part.id, id);

  const save = (next: SceneLabel[]) => scenes.updatePart(part.id, { labels: next });
  // Read fresh: Move's click comes later.
  const current = () => useScenes.getState().scenes.find((x) => x.id === useScenes.getState().activeId)?.items.find((i) => i.id === part.id)?.labels ?? [];
  const change = (id: string, patch: Partial<SceneLabel>) => save(current().map((l) => (l.id === id ? { ...l, ...patch } : l)));
  const place = (done: (at: SceneLabel['at'], normal: SceneLabel['normal'], uv?: [number, number]) => void) => {
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      useLabelPlace.setState({ placing: null });
      window.removeEventListener('keydown', esc, true);
    };
    useLabelPlace.setState({
      placing: {
        partId: part.id,
        done: (at, normal, uv) => {
          window.removeEventListener('keydown', esc, true);
          done(at, normal, uv);
        },
      },
    });
    useApp.getState().showToast('Click on the part where the label goes (Esc to stop).');
    window.addEventListener('keydown', esc, true);
  };

  const add = async (f: File) => {
    const { image, aspect } = await labelImageFromFile(f);
    const id = newId();
    const partId = part.id;
    place((at, normal, uv) => {
      const l: SceneLabel = { id, name: f.name.replace(/\.[^.]+$/, ''), image, aspect, at, normal, uvAt: uv, size: 80, rotation: 0, finish: 'print', mapping: 'planar' };
      scenes.updatePart(partId, { labels: [...current(), l] });
      setOpen(id);
    });
  };

  return (
    <section className="labels-sec" data-testid="labels">
      <div className="one-row labels-head">
        <span>Labels</span>
        <button className="btn small" onClick={() => file.current?.click()} title="Add an image (PNG, JPG or SVG), then click on the part where it goes" data-testid="label-add">
          <Plus size={13} /> Label
        </button>
        <input
          ref={file}
          type="file"
          accept="image/png,image/jpeg,image/svg+xml,image/webp"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void add(f);
          }}
          data-testid="label-file"
        />
      </div>
      {placing?.partId === part.id && <p className="muted small label-hint">Click on the part where it goes · Esc to stop</p>}
      {labels.map((l) => (
        <div key={l.id} className={`label-item${open === l.id ? ' open' : ''}`}>
          <div className="label-row" onClick={() => setOpen(open === l.id ? null : l.id)} data-testid="label-row">
            <img src={l.image} alt="" />
            <input
              value={l.name}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => change(l.id, { name: e.target.value })}
              title="Its name"
            />
            <button
              className="icon-btn"
              title={l.hidden ? 'Show' : 'Hide'}
              onClick={(e) => {
                e.stopPropagation();
                change(l.id, { hidden: !l.hidden });
              }}
            >
              {l.hidden ? <EyeOff size={13} /> : <Eye size={13} />}
            </button>
            <button
              className="icon-btn"
              title="Remove the label"
              onClick={(e) => {
                e.stopPropagation();
                save(labels.filter((x) => x.id !== l.id));
              }}
              data-testid="label-remove"
            >
              <X size={13} />
            </button>
          </div>
          {open === l.id && (
            <div className="mat-panel">
              <div className="cline" title="Its width, mm">
                <span>Size</span>
                <SliderField value={l.size} log min={5} max={2000} unit="mm" onChange={(v) => change(l.id, { size: v })} testId="label-size" />
              </div>
              <div className="cline" title="Turned about the surface">
                <span>Rotate</span>
                <SliderField value={l.rotation} min={-180} max={180} unit="°" onChange={(v) => change(l.id, { rotation: v })} testId="label-rotate" />
              </div>
              <div className="cline" title="How it wraps onto the part">
                <span>Mapping</span>
                <Select<LabelMapping>
                  value={l.mapping ?? 'planar'}
                  options={LABEL_MAPPINGS.filter((m) => m.value !== 'sheet' || part.kind === 'form').map((m) => ({ value: m.value, label: m.label, title: m.title }))}
                  onChange={(v) => change(l.id, { mapping: v })}
                  testId="label-mapping"
                />
              </div>
              {l.mapping === 'cylinder' && (
                <div className="cline" title="The part's axis it wraps round">
                  <span>Axis</span>
                  <Segmented<'x' | 'y' | 'z'>
                    small
                    value={l.axis ?? 'z'}
                    options={[
                      { value: 'x', label: 'X' },
                      { value: 'y', label: 'Y' },
                      { value: 'z', label: 'Z' },
                    ]}
                    onChange={(v) => change(l.id, { axis: v })}
                  />
                </div>
              )}
              <div className="cline" title="What it's made of">
                <span>Finish</span>
                <Select<LabelFinish>
                  value={l.finish}
                  options={LABEL_FINISHES.map((f) => ({ value: f.value, label: f.label, title: f.title }))}
                  // Material: any library material, picked above (the panel is on this label now).
                  onChange={(v) => change(l.id, v === 'material' ? { finish: v, material: l.material ?? LABEL_MATERIAL_START } : { finish: v })}
                  testId="label-finish"
                />
              </div>
              {LABEL_FINISHES.find((f) => f.value === l.finish)?.colour && (
                <div className="colour-line">
                  <span>Colour</span>
                  <ColorSwatch value={labelColour(l)} onChange={(c) => change(l.id, { color: c })} title="The mark's colour: click to change" testId="label-colour" />
                </div>
              )}
              <button className="btn small" onClick={() => place((at, normal, uv) => change(l.id, { at, normal, uvAt: uv }))} title="Click on the part where it should go" data-testid="label-move">
                <Move size={13} /> Move
              </button>
            </div>
          )}
        </div>
      ))}
    </section>
  );
}
