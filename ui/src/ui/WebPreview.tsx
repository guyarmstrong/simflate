// Export → Web 3D preview (session 40, Guy): one clear button; pressed, its
// details open underneath (what's in it, lighting, opening view, size) with
// Save. Makes one .html the client double-clicks to turn the scene round in a
// browser (share/build.ts).

import { useEffect, useState } from 'react';
import { ChevronRight, Globe } from 'lucide-react';
import { useApp } from '../state/store';
import { activeScene, useScenes } from '../state/scenes';
import { useLibrary } from '../library/library';
import { useRender } from '../viewer/renderStore';
import { studioById } from '../viewer/studio';
import { saveFiles } from '../io/files';
import { InfoTip, Toggle } from './controls';
import { buildWebPreview, EMAIL_MB, webPreviewEstimate, type PreviewMode } from '../share/build';

const SIZE_INFO = `Copies of the same form are stored once. Under about ${EMAIL_MB} MB it can go by email; a bigger file goes by a Dropbox, OneDrive or WeTransfer link. The client downloads it and double-clicks it: those sites' own previews won't play it.`;

/** `scene`: the Scenes tab, with its lighting. `form`: the Forms tab's open form, in the stock studio light on black (Guy). */
export function WebPreview({ mode = 'scene' }: { mode?: PreviewMode }) {
  const showToast = useApp((s) => s.showToast);
  const scene = useScenes(() => activeScene()?.name ?? 'Scene');
  const form = useLibrary((s) => s.view?.name ?? '');
  const sceneName = mode === 'form' ? form || 'Form' : scene;
  const studioId = useRender((r) => r.studio);
  const shadowsOn = useRender((r) => !!r.shadows && (r.shadowAmount ?? 1) > 0);
  const shadowAmount = useRender((r) => r.shadowAmount ?? 1);
  const formId = useLibrary((s) => s.view?.id ?? '');
  const [open, setOpen] = useState(false);
  const [est, setEst] = useState<{ forms: number; others: number; mb: number; shadowMb: number | null } | null>(null);
  // Leave the baked shadows out (Guy, session 49: they can tip a file past email size).
  const [withShadows, setWithShadows] = useState(true);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState('');

  useEffect(() => {
    if (!open) return;
    let live = true;
    setSaved('');
    void webPreviewEstimate(mode).then((e) => live && setEst(e));
    return () => {
      live = false;
    };
  }, [open, studioId, formId, mode, shadowsOn, shadowAmount]);

  const save = async () => {
    setBusy(true);
    setSaved('');
    try {
      const name = `${sceneName} – Web 3D preview`;
      const { html, mb } = await buildWebPreview(name, mode, { shadows: withShadows });
      const at = await saveFiles([{ name: `${name}.html`, data: html, type: 'text/html' }]);
      if (at) {
        const msg = `Saved (${mb.toFixed(1)} MB). Double-click it to open in a browser.`;
        setSaved(msg);
        showToast(`Web 3D preview saved to ${at}`);
      }
    } catch (e) {
      showToast(`Could not make the web preview: ${String((e as Error)?.message ?? e)}`);
    } finally {
      setBusy(false);
    }
  };

  const shadowMb = est?.shadowMb ?? null;
  const addShadows = withShadows && shadowMb !== null;
  const baseMb = est?.mb ?? 0;
  const mb = baseMb + (addShadows ? shadowMb : 0);
  const fits = mb <= EMAIL_MB;
  // The bar runs to 1.5 × the email size; a tick marks the email size itself.
  const pct = (x: number) => Math.min(100, (x / (EMAIL_MB * 1.5)) * 100);
  const holds = est ? [est.forms ? `${est.forms} form${est.forms === 1 ? '' : 's'}` : '', est.others ? `${est.others} other part${est.others === 1 ? '' : 's'}` : ''].filter(Boolean).join(', ') || 'Nothing yet' : '…';

  return (
    <div className="webprev">
      <button className={`webprev-btn${open ? ' open' : ''}`} type="button" onClick={() => setOpen(!open)} aria-expanded={open} data-testid="web-preview">
        <span className="webprev-ic">
          <Globe size={18} />
        </span>
        <span className="webprev-txt">
          <span className="webprev-name">Web 3D preview</span>
          <span className="webprev-sub">.html · any browser</span>
        </span>
        <ChevronRight size={16} className="webprev-chev" />
      </button>
      {open && (
        <div className="webprev-more">
          <div className="webprev-row">
            <span>Holds</span>
            <span className="webprev-val" title={mode === 'form' ? sceneName : `${sceneName} · ${holds}`}>
              {mode === 'form' ? sceneName : `${sceneName} · ${holds}`}
            </span>
          </div>
          <div className="webprev-row">
            <span>Lighting</span>
            <span className="webprev-val">{mode === 'form' ? 'Studio, on black' : studioById(studioId).name}</span>
          </div>
          {mode === 'scene' && (
            <div className="webprev-row">
              <span>
                Shadows <InfoTip text="Worked out once as it's saved and stored on the pieces, so the preview turns as fast as without; they add to the file size (the lighter part of the bar). As strong as Shadows in the Environment tab." />
              </span>
              {shadowsOn ? (
                <span className="webprev-switch">
                  <Toggle checked={withShadows} onChange={setWithShadows} label="" testId="web-preview-shadows" />
                  <span className="webprev-val">{withShadows ? 'Baked in' : 'Left out'}</span>
                </span>
              ) : (
                <span className="webprev-val muted">Off in the Environment tab</span>
              )}
            </div>
          )}
          <div className="webprev-row">
            <span>Opens on</span>
            <span className="webprev-val">The view now</span>
          </div>
          <div className="webprev-row">
            <span>
              Size <InfoTip text={SIZE_INFO} />
            </span>
            <span className="webprev-size">
              <span className={`webprev-meter${fits ? '' : ' big'}`}>
                <i className="webprev-base" style={{ width: `${pct(baseMb)}%` }} />
                {addShadows && <i className="webprev-shade" style={{ width: `${pct(mb) - pct(baseMb)}%` }} />}
                <b className="webprev-email" style={{ left: `${pct(EMAIL_MB)}%` }} title={`Email limit, about ${EMAIL_MB} MB`} />
              </span>
              <span className="webprev-note">
                {est ? `≈ ${mb.toFixed(1)} MB${addShadows ? ` · shadows ${shadowMb.toFixed(1)} MB` : ''}` : 'Working it out…'}
              </span>
            </span>
          </div>
          <button className="btn primary webprev-go" type="button" disabled={busy || !est || !(est.forms + est.others)} onClick={() => void save()} data-testid="web-preview-save">
            {busy ? 'Packing…' : 'Save web preview…'}
          </button>
          {saved && <p className="webprev-note">{saved}</p>}
        </div>
      )}
    </div>
  );
}
