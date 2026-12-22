// Endless in the Web 3D preview (s76, Guy): the page draws the dome with the app's own
// code (viewer/endless.ts), so it looks and fades exactly as in Scenes. Its files go in
// the page as lighter web copies (pictures as JPEG, at most WEB_PICTURE / WEB_MAP wide);
// the originals in the app are untouched.

import type { BinWriter, ShareEndless } from './format';
import { endlessFiles, type EndlessDome } from '../viewer/endless';

// Sized for a page that fits an email (s76: 6144 / 2048 made Park and Night 20+ MB).
const WEB_PICTURE = 4096;
const WEB_MAP = 1024;
/** The grass clumps' own pictures. */
const WEB_GLB_MAP = 512;

/** A picture as a JPEG at most `max` px on its long side. */
async function webCopy(url: string | Blob, max: number, quality: number): Promise<Blob> {
  const src = typeof url === 'string' ? await (await fetch(url)).blob() : url;
  const img = await createImageBitmap(src);
  const k = Math.min(1, max / Math.max(img.width, img.height));
  if (k === 1 && src.type === 'image/jpeg' && src.size < 2.5e6) return src;
  const cv = document.createElement('canvas');
  cv.width = Math.round(img.width * k);
  cv.height = Math.round(img.height * k);
  cv.getContext('2d')!.drawImage(img, 0, 0, cv.width, cv.height);
  img.close();
  return new Promise<Blob>((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error('picture not made'))), 'image/jpeg', quality));
}

/** A GLB with its pictures made web copies (the rest as it is). */
async function webGlb(url: string): Promise<Uint8Array> {
  const b = new Uint8Array(await (await fetch(url)).arrayBuffer());
  const dv = new DataView(b.buffer);
  const jl = dv.getUint32(12, true);
  const j = JSON.parse(new TextDecoder().decode(b.subarray(20, 20 + jl)));
  const binAt = 20 + jl + 8;
  const bin = b.subarray(binAt, binAt + dv.getUint32(20 + jl, true));
  const views: { byteOffset?: number; byteLength: number }[] = j.bufferViews;
  const swap = new Map<number, Uint8Array>();
  for (const im of j.images ?? []) {
    if (im.bufferView === undefined) continue;
    const v = views[im.bufferView];
    const bytes = bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength);
    const small = await webCopy(new Blob([bytes], { type: im.mimeType }), WEB_GLB_MAP, 0.85);
    swap.set(im.bufferView, new Uint8Array(await small.arrayBuffer()));
    im.mimeType = 'image/jpeg';
  }
  // Lay the views out again, 4-byte aligned.
  const parts: Uint8Array[] = [];
  let at = 0;
  views.forEach((v, i) => {
    const data = swap.get(i) ?? bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength);
    const pad = (4 - (at % 4)) % 4;
    if (pad) parts.push(new Uint8Array(pad));
    at += pad;
    v.byteOffset = at;
    v.byteLength = data.length;
    parts.push(data);
    at += data.length;
  });
  const tail = (4 - (at % 4)) % 4;
  if (tail) parts.push(new Uint8Array(tail));
  const binLen = at + tail;
  j.buffers[0].byteLength = binLen;
  let json = new TextEncoder().encode(JSON.stringify(j));
  const jpad = (4 - (json.length % 4)) % 4;
  if (jpad) json = new Uint8Array([...json, ...new Array(jpad).fill(0x20)]);
  const out = new Uint8Array(12 + 8 + json.length + 8 + binLen);
  const o = new DataView(out.buffer);
  o.setUint32(0, 0x46546c67, true);
  o.setUint32(4, 2, true);
  o.setUint32(8, out.length, true);
  o.setUint32(12, json.length, true);
  o.setUint32(16, 0x4e4f534a, true);
  out.set(json, 20);
  let p = 20 + json.length;
  o.setUint32(p, binLen, true);
  o.setUint32(p + 4, 0x004e4942, true);
  p += 8;
  for (const part of parts) {
    out.set(part, p);
    p += part.length;
  }
  return out;
}

const dataUrl = (b: Blob) =>
  new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result as string);
    r.onerror = () => rej(r.error);
    r.readAsDataURL(b);
  });

export interface EndlessLook {
  horizonDeg: number;
  blendDeg: number;
  gain?: number;
  groundLook?: { gain?: number; tint?: string };
  groundHidden?: boolean;
}

/** Pack the dome's files; its lawn's library pictures go into `libTex` (as the materials'). */
export async function packEndless(dome: EndlessDome, look: EndlessLook, bin: BinWriter, libTex: Record<string, string>): Promise<ShareEndless> {
  const need = endlessFiles(dome);
  const files: ShareEndless['files'] = {};
  for (const p of need.pictures) {
    const big = p === dome.wrap;
    const b = await webCopy(p, big ? WEB_PICTURE : WEB_MAP, big ? 0.88 : 0.85);
    files[p] = bin.add(new Uint8Array(await b.arrayBuffer()));
  }
  if (!look.groundHidden) for (const p of need.models) files[p] = bin.add(await webGlb(p));
  if (need.libTex && !look.groundHidden)
    for (const kind of ['color', 'normal', 'rough']) {
      const k = `${need.libTex}/${kind}`;
      if (!libTex[k]) libTex[k] = await dataUrl(await webCopy(`/materials/${k}.jpg`, WEB_MAP, 0.85));
    }
  return { dome: dome.id, files, ...look };
}
