// Scenes → Export → 3D model (session 45, Guy): the whole scene for KeyShot,
// SketchUp, CAD and printing (io/sceneExport.ts), beside the Web 3D preview.

import { endlessSettled } from '../state/endlessPack';
import { shareHook } from '../share/capture';
import { useScenes } from '../state/scenes';
import { exportScene } from '../io/simfiles';
import { useEffect, useState } from 'react';
import { useApp } from '../state/store';
import { saveFiles } from '../io/files';
import { environmentHdr, keyshotNotes, scene3dm, scene3mf, sceneDae, sceneGlb, SKETCHUP_FORM_TRIS, sceneObj, sceneParts, sceneStep, sceneStl, slug } from '../io/sceneExport';
import { ExportRows, onPackTextures, packTextures, setPackTextures, type ExportItem } from './exports';
import { Toggle } from './controls';
import { useRender } from '../viewer/renderStore';
import { canSaveSkp, skpFromGlb } from '../io/skp';

const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '');

/** The scene's 3D exports (the rows below, and the AI connection's export_scene). */
export function sceneExportItems(showToast: (msg: string) => void, tex: boolean): ExportItem[] {
  const ready = async () => {
    await endlessSettled(shareHook.source?.()?.parts);
    const sp = sceneParts();
    if (!sp || !sp.parts.length) throw new Error('nothing in the scene to export yet');
    return { sp, base: `${slug(sp.name)}-${stamp()}` };
  };
  const baking = (n: number) => showToast(`Baking finish ${n} into textures…`);
  const pause = () => new Promise((r) => setTimeout(r, 50));

  return [
    {
      label: 'KeyShot',
      hint: '.glb + .hdr · real size, cameras',
      title: 'The scene as a .glb (real size, your cameras; finishes and welds baked into textures when Package textures is on), the environment as an .hdr with its turn, warmth and brightness, and a short read-me.',
      run: async () => {
        const { sp, base } = await ready();
        showToast('Making the KeyShot files…');
        await pause();
        const glb = await sceneGlb(sp, tex, baking);
        const env = await environmentHdr(sp.renderer);
        return saveFiles([
          { name: `${base}.glb`, data: glb, type: 'model/gltf-binary' },
          { name: `${base}.hdr`, data: env.hdr, type: 'image/vnd.radiance' },
          { name: `${base} - read me.txt`, data: keyshotNotes(base, sp, env.name), type: 'text/plain' },
        ]);
      },
    },
    {
      label: 'SketchUp',
      hint: canSaveSkp() ? '.skp · native, lighter forms' : '.dae · lighter forms, mm',
      title: 'COLLADA (.dae), which SketchUp opens with File, Import. Millimetres; forms cut to about 30k triangles each so SketchUp stays quick; colour maps beside it when Package textures is on.',
      run: async () => {
        const { sp, base } = await ready();
        showToast('Making the SketchUp file…');
        await pause();
        if (canSaveSkp()) {
          // Native .skp: the KeyShot .glb read back, forms cut to SketchUp's comfortable size.
          const glb = await sceneGlb(sp, tex, baking);
          const skp = await skpFromGlb(glb, sp.name, SKETCHUP_FORM_TRIS);
          return saveFiles([{ name: `${base}.skp`, data: skp.buffer as ArrayBuffer, type: 'application/vnd.sketchup.skp' }]);
        }
        const { dae, images } = await sceneDae(sp, tex, base, baking);
        return saveFiles([{ name: `${base}.dae`, data: dae, type: 'model/vnd.collada+xml' }, ...images]);
      },
    },
    {
      label: 'Rhino',
      hint: '.3dm · layers, materials, views',
      title: 'Rhino .3dm in millimetres: a mesh per part on a layer per scene item, PBR materials (maps beside it when Package textures is on), your cameras as named views.',
      run: async () => {
        const { sp, base } = await ready();
        showToast('Making the Rhino file…');
        await pause();
        const { file, images } = await scene3dm(sp, tex, base, baking);
        return saveFiles([{ name: `${base}.3dm`, data: file as BlobPart, type: 'application/octet-stream' }, ...images]);
      },
    },
    {
      label: 'OBJ',
      hint: '.obj + .mtl · mm, Z up',
      title: 'OBJ with its .mtl in millimetres, Z up, a part per item; colour, roughness and normal maps beside it when Package textures is on.',
      run: async () => {
        const { sp, base } = await ready();
        showToast('Making the OBJ file…');
        await pause();
        const { obj, mtl, images } = await sceneObj(sp, tex, base, baking);
        return saveFiles([{ name: `${base}.obj`, data: obj, type: 'text/plain' }, { name: `${base}.mtl`, data: mtl, type: 'text/plain' }, ...images]);
      },
    },
    {
      label: 'STEP',
      hint: '.step · a solid per part, mm',
      title: 'STEP for CAD: a faceted solid per form, piece and CAD part, in millimetres. Forms are cut to about 25k triangles each.',
      run: async () => {
        const { sp, base } = await ready();
        showToast('Making the STEP file…');
        await pause();
        return saveFiles([{ name: `${base}.step`, data: await sceneStep(sp), type: 'application/step' }]);
      },
    },
    {
      label: 'STL',
      hint: '.stl · one mesh, mm',
      title: 'The whole scene in one STL, millimetres, for a printed maquette.',
      run: async () => {
        const { sp, base } = await ready();
        return saveFiles([{ name: `${base}.stl`, data: await sceneStl(sp) }]);
      },
    },
    {
      label: '3MF',
      hint: '.3mf · colour printing, mm',
      title: '3MF for 3D printing: closed parts in millimetres, each with its colour.',
      run: async () => {
        const { sp, base } = await ready();
        showToast('Making the 3MF file…');
        await pause();
        return saveFiles([{ name: `${base}.3mf`, data: (await scene3mf(sp, tex, baking)) as BlobPart, type: 'model/3mf' }]);
      },
    },
  ];
}

