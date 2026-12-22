// Left-hand palette in the 3D views: the finish (quick picks), a colour coat
// over it (PVD / Iridescent / Heat tint squares, each with its own presets),
// a pressed pattern, the welds, and the analysis looks. Settings open in a
// flyout beside the palette.

import { weldWrapped } from '../viewer/materials';
import { useEffect, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, Eye, EyeOff, X } from 'lucide-react';
import { useApp } from '../state/store';
import { BEETLE_PRESETS, CANDY_PRESETS, COATS, FINISH_LOOKS, LOOKS, METALS, metalFinish, metalHasFinish, metalName, POWDER_PRESETS, PVD_PRESETS, type Coat, type PowderTexture, type FinishOpts, type Look, type LookColors, type LookInfo } from '../viewer/materials';
import { PATTERNS, type PatternId } from '../viewer/patterns';
import { finishPreview } from '../viewer/finishPreview';
import { ColorPicker, ColorSwatch } from './ColorPicker';
import { Segmented, Select, SliderField, Toggle } from './controls';
import { useFitColumn } from './fitColumn';
import { jumpToSplit, useSplitAlert } from '../sim/splitWatch';
import { useSolids } from '../state/solids';

/** Looks shown as a rendered ball: the finishes, Zebra and Mesh. */
const BALLS: Look[] = [...FINISH_LOOKS, 'zebra', 'mesh'];

type Flyout = 'brushed' | Coat | 'pattern' | 'weld';
const FLYOUT_TITLES: Record<Flyout, string> = {
  brushed: 'Brushed grain',
  pvd: 'PVD colour & variation',
  iridescent: 'Iridescent two-tone',
  heat: 'Heat-tint pattern',
  powder: 'Powder coat',
  candy: 'Candy colour',
  pattern: 'Pressed pattern',
  weld: 'Weld style',
};

/** Weld styles (session 32): kept side by side so Guy and Steve can compare
 *  and keep refining them. Rev A is the weld as shipped and the default. */
const WELD_STYLES: { id: FinishOpts['weldRev']; name: string; title: string; bead: string[] }[] = [
  { id: 'A', name: 'Rev A', title: 'As shipped: bronze-grey bead, evenly spaced ripples', bead: ['#4a3f37', '#8b7864', '#4a3f37'] },
  { id: 'B', name: 'Rev B', title: 'Dark oxide bead rounded over the edge, colour drifting slowly along the weld, one crown highlight', bead: ['#2a2230', '#7d5a48', '#2a2230'] },
  { id: 'C', name: 'Rev C', title: 'Clean bright TIG: silver crown, crisp ripples, gold and blue at its edges (a well-shielded weld)', bead: ['#5a4a38', '#d8d6d2', '#5a4a38'] },
  { id: 'D', name: 'Rev D', title: 'Fused edge, no filler (thin sheet): narrow smooth copper rim, strong slowly drifting rainbow beside it', bead: ['#3a2418', '#9a6a40', '#3a2418'] },
];

/** How a 3D form's weld is drawn (s68, Guy: keep the original and Wrapped).
 *  Saved with each form. 2D pieces look the same either way. */
function WeldMethod({ value, onChange }: { value: FinishOpts['weldMethod']; onChange: (v: 'shading' | 'wrapped') => void }) {
  return (
    <div className="weld-method" data-testid="weld-method">
      <span className="muted small">3D forms</span>
      <Segmented
        small
        value={weldWrapped(value) ? 'wrapped' : 'shading'}
        onChange={onChange}
        options={[
          { value: 'shading', label: 'Original', title: 'The original weld, painted from the mesh' },
          { value: 'wrapped', label: 'Wrapped', title: 'The weld drawn along a clean curve fitted to each finished seam, so the mesh cannot kink it' },
        ]}
      />
    </div>
  );
}

/** Contact view, beside the Plates eye above the 3D view; only there while
 *  the piece has plates (Guy). Clicking it again goes back to the finish
 *  you had. */
let beforeContact: Look = 'polished';
export function ContactButton({ plates }: { plates: boolean }) {
  const look = useApp((s) => s.look);
  const setLook = useApp((s) => s.setLook);
  const on = look === 'contact';
  useEffect(() => {
    if (!plates && on) setLook(beforeContact);
  }, [plates, on, setLook]);
  if (!plates) return null;
  return (
    <button
      className={`icon-btn${on ? ' on' : ''}`}
      onClick={() => {
        if (on) setLook(beforeContact);
        else {
          beforeContact = look;
          setLook('contact');
        }
      }}
      title={on ? 'Hide plate contact (back to your finish)' : 'Show plate contact: where the sheet touches the plates'}
      data-testid="contact-view"
    >
      {/* An eye like Plates beside it: a view switched on and off (Guy). */}
      {on ? <Eye size={14} /> : <EyeOff size={14} />}
      <span className="icon-btn-label">Plate contact</span>
    </button>
  );
}

/** The finish to go back to from an analysis look (kept while the palette is
 *  away, on the Draft tab). */
let lastFinish: Look = 'polished';

/** `embedded`: inside the Scenes materials column (Metals → Stainless):
 *  two columns side by side, no Analyse looks, and the settings shown in the
 *  column's settings area (`slot`) instead of a pop-out (session 39, Guy: no
 *  pop-outs to close; the weld styles stay one). */
