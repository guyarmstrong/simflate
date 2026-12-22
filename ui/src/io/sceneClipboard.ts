// Scenes' Ctrl+C / Ctrl+V with SketchUp (s72), as 3D Draw and the 2D board do.
// Copy keeps Simflate's own copy (state/scenes.ts) and also puts a SketchUp
// copy of the picked items on the clipboard: the scene's native .skp export
// (io/skp.ts) of just those items, so SketchUp's Paste takes them. Paste takes
// a SketchUp copy as a model item (a .skp, with its materials and
// components); our own copy still pastes as Simflate items, nothing lost.

import { activeScene, scenes } from '../state/scenes';
import { models } from '../state/models';
import { useApp } from '../state/store';
import { readClipboard } from './clipboard';
import { canSaveSkp } from './skp';

const MARK = 'Simflate scene copy v1 ';
/** This copy's mark: while the clipboard holds it, Paste is our own copy. */
let lastMark = '';

/** Ctrl+C in Scenes. */
export async function copySceneItems(ids: string[]): Promise<void> {
  const n = scenes.copyItems(ids);
  if (!n || !canSaveSkp()) return;
  const toast = useApp.getState().showToast;
  const sc = activeScene();
  if (!sc) return;
  // The picked items and everything inside them.
  const keep = new Set(ids);
  for (let grew = true; grew; ) {
    grew = false;
    for (const it of sc.items) if (it.parentId && keep.has(it.parentId) && !keep.has(it.id)) keep.add(it.id), (grew = true);
  }
  try {
    const { sceneParts, sceneGlb, SKETCHUP_FORM_TRIS } = await import('./sceneExport');
    const sp = sceneParts();
    if (!sp) return;
    const parts = sp.parts.filter((p) => !p.label && p.itemId && keep.has(p.itemId));
    if (!parts.length) return;
    const { skpFromGlb } = await import('./skp');
    const glb = await sceneGlb({ ...sp, parts }, false);
    const skp = await skpFromGlb(glb, sc.name || 'Simflate', SKETCHUP_FORM_TRIS);
    lastMark = MARK + Date.now().toString(36);
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('skp_clip_put', skp, { headers: { 'simflate-text': encodeURIComponent(lastMark) } });
    toast(`Copied ${n} item${n > 1 ? 's' : ''}: paste here, or in SketchUp.`);
  } catch (e) {
    toast(`Copied for Simflate only: the SketchUp copy failed (${String((e as Error)?.message ?? e)}).`);
  }
}

/** Ctrl+V in Scenes. */
export async function pasteSceneItems(): Promise<void> {
  const text = canSaveSkp() ? ((await readClipboard().catch(() => null))?.text ?? '') : '';
  const ours = !!lastMark && text.trim() === lastMark;
  if (!ours && canSaveSkp()) {
    const toast = useApp.getState().showToast;
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const buf = await invoke<ArrayBuffer>('sketchup_clip_skp');
      if (buf.byteLength) {
        toast('Pasting the SketchUp copy…');
        const m = await models.add('SketchUp copy.skp', new Blob([buf]), { units: 'mm', up: 'z', cameFrom: 'SketchUp' });
        scenes.addModel(m.id);
        toast(`Pasted “${m.name}” from SketchUp: ${m.size.join(' × ')} mm.`);
        return;
      }
    } catch (e) {
      toast(String((e as Error)?.message ?? e));
      return;
    }
  }
  scenes.pasteItems();
}
