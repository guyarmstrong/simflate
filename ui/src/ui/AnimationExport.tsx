// Export → 3D files → Animation (session 45, Guy: "built for users, flexible"):
// the inflation from flat to the frame on screen's run, as Alembic (.abc) for
// KeyShot, Houdini, Maya, Cinema 4D and Blender, or as an animated GLB.
// One row; pressed, its settings open underneath (as the Web 3D preview).

import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { useApp } from '../state/store';
import { saveFiles } from '../io/files';
import { buildAlembic, pickFrames } from '../io/alembic';
import { buildAnimatedGlb } from '../io/animGlb';
import { bakeFor } from '../io/keyshot';
import { canvasPng } from '../io/bake';
import { Segmented } from './controls';
import { packTextures, type OnScreen } from './exports';

type Fmt = 'abc' | 'glb';
type Count = 'all' | '250' | '100' | '50';
type Fps = '24' | '25' | '30' | '60';
type Unit = 'm' | 'cm' | 'mm';
type Up = 'y' | 'z';
export interface Prefs {
  fmt: Fmt;
  count: Count;
  fps: Fps;
  unit: Unit;
  up: Up;
}
const KEY = 'simflate.animationExport';
const START: Prefs = { fmt: 'abc', count: '100', fps: '24', unit: 'm', up: 'y' };
function loadPrefs(): Prefs {
  try {
    return { ...START, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return START;
  }
}

const UNIT_SCALE: Record<Unit, number> = { m: 1, cm: 0.01, mm: 0.001 };

/** The animation's files (the row's Save, and the AI connection's export_animation). */
export async function animationFiles(o: OnScreen, p: Prefs, tex: boolean): Promise<{ files: { name: string; data: BlobPart; type: string }[]; frames: number }> {
  const a = o.anim;
  if (!a || a.frames.length < 2) throw new Error('no run with frames to animate');
  const keep = pickFrames(a.frames.length, p.count === 'all' ? null : Number(p.count)).map((i) => a.frames[i]);
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '');
  const base = `${o.name.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'simflate'}-inflation-${stamp}`;
  const st = useApp.getState();
  const finish = { look: st.look, pvd: st.pvdColor, beetleFace: st.beetleFace, showWelds: st.showWelds, opts: st.finishOpts };
  const maps = tex ? bakeFor(a.geom, o.outlines, finish) : null;
  if (p.fmt === 'abc') {
    const abc = buildAlembic({ name: o.name, frames: keep, indices: a.geom.indices, uv: a.geom.uv }, { fps: Number(p.fps), firstFrame: 1, unitScale: UNIT_SCALE[p.unit], up: p.up });
    const files: { name: string; data: BlobPart; type: string }[] = [{ name: `${base}.abc`, data: abc, type: 'application/octet-stream' }];
    // Alembic carries no materials: the finish maps go beside it, on the same UVs.
    if (maps)
      files.push(
        { name: `${base}-colour.png`, data: await canvasPng(maps.colour), type: 'image/png' },
        { name: `${base}-roughness.png`, data: await canvasPng(maps.roughness), type: 'image/png' },
        { name: `${base}-normal.png`, data: await canvasPng(maps.normal), type: 'image/png' },
      );
    return { files, frames: keep.length };
  }
  const glb = await buildAnimatedGlb(o.name, keep, a.geom.indices, a.geom.uv, Number(p.fps), maps, finish);
  return { files: [{ name: `${base}.glb`, data: glb, type: 'model/gltf-binary' }], frames: keep.length };
}