export function LookPalette({
  embedded = false,
  slot = null,
  extra,
  libName,
  libPanel,
  onFinishPicked,
}: {
  embedded?: boolean;
  slot?: HTMLElement | null;
  /** Scenes: more balls in the Metals grid (sheet and plate, library materials). */
  extra?: ReactNode;
  /** Scenes: the library metal worn now (its name; Simflate's metals not lit). */
  libName?: string;
  /** Scenes: that library metal's settings, in place of Finish / Coat / Pattern / Welds. */
  libPanel?: ReactNode;
  /** Scenes: a Simflate metal or finish clicked (takes off a library material). */
  onFinishPicked?: () => void;
} = {}) {
  const fitRef = useFitColumn<HTMLElement>();
  const look = useApp((s) => s.look);
  const pvdColor = useApp((s) => s.pvdColor);
  const beetleFace = useApp((s) => s.beetleFace);
  const beetleEdge = useApp((s) => s.beetleEdge);
  const showWelds = useApp((s) => s.showWelds);
  const fo = useApp((s) => s.finishOpts);
  const { setLook, setPvdColor, setBeetle, setShowWelds, setFinishOpts } = useApp.getState();
  const isFinish = FINISH_LOOKS.includes(look);
  const is3d = useSolids((q) => q.dim) === '3d';
  const source = useApp((s) => (s.mode === 'snapshots' ? 'library' : 'live'));
  const split = useSplitAlert(source);
  const [flyout, setFlyout] = useState<Flyout | null>(null);
  const [tone, setTone] = useState<'face' | 'edge'>('face');
  const [top, setTop] = useState(80);
  const btns = useRef<Record<string, HTMLButtonElement | null>>({});
  const weldTimer = useRef<number | undefined>(undefined);
  const weldHeld = useRef(false);
  const fly = useRef<HTMLDivElement>(null);
  if (isFinish) lastFinish = look;
  const colors: LookColors = { pvd: pvdColor, beetleFace, beetleEdge };

  // A flyout stays only while what it sets is in use.
  const picked = flyout === 'brushed' ? (look === 'brushed' ? flyout : null) : flyout === 'pattern' || flyout === 'weld' ? flyout : flyout && fo.coat === flyout ? flyout : null;
  // Embedded: the settings area always shows what's in use (the coat, else the
  // brushed grain, else the pattern), unless something else was clicked.
  const inline = embedded && !!slot;
  const open = inline && picked !== 'weld' ? (picked ?? fo.coat ?? (look === 'brushed' ? 'brushed' : fo.pattern ? 'pattern' : null)) : picked;
  const floating = !inline || open === 'weld';
  useLayoutEffect(() => {
    if (flyout && !picked) setFlyout(null);
  }, [flyout, picked]);
  // Beside its button, but never off the bottom of the window (the pattern
  // flyout grows when a pattern is picked).
  useLayoutEffect(() => {
    const b = open && btns.current[open];
    const h = fly.current?.offsetHeight ?? 440;
    if (b) setTop(Math.max(56, Math.min(b.getBoundingClientRect().top - 8, window.innerHeight - h - 12)));
  }, [open, fo.pattern, fo.patternTops]);
  const toFinish = () => {
    if (!isFinish) setLook(lastFinish);
  };

  const item = (l: LookInfo) => (
    <button
      key={l.value}
      ref={(el) => {
        btns.current[l.value] = el;
      }}
      disabled={embedded && l.group === 'finish' && !metalHasFinish(fo.metal, l.value)}
      className={`look${look === l.value ? ' on' : ''}`}
      onClick={() => {
        if (l.value === 'brushed') setFlyout(look === 'brushed' && flyout === 'brushed' ? null : 'brushed');
        // Clicking the analysis look you're in goes back to your finish.
        setLook(l.group === 'analysis' && look === l.value ? lastFinish : l.value);
      }}
      title={embedded && l.group === 'finish' && !metalHasFinish(fo.metal, l.value) ? `${metalName(fo.metal)} isn’t made ${l.label.toLowerCase()}` : l.title + (l.value === 'brushed' ? ', click again for its settings' : l.group === 'analysis' && look === l.value ? ': click again to go back to your finish' : '')}
      data-testid={`look-${l.value}`}
    >
      {BALLS.includes(l.value) ? (
        // The finish balls wear the coat you've picked.
        <FinishBall look={l.value} colors={colors} opts={{ ...fo, pattern: null }} fallback={l.swatch} />
      ) : (
        <span className="look-swatch" style={{ background: l.swatch }} />
      )}
      <span className={`look-label${l.value === 'split' && split ? ' split-alert' : ''}`}>
        {l.label}
        {l.value === 'split' && split && (
          <span
            className="split-dot"
            role="button"
            title={split.title}
            data-testid="split-dot"
            onClick={(e) => {
              e.stopPropagation();
              jumpToSplit(source);
            }}
          />
        )}
      </span>
    </button>
  );

  const coatSwatch = (c: Coat) =>
    c === 'pvd'
      ? `linear-gradient(135deg, #fff8 0%, ${pvdColor} 35%, ${pvdColor} 70%, #0006 100%)`
      : c === 'iridescent'
        ? `linear-gradient(135deg, ${beetleFace} 20%, ${beetleEdge} 85%)`
        : c === 'powder'
          ? `linear-gradient(135deg, ${fo.powderColor} 55%, #0004 140%), ${fo.powderColor}`
          : c === 'candy'
            ? `radial-gradient(circle at 32% 28%, #fffb 0%, ${fo.candyColor} 30%, #000 115%)`
            : 'linear-gradient(135deg, #d9c27f, #c08a4b 35%, #7a4f8f 65%, #3f6fb0)';
  const coatName = fo.coat ? COATS.find((c) => c.value === fo.coat)!.label : 'Silver';
  const pattern = PATTERNS.find((p) => p.id === fo.pattern) ?? null;
  const pickPattern = (id: PatternId | null) => {
    const p = PATTERNS.find((x) => x.id === id);
    // Each pattern starts at its own catalogue size.
    setFinishOpts(p ? { pattern: p.id, patternSize: p.size } : { pattern: null });
    if (p) toFinish();
  };


  const weldButton = (
      <button
        ref={(el) => {
          btns.current.weld = el;
        }}
        className={`look toggle${showWelds ? ' on' : ''}`}
        disabled={!isFinish}
        // Click: welds on / off. Long press or right-click: the weld styles.
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          weldHeld.current = false;
          clearTimeout(weldTimer.current);
          weldTimer.current = window.setTimeout(() => {
            weldHeld.current = true;
            setFlyout('weld');
          }, 500);
        }}
        onPointerUp={() => clearTimeout(weldTimer.current)}
        onPointerLeave={() => clearTimeout(weldTimer.current)}
        onContextMenu={(e) => {
          e.preventDefault();
          setFlyout(flyout === 'weld' ? null : 'weld');
        }}
        onClick={() => {
          if (weldHeld.current) {
            weldHeld.current = false;
            return;
          }
          setShowWelds(!showWelds);
        }}
        title={
          !isFinish
            ? 'Welds show on the finishes above'
            : fo.coat === 'powder' || fo.coat === 'candy'
              ? 'TIG welds round the edges and holes, painted over: the bead shows as a ridge in the same colour.'
              : fo.coat
              ? 'TIG welds round the edges and holes: the welding burnt the coating off, a bare polished stainless seam. Internal laser welds stay clean.'
              : 'TIG welds round the edges and holes, before passivating: the weld bead with its heat-tint rainbow. Internal laser welds stay clean.'
        }
        data-testid="show-welds"
      >
        <span
          className="look-swatch weld-swatch"
          style={{
            backgroundImage:
              fo.coat === 'powder' || fo.coat === 'candy'
                ? weldSwatch(fo.coat === 'powder' ? fo.powderColor : fo.candyColor, true)
                : weldSwatch(fo.coat ? (fo.coat === 'pvd' ? pvdColor : fo.coat === 'iridescent' ? beetleFace : '#c4a27a') : null),
          }}
        />
        <span className="look-label">{showWelds ? 'Welds on' : 'Welds off'}</span>
      </button>
  );

  // ── Embedded (Scenes → Metals, session 39, Guy): pick the metal, then the
  //    finish, coat, pattern and weld; every setting sits in the column's
  //    settings area in a fixed order (unused ones greyed, nothing pops out
  //    but the weld styles). ──
  if (embedded) {
    const metal = fo.metal ?? 'stainless';
    const coat = fo.coat;
    const colourValue = coat === 'pvd' ? pvdColor : coat === 'powder' ? fo.powderColor : fo.candyColor;
    const setColour = (c: string) => (coat === 'pvd' ? setPvdColor(c) : coat === 'powder' ? setFinishOpts({ powderColor: c }) : setFinishOpts({ candyColor: c }));
    const presets = coat === 'pvd' ? PVD_PRESETS : coat === 'powder' ? POWDER_PRESETS : coat === 'candy' ? CANDY_PRESETS : undefined;
    // One line per setting: name, slider, number (the slider's ends in the tooltip).
    const line = (label: string, hint: string, field: ReactNode) => (
      <div className="cline" title={hint}>
        <span>{label}</span>
        {field}
      </div>
    );
    // The picked choice's own settings, straight under its row.
    const panel = (body: ReactNode, testId: string) => (
      <div className="mat-panel" data-testid={testId}>
        {body}
      </div>
    );
    const head = (title: string, value?: string) => (
      <h3>
        {title}
        {value && <span>{value}</span>}
      </h3>
    );
    const coatPanel = coat && panel(
      <>
        <div className="colour-line">
          {coat === 'iridescent' ? (
            <>
              <ColorSwatch value={beetleFace} onChange={(c) => setBeetle(c, beetleEdge)} title="Face-on colour: click to change" testId="colour-face" />
              <ColorSwatch value={beetleEdge} onChange={(c) => setBeetle(beetleFace, c)} title="Glancing colour: click to change" testId="colour-edge" />
              <div className="tone-presets">
                {BEETLE_PRESETS.map((pr) => (
                  <button key={pr.name} className={pr.face === beetleFace && pr.edge === beetleEdge ? 'on' : ''} style={{ background: `linear-gradient(135deg, ${pr.face} 45%, ${pr.edge} 55%)` }} title={pr.name} onClick={() => setBeetle(pr.face, pr.edge)} />
                ))}
              </div>
            </>
          ) : coat === 'heat' ? null : (
            <>
              <span>Colour</span>
              <ColorSwatch value={colourValue} onChange={setColour} presets={presets} title={`${coatName} colour: click to change`} testId="colour-coat" />
            </>
          )}
        </div>
        {coat === 'pvd' && (
          <>
            {line('Variation', 'Even → Strong', <SliderField value={fo.pvdAmount * 100} onChange={(v) => setFinishOpts({ pvdAmount: v / 100 })} testId="pvd-amount" />)}
            {line('Size', 'Variation size: Small → Large', <SliderField value={fo.pvdSize} log min={40} max={1500} onChange={(v) => setFinishOpts({ pvdSize: v })} unit="mm" testId="pvd-size" />)}
          </>
        )}
        {coat === 'iridescent' && line('Shift', 'Colour shift: Edges → All over', <SliderField value={fo.iridescentShift * 100} onChange={(v) => setFinishOpts({ iridescentShift: v / 100 })} testId="iridescent-shift" />)}
        {coat === 'heat' && (
          <>
            {line('Range', 'Colour range: Straw → To blue', <SliderField value={fo.heatRange * 100} onChange={(v) => setFinishOpts({ heatRange: v / 100 })} testId="heat-range" />)}
            {line('Size', 'Pattern size: Small → Large', <SliderField value={fo.heatSize} log min={40} max={1500} onChange={(v) => setFinishOpts({ heatSize: v })} unit="mm" testId="heat-size" />)}
            {line('Across', 'Position across: Left → Right', <SliderField value={fo.heatX * 100} onChange={(v) => setFinishOpts({ heatX: v / 100 })} testId="heat-x" />)}
            {line('Up', 'Position up: Bottom → Top', <SliderField value={fo.heatY * 100} onChange={(v) => setFinishOpts({ heatY: v / 100 })} testId="heat-y" />)}
          </>
        )}
        {coat === 'powder' && (
          <>
            {line('Gloss', 'Matt → High gloss', <SliderField value={fo.powderGloss * 100} onChange={(v) => setFinishOpts({ powderGloss: v / 100 })} testId="powder-gloss" />)}
            <Segmented<PowderTexture>
              small
              value={fo.powderTexture}
              options={[
                { value: 'smooth', label: 'Smooth' },
                { value: 'fine', label: 'Fine', title: 'Fine (sandy) texture' },
                { value: 'hammer', label: 'Hammer', title: 'Hammertone: beaten-metal dimples, metallic' },
              ]}
              onChange={(v) => setFinishOpts({ powderTexture: v })}
            />
            <Toggle checked={fo.powderMetallic} onChange={(b) => setFinishOpts({ powderMetallic: b })} label="Metallic" testId="powder-metallic" />
          </>
        )}
        {coat === 'candy' && line('Strength', 'Light tint → Deep', <SliderField value={fo.candyDepth * 100} onChange={(v) => setFinishOpts({ candyDepth: v / 100 })} testId="candy-depth" />)}
      </>,
      'coat-settings',
    );
    const brushPanel = look === 'brushed' && panel(
      <>
        {line('Direction', 'Along X → Along Y', <SliderField value={fo.brushAngle} min={0} max={180} onChange={(v) => setFinishOpts({ brushAngle: v })} unit="°" testId="brush-angle" />)}
        {line('Grain', 'Grain size: Fine → Coarse', <SliderField value={fo.brushGrain} log min={0.05} max={2} onChange={(v) => setFinishOpts({ brushGrain: v })} unit="mm" digits={2} testId="brush-grain" />)}
      </>,
      'finish-settings',
    );
    const patternPanel = pattern && panel(
      <>
        {line('Size', 'Fine → Coarse', <SliderField value={fo.patternSize} log min={0.8} max={40} onChange={(v) => setFinishOpts({ patternSize: v })} unit="mm" digits={1} testId="pattern-size" />)}
        {line('Depth', 'Shallow → Deep', <SliderField value={fo.patternDepth * 100} onChange={(v) => setFinishOpts({ patternDepth: v / 100 })} testId="pattern-depth" />)}
        {line('Angle', 'The pattern’s turn', <SliderField value={fo.patternAngle} min={0} max={180} onChange={(v) => setFinishOpts({ patternAngle: v })} unit="°" testId="pattern-angle" />)}
        <Toggle checked={fo.patternNegative} onChange={(b) => setFinishOpts({ patternNegative: b })} label="Pressed in" testId="pattern-negative" />
        <Toggle checked={fo.patternTops} onChange={(b) => setFinishOpts({ patternTops: b })} label="Polished tops" testId="pattern-tops" />
        {fo.patternTops && (
          <>
            <Toggle checked={fo.patternInvert} onChange={(b) => setFinishOpts({ patternInvert: b })} label="Invert two-tone" testId="pattern-invert" />
            {line('Line', 'Colour line: Whole bump → Tips', <SliderField value={fo.patternLevel * 100} min={5} max={90} onChange={(v) => setFinishOpts({ patternLevel: v / 100 })} testId="pattern-level" />)}
          </>
        )}
      </>,
      'pattern-settings',
    );
    const finishName = LOOKS.find((l) => l.value === (isFinish ? look : lastFinish))?.label;
    // (metalBall: the CSS stand-in until the rendered ball is ready)
    const metalBall = (c: string) => `radial-gradient(circle at 32% 28%, #ffffffd0 0%, ${c} 38%, color-mix(in srgb, ${c} 35%, #000) 100%)`;
    return (
      <nav className="look-palette embedded metal-pal" aria-label="Metals">
        {head('Metal', libName ?? metalName(metal))}
        <div className="metal-grid">
          {METALS.map((m) => (
            <button
              key={m.id}
              className={`look${metal === m.id && !libName ? ' on' : ''}`}
              title={m.name}
              onClick={() => {
                onFinishPicked?.();
                setFinishOpts({ metal: m.id });
                const want = metalFinish(m.id, isFinish ? look : lastFinish);
                if (want !== look) setLook(want);
              }}
              data-testid={`metal-${m.id}`}
            >
              {/* Each metal in the finish picked (all polished, all brushed …). */}
              <FinishBall look={metalFinish(m.id, isFinish ? look : lastFinish)} colors={colors} opts={{ ...fo, metal: m.id, coat: null, pattern: null }} fallback={metalBall(m.color || '#d9dce1')} />
              <span className="look-label">{m.name}</span>
            </button>
          ))}
          {extra}
        </div>
        {libPanel}
        {!libPanel && (
        <>
        {head('Finish', finishName)}
        <div className="finish-row">{LOOKS.filter((l) => l.group === 'finish').map(item)}</div>
        {brushPanel}
        {head('Colour coat', coat ? coatName : 'None')}
        <div className="coat-row">
          <button className={`coat-sq none-sq${!coat ? ' on' : ''}`} title="None: the bare metal, no coat" onClick={() => setFinishOpts({ coat: null })} data-testid="coat-none" />
          {COATS.map((c) => (
            <button
              key={c.value}
              className={`coat-sq${coat === c.value ? ' on' : ''}`}
              style={{ background: coatSwatch(c.value) }}
              title={c.label}
              onClick={() => {
                setFinishOpts({ coat: c.value });
                toFinish();
              }}
              data-testid={`coat-${c.value}`}
            />
          ))}
        </div>
        {coatPanel}
        <div className="one-row pat-row">
          <span>Pattern</span>
          <Select<string> value={fo.pattern ?? ''} options={[{ value: '', label: 'None' }, ...PATTERNS.map((x) => ({ value: x.id, label: x.name }))]} onChange={(v) => pickPattern(v ? (v as PatternId) : null)} testId="pattern-pick" />
        </div>
        {patternPanel}
        <div className="one-row weather-row" title="Weathering: 0 = new … 100 = slightly aged (copper darkens with faint verdigris, stainless tea-stains, steel a light rust bloom)">
          <span>Weather</span>
          <SliderField value={Math.round((fo.weather ?? 0) * 100)} onChange={(v) => setFinishOpts({ weather: v / 100 })} testId="weather" />
        </div>
        <div className="one-row weld-row">
          <span>Welds</span>
          <Toggle checked={showWelds} onChange={(b) => setShowWelds(b)} label="" testId="show-welds" />
          <button
            ref={(el) => {
              btns.current.weld = el;
            }}
            className={`weld-style-btn${open === 'weld' ? ' on' : ''}`}
            disabled={!isFinish || !showWelds}
            title={`Weld style: ${WELD_STYLES.find((w) => w.id === fo.weldRev)?.name ?? ''} (click for the styles)`}
            onClick={() => setFlyout(flyout === 'weld' ? null : 'weld')}
            data-testid="weld-style"
          >
            <span
              className="look-swatch weld-swatch"
              style={{
                backgroundImage:
                  fo.coat === 'powder' || fo.coat === 'candy'
                    ? weldSwatch(fo.coat === 'powder' ? fo.powderColor : fo.candyColor, true)
                    : weldSwatch(fo.coat ? (fo.coat === 'pvd' ? pvdColor : fo.coat === 'iridescent' ? beetleFace : '#c4a27a') : null),
              }}
            />
            <ChevronRight size={14} />
          </button>
        </div>
        {open === 'weld' && (
          <div ref={fly} className="look-flyout" style={{ top }} data-testid="look-flyout">
            <div className="look-flyout-head">
              <span>{FLYOUT_TITLES.weld}</span>
              <button className="icon-btn" onClick={() => setFlyout(null)} title="Close">
                <X size={14} />
              </button>
            </div>
            <div className="weld-styles" data-testid="weld-styles">
              {WELD_STYLES.map((w) => (
                <button key={w.id} className={`pattern-pick${fo.weldRev === w.id ? ' on' : ''}`} title={w.title} onClick={() => setFinishOpts({ weldRev: w.id })} data-testid={`weld-style-${w.id}`}>
                  <span className="look-swatch weld-swatch" style={{ backgroundImage: weldSwatch(null, false, w.bead) }} />
                  <span className="look-label">{w.name}</span>
                </button>
              ))}
            </div>
            <WeldMethod value={fo.weldMethod} onChange={(v) => setFinishOpts({ weldMethod: v })} />
          </div>
        )}
        </>
        )}
      </nav>
    );
  }

  // The settings go into the column's settings area when embedded (the weld styles still pop out).
  const wrap = (el: ReactElement) => (floating ? el : createPortal(el, slot!));

  return (
    <nav className={`look-palette${embedded ? ' embedded' : ''}`} aria-label="Materials" ref={embedded ? undefined : fitRef}>
      <div className="look-col">
      <h3>Finish</h3>
      {LOOKS.filter((l) => l.group === 'finish').map(item)}
      <h3>Colour</h3>
      <div className="coat-row">
        {/* Silver: bare stainless, no colour, one click back from any colour. */}
        <button
          className={`coat-sq none-sq${!fo.coat ? ' on' : ''}`}
          title="None: bare stainless, no colour"
          onClick={() => {
            setFinishOpts({ coat: null });
            setFlyout(null);
            toFinish();
          }}
          data-testid="coat-none"
        />
        {COATS.map((c) => (
          <button
            key={c.value}
            ref={(el) => {
              btns.current[c.value] = el;
            }}
            className={`coat-sq${fo.coat === c.value ? ' on' : ''}`}
            style={{ background: coatSwatch(c.value) }}
            title={`${c.title}${fo.coat === c.value ? ', click for its settings' : ''}`}
            onClick={() => {
              if (fo.coat === c.value) setFlyout(flyout === c.value ? null : c.value);
              else {
                setFinishOpts({ coat: c.value });
                toFinish();
                setFlyout(c.value);
              }
            }}
            data-testid={`coat-${c.value}`}
          />
        ))}
      </div>
      <span className="look-label coat-name">{coatName}</span>
      </div>
      <div className="look-col look-more">
      <h3>Pattern</h3>
      <button
        ref={(el) => {
          btns.current.pattern = el;
        }}
        className={`look${pattern && isFinish ? ' on' : ''}`}
        onClick={() => setFlyout(flyout === 'pattern' ? null : 'pattern')}
        title="Pressed (embossed) sheet pattern, click to choose; purely visual"
        data-testid="pattern"
      >
        <FinishBall look={isFinish ? look : lastFinish} colors={colors} opts={fo} fallback={LOOKS[0].swatch} />
        <span className="look-label">{pattern ? pattern.name : 'None'}</span>
      </button>
      <h3>Weld</h3>
      {weldButton}
      {!embedded && (
        <>
          <h3>Analyse</h3>
          {/* Contact lives beside the Plates eye instead (Guy). */}
          {/* Solids: Bulge takes Height's place (Guy, s56). */}
          {LOOKS.filter((l) => l.group === 'analysis' && l.value !== 'contact' && l.value !== (is3d ? 'height' : 'bulge')).map(item)}
        </>
      )}
      </div>

      {open && wrap(
        <div ref={fly} className={`look-flyout${open === 'pattern' ? ' wide' : ''}${floating ? '' : ' inline'}`} style={floating ? { top } : undefined} data-testid="look-flyout">
          <div className="look-flyout-head">
            <span>{FLYOUT_TITLES[open]}</span>
            {floating && (
              <button className="icon-btn" onClick={() => setFlyout(null)} title="Close">
                <X size={14} />
              </button>
            )}
          </div>
          {open === 'brushed' ? (
            <div className="finish-opts">
              <label>Direction</label>
              <SliderField value={fo.brushAngle} min={0} max={180} onChange={(v) => setFinishOpts({ brushAngle: v })} unit="°" left="Along X" right="Along Y → back" testId="brush-angle" />
              <label>Grain size</label>
              <SliderField
                value={fo.brushGrain}
                log
                min={0.05}
                max={2}
                onChange={(v) => setFinishOpts({ brushGrain: v })}
                unit="mm"
                digits={2}
                left="Fine"
                right="Coarse"
                testId="brush-grain"
              />
              <p className="muted small">The sheet is brushed flat, before welding, the grain follows the metal as it inflates.</p>
            </div>
          ) : open === 'weld' ? (
            <>
            <div className="weld-styles" data-testid="weld-styles">
              {WELD_STYLES.map((w) => (
                <button
                  key={w.id}
                  className={`pattern-pick${fo.weldRev === w.id ? ' on' : ''}`}
                  title={w.title}
                  onClick={() => setFinishOpts({ weldRev: w.id })}
                  data-testid={`weld-style-${w.id}`}
                >
                  <span className="look-swatch weld-swatch" style={{ backgroundImage: weldSwatch(null, false, w.bead) }} />
                  <span className="look-label">{w.name}</span>
                </button>
              ))}
            </div>
            <WeldMethod value={fo.weldMethod} onChange={(v) => setFinishOpts({ weldMethod: v })} />
            </>
          ) : open === 'pattern' ? (
            <>
              <div className="pattern-grid">
                <button className={`pattern-pick${!pattern ? ' on' : ''}`} onClick={() => pickPattern(null)} title="Plain sheet" data-testid="pattern-none">
                  <FinishBall look={lastFinish} colors={colors} opts={{ ...fo, pattern: null }} fallback={LOOKS[0].swatch} />
                  <span>None</span>
                </button>
                {PATTERNS.map((p) => (
                  <button key={p.id} className={`pattern-pick${fo.pattern === p.id ? ' on' : ''}`} onClick={() => pickPattern(p.id)} title={p.title} data-testid={`pattern-${p.id}`}>
                    <FinishBall
                      look={lastFinish}
                      colors={colors}
                      opts={{ ...fo, pattern: p.id, patternSize: fo.pattern === p.id ? fo.patternSize : p.size }}
                      fallback={LOOKS[0].swatch}
                    />
                    <span>{p.name}</span>
                  </button>
                ))}
              </div>
              {pattern && (
                <div className="finish-opts">
                  <label>Size</label>
                  <SliderField value={fo.patternSize} log min={0.8} max={40} onChange={(v) => setFinishOpts({ patternSize: v })} unit="mm" digits={1} width={52} left="Fine" right="Coarse" testId="pattern-size" />
                  <label>Depth</label>
                  <SliderField value={fo.patternDepth * 100} onChange={(v) => setFinishOpts({ patternDepth: v / 100 })} left="Shallow" right="Deep" testId="pattern-depth" />
                  <label>Angle</label>
                  <SliderField value={fo.patternAngle} min={0} max={180} onChange={(v) => setFinishOpts({ patternAngle: v })} unit="°" testId="pattern-angle" />
                  <Toggle checked={fo.patternNegative} onChange={(b) => setFinishOpts({ patternNegative: b })} label="Pressed in (negative)" testId="pattern-negative" />
                  <Toggle checked={fo.patternTops} onChange={(b) => setFinishOpts({ patternTops: b })} label="Polished tops (two-tone)" testId="pattern-tops" />
                  {fo.patternTops && (
                    <>
                      <Toggle checked={fo.patternInvert} onChange={(b) => setFinishOpts({ patternInvert: b })} label="Invert two-tone (colour on top)" testId="pattern-invert" />
                      <label>Colour line</label>
                      <SliderField value={fo.patternLevel * 100} min={5} max={90} onChange={(v) => setFinishOpts({ patternLevel: v / 100 })} left="Whole bump" right="Just the tips" testId="pattern-level" />
                    </>
                  )}
                  <p className="muted small">Pressed into the flat sheet, so it stretches with the metal. Purely visual, the inflation is the same. Goes into the KeyShot export.</p>
                </div>
              )}
            </>
          ) : open === 'heat' ? (
            <div className="finish-opts">
              <label>Pattern size</label>
              <SliderField
                value={fo.heatSize}
                log
                min={40}
                max={1500}
                onChange={(v) => setFinishOpts({ heatSize: v })}
                unit="mm"
                width={52}
                left="Small"
                right="Large"
                testId="heat-size"
              />
              <label>Position across</label>
              <SliderField value={fo.heatX * 100} onChange={(v) => setFinishOpts({ heatX: v / 100 })} left="Left" right="Right" testId="heat-x" />
              <label>Position up</label>
              <SliderField value={fo.heatY * 100} onChange={(v) => setFinishOpts({ heatY: v / 100 })} left="Bottom" right="Top" testId="heat-y" />
              <label>Colour range</label>
              <SliderField value={fo.heatRange * 100} onChange={(v) => setFinishOpts({ heatRange: v / 100 })} left="Straw" right="To blue" testId="heat-range" />
            </div>
          ) : open === 'powder' ? (
            <>
              <ColorPicker value={fo.powderColor} onChange={(c) => setFinishOpts({ powderColor: c })} presets={POWDER_PRESETS} labelled />
              <div className="finish-opts">
                <label>Gloss</label>
                <SliderField value={fo.powderGloss * 100} onChange={(v) => setFinishOpts({ powderGloss: v / 100 })} left="Matt" right="High gloss" testId="powder-gloss" />
                <label>Texture</label>
                <Segmented<PowderTexture>
                  small
                  value={fo.powderTexture}
                  options={[
                    { value: 'smooth', label: 'Smooth' },
                    { value: 'fine', label: 'Fine', title: 'Fine (sandy) texture' },
                    { value: 'hammer', label: 'Hammertone', title: 'Beaten-metal dimples, metallic' },
                  ]}
                  onChange={(v) => setFinishOpts({ powderTexture: v })}
                />
                <Toggle checked={fo.powderMetallic} onChange={(b) => setFinishOpts({ powderMetallic: b })} label="Metallic" testId="powder-metallic" />
                <p className="muted small">Painted on after welding and inflating: hides the finish, covers the welds, fills fine patterns.</p>
              </div>
            </>
          ) : open === 'candy' ? (
            <>
              <ColorPicker value={fo.candyColor} onChange={(c) => setFinishOpts({ candyColor: c })} presets={CANDY_PRESETS} labelled />
              <div className="finish-opts">
                <label>Strength</label>
                <SliderField value={fo.candyDepth * 100} onChange={(v) => setFinishOpts({ candyDepth: v / 100 })} left="Light tint" right="Deep" testId="candy-depth" />
                <p className="muted small">Coloured glass over the metal: the finish shows through, the colour deepens towards the edges.</p>
              </div>
            </>
          ) : open === 'pvd' ? (
            <>
              <ColorPicker value={pvdColor} onChange={setPvdColor} presets={PVD_PRESETS} labelled metallic />
              <div className="finish-opts">
                <label>Variation</label>
                <SliderField value={fo.pvdAmount * 100} onChange={(v) => setFinishOpts({ pvdAmount: v / 100 })} left="Even" right="Strong" testId="pvd-amount" />
                <label>Variation size</label>
                <SliderField
                  value={fo.pvdSize}
                  log
                  min={40}
                  max={1500}
                  onChange={(v) => setFinishOpts({ pvdSize: v })}
                  unit="mm"
                  width={52}
                  left="Small"
                  right="Large"
                  testId="pvd-size"
                />
                <label>Position across</label>
                <SliderField value={fo.pvdX * 100} onChange={(v) => setFinishOpts({ pvdX: v / 100 })} left="Left" right="Right" testId="pvd-x" />
                <label>Position up</label>
                <SliderField value={fo.pvdY * 100} onChange={(v) => setFinishOpts({ pvdY: v / 100 })} left="Bottom" right="Top" testId="pvd-y" />
              </div>
            </>
          ) : (
            <>
              <div className="tone-tabs">
                <button className={tone === 'face' ? 'on' : ''} onClick={() => setTone('face')} title="The colour where you look straight at the surface">
                  <span style={{ background: beetleFace }} /> Face-on
                </button>
                <button className={tone === 'edge' ? 'on' : ''} onClick={() => setTone('edge')} title="The colour where the surface turns away from you">
                  <span style={{ background: beetleEdge }} /> Glancing
                </button>
              </div>
              <ColorPicker
                value={tone === 'face' ? beetleFace : beetleEdge}
                onChange={(c) => (tone === 'face' ? setBeetle(c, beetleEdge) : setBeetle(beetleFace, c))}
              />
              <div className="tone-presets">
                {BEETLE_PRESETS.map((p) => (
                  <button
                    key={p.name}
                    className={p.face === beetleFace && p.edge === beetleEdge ? 'on' : ''}
                    style={{ background: `linear-gradient(135deg, ${p.face} 45%, ${p.edge} 55%)` }}
                    title={p.name}
                    onClick={() => setBeetle(p.face, p.edge)}
                  />
                ))}
              </div>
              <div className="finish-opts">
                <label>Colour shift</label>
                <SliderField value={fo.iridescentShift * 100} onChange={(v) => setFinishOpts({ iridescentShift: v / 100 })} left="Edges" right="All over" testId="iridescent-shift" />
              </div>
            </>
          )}
        </div>,
      )}
    </nav>
  );
}

