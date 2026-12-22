// What can be exported (shared by the Export menu, top right, and the Export
// tab beside Forms and Render).

import { createElement as h } from 'react';

import { buildObj, buildStl, centred, renderGeometry, saveFiles, type ExportGeometry } from '../io/files';
import { buildDae } from '../io/dae';
import { reduceMesh, SKETCHUP_COMFORTABLE } from '../io/reduce';
import { bakeFor, buildGlb, buildTexturedObj, type FinishState } from '../io/keyshot';
import { canSaveSkp, skpFromGlb } from '../io/skp';
import { useApp } from '../state/store';
import { useLibrary } from '../library/library';
import { useSim } from '../sim/simStore';
import { buildPieces } from '../model/pieces';
import { PRESETS } from '../model/presets';
import { snapshot } from '../viewer/Viewport3D';
import { buildStep } from '../io/step';
import { formParts, scene3dm, scene3mf } from '../io/sceneExport';
import type { Vec2 } from '../model/geometry';
import { exportOutlines } from '../io/solidUv';

/** What's in the 3D view right now, ready to export. */
export interface OnScreen {
  name: string;
  geom: ExportGeometry;
  pos: Float32Array;
  settings: unknown;
  pieces: unknown;
  info: unknown;
  /** The solver's own mesh for this frame (lighter than the smooth one). */
  raw: { geom: ExportGeometry; pos: Float32Array };
  /** The TIG weld round the outline and holes, flat (mm). */
  outlines: Vec2[][];
  /** Every frame of the run on screen (the solver's mesh), for the animation exports. */
  anim?: { geom: ExportGeometry; frames: Float32Array[] };
}

const PACK_TEXTURES = 'blownsim.exportTextures';

/** Package textures with the exports that can carry them (GLB, OBJ, DAE)? On unless turned off. */
export function packTextures(): boolean {
  try {
    return localStorage.getItem(PACK_TEXTURES) !== 'off';
  } catch {
    return true;
  }
}

export function setPackTextures(on: boolean) {
  try {
    localStorage.setItem(PACK_TEXTURES, on ? 'on' : 'off');
  } catch {
    /* private storage: the choice just isn't remembered */
  }
  window.dispatchEvent(new Event(PACK_TEXTURES));
}

/** Follow the setting (Export tab and File menu both change it). */
export function onPackTextures(f: () => void): () => void {
  window.addEventListener(PACK_TEXTURES, f);
  return () => window.removeEventListener(PACK_TEXTURES, f);
}

export interface ExportItem {
  label: string;
  /** One short line (it never wraps). */
  hint: string;
  /** The full explanation, on hover. */
  title?: string;
  disabled?: boolean;
  /** Can carry textures (follows the "Package textures" setting). */
  textured?: boolean;
  /** Saves the file(s); returns where, or null if cancelled. */
  run: () => Promise<string | null> | void;
}

/** Options for exports made without the panel (the AI connection, session 51). */
export interface ExportOpts {
  /** Package textures for this export (default: the remembered setting). */
  textures?: boolean;
  /** SketchUp on a big piece: true reduces it, false keeps every triangle (default: ask). */
  sketchupReduce?: boolean;
}

