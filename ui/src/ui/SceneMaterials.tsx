// Scenes' left column (session 39, Guy; mock: "Simflate materials plan"):
// [search][category ▾] at the top, that category's materials below. Metals
// are Simflate's finishes on any metal (forms keep their weld line); the
// other categories are the library, for anything in the scene (no weld line).
// Like Metals, the picked material's settings sit right under its balls, one
// line each. The category follows what's picked.

import { useEffect, useState } from 'react';
import { Search, X } from 'lucide-react';
import { useApp } from '../state/store';
import { activeScene, lookOf, scenes, useScenes } from '../state/scenes';
import { LOOKS, FINISH_LOOKS, type Look } from '../viewer/materials';
import { CATEGORIES, LIBRARY, MAPPINGS, ballCss, extraMaterials, hasPattern, libById, matStamp, resolved, type ItemMaterial, type LibMaterial, type MatCat, type MatMapping } from '../viewer/matLibrary';
import { useAiMaterials } from '../state/aiMaterials';
import { libPreview } from '../viewer/finishPreview';
import { LookPalette } from './LookPalette';
import { SceneLabels } from './SceneLabels';
import { LABEL_MATERIAL_START } from '../viewer/labels';
import { ColorSwatch } from './ColorPicker';
import { Select, SliderField, Toggle } from './controls';

const catName = (c: MatCat) => CATEGORIES.find((x) => x.id === c)?.name ?? '';

/** The placed forms and models among what's picked (groups take no material). */
function pickedParts(): string[] {
  // A picked group stands for everything inside it (session 42: CAD assemblies as groups).
  const { picked } = useScenes.getState();
  return [...new Set(picked.flatMap((id) => scenes.leavesOf(id)))];
}

