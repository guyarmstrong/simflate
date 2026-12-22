// Export tab → frames to render (session 39, Guy; replaces Render several's
// tick lists). Frame 1 is what the view shows (scene · environment · camera, the
// same picks as the bar over the view); + adds a frame, copied from the last
// and ticked; untick to skip one, × to delete it. One Render button at the
// bottom renders every ticked frame (one Save for them all).

import { useRef, useState } from 'react';
import { create } from 'zustand';
import { ImageDown, Plus, X } from 'lucide-react';
import { useApp } from '../state/store';
import { scenes, useScenes } from '../state/scenes';
import { studio, useStudio } from '../state/studio';
import { ASPECTS, outputSize, renderHook, useRender } from '../viewer/renderStore';
import { viewBridge } from '../viewer/viewBridge';
import { studioById } from '../viewer/studio';
import { saveFiles } from '../io/files';
import { RenderProgressBar, type RenderState } from './RenderProgress';
import { Select } from './controls';

interface Frame {
  id: string;
  scene: string | null;
  env: string | null;
  cam: string | null;
  on: boolean;
}

/** Frames after the first (the first is the view itself). */
const useFrames = create<{ extra: Frame[]; firstOn: boolean }>(() => ({ extra: [], firstOn: true }));
let n = 0;

const frames = (k: number) =>
  new Promise<void>((done) => {
    const step = (left: number) => (left <= 0 ? done() : requestAnimationFrame(() => step(left - 1)));
    step(k);
  });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const safe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '-').trim();