export function exportItems(onScreen: () => OnScreen | null, showToast: (msg: string) => void, opts: ExportOpts = {}): ExportItem[] {
  const ready = !!onScreen();
  const exportable = () => onScreen()!;
  const tex = opts.textures ?? packTextures();
  const base = () => {
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '');
    const slug = onScreen()?.name.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase();
    return slug ? `${slug}-${stamp}` : `simflate-${stamp}`;
  };
  const sidecar = () => {
    const o = exportable();
    return { app: 'Simflate', exported: new Date().toISOString(), name: o.name, settings: o.settings, pieces: o.pieces, frame: o.info };
  };
  // The finish and welds as shown, baked into textures.
  const finish = (): FinishState => {
    const s = useApp.getState();
    return { look: s.look, pvd: s.pvdColor, beetleFace: s.beetleFace, showWelds: s.showWelds, opts: s.finishOpts, fillet: s.settings.weldFilletMm };
  };
  // The baked maps, or null when textures aren't being packaged.
  const baking = async () => {
    if (!tex) return null;
    showToast('Baking the finish and welds into textures…');
    // Let the message paint before the GPU work starts.
    await new Promise((r) => setTimeout(r, 50));
    const o = exportable();
    return bakeFor(o.geom, o.outlines, finish());
  };
  return inOrder([
    {
      label: 'KeyShot',
      hint: '.glb · real size',
      title: tex ? 'A .glb at real size with the finish and TIG weld baked into textures, and a settings file.' : 'A .glb at real size in plain stainless, and a settings file.',
      disabled: !ready,
      textured: true,
      run: async () => {
        const b = base();
        const o = exportable();
        const maps = await baking();
        const glb = await buildGlb(o.geom, o.pos, o.outlines, maps, finish(), o.name);
        return saveFiles([
          { name: `${b}.glb`, data: glb, type: 'model/gltf-binary' },
          { name: `${b}.json`, data: JSON.stringify(sidecar(), null, 2), type: 'application/json' },
        ]);
      },
    },
    {
      label: 'OBJ',
      hint: '.obj + .mtl · mm',
      title: tex ? 'OBJ and .mtl in millimetres with colour, roughness and normal maps, and a settings file.' : 'OBJ and .mtl in millimetres, and a settings file.',
      disabled: !ready,
      textured: true,
      run: async () => {
        const b = base();
        const { geom, pos } = exportable();
        const maps = await baking();
        const { obj, mtl, images } = maps ? await buildTexturedObj(geom, pos, maps, b) : { ...buildObj(geom, pos, b), images: [] };
        return saveFiles([
          { name: `${b}.obj`, data: obj, type: 'text/plain' },
          { name: `${b}.mtl`, data: mtl, type: 'text/plain' },
          ...images,
          { name: `${b}.json`, data: JSON.stringify(sidecar(), null, 2), type: 'application/json' },
        ]);
      },
    },
    {
      label: 'SketchUp',
      hint: canSaveSkp() ? '.skp · native, mm' : '.dae · one solid, mm',
      title: canSaveSkp()
        ? 'A native SketchUp file (.skp, opens in SketchUp 2021 and later): millimetres, a group per part, smooth surfaces, the finish baked into its material when Package textures is on.'
        : 'COLLADA (.dae), which SketchUp opens with File, Import: one solid in millimetres, a material per part, the colour map beside it when Package textures is on.',
      disabled: !ready,
      textured: true,
      run: async () => {
        // SketchUp makes a face and edges of every triangle: offer fewer on big pieces.
        const save = async (target: number | null) => {
          const b = base();
          const o = exportable();
          const maps = await baking();
          let { geom, pos } = o;
          if (target) {
            showToast(`Reducing to about ${count(target)} triangles…`);
            await new Promise((r) => setTimeout(r, 50));
            ({ geom, pos } = await reduceMesh(geom, pos, target));
          }
          if (canSaveSkp()) {
            const glb = await buildGlb(geom, pos, o.outlines, maps, finish(), o.name);
            const skp = await skpFromGlb(glb, o.name);
            return saveFiles([
              { name: `${b}.skp`, data: skp.buffer as ArrayBuffer, type: 'application/vnd.sketchup.skp' },
              { name: `${b}.json`, data: JSON.stringify(sidecar(), null, 2), type: 'application/json' },
            ]);
          }
          const { dae, images } = await buildDae(geom, pos, o.outlines, finish().showWelds, maps, o.name, b);
          return saveFiles([
            { name: `${b}.dae`, data: dae, type: 'model/vnd.collada+xml' },
            ...images,
            { name: `${b}.json`, data: JSON.stringify(sidecar(), null, 2), type: 'application/json' },
          ]);
        };
        const tris = exportable().geom.indices.length / 3;
        const target = SKETCHUP_COMFORTABLE * 0.66;
        if (tris <= SKETCHUP_COMFORTABLE || opts.sketchupReduce === false) return save(null);
        if (opts.sketchupReduce) return save(target);
        const then = (t: number | null) => () => void runExport({ label: 'SketchUp', hint: '', run: () => save(t) }, showToast);
        useApp.getState().showToast(`This piece has ${count(tris)} triangles. SketchUp gets slow above about ${count(SKETCHUP_COMFORTABLE)}.`, [
          { label: `Reduce to ~${count(target)}`, run: then(target) },
          { label: `Export all ${count(tris)}`, run: then(null) },
        ]);
        return null;
      },
    },
    {
      label: 'STEP',
      hint: '.step · closed solid, mm',
      title: 'STEP for CAD: one closed faceted solid in millimetres, from the solver mesh.',
      disabled: !ready,
      run: () => {
        const o = exportable();
        return saveFiles([{ name: `${base()}.step`, data: buildStep(o.raw.geom, o.raw.pos, o.name), type: 'application/step' }]);
      },
    },
    {
      label: 'STL',
      hint: '.stl · one mesh, mm',
      title: 'STL in millimetres, for a printed maquette.',
      disabled: !ready,
      run: () => {
        const { geom, pos } = exportable();
        return saveFiles([{ name: `${base()}.stl`, data: buildStl(geom, pos) }]);
      },
    },
    {
      label: 'Rhino',
      hint: '.3dm · mesh, material, mm',
      title: tex ? 'Rhino .3dm in millimetres: the mesh with a PBR material, the finish and weld baked into maps beside it.' : 'Rhino .3dm in millimetres: the mesh with a PBR material.',
      disabled: !ready,
      run: async () => {
        const b = base();
        const o = exportable();
        if (tex) showToast('Baking the finish and welds into textures…');
        const f = useApp.getState();
        const sp = formParts(o.name, o.geom, centred(o.pos), o.outlines, { look: f.look, pvdColor: f.pvdColor, beetleFace: f.beetleFace, beetleEdge: f.beetleEdge, finishOpts: f.finishOpts, showWelds: f.showWelds });
        const { file, images } = await scene3dm(sp, tex, b);
        return saveFiles([{ name: `${b}.3dm`, data: file as BlobPart, type: 'application/octet-stream' }, ...images]);
      },
    },
    {
      label: '3MF',
      hint: '.3mf · colour printing, mm',
      title: '3MF for 3D printing: a closed solid in millimetres, in the finish colour.',
      disabled: !ready,
      run: async () => {
        const o = exportable();
        const f = useApp.getState();
        const sp = formParts(o.name, o.raw.geom, centred(o.raw.pos), o.outlines, { look: f.look, pvdColor: f.pvdColor, beetleFace: f.beetleFace, beetleEdge: f.beetleEdge, finishOpts: f.finishOpts, showWelds: f.showWelds });
        return saveFiles([{ name: `${base()}.3mf`, data: (await scene3mf(sp, tex)) as BlobPart, type: 'model/3mf' }]);
      },
    },
    {
      label: 'PNG image',
      hint: 'of the 3D view',
      disabled: !ready,
      run: async () => {
        const url = snapshot();
        if (!url) return null;
        const blob = await (await fetch(url)).blob();
        return saveFiles([{ name: `${base()}.png`, data: blob, type: 'image/png' }]);
      },
    },
  ]);
}

