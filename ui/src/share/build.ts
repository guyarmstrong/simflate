// Web 3D preview: the scene on screen as one .html anyone can open in a
// browser (session 40, Guy). capture() packs the pieces and the floor shadow;
// this adds the environment (the HDRI file itself), the library pictures used,
// and writes the page: a little CSS, the gzipped package as base64, and the
// viewer script (share/dist/viewer.js, `npm run viewer`).

import { endlessSettled } from '../state/endlessPack';
import { endlessDomeFor } from '../viewer/endless';
import { useScenes } from '../state/scenes';
import { packEndless } from './endlessShare';
import viewerJs from './dist/viewer.js?raw';
import * as THREE from 'three';
import { useRender } from '../viewer/renderStore';
import { useStudio } from '../state/studio';
import { skyRoom, studioById } from '../viewer/studio';
import { FormLOD } from '../viewer/detail';
import { extraTexture, libById, libTextureKeys, type LibMaterial } from '../viewer/matLibrary';
import { BinWriter, gzip, joinPackage, toBase64, type ShareEnvironment, type SharePackage } from './format';
import { capture, shareHook, shareOptions, splitLong, SHADE_EDGE, type CaptureSource } from './capture';
import { floatPixels, packHdri } from './hdri';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js';

/** Under this the page can go by email (Gmail 25 MB, Outlook 20 MB). */
export const EMAIL_MB = 20;

async function dataUrl(blob: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(blob);
  });
}

/** The HDRI's size in bytes (0 for the drawn studios). */
async function hdriBytes(): Promise<number> {
  const def = studioById(useRender.getState().studio);
  if (!def.hdri) return 0;
  try {
    return (await (await fetch(def.hdri)).blob()).size;
  } catch {
    return 0;
  }
}

/** What the panel shows before saving: counts and about how big the page will be. */
export type PreviewMode = 'scene' | 'form';
const sourceOf = (mode: PreviewMode) => (mode === 'form' ? shareHook.form : shareHook.source)?.() ?? null;

/** Baked shadows (session 49, Guy): possible when the scene's Shadows is on (at its strength);
 *  the Web 3D preview panel has its own switch to leave them out (they can tip a file past email size). */
function shadeOf(mode: PreviewMode, src: CaptureSource): { amount: number } | null {
  const r = useRender.getState();
  if (mode !== 'scene' || !src.parts || !r.shadows || !((r.shadowAmount ?? 1) > 0)) return null;
  return { amount: r.shadowAmount ?? 1 };
}

/** The Forms tab's stock look (Guy): the everyday studio light on black, no floor. */
function formEnvironment(): ShareEnvironment {
  return { def: { ...studioById('studio'), hdri: undefined, hdriKind: undefined }, angle: 0, height: 0, softness: 0.5, exposure: 0, warmth: 0, backdrop: 'colour', colour: '#000000', bgBlur: 0, floor: false, shadowColour: '#000000' };
}

/** What the panel shows before saving: counts, about how big the page will be without the
 *  shadows (mb), and what baking them adds (shadowMb; null when the scene's Shadows is off). */