export function RenderFrames() {
  const sceneList = useScenes((s) => s.scenes);
  const activeId = useScenes((s) => s.activeId);
  const envs = useStudio((s) => s.environments);
  const envId = useStudio((s) => s.envId);
  const cams = useStudio((s) => s.cameras);
  const camId = useStudio((s) => s.cameraId);
  const { extra, firstOn } = useFrames();
  const r = useRender();
  const [busy, setBusy] = useState<RenderState | null>(null);
  const cancel = useRef(false);

  const usable = sceneList.filter((s) => s.items.some((i) => i.kind === 'form' || i.kind === 'model'));
  const first: Frame = { id: 'view', scene: activeId, env: envId, cam: camId, on: firstOn };
  const all = [first, ...extra];
  const todo = all.filter((f) => f.on && f.scene && usable.some((s) => s.id === f.scene));
  const shape = ASPECTS.find((a) => a.id === r.aspect)?.ratio ?? renderHook.viewAspect();
  const [w, h] = outputSize(r.size, shape);

  const patch = (id: string, p: Partial<Frame>) => {
    if (id === 'view') {
      if (p.scene) scenes.open(p.scene);
      if (p.env) studio.pickEnvironment(p.env);
      if (p.cam) studio.pickCamera(p.cam);
      if (p.on !== undefined) useFrames.setState({ firstOn: p.on });
      return;
    }
    useFrames.setState((s) => ({ extra: s.extra.map((f) => (f.id === id ? { ...f, ...p } : f)) }));
  };
  const add = () => {
    const last = all[all.length - 1];
    useFrames.setState((s) => ({ extra: [...s.extra, { ...last, id: `frame-${++n}`, on: true }] }));
  };
  const remove = (id: string) => useFrames.setState((s) => ({ extra: s.extra.filter((f) => f.id !== id) }));

  const go = async () => {
    if (!renderHook.render || !todo.length) {
      useApp.getState().showToast('Add a form or model to the scene first, then Render.');
      return;
    }
    const back = { scene: activeId, env: envId, cam: camId, view: viewBridge.get(), screen: studio.screen() };
    const mime = r.format === 'png' ? 'image/png' : 'image/jpeg';
    const ext = r.format === 'png' ? 'png' : 'jpg';
    const out: { name: string; data: Blob; type: string }[] = [];
    const count = todo.length;
    cancel.current = false;
    setBusy({ fraction: 0, step: 'Starting' });
    try {
      for (const [i, f] of todo.entries()) {
        if (cancel.current) throw new Error('cancelled');
        const head = count > 1 ? `Picture ${i + 1} of ${count} · ` : '';
        setBusy({ fraction: i / count, step: `${head}Getting ready` });
        if (f.id !== 'view') {
          scenes.open(f.scene!);
          if (f.env) studio.pickEnvironment(f.env);
          await frames(3);
          if (f.cam) studio.pickCamera(f.cam);
          else if (back.view) {
            viewBridge.set(back.view);
            useStudio.setState({ cameraId: null });
          }
          // Let the scene's forms and the lighting settle before drawing.
          await wait(500);
          await frames(2);
        }
        const blob = await renderHook.render!(w, h, mime, (d, t, step) => setBusy({ fraction: (i + d / t) / count, step: `${head}${step}` }), () => cancel.current);
        if (!blob) throw new Error(cancel.current ? 'cancelled' : 'nothing drawn');
        const sc = sceneList.find((s) => s.id === f.scene);
        const env = envs.find((e) => e.id === f.env);
        const cam = cams.find((c) => c.id === f.cam);
        const name = [sc?.name, env?.name ?? studioById(r.studio).name, cam?.name].filter(Boolean).map((x) => safe(x!)).join(' - ');
        out.push({ name: `${name} ${w}x${h}.${ext}`, data: blob, type: mime });
      }
      setBusy({ fraction: 1, step: count > 1 ? 'Saving pictures' : 'Saving picture' });
      const where = await saveFiles(out);
      if (where) useApp.getState().showToast(count > 1 ? `Saved ${count} pictures to ${where}.` : `Saved ${out[0].name} to ${where}.`);
    } catch (e) {
      const msg = String((e as Error)?.message ?? e);
      useApp.getState().showToast(msg === 'cancelled' ? 'Render cancelled.' : `Render failed: ${msg}`);
    } finally {
      // Back to what was on screen.
      if (back.scene && useScenes.getState().activeId !== back.scene) scenes.open(back.scene);
      // The Environment tab as it was, unsaved changes and all (s76).
      studio.restoreScreen(back.screen);
      await frames(2);
      if (back.cam) {
        if (useStudio.getState().cameraId !== back.cam) studio.pickCamera(back.cam);
      } else if (back.view) {
        viewBridge.set(back.view);
        useStudio.setState({ cameraId: null });
      }
      setBusy(null);
    }
  };

  // One frame: tick on the left, scene / environment / camera stacked in the middle,
  // × on the right (Guy: side by side left too little room to read them).
  const row = (f: Frame, i: number) => (
    <div key={f.id} className={`frame-row${f.on ? '' : ' off'}`} data-testid={`frame-${i + 1}`}>
      <input type="checkbox" className="frame-tick" checked={f.on} onChange={(e) => patch(f.id, { on: e.target.checked })} disabled={!!busy} title={f.on ? 'Rendered: untick to skip' : 'Skipped: tick to render'} />
      <div className="frame-picks">
        <span className="frame-name">{i === 0 ? 'Frame 1 · the view' : `Frame ${i + 1}`}</span>
        <Select value={f.scene ?? ''} onChange={(v) => v && patch(f.id, { scene: v })} options={[...(f.scene ? [] : [{ value: '', label: 'No scene' }]), ...sceneList.map((s) => ({ value: s.id, label: s.name }))]} />
        <Select value={f.env ?? ''} onChange={(v) => v && patch(f.id, { env: v })} options={[...(f.env ? [] : [{ value: '', label: 'Unsaved lighting' }]), ...envs.map((s) => ({ value: s.id, label: s.name }))]} />
        <Select value={f.cam ?? ''} onChange={(v) => v && patch(f.id, { cam: v })} options={[...(f.cam ? [] : [{ value: '', label: 'Free camera' }]), ...cams.map((s) => ({ value: s.id, label: s.name }))]} />
      </div>
      {i > 0 ? (
        <button className="icon-btn frame-x" onClick={() => remove(f.id)} disabled={!!busy} title="Delete this frame">
          <X size={14} />
        </button>
      ) : (
        <span className="frame-x" />
      )}
    </div>
  );

  return (
    <div className="render-frames" data-testid="render-frames">
      <div className="frames-head">
        <label className="sub-label">Frames</label>
        <button className="icon-btn frame-add" onClick={add} disabled={!!busy} title="Add a frame" data-testid="frame-add">
          <Plus size={14} />
        </button>
      </div>
      {/* Its own scroll box: the Render button below always shows (the panel never scrolls). */}
      <div className="frame-list">{all.map(row)}</div>
      <div className="render-foot">
        {busy ? (
          <RenderProgressBar state={busy} onCancel={() => (cancel.current = true)} />
        ) : (
          <button className="btn primary render-go" onClick={() => void go()} disabled={!todo.length || !renderHook.render} data-testid="render-go">
            <ImageDown size={14} /> {todo.length > 1 ? `Render ${todo.length} pictures · ${w} × ${h}` : `Render ${w} × ${h}`}
          </button>
        )}
      </div>
    </div>
  );
}