/** A rendered ball in this look (the CSS swatch until it's ready). */
function FinishBall({ look, colors, opts, fallback }: { look: Look; colors: LookColors; opts: FinishOpts; fallback: string }) {
  const [src, setSrc] = useState<string | null>(null);
  // While a coat, pattern or finish ball is being drawn: the metal's own ball
  // (polished, no coat) stands in, not a grey disc (session 47, Guy). Asked for
  // first, and shared by every ball of that metal, so it is ready soonest.
  const [base, setBase] = useState<string | null>(null);
  const baseLook = FINISH_LOOKS.includes(look) ? metalFinish(opts.metal ?? 'stainless', 'polished') : null;
  useEffect(() => {
    if (!baseLook) return;
    let live = true;
    finishPreview(baseLook, colors, { ...opts, coat: null, pattern: null, weather: 0 })
      .then((u) => live && setBase(u))
      .catch(() => undefined);
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseLook, opts.metal]);
  useEffect(() => {
    let live = true;
    finishPreview(look, colors, opts)
      .then((u) => live && setSrc(u))
      .catch(() => undefined);
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    look,
    colors.pvd,
    colors.beetleFace,
    colors.beetleEdge,
    opts.coat,
    opts.pvdAmount,
    opts.iridescentShift,
    opts.brushAngle,
    opts.heatRange,
    opts.pattern,
    opts.patternSize,
    opts.patternDepth,
    opts.patternAngle,
    opts.patternTops,
    opts.patternInvert,
    opts.patternNegative,
    opts.patternLevel,
    opts.powderColor,
    opts.powderGloss,
    opts.powderTexture,
    opts.powderMetallic,
    opts.candyColor,
    opts.candyDepth,
    opts.metal,
    opts.weather,
  ]);
  const shown = src ?? base;
  return shown ? <img className="look-swatch look-ball" src={shown} alt="" /> : <span className="look-swatch" style={{ background: fallback }} />;
}