export function SceneExports() {
  const showToast = useApp((s) => s.showToast);
  const [tex, setTex] = useState(packTextures);
  useEffect(() => onPackTextures(() => setTex(packTextures())), []);
  const items = sceneExportItems(showToast, tex);
  const endless = useRender((s) => !!s.endless);
  const withEnv = useRender((s) => !!s.exportEnv);

  return (
    <>
      <ExportRows items={items} showToast={showToast} testPrefix="scene-export" />
      <span title="Simflate finishes and TIG welds baked into image maps, saved with KeyShot, SketchUp, Rhino and OBJ files. Off: plain finishes, quicker.">
        <Toggle checked={tex} onChange={setPackTextures} label="Package textures" testId="scene-pack-textures" />
      </span>
      {endless && (
        <span title="The Endless background's props and ground in the file too. Off: your items only.">
          <Toggle checked={withEnv} onChange={(b) => useRender.getState().set({ exportEnv: b })} label="Include environment" testId="scene-export-env" />
        </span>
      )}
    </>
  );
}

/** Scenes → Export's first block (session 48, Guy): the open scene as its own
 *  Simflate file, under its own heading, as Forms → Export has it. */
export function SceneSimflateFile() {
  const showToast = useApp((s) => s.showToast);
  const open = useScenes((s) => s.scenes.find((x) => x.id === s.activeId));
  const items: ExportItem[] = [
    {
      label: 'Simflate scene',
      hint: '.simscene · with CAD models',
      title: 'This scene as its own Simflate file, with copies of its forms (welds and materials kept), CAD models, environments and cameras. Import it into any project.',
      disabled: !open,
      run: () => {
        if (open) void exportScene(open);
      },
    },
  ];
  return (
    <div className="export-block">
      <h3 className="export-head">Simflate file</h3>
      <ExportRows items={items} showToast={showToast} testPrefix="simscene-export" />
    </div>
  );
}