/** Every Export tab lists the 3D files in one order. */
const ORDER = ['KeyShot', 'SketchUp', 'Rhino', 'OBJ', 'STEP', 'STL', '3MF', 'PNG image'];
const inOrder = (items: ExportItem[]) => [...items].sort((x, y) => ORDER.indexOf(x.label) - ORDER.indexOf(y.label));

const count = (n: number) => (n >= 10_000 ? `${Math.round(n / 1000)}k` : Math.round(n).toLocaleString('en-GB'));

/** Run an export and say where it went (or why it failed). */
export async function runExport(item: ExportItem, showToast: (msg: string) => void) {
  try {
    const where = await item.run();
    if (where) showToast(`Saved to ${where}`);
  } catch (e) {
    showToast(`Export failed: ${String((e as Error)?.message ?? e)}`);
  }
}

/** The export rows (Export tabs): one line each, name then a short note;
 *  the full explanation on hover. */
export function ExportRows({ items, showToast, testPrefix }: { items: ExportItem[]; showToast: (msg: string) => void; testPrefix?: string }) {
  return h(
    'div',
    { className: 'export-rows' },
    items.map((it) =>
      h(
        'button',
        {
          key: it.label,
          type: 'button',
          className: 'export-item',
          disabled: it.disabled,
          title: it.title ?? it.hint,
          onClick: () => void runExport(it, showToast),
          'data-testid': testPrefix ? `${testPrefix}-${it.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}` : undefined,
        },
        h('span', null, it.label),
        h('em', null, it.hint),
      ),
    ),
  );
}

/** What the 3D view shows now, read from the stores: the open form in Forms,
 *  else the live run (as App's onScreen; the AI connection's exports, session 51). */
export function onScreenNow(): OnScreen | null {
  const app = useApp.getState();
  const smoothOn = app.smooth;
  if (app.mode === 'snapshots') {
    const v = useLibrary.getState().view;
    const i = useLibrary.getState().current;
    if (!v || !v.frames[i]) return null;
    const r = smoothOn && v.render && v.render.frame === i;
    return {
      name: v.name,
      geom: r ? renderGeometry(v.render!, !!v.mesh.seams) : v.mesh,
      pos: r ? v.render!.positions : v.frames[i],
      settings: v.settings,
      pieces: null,
      info: v.infos[i] ?? null,
      raw: { geom: v.mesh, pos: v.frames[i] },
      anim: { geom: v.mesh, frames: v.frames },
      // Solids: their layout square (s70: the AI exports baked black without it).
      outlines: exportOutlines({ uv: (r ? v.render! : v.mesh).uv, uvSpan: v.mesh.uvSpan }, v.outline ?? []),
    };
  }
  const s = useSim.getState();
  if (!s.mesh || !s.frames[s.current]) return null;
  const r = smoothOn && s.render && s.render.frame === s.current;
  const pieces = buildPieces(app.shapes, app.hiddenRoles).pieces;
  return {
    name: PRESETS.find((p) => p.id === app.presetId)?.name ?? 'simflate',
    geom: r ? renderGeometry(s.render!, !!s.mesh.seams) : s.mesh,
    pos: r ? s.render!.positions : s.frames[s.current],
    settings: app.settings,
    pieces,
    info: s.infos[s.current] ?? null,
    raw: { geom: s.mesh, pos: s.frames[s.current] },
    anim: { geom: s.mesh, frames: s.frames },
    outlines: exportOutlines({ uv: (r ? s.render! : s.mesh).uv, uvSpan: s.mesh.uvSpan }, pieces.flatMap((p) => [p.outer, ...p.holes])),
  };
}