export async function webPreviewEstimate(mode: PreviewMode = 'scene'): Promise<{ forms: number; others: number; mb: number; shadowMb: number | null } | null> {
  const src = sourceOf(mode);
  if (!src) return null;
  const shade = shadeOf(mode, src);
  let edge = 0;
  if (shade) {
    const b = new THREE.Box3();
    for (const r of src.roots) b.expandByObject(r);
    edge = b.isEmpty() ? 0 : b.getSize(new THREE.Vector3()).length() * SHADE_EDGE;
  }
  // Packed (16-bit, meshopt, gzip), measured on Guy's Ship Atrium export (session 49):
  // 0.28 of the float attributes, 0.48 bytes an index, 0.5 bytes a point of baked shadow.
  const ATTR = 0.28 * 4;
  const INDEX = 0.48;
  const SHADE = 0.5;
  const formTris = shareOptions.formTris > 0 ? shareOptions.formTris : Infinity;
  const geomBytes = (g: THREE.BufferGeometry, form: boolean) => {
    const pts = g.getAttribute('position').count;
    const idx = g.getIndex()?.count ?? 0;
    let floats = 0;
    for (const [name, a] of Object.entries(g.attributes)) if (name !== 'tangent') floats += a.itemSize;
    // Forms are packed lighter (formTris), with their detail levels (~0.7 more indices).
    const keep = form ? Math.min(pts, formTris * 0.52) : pts;
    const ix = form ? Math.min(idx, formTris * 3) * 1.69 : idx;
    return keep * floats * ATTR + ix * INDEX;
  };
  const seen = new Set<string>();
  const split = new Map<string, THREE.BufferGeometry>();
  let bytes = 0;
  let extra = 0;
  let forms = 0;
  let others = 0;
  const walk = (o: THREE.Object3D) => {
    if (!o.visible) return;
    if (o instanceof FormLOD) {
      if (!seen.has(o.geom.uuid)) bytes += geomBytes(o.geom, true);
      seen.add(o.geom.uuid);
      if (shade) extra += Math.min(o.geom.getAttribute('position').count, formTris * 0.52) * SHADE;
      forms++;
      return;
    }
    if ((o as THREE.Mesh).isMesh) {
      const g = (o as THREE.Mesh).geometry;
      const form = !!src.formRoots && src.roots.includes(o);
      const first = !seen.has(g.uuid);
      seen.add(g.uuid);
      if (first) bytes += geomBytes(g, form);
      let pts = g.getAttribute('position').count;
      if (shade && edge > 0 && !form) {
        // Big flat parts are split finer for the shadows, as the export does (worked out once a part).
        let s = split.get(g.uuid);
        if (!s) split.set(g.uuid, (s = splitLong(g, edge / Math.max(o.matrixWorld.getMaxScaleOnAxis(), 1e-9), 250_000)));
        if (first && s !== g) extra += geomBytes(s, false) - geomBytes(g, false);
        pts = s.getAttribute('position').count;
      }
      if (shade) extra += pts * SHADE;
      if (form) forms++;
      else others++;
    }
    o.children.forEach(walk);
  };
  src.roots.forEach(walk);
  // Base64 adds a third; the viewer (plain script) ~0.85 MB. A packed HDRI is about a sixth of its file.
  // Endless: its picture and ground (web copies), about 4 MB (City) to 9 MB (grass).
  const total = (bytes + (mode === 'form' ? 0 : await hdriBytes()) / 6) * 1.34 + 0.85e6 + (mode === 'scene' && useRender.getState().endless ? 6e6 * 1.34 : 0);
  return { forms, others, mb: total / 1e6, shadowMb: shade ? (extra * 1.34) / 1e6 : null };
}

/** The Endless start view (s76, Guy): as his "Full Blown · three-quarter" camera, from
 *  the same side, a little above the scene's middle (3.3 degrees down onto it), as far
 *  back as fits the scene in the view. */
const ENDLESS_START = { dir: [-0.866, 0.5005] as const, downDeg: 3.27 };
function endlessStartView(src: CaptureSource, fov: number): SharePackage['camera'] {
  const box = new THREE.Box3();
  for (const o of src.roots) if (!o.userData.endless) box.expandByObject(o);
  const c = box.isEmpty() ? new THREE.Vector3() : box.getCenter(new THREE.Vector3());
  const r = box.isEmpty() ? 1000 : Math.max(200, box.getBoundingSphere(new THREE.Sphere()).radius);
  const d = r / Math.sin(THREE.MathUtils.degToRad(fov / 2));
  const [dx, dy] = ENDLESS_START.dir;
  const up = d * Math.tan(THREE.MathUtils.degToRad(ENDLESS_START.downDeg));
  return { position: [c.x + dx * d, c.y + dy * d, c.z + up], target: [c.x, c.y, c.z], fov };
}

