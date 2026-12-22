// Snapshots → Render: light the piece in a studio and save the current view
// as a picture. No cameras: orbit to the view you want, then Render.

import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, Download, ImageDown, X } from 'lucide-react';
import { useApp } from '../state/store';
import { useLibrary } from '../library/library';
import { useScenes } from '../state/scenes';
import { ASPECTS, outputSize, renderHook, useRender, type Backdrop, type RenderSize } from '../viewer/renderStore';
import { allStudios, skyRoom, studioById, type StudioDef } from '../viewer/studio';
import { ENDLESS_DOMES, domeFits, endlessDomeFor } from '../viewer/endless';
import { leaveEndless, pickDome, setEndless } from '../viewer/endlessPick';
import '../state/endlessPack';
import { importHdris, removeHdri, restoreHdris } from '../viewer/customHdri';
import { studioPano, studioPreview } from '../viewer/studioPreview';
import { saveFiles } from '../io/files';
import { ColorSwatch } from './ColorPicker';
import { Segmented, SetRow, SliderField, Toggle } from './controls';
import { RenderProgressBar, type RenderState } from './RenderProgress';
import { PositionControls } from './PositionControls';
import { RenderFrames } from './RenderFrames';

// Black and White are colours (Guy): one row. s76 (Guy): Endless joins it, as a fifth.
type BgChoice = Backdrop | 'endless';
const BACKDROPS: { value: BgChoice; label: string; title: string }[] = [
  { value: 'studio', label: 'Studio', title: "The studio's own backdrop" },
  { value: 'hdri', label: 'HDRI', title: 'The HDRI itself behind the piece (Blur softens it)' },
  { value: 'endless', label: 'Endless', title: 'A park or city that goes on for ever, with its own ground round the piece' },
  { value: 'transparent', label: 'Clear', title: 'See-through (PNG only)' },
  { value: 'colour', label: 'Colour', title: 'One colour (black, white or any)' },
];

/** The four Endless domes as a 2 x 2 picker (s76, Guy): park and city across, day and night down. */
const DOME_TILES: { id: string; label: string }[] = [
  { id: 'park', label: 'Park day' },
  { id: 'city', label: 'City day' },
  { id: 'night', label: 'Park night' },
  { id: 'city-night', label: 'City night' },
];

const BG_PRESETS = [
  { name: 'Black', color: '#000000' },
  { name: 'White', color: '#ffffff' },
  { name: 'Studio grey', color: '#1b1d22' },
  { name: 'Light grey', color: '#d9dadc' },
];

// Bring back the HDRIs you imported before.
void restoreHdris();

/** `show`: 'studio' = lights and background (Studio tab), 'output' = the
 *  picture and the Render button (Export tab), 'all' = both. */