/** A rendered ball of a library material (CSS stand-in until it's drawn). */
function LibBall({ m }: { m: ItemMaterial }) {
  const [src, setSrc] = useState<string | null>(null);
  const key = `${JSON.stringify(m)}|${matStamp(m)}`;
  useEffect(() => {
    let live = true;
    libPreview(m)
      .then((u) => live && setSrc(u))
      .catch(() => undefined);
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const r = resolved(m);
  return src ? <img className="look-swatch look-ball" src={src} alt="" /> : <span className="look-swatch" style={{ background: r ? ballCss(r) : '#555' }} />;
}

export function SceneMaterials() {
  const selected = useScenes((s) => s.selected);
  const part = useScenes((s) => s.scenes.find((x) => x.id === s.activeId)?.items.find((i) => i.id === s.selected) ?? null);
  const [cat, setCat] = useState<MatCat>('metal');
  const [search, setSearch] = useState<string | null>(null);
  // One piece of a form picked (double-click, or its tree row): it's what materials go to.
  const piece = useScenes((s) => s.piece);
  // One label of it picked (its tree row): the panel dresses the label (session 42, Guy).
  const labelId = useScenes((s) => s.label);
  const lab = part && labelId ? (part.labels?.find((l) => l.id === labelId) ?? null) : null;
  const effMat = lab ? (lab.finish === 'material' ? (lab.material ?? LABEL_MATERIAL_START) : undefined) : part ? lookOf(part, piece).material : undefined;
  const showWelds = useApp((s) => s.showWelds);
  // The AI made category follows the project's AI materials.
  useAiMaterials((s) => s.version);
  const aiMade = extraMaterials();

  // The column follows the picked part: its material's category, else Metals.
  const partCat = effMat ? (libById(effMat.id)?.cat ?? 'metal') : 'metal';
  useEffect(() => {
    setCat(partCat);
  }, [selected, piece, labelId, partCat]);

  const apply = (m: LibMaterial) => {
    if (part && lab) {
      scenes.updateLabel(part.id, lab.id, { finish: 'material', material: { id: m.id } });
      setCat(m.cat);
      setSearch(null);
      return;
    }
    const ids = pickedParts();
    if (!ids.length) {
      useApp.getState().showToast('Pick a part in the view or the tree first, then click a material.');
      return;
    }
    // The weld switch stays as it was (session 41, Guy): it belongs to the piece.
    if (part && piece !== null) scenes.setLook(part.id, piece, { material: { id: m.id, welds: useApp.getState().showWelds } });
    else
      for (const id of ids) {
        const it = activeScene()?.items.find((i) => i.id === id);
        scenes.updatePart(id, { material: { id: m.id, welds: it?.material?.welds ?? it?.finish?.welds ?? true } });
      }
    setCat(m.cat);
    setSearch(null);
  };
  const applyFinish = (look: Look) => {
    const a = useApp.getState();
    const f = { look, pvdColor: a.pvdColor, finishOpts: a.finishOpts, beetleFace: a.beetleFace, beetleEdge: a.beetleEdge, welds: a.showWelds };
    if (part && piece !== null) scenes.setLook(part.id, piece, { finish: f });
    else for (const id of pickedParts()) scenes.updatePart(id, { material: undefined });
    a.setLook(look);
    setCat('metal');
    setSearch(null);
  };
  // A setting changed: every picked part wearing this material takes it.
  const change = (patch: Partial<ItemMaterial>) => {
    if (!part || !effMat) return;
    if (lab) {
      scenes.updateLabel(part.id, lab.id, { finish: 'material', material: { ...effMat, ...patch } });
      return;
    }
    if (piece !== null) {
      scenes.setLook(part.id, piece, { material: { ...effMat, ...patch } });
      return;
    }
    if (!part.material) return;
    const sc = activeScene();
    const ids = new Set([part.id, ...pickedParts()]);
    for (const id of ids) {
      const it = sc?.items.find((i) => i.id === id);
      if (it?.material?.id === part.material.id) scenes.updatePart(id, { material: { ...it.material, ...patch } });
    }
  };

  const q = (search ?? '').trim().toLowerCase();
  const finishHits = LOOKS.filter((l) => FINISH_LOOKS.includes(l.value) && (!q || l.label.toLowerCase().includes(q) || 'simflate stainless steel metals'.includes(q)));
  const libHits = [...LIBRARY, ...aiMade].filter((m) => !q || m.name.toLowerCase().includes(q) || catName(m.cat).toLowerCase().includes(q));
  const mat = effMat ? resolved(effMat) : null;
  const base = effMat ? libById(effMat.id) : null;

  const ball = (m: LibMaterial) => (
    <button key={m.id} className={`look${effMat?.id === m.id ? ' on' : ''}`} onClick={() => apply(m)} title={`${m.name} · ${catName(m.cat)}`} data-testid={`mat-${m.id}`}>
      <LibBall m={{ id: m.id }} />
      <span className="look-label">{m.name}</span>
    </button>
  );

  // The picked material's settings, one line each, right under its balls.
  const settings = mat && base && effMat && base.cat === cat && (
    <div className="mat-panel" data-testid="mat-settings">
      <div className="colour-line">
        <span>{base.tex ? 'Tint' : 'Colour'}</span>
        <ColorSwatch value={mat.color} onChange={(c) => change({ color: c })} title={base.tex ? 'A tint over the photo (white = as shot): click to change' : 'Its colour: click to change'} testId="mat-colour" />
      </div>
      {/* One name for both (session 49, Guy): photos in % of the photo's own roughness, plain ones 0 glossy … 100 matt. */}
      <div className="cline" title={base.tex ? 'Roughness as a share of the photo’s own: 100 % = as photographed, lower = glossier (0 = fully glossy), higher = matter (up to 200 %)' : 'Roughness: 0 = glossy as a mirror … 100 = fully matt'}>
        <span>Roughness</span>
        <SliderField value={Math.round(mat.roughness * 100)} max={base.tex ? 200 : 100} unit={base.tex ? '%' : ''} onChange={(v) => change({ roughness: v / 100 })} testId="mat-rough" />
      </div>
      {hasPattern(base) && (
        <>
          {/* Scale as the real size of one repeat (session 49, Guy); kept as a multiple of the library's size. */}
          <div className="cline" title={`${base.cat === 'tiles' ? 'Tile size' : base.cat === 'wood' ? 'Grain and plank size' : 'Pattern size'}: the real size one repeat covers (library: ${Math.round(base.size ?? 100)} mm)`}>
            <span>Scale</span>
            <SliderField
              value={Math.round((base.size ?? 100) * (effMat.scale ?? 1))}
              log
              min={Math.max(1, Math.round((base.size ?? 100) / 10))}
              max={Math.round((base.size ?? 100) * 10)}
              unit="mm"
              onChange={(v) => change({ scale: v / (base.size ?? 100) })}
              testId="mat-scale"
            />
          </div>
          {base.tex && !lab && (
            <div className="cline" title="How the photo is laid on the part">
              <span>Mapping</span>
              <Select<MatMapping> value={mat.mapping ?? 'box'} options={MAPPINGS.map((m) => ({ value: m.value, label: m.label, title: m.title }))} onChange={(v) => change({ mapping: v })} testId="mat-mapping" />
            </div>
          )}
          {/* Patterns made in the shader fill the part's space (no photo to lay on): the same row, fixed (session 49, Guy: every material shows its mapping). */}
          {!base.tex && !lab && (
            <div className="cline is-fixed" title="Made in 3D through the part, so it has no seams and needs no mapping">
              <span>Mapping</span>
              <span className="cline-fixed">Solid</span>
            </div>
          )}
          {base.tex && (
            <div className="cline" title={base.cat === 'wood' ? 'Grain direction' : 'Turn of the pattern'}>
              <span>Rotate</span>
              <SliderField value={effMat.rotation ?? 0} min={0} max={180} unit="°" onChange={(v) => change({ rotation: v })} testId="mat-rotate" />
            </div>
          )}
        </>
      )}
      {part?.kind === 'form' && !lab && (
        <div className="cline" title={base.cat === 'metal' || base.cat === 'patina' ? 'Welds on: the TIG weld as welded. Off: just the material. The weld’s rounded shape stays either way.' : 'The weld’s rounded shape, in this material'}>
          <span>Welds</span>
          <Toggle checked={showWelds} onChange={(b) => useApp.getState().setShowWelds(b)} label="" testId="mat-welds" />
        </div>
      )}
    </div>
  );
  const pickedHere = base && base.cat === cat ? base.name : undefined;

  return (
    <aside className="scene-mats" aria-label="Materials" data-testid="scene-mats">
      <div className="mat-head">
        <button className={`icon-btn${search !== null ? ' on' : ''}`} onClick={() => setSearch(search === null ? '' : null)} title={search === null ? 'Search all materials' : 'Close search'} data-testid="mat-search-btn">
          {search === null ? <Search size={14} /> : <X size={14} />}
        </button>
        {search === null ? (
          <Select<MatCat> value={cat} options={CATEGORIES.map((c) => ({ value: c.id, label: c.name }))} onChange={setCat} testId="mat-cat" />
        ) : (
          <input className="mat-search" autoFocus placeholder="Search materials…" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setSearch(null)} data-testid="mat-search" />
        )}
      </div>

      {part && piece !== null && (
        <div className="mat-target" data-testid="mat-piece">
          <span>Piece {piece + 1}</span>
          <button className="btn small" onClick={() => scenes.selectPiece(part.id, null)} title="Back to the whole form">
            Whole form
          </button>
        </div>
      )}
      {part && lab && (
        <div className="mat-target" data-testid="mat-label">
          <span>Label · {lab.name || 'Label'}</span>
          <button className="btn small" onClick={() => scenes.selectLabel(part.id, null)} title="Back to the part it's on">
            Back to part
          </button>
        </div>
      )}
      <div className="mat-body">
        {search !== null ? (
          <div className="look-palette embedded metal-pal">
            {finishHits.length > 0 && !lab && <h3>Metals (Simflate finishes)</h3>}
            <div className="metal-grid">
              {(lab ? [] : finishHits).map((l) => (
                <button key={l.value} className="look" onClick={() => applyFinish(l.value)} title={l.title}>
                  <span className="look-swatch" style={{ background: l.swatch }} />
                  <span className="look-label">{l.label}</span>
                </button>
              ))}
            </div>
            {CATEGORIES.filter((c) => libHits.some((m) => m.cat === c.id)).map((c) => (
              <div key={c.id}>
                <h3>{c.name}</h3>
                <div className="metal-grid">{libHits.filter((m) => m.cat === c.id).map(ball)}</div>
              </div>
            ))}
            {!finishHits.length && !libHits.length && <p className="muted small">Nothing called “{search}”. The AI can make it: ask it in your AI app.</p>}
          </div>
        ) : cat === 'metal' && lab ? (
          // A label takes the library's metals (Simflate's finishes need a weld and a form).
          <nav className="look-palette embedded metal-pal" aria-label="Metals">
            <h3>
              Metals
              {pickedHere && <span>{pickedHere}</span>}
            </h3>
            <div className="metal-grid">{LIBRARY.filter((m) => m.cat === 'metal').map(ball)}</div>
            {settings}
            <SceneLabels />
          </nav>
        ) : cat === 'metal' ? (
          <>
            {/* Pick the metal, then its finish, coat, pattern and weld (Simflate's own finishes on any metal);
                sheet and plate (library) sit in the same grid (Guy). */}
            <LookPalette
              embedded
              extra={LIBRARY.filter((m) => m.cat === 'metal').map(ball)}
              libName={base?.cat === 'metal' ? base.name : undefined}
              libPanel={base?.cat === 'metal' ? settings : undefined}
              onFinishPicked={() => {
                if (!part || !effMat) return;
                const a = useApp.getState();
                const f = { look: a.look, pvdColor: a.pvdColor, finishOpts: a.finishOpts, beetleFace: a.beetleFace, beetleEdge: a.beetleEdge, welds: a.showWelds };
                scenes.setLook(part.id, piece, { finish: f });
              }}
            />
            {/* Labels: right after the material's own settings (under Welds). */}
            <SceneLabels />
          </>
        ) : cat === 'ai' && !aiMade.length ? (
          <p className="muted small mat-note">Materials an AI makes for this project show here (e.g. concrete from your photos).</p>
        ) : (
          <nav className="look-palette embedded metal-pal" aria-label={catName(cat)}>
            <h3>
              {catName(cat)}
              {pickedHere && <span>{pickedHere}</span>}
            </h3>
            <div className="metal-grid">{(cat === 'ai' ? aiMade : LIBRARY.filter((m) => m.cat === cat)).map(ball)}</div>
            {settings}
            <SceneLabels />
            {!part && <p className="muted small mat-note">Pick a part in the view or the tree, then click a material.</p>}
          </nav>
        )}
      </div>
    </aside>
  );
}