export async function buildWebPreview(name: string, mode: PreviewMode = 'scene', opts: { shadows?: boolean } = {}): Promise<{ html: string; mb: number }> {
  if (mode === 'scene') await endlessSettled(sourceOf(mode)?.parts);
  const src: CaptureSource | null = sourceOf(mode);
  if (!src) throw new Error(mode === 'form' ? 'Open a form first.' : 'Open the scene in the Scenes tab first.');
  const bin = new BinWriter();
  const cap = await capture(src, bin, opts.shadows === false ? null : shadeOf(mode, src));
  if (!cap.nodes.length) throw new Error('Nothing in the scene to share yet.');

  const r = useRender.getState();
  // Endless (s76, Guy): the page opens on the Full Blown three-quarter view, sized to
  // the scene (where the dome's picture lines up), unless a saved camera is picked.
  const studio = useStudio.getState();
  if (mode === 'scene' && r.endless && !(studio.cameraId && !studio.camChanged)) cap.camera = endlessStartView(src, cap.camera.fov);
  const st = useStudio.getState();
  const def = studioById(r.studio);
  const env: ShareEnvironment = mode === 'form' ? formEnvironment() : {
    def: { ...def, hdri: undefined, hdriKind: undefined },
    angle: r.angle,
    height: r.height,
    softness: r.softness,
    exposure: r.exposure,
    warmth: r.warmth ?? 0,
    backdrop: r.backdrop,
    colour: r.colour,
    bgBlur: r.bgBlur ?? 0.3,
    bgRoom: skyRoom(def, r.bgRoom),
    camHeight: def.camHeight,
    floor: st.floor,
    shadowColour: st.shadowColour,
  };
  if (mode === 'scene' && def.hdri) {
    const kind = def.hdriKind ?? 'hdr';
    if (kind === 'image') {
      env.hdri = bin.add(new Uint8Array(await (await fetch(def.hdri)).arrayBuffer()));
      env.hdriKind = kind;
    } else {
      // A sixth of the size: colour JPEG + brightness PNG (share/hdri.ts).
      const tex = (await (kind === 'exr' ? new EXRLoader() : new HDRLoader()).loadAsync(def.hdri)) as THREE.DataTexture;
      const { data, w, h } = floatPixels(tex);
      tex.dispose();
      const packed = packHdri(data, w, h);
      // The two pictures as bytes in the block (not base64 inside the JSON).
      const bytesOf = (u: string) => {
        const b = atob(u.slice(u.indexOf(',') + 1));
        const a = new Uint8Array(b.length);
        for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i);
        return a;
      };
      packed.base = bin.add(bytesOf(packed.base as string));
      packed.exp = bin.add(bytesOf(packed.exp as string));
      env.hdriPacked = packed;
    }
  }

  // Library pictures the scene's materials use.
  const libTex: Record<string, string> = {};
  // AI-made materials travel with the page (their settings; pictures below).
  const libExtra: LibMaterial[] = [];
  for (const m of cap.mats) {
    // Looks, and labels made of a library material (session 42).
    const lm = m.t === 'look' ? m.material : m.t === 'label' && m.label.finish === 'material' ? m.label.material : undefined;
    if (!lm) continue;
    const def = libById(lm.id);
    if (def?.cat === 'ai' && !libExtra.some((x) => x.id === def.id)) libExtra.push(def);
    for (const k of libTextureKeys(lm)) {
      if (libTex[k]) continue;
      const own = extraTexture(k);
      if (own) {
        libTex[k] = own;
        continue;
      }
      try {
        const res = await fetch(`${import.meta.env.BASE_URL}materials/${k}.jpg`);
        if (res.ok) libTex[k] = await dataUrl(await res.blob());
      } catch {
        /* drawn without that picture */
      }
    }
  }

  // Endless (s76, Guy): the dome as in Scenes, drawn in the page by the app's own code.
  const dome = mode === 'scene' && r.endless ? endlessDomeFor(def, r.endlessPicture ?? 0, r.endlessDome) : null;
  if (dome) {
    const sc = useScenes.getState().scenes.find((x) => x.id === useScenes.getState().activeId);
    const sky = sc?.items.find((x) => x.endlessPart === 'sky');
    const ground = sc?.items.find((x) => x.endlessPart === 'ground');
    env.endless = await packEndless(dome, { horizonDeg: r.endlessHorizon ?? 0, blendDeg: r.endlessBlend ?? 8, ...(sky?.endlessLook?.gain !== undefined ? { gain: sky.endlessLook.gain } : {}), ...(ground?.endlessLook ? { groundLook: ground.endlessLook } : {}), ...(ground?.hidden ? { groundHidden: true } : {}) }, bin, libTex);
  }
  const pkg: SharePackage = {
    v: 1,
    name,
    made: new Date().toISOString(),
    geoms: cap.geoms,
    mats: cap.mats,
    nodes: cap.nodes,
    env,
    shadow: cap.shadow,
    libTex,
    ...(libExtra.length ? { libExtra } : {}),
    ...(cap.curves ? { curves: cap.curves } : {}),
    camera: cap.camera,
  };
  const packed = toBase64(await gzip(joinPackage(pkg, bin.bytes())));
  const html = page(name, packed, viewerJs.replace(/<\/script/gi, '<\\/script'));
  return { html, mb: html.length / 1e6 };
}