export function AnimationExport({ onScreen }: { onScreen: () => OnScreen | null }) {
  const showToast = useApp((s) => s.showToast);
  const [open, setOpen] = useState(false);
  const [p, setP] = useState<Prefs>(loadPrefs);
  const [busy, setBusy] = useState(false);
  const set = (q: Partial<Prefs>) => {
    const next = { ...p, ...q };
    setP(next);
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      /* this session only */
    }
  };
  const total = onScreen()?.anim?.frames.length ?? 0;
  if (total < 2) return null;
  const n = p.count === 'all' ? total : Math.min(total, Number(p.count));
  const seconds = n / Number(p.fps);
  // The file's size before it is made (Guy, session 50), from what each format
  // stores: Alembic the points of every frame (float32) plus the triangles and
  // UVs once; GLB a morph target a frame (points and normals) plus a weight per
  // target per keyframe. Finish maps (if packed) come on top.
  const sizeMb = (() => {
    const a = onScreen()?.anim;
    if (!a) return 0;
    const pts = a.frames[0].length / 3;
    const idx = a.geom.indices.length;
    const uv = a.geom.uv.length;
    const bytes = p.fmt === 'abc' ? n * (pts * 12 + 80) + idx * 8 + uv * 4 + 20000 : n * pts * 24 + idx * 4 + uv * 4 + n * (n - 1) * 4 + n * 4 + 4000;
    return bytes / 1e6;
  })();
  const sizeText = sizeMb >= 10 ? `${Math.round(sizeMb)} MB` : `${sizeMb.toFixed(1)} MB`;

  const save = async () => {
    const o = onScreen();
    const a = o?.anim;
    if (!o || !a) return;
    setBusy(true);
    try {
      const kept = pickFrames(a.frames.length, p.count === 'all' ? null : Number(p.count)).length;
      showToast(`Making the ${p.fmt === 'abc' ? 'Alembic' : 'GLB'} animation (${kept} frames)…`);
      await new Promise((r) => setTimeout(r, 50));
      const { files } = await animationFiles(o, p, packTextures());
      const where = await saveFiles(files);
      if (where) showToast(`Saved to ${where}`);
    } catch (e) {
      showToast(`Could not make the animation: ${String((e as Error)?.message ?? e)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="webprev anim-export">
      <button
        type="button"
        className={`export-item anim-row${open ? ' open' : ''}`}
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        title="The inflation from the flat sheet to the last frame, as an animated mesh"
        data-testid="export-animation"
      >
        <span>Animation</span>
        <em>{p.fmt === 'abc' ? '.abc' : '.glb'} · {n} frames</em>
        <ChevronRight size={14} className="webprev-chev" />
      </button>
      {open && (
        <div className="webprev-more">
          <div className="webprev-row">
            <span>Format</span>
            <Segmented
              small
              value={p.fmt}
              options={[
                { value: 'abc', label: 'Alembic', title: 'For KeyShot, Houdini, Maya, Cinema 4D and Blender' },
                { value: 'glb', label: 'GLB', title: 'For Blender and web viewers; the finish inside it' },
              ]}
              onChange={(v) => set({ fmt: v })}
            />
          </div>
          <div className="webprev-row">
            <span>Frames</span>
            <Segmented
              small
              value={p.count}
              options={[
                { value: 'all', label: `All ${total}`, title: 'Every frame the solver kept' },
                { value: '250', label: '250' },
                { value: '100', label: '100' },
                { value: '50', label: '50' },
              ]}
              onChange={(v) => set({ count: v })}
            />
          </div>
          <div className="webprev-row">
            <span>fps</span>
            <Segmented
              small
              value={p.fps}
              options={(['24', '25', '30', '60'] as Fps[]).map((v) => ({ value: v, label: v, title: `${v} frames a second` }))}
              onChange={(v) => set({ fps: v })}
            />
          </div>
          {p.fmt === 'abc' && (
            <>
              <div className="webprev-row">
                <span>Units</span>
                <Segmented
                  small
                  value={p.unit}
                  options={[
                    { value: 'm', label: 'Metres', title: 'Blender, Houdini, KeyShot (choose metres on import)' },
                    { value: 'cm', label: 'cm', title: 'Maya, Cinema 4D' },
                    { value: 'mm', label: 'mm', title: 'As drawn in Simflate' },
                  ]}
                  onChange={(v) => set({ unit: v })}
                />
              </div>
              <div className="webprev-row">
                <span>Up</span>
                <Segmented
                  small
                  value={p.up}
                  options={[
                    { value: 'y', label: 'Y up', title: 'Most programs (Alembic’s usual way)' },
                    { value: 'z', label: 'Z up', title: 'As Simflate, Rhino and 3ds Max' },
                  ]}
                  onChange={(v) => set({ up: v })}
                />
              </div>
            </>
          )}
          <button
            className="btn primary webprev-go"
            type="button"
            disabled={busy}
            onClick={() => void save()}
            title={`${p.fmt === 'abc' && packTextures() ? 'The finish maps are saved beside it, on the same UVs. ' : ''}About ${sizeText} for the ${p.fmt === 'abc' ? 'Alembic file' : 'GLB'}${packTextures() ? ', plus the finish maps' : ''}.`}
            data-testid="export-animation-save"
          >
            {busy ? 'Making…' : `Save ${n} frames · ${seconds < 10 ? seconds.toFixed(1) : Math.round(seconds)} s · about ${sizeText}`}
          </button>
        </div>
      )}
    </div>
  );
}