export function RenderSection({ show = 'all', head, children }: { show?: 'all' | 'studio' | 'output'; head?: ReactNode; children?: ReactNode }) {
  const r = useRender();
  const bgNow: BgChoice = r.endless ? 'endless' : r.backdrop === 'black' || r.backdrop === 'white' ? 'colour' : r.backdrop;
  const libView = useLibrary((s) => s.view);
  const inRender = useApp((s) => s.mode === 'render');
  const scene = useScenes((s) => s.scenes.find((x) => x.id === s.activeId) ?? null);
  // What's being rendered: the open scene (Render mode) or the open form.
  const view = inRender ? (scene && scene.items.some((i) => i.kind === 'form') ? { name: scene.name } : null) : libView;
  const showToast = useApp((s) => s.showToast);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<RenderState>({ fraction: 0, step: 'Starting' });
  const cancel = useRef(false);

  const ratio = ASPECTS.find((a) => a.id === r.aspect)?.ratio ?? renderHook.viewAspect();
  const [w, h] = outputSize(r.size, ratio);

  const go = async () => {
    if (!renderHook.render || !view) {
      showToast(inRender ? 'Add a form to the scene first, then Render.' : 'Pick a form first, then Render.');
      return;
    }
    setBusy(true);
    setProgress({ fraction: 0, step: 'Starting' });
    cancel.current = false;
    try {
      const shape = ASPECTS.find((a) => a.id === r.aspect)?.ratio ?? renderHook.viewAspect();
      const [w, h] = outputSize(r.size, shape);
      const mime = r.format === 'png' ? 'image/png' : 'image/jpeg';
      const blob = await renderHook.render(
        w,
        h,
        mime,
        (d, t, step) => setProgress({ fraction: d / t, step }),
        () => cancel.current,
      );
      if (cancel.current) {
        showToast('Render cancelled.');
        return;
      }
      if (!blob) throw new Error('nothing drawn');
      const base = view.name.replace(/[^\w\- .]+/g, '').trim() || 'simflate';
      const name = `${base} - ${studioById(r.studio).name} ${w}x${h}.${r.format === 'png' ? 'png' : 'jpg'}`;
      const where = await saveFiles([{ name, data: blob, type: mime }]);
      if (where) showToast(`Saved ${name} to ${where}.`);
    } catch (e) {
      showToast(`Render failed: ${String((e as Error)?.message ?? e)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="render-section">
      <div className="render-body">
        {show !== 'output' && (<>
        {!inRender && <PositionControls />}
        {head}

        {/* Lighting: the HDRI and how it's turned, raised, bright and warm. */}
        <StudioPicker />

        {/* One row per setting, as in the Inflate panel (Guy: no scrolling). */}
        <SetRow label="Rotation" info="Turns the studio's lights round the piece, −180° (left) … 180° (right).">
          <SliderField value={r.angle} min={-180} max={180} onChange={(v) => r.set({ angle: v })} unit="°" testId="render-angle" />
        </SetRow>
        <SetRow label="Light height" info="−1: low, grazing light … 1: overhead.">
          <SliderField value={r.height} min={-1} max={1} step={0.02} digits={2} onChange={(v) => r.set({ height: v })} testId="render-height" />
        </SetRow>
        <SetRow label="Brightness" info="Darker … brighter, in stops.">
          <SliderField value={r.exposure} min={-1.5} max={1.5} step={0.1} digits={1} onChange={(v) => r.set({ exposure: v })} />
        </SetRow>
        <SetRow label="Light edges" info="0: crisp edges on the studio lights' reflections … 1: soft.">
          <SliderField value={r.softness} min={0} max={1} step={0.05} digits={2} onChange={(v) => r.set({ softness: v })} testId="render-softness" />
        </SetRow>
        <SetRow label="Warmth" info="The light's colour, as a camera's white balance: −100 cool (bluish) … 100 warm (amber).">
          <SliderField value={Math.round((r.warmth ?? 0) * 100)} min={-100} max={100} onChange={(v) => r.set({ warmth: v / 100 })} testId="render-warmth" />
        </SetRow>

        {/* Shadows (session 47 rework, Guy: as in the real world, dialled in): in
            Render, and on the view's still frame (after a moment untouched). */}
        <label className="sub-label">Shadows and depth</label>
        <SetRow label="Shadows" info="The studio's light, shadowed by every item as in the real world: one floor shades the next, light comes in from the open sides, leaves shade the deck. 100: as physics says; lower: lighter. Softness: Shadow softness, under Ground. Worked out in Render and on the still view, not while moving; off is quicker.">
          <SwitchSlider on={r.shadows} onToggle={(b) => r.set({ shadows: b })} value={Math.round((r.shadowAmount ?? 1) * 100)} onChange={(v) => r.set({ shadowAmount: v / 100 })} testId="render-shadows" />
        </SetRow>
        <SetRow label="Ambient occlusion" info="Fine contact darkening in folds, wrinkles and where pieces meet. 0: off … 100.">
          <SliderField value={Math.round((r.aoAmount ?? 0.5) * 100)} onChange={(v) => r.set({ aoAmount: v / 100 })} testId="render-ao" />
        </SetRow>

        <label className="sub-label">Background</label>
        {/* s76 (Guy): five choices on one row, never wider; what a choice needs drops
            below it (Colour: its square; Endless: the four domes). Endless is kept as its
            own switch over the backdrop, so the choice under it comes back when it's left. */}
        <div className="bg-row">
          <Segmented small value={bgNow} options={BACKDROPS} onChange={(v) => (v === 'endless' ? setEndless(true) : leaveEndless({ backdrop: v }))} />
        </div>
        {bgNow === 'colour' && (
          <SetRow label="Colour" info="The background's colour: click the square to change it.">
            <ColorSwatch value={r.colour} onChange={(c) => r.set({ colour: c })} presets={BG_PRESETS} title="Background colour: click to change" testId="render-colour" />
          </SetRow>
        )}
        {bgNow === 'endless' && <DomePicker />}
        {(bgNow === 'hdri' || bgNow === 'endless') && (
          <SetRow label="Blur" info="Softens the picture behind the piece (the lighting stays as it is): 0 sharp … 100 very soft.">
            <SliderField value={Math.round((r.bgBlur ?? 0.3) * 100)} onChange={(v) => r.set({ bgBlur: v / 100 })} testId="render-bg-blur" />
          </SetRow>
        )}
        {bgNow === 'hdri' && (
          <SetRow label="Room size" info="How far the photo's walls stand from the pieces, in metres, so they stand upright instead of leaning and smearing onto the floor. 0: open (outdoors). Each HDRI starts at its own size.">
            <SliderField value={skyRoom(studioById(r.studio), r.bgRoom) / 1000} min={0} max={30} step={0.5} digits={1} unit=" m" onChange={(v) => r.set({ bgRoom: Math.round(v * 1000) })} testId="render-bg-room" />
          </SetRow>
        )}
        {children}

        </>)}
        {show !== 'studio' && (<>
        <label className="sub-label">Picture shape</label>
        <Segmented small value={r.aspect} options={ASPECTS.map((a) => ({ value: a.id, label: a.label }))} onChange={(v) => r.set({ aspect: v })} />
        <div className="render-row">
          <Segmented
            small
            value={String(r.size) as '1024' | '2048' | '4096' | '8192'}
            options={[
              { value: '1024', label: '1K' },
              { value: '2048', label: '2K' },
              { value: '4096', label: '4K' },
              { value: '8192', label: '8K' },
            ]}
            onChange={(v) => r.set({ size: Number(v) as RenderSize })}
          />
          <Segmented
            small
            value={r.format}
            options={[
              { value: 'png', label: 'PNG' },
              {
                value: 'jpeg',
                label: 'JPEG',
                title: !r.endless && r.backdrop === 'transparent' ? 'JPEG has no see-through background' : undefined,
              },
            ]}
            onChange={(v) => r.set({ format: v })}
          />
        </div>
        {inRender && (
          <Toggle
            checked={r.pieceReflect}
            onChange={(b) => r.set({ pieceReflect: b })}
            label="Pieces reflect each other"
            testId="render-piece-reflect"
          />
        )}
        {/* Scenes: the frames to render, with the one Render button at the bottom. */}
        {inRender ? (
          <RenderFrames />
        ) : (
          <div className="render-foot">
            {busy ? (
              <RenderProgressBar state={progress} onCancel={() => (cancel.current = true)} />
            ) : (
              <button className="btn primary render-go" onClick={go} disabled={!view} data-testid="render-go">
                <ImageDown size={14} /> Render {w} × {h}
              </button>
            )}
          </div>
        )}
        </>)}
      </div>
    </section>
  );
}

/** A switch with its slider beside it (Guy, session 47): the slider greys out when off. */
function SwitchSlider({ on, onToggle, value, onChange, testId }: { on: boolean; onToggle: (b: boolean) => void; value: number; onChange: (v: number) => void; testId: string }) {
  return (
    <div className="switch-slider">
      <Toggle checked={on} onChange={onToggle} label="" testId={`${testId}-on`} />
      <div className={on ? 'switch-slider-value' : 'switch-slider-value is-off'}>
        <SliderField value={value} onChange={onChange} testId={testId} />
      </div>
    </div>
  );
}

/** The chrome-ball picture of a studio (made once, then cached). */
function Thumb({ def }: { def: StudioDef }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    studioPreview(def)
      .then((u) => live && setSrc(u))
      .catch(() => live && setSrc(null));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [def.id, def.hdri]);
  return src ? <img className="studio-thumb" src={src} alt="" /> : <span className="studio-thumb" />;
}

/** The picked lighting as a 2:1 picture, all the way round (session 49, Guy: KeyShot's rectangle). */
function Pano({ def }: { def: StudioDef }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    studioPano(def)
      .then((u) => live && setSrc(u))
      .catch(() => live && setSrc(null));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [def.id, def.hdri]);
  return src ? <img className="studio-pano" src={src} alt="" /> : <span className="studio-pano" />;
}

const groupOf = (s: StudioDef) => s.group ?? 'Studios';

/** The Endless dome on screen (null: Endless off). */
function domeNow() {
  const r = useRender.getState();
  return r.endless ? endlessDomeFor(studioById(r.studio), r.endlessPicture ?? 0, r.endlessDome) : null;
}

/** The HDRIs to choose from (s76, Guy): with Endless on, those its dome recommends come
 *  first (`best`); the rest follow as usual (`rest`), still pickable. The arrows and
 *  [ ] step through `best` only. Your own HDRIs never join a dome's list. */
function studioChoices(): { best: StudioDef[]; rest: StudioDef[] } {
  const dome = domeNow();
  const all = allStudios();
  if (!dome) return { best: [], rest: all };
  return { best: all.filter((s) => domeFits(dome, s)), rest: all.filter((s) => !domeFits(dome, s)) };
}

/** Step to the next / previous studio (with Endless on, through those its dome recommends). */
function stepStudio(d: number) {
  const { best, rest } = studioChoices();
  const all = best.length ? best : rest;
  const i = Math.max(
    0,
    all.findIndex((s) => s.id === useRender.getState().studio),
  );
  useRender.getState().set({ studio: all[(i + d + all.length) % all.length].id });
}

/** Endless's four domes, 2 x 2, each a strip of its own picture (s76, Guy). */
function DomePicker() {
  const r = useRender();
  const on = endlessDomeFor(studioById(r.studio), r.endlessPicture ?? 0, r.endlessDome)?.id;
  return (
    <div className="dome-grid" data-testid="endless-domes">
      {DOME_TILES.filter((t) => ENDLESS_DOMES.some((d) => d.id === t.id)).map((t) => (
        <button key={t.id} className={`dome-tile${t.id === on ? ' on' : ''}`} onClick={() => pickDome(t.id)} title={`${ENDLESS_DOMES.find((d) => d.id === t.id)?.name}: picks lighting that goes with it`} data-testid={`endless-dome-${t.id}`}>
          <img src={`/endless/thumbs/${t.id}.jpg`} alt="" draggable={false} />
          <span>{t.label}</span>
        </button>
      ))}
    </div>
  );
}

/** Studio dropdown with previews, ◀ ▶ to step through ([ and ] keys too), and Import HDRI. */
function StudioPicker() {
  const r = useRender();
  const showToast = useApp((s) => s.showToast);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  // useRender() re-renders this when your HDRIs change.
  const list = studioChoices();
  const current = studioById(r.studio);
  const dome = r.endless ? endlessDomeFor(current, r.endlessPicture ?? 0, r.endlessDome) : null;
  // An HDRI the Endless dome doesn't recommend: allowed, marked with a small amber dot.
  const mismatch = !!dome && !domeFits(dome, current);
  const item = (s: StudioDef) => (
    <div key={s.id} className={`studio-item${s.id === r.studio ? ' on' : ''}`}>
      <button className="studio-pick" onClick={() => r.set({ studio: s.id })} title={s.hint} data-testid={`studio-${s.id}`}>
        <Thumb def={s} />
        <span className="studio-name">{s.name}</span>
      </button>
      {s.id.startsWith('hdri:') && (
        <button className="icon-btn studio-remove" onClick={() => void removeHdri(s.id.slice(5))} title={`Remove ${s.hint}`}>
          <X size={13} />
        </button>
      )}
    </div>
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, [contenteditable]')) return;
      if (e.key === '[' || e.key === ']') {
        e.preventDefault();
        stepStudio(e.key === ']' ? 1 : -1);
      } else if (e.key === 'Escape') setOpen(false);
    };
    const onDown = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown);
    };
  }, []);

  // The open list reaches down to just above the Render button (Guy).
  useLayoutEffect(() => {
    const m = menu.current;
    if (!open || !m) return;
    const fit = () => {
      const go = document.querySelector('[data-testid=render-go]');
      const bottom = go ? go.getBoundingClientRect().top - 8 : window.innerHeight - 16;
      m.style.maxHeight = `${Math.max(200, bottom - m.getBoundingClientRect().top)}px`;
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [open]);

  return (
    <div className="studio-picker" ref={box}>
      {/* Import sits on the Lighting heading, as + Environment does (session 49, Guy), so the picture gets the width. */}
      <div className="studio-list-head">
        <label className="sub-label">Lighting</label>
        <button className="icon-btn" onClick={() => fileInput.current?.click()} title="Import HDRI: add your own (.hdr or .exr); pick several at once. They join the list." data-testid="hdri-import">
          <Download size={14} />
          <span className="icon-btn-label">HDRI</span>
        </button>
      </div>
      {/* ◀ picker ▶ (Guy, session 40); the open list is as wide as the picker, under it. */}
      <div className="studio-bar">
        <button className="icon-btn" onClick={() => stepStudio(-1)} title="Previous ( [ )" data-testid="studio-prev">
          <ChevronLeft size={16} />
        </button>
        {/* The name with the drop-down arrow, the whole lighting under it (session 49, Guy). */}
        <div className="studio-current-wrap">
        <button className={`studio-current studio-current-pano${open ? ' on' : ''}`} onClick={() => setOpen(!open)} title={current.hint} data-testid="studio-menu">
          <span className="studio-current-head">
            <span className="studio-name">{current.name}</span>
            {mismatch && <span className="studio-mismatch" title={`Doesn't match ${dome!.name}`} data-testid="studio-mismatch" />}
            <ChevronDown size={14} />
          </span>
          <Pano def={current} />
        </button>
        {open && (
          <div className="studio-menu" ref={menu} data-testid="studio-list">
            {/* s76 (Guy): with Endless on, the dome's own HDRIs first under one heading, a line, then the rest as usual. */}
            {list.best.length > 0 && <div className="studio-group" data-testid="studio-best">Best with {dome?.name ?? 'this background'}</div>}
            {list.best.map((s) => item(s))}
            {list.best.length > 0 && <div className="studio-sep" />}
            {list.rest.map((s, i) => (
              <Fragment key={s.id}>
                {(i === 0 || groupOf(list.rest[i - 1]) !== groupOf(s)) && <div className="studio-group">{groupOf(s)}</div>}
                {item(s)}
              </Fragment>
            ))}
          </div>
        )}
        </div>
        <button className="icon-btn" onClick={() => stepStudio(1)} title="Next ( ] )" data-testid="studio-next">
          <ChevronRight size={16} />
        </button>
      </div>
      <input
        ref={fileInput}
        type="file"
        multiple
        accept=".hdr,.exr,.jpg,.jpeg,.png"
        hidden
        data-testid="hdri-file"
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          if (!files.length) return;
          importHdris(files)
            .then((n) => showToast(`Added ${n} HDRI${n > 1 ? 's' : ''}. They're at the end of the list: step through with the arrows or [ and ].`))
            .catch((err) => showToast(`Could not use that HDRI: ${String((err as Error)?.message ?? err)}`));
        }}
      />
    </div>
  );
}
