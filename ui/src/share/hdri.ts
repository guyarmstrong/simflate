// Web 3D preview: the HDRI in about a sixth of its size (session 40).
//
// A 2K .hdr is ~6.5 MB. Here it travels as two pictures: the colour of each
// pixel at its brightest channel's level (a JPEG), and that level on a log
// scale (a lossless PNG), the idea behind "Ultra HDR" photos. The level is
// rounded up and the colour divided by the rounded level, so the level's steps
// never show. The viewer turns the two back into an .hdr for the app's own
// studio code.

import * as THREE from 'three';

export interface PackedHdri {
  w: number;
  h: number;
  /** log2 brightness at level 0 and 255. */
  lo: number;
  hi: number;
  /** JPEG (sRGB colour, brightest channel 1): a data URL when made, bytes in the package's block after. */
  base: string | { at: number; len: number };
  /** PNG (grey: the level). */
  exp: string | { at: number; len: number };
}

const toSrgb = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
const toLin = (v: number) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));

/** Float RGBA pixels (top row first) → the two pictures. */
export function packHdri(data: Float32Array, w: number, h: number): PackedHdri {
  let hi = -Infinity;
  for (let i = 0; i < w * h; i++) {
    const m = Math.max(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
    if (m > 0) hi = Math.max(hi, Math.log2(m));
  }
  if (!Number.isFinite(hi)) hi = 0;
  hi = Math.ceil(hi * 8) / 8;
  const lo = hi - 18; // 18 stops below the brightest: past the darkest that shows after tone mapping
  const base = document.createElement('canvas');
  const exp = document.createElement('canvas');
  base.width = exp.width = w;
  base.height = exp.height = h;
  const bi = base.getContext('2d')!.createImageData(w, h);
  const ei = exp.getContext('2d')!.createImageData(w, h);
  const step = (hi - lo) / 255;
  for (let i = 0; i < w * h; i++) {
    const r = Math.max(0, data[i * 4]);
    const g = Math.max(0, data[i * 4 + 1]);
    const b = Math.max(0, data[i * 4 + 2]);
    const m = Math.max(r, g, b);
    let e = m > 0 ? Math.ceil((Math.log2(m) - lo) / step) : 0;
    e = Math.min(255, Math.max(0, e));
    const s = Math.pow(2, lo + e * step);
    const o = i * 4;
    bi.data[o] = Math.round(255 * toSrgb(Math.min(1, r / s)));
    bi.data[o + 1] = Math.round(255 * toSrgb(Math.min(1, g / s)));
    bi.data[o + 2] = Math.round(255 * toSrgb(Math.min(1, b / s)));
    bi.data[o + 3] = 255;
    ei.data[o] = ei.data[o + 1] = ei.data[o + 2] = e;
    ei.data[o + 3] = 255;
  }
  base.getContext('2d')!.putImageData(bi, 0, 0);
  exp.getContext('2d')!.putImageData(ei, 0, 0);
  return { w, h, lo, hi, base: base.toDataURL('image/jpeg', 0.92), exp: exp.toDataURL('image/png') };
}

/** A loaded HDR / EXR texture's pixels as float RGBA. */
export function floatPixels(tex: THREE.DataTexture): { data: Float32Array; w: number; h: number } {
  const img = tex.image as { data: ArrayLike<number>; width: number; height: number };
  const n = img.width * img.height;
  const src = img.data;
  const ch = src.length / n;
  const half = tex.type === THREE.HalfFloatType;
  const out = new Float32Array(n * 4);
  for (let i = 0; i < n; i++)
    for (let k = 0; k < 4; k++) {
      const v = k < ch ? src[i * ch + k] : 1;
      out[i * 4 + k] = half && k < ch ? THREE.DataUtils.fromHalfFloat(v) : v;
    }
  return { data: out, w: img.width, h: img.height };
}

async function pixels(url: string | { at: number; len: number }, w: number, h: number, bin?: Uint8Array): Promise<Uint8ClampedArray> {
  if (typeof url !== 'string') url = URL.createObjectURL(new Blob([bin!.slice(url.at, url.at + url.len)]));
  const img = new Image();
  img.src = url;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0);
  return g.getImageData(0, 0, w, h).data;
}

/** The two pictures back as an .hdr file (RLE scanlines) for the studio's loader. */
export async function unpackHdri(p: PackedHdri, bin?: Uint8Array): Promise<Blob> {
  const [b, e] = await Promise.all([pixels(p.base, p.w, p.h, bin), pixels(p.exp, p.w, p.h, bin)]);
  const { w, h } = p;
  const step = (p.hi - p.lo) / 255;
  const lin = new Float32Array(256);
  for (let i = 0; i < 256; i++) lin[i] = toLin(i / 255);
  const head = new TextEncoder().encode(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${h} +X ${w}\n`);
  // Each scanline: 4 header bytes, then each of R, G, B, E as literal runs of up to 128.
  const perLine = 4 + 4 * (w + Math.ceil(w / 128));
  const out = new Uint8Array(head.length + h * perLine);
  out.set(head, 0);
  let o = head.length;
  const row = new Uint8Array(w * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const s = Math.pow(2, p.lo + e[i] * step);
      const r = lin[b[i]] * s;
      const g = lin[b[i + 1]] * s;
      const bl = lin[b[i + 2]] * s;
      const m = Math.max(r, g, bl);
      if (m < 1e-32) {
        row[x] = row[w + x] = row[2 * w + x] = row[3 * w + x] = 0;
      } else {
        const ex = Math.floor(Math.log2(m)) + 1;
        const k = 256 / Math.pow(2, ex);
        row[x] = Math.min(255, Math.floor(r * k));
        row[w + x] = Math.min(255, Math.floor(g * k));
        row[2 * w + x] = Math.min(255, Math.floor(bl * k));
        row[3 * w + x] = ex + 128;
      }
    }
    out[o++] = 2;
    out[o++] = 2;
    out[o++] = (w >> 8) & 255;
    out[o++] = w & 255;
    for (let c = 0; c < 4; c++) {
      for (let x = 0; x < w; x += 128) {
        const n = Math.min(128, w - x);
        out[o++] = n;
        out.set(row.subarray(c * w + x, c * w + x + n), o);
        o += n;
      }
    }
  }
  return new Blob([out.subarray(0, o)]);
}