/** The Weld switch: a flat close-up of a TIG seam between two sheets, as in
 *  Guy's photos — a bronze-grey bead of stacked crescent ripples, a dark
 *  line, blue → magenta → gold, then straw fading into the steel. Through a
 *  coating (`coat`), the welding burns a bare silver seam instead. */
function weldSwatch(coat: string | null, painted = false, beadColors?: string[]): string {
  if (coat && painted) return paintedWeldSwatch(coat);
  const tint = coat
    ? [[0, coat], [0.24, coat], [0.34, '#e6e9ec'], [0.42, '#f1f2f4'], [0.58, '#f1f2f4'], [0.66, '#e6e9ec'], [0.76, coat], [1, coat]]
    : [[0, '#cfd3d8'], [0.1, '#d6c8a2'], [0.2, '#c49a68'], [0.27, '#dcaa55'], [0.31, '#a8558f'], [0.35, '#4d6fd2'], [0.385, '#33292f'],
       [0.615, '#33292f'], [0.65, '#4d6fd2'], [0.69, '#a8558f'], [0.73, '#dcaa55'], [0.8, '#c49a68'], [0.9, '#d6c8a2'], [1, '#cfd3d8']];
  const stops = (list: (string | number)[][]) => list.map(([o, c]) => `<stop offset='${o}' stop-color='${c}'/>`).join('');
  // Bead: domed across (dark edges, lit crown), ripples trailing back.
  const bc = beadColors ?? ['#4a3f37', '#8b7864', '#4a3f37'];
  const bead = coat ? [[0, '#c9cdd2'], [0.5, '#f4f5f7'], [1, '#c9cdd2']] : [[0, bc[0]], [0.5, bc[1]], [1, bc[2]]];
  let ripples = '';
  for (let y = -3; y < 68; y += 2.4) {
    ripples += `<path d='M26.5 ${y} Q32 ${y + 3} 37.5 ${y}' fill='none' stroke='${coat ? '#ffffff' : '#c2ad8f'}' stroke-opacity='${coat ? 0.35 : 0.75}' stroke-width='0.8'/>`;
    ripples += `<path d='M26.5 ${y + 0.9} Q32 ${y + 3.9} 37.5 ${y + 0.9}' fill='none' stroke='#1e1814' stroke-opacity='${coat ? 0.12 : 0.45}' stroke-width='0.7'/>`;
  }
  const svg =
    `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'>` +
    `<defs><linearGradient id='t'>${stops(tint)}</linearGradient><linearGradient id='b'>${stops(bead)}</linearGradient>` +
    `<linearGradient id='s' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='#fff' stop-opacity='0.35'/><stop offset='0.45' stop-color='#fff' stop-opacity='0'/><stop offset='1' stop-color='#000' stop-opacity='0.3'/></linearGradient></defs>` +
    `<rect width='64' height='64' fill='url(#t)'/><rect x='26.5' width='11' height='64' fill='url(#b)'/>${ripples}` +
    `<rect width='64' height='64' fill='url(#s)'/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

/** The Weld switch under powder coat or candy: the bead as a ridge under the
 *  paint, all one colour, its ripples softened. */
function paintedWeldSwatch(paint: string): string {
  let ripples = '';
  for (let y = -3; y < 68; y += 2.4) ripples += `<path d='M26.5 ${y} Q32 ${y + 3} 37.5 ${y}' fill='none' stroke='#fff' stroke-opacity='0.12' stroke-width='0.8'/>`;
  const svg =
    `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'>` +
    `<defs><linearGradient id='b'><stop offset='0' stop-color='#000' stop-opacity='0.35'/><stop offset='0.5' stop-color='#fff' stop-opacity='0.3'/><stop offset='1' stop-color='#000' stop-opacity='0.35'/></linearGradient>` +
    `<linearGradient id='s' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='#fff' stop-opacity='0.3'/><stop offset='0.45' stop-color='#fff' stop-opacity='0'/><stop offset='1' stop-color='#000' stop-opacity='0.3'/></linearGradient></defs>` +
    `<rect width='64' height='64' fill='${paint}'/><rect x='26.5' width='11' height='64' fill='url(#b)'/>${ripples}` +
    `<rect width='64' height='64' fill='url(#s)'/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}