/** The viewer runs as a plain script in the page (session 41): unpacking it
 *  from gzipped base64 into a blob-URL script is what email malware does
 *  ("HTML smuggling"), and Gmail refused the page as a virus. */
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

function page(name: string, data: string, js: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="generator" content="Simflate Web 3D preview">
<title>${esc(name)}</title>
<style>
html, body { margin: 0; height: 100%; overflow: hidden; background: #ffffff; }
#app { position: fixed; inset: 0; }
#app canvas { display: block; width: 100%; height: 100%; touch-action: none; cursor: grab; outline: none; }
#app canvas:active { cursor: grabbing; }
#loading { position: fixed; inset: 0; display: grid; place-items: center; font: 13px system-ui, -apple-system, 'Segoe UI', sans-serif; color: #8a8f96; }
.navs { position: fixed; z-index: 2; display: grid; gap: 8px; right: calc(16px + env(safe-area-inset-right, 0px)); bottom: calc(16px + env(safe-area-inset-bottom, 0px)); }
.navs button { width: 40px; height: 40px; border-radius: 50%; border: 0; padding: 0; cursor: pointer; display: grid; place-items: center; background: rgba(255,255,255,.75); color: #1c1f24; box-shadow: 0 1px 6px rgba(0,0,0,.25); -webkit-backdrop-filter: blur(6px); backdrop-filter: blur(6px); opacity: .85; transition: opacity .15s; }
.navs button:hover, .navs button:focus-visible { opacity: 1; outline: none; }
.dark .navs button { background: rgba(30,33,40,.72); color: #e6e8eb; }
</style>
</head>
<body>
<div id="app"></div>
<div id="loading"><p style="max-width:300px;text-align:center;line-height:1.5;margin:0 16px">Opening the 3D preview… <span id="load-what"></span><span style="display:block;height:3px;margin:10px auto 8px;width:220px;background:#e3e5e8;border-radius:2px;overflow:hidden"><span id="load-bar" style="display:block;height:100%;width:0;background:#6b7280;transition:width .2s"></span></span><span style="font-size:12px">If this stays, open the file in Safari or Chrome: previews inside WhatsApp, Mail or Files can't show it.</span></p></div>
<script id="simflate-data" type="application/octet-stream">${data}</script>
<script>
${js}
</script>
</body>
</html>
`;
}
