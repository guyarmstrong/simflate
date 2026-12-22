// Web 3D preview (session 40, Guy): the package inside the shared .html.
//
// One JSON header plus one binary block (geometry, the HDRI, pictures),
// gzipped together and written into the page as base64. The viewer rebuilds
// every piece with Simflate's own materials, lighting and label code from
// small "recipes", so it looks as in the app from every angle; only the floor
// shadow is baked (a picture of it from above).
//
// Kept free of app state: the viewer bundle imports this too.

import type { StudioDef } from '../viewer/studio';
import type { FinishOpts, Look } from '../viewer/materials';
import type { ItemMaterial, LibMaterial } from '../viewer/matLibrary';
import type { SceneLabel } from '../state/scenes';
import type { PackedHdri } from './hdri';

/** A run of bytes in the binary block. */
export interface Blob_ {
  at: number;
  len: number;
}

export interface GeomAttr {
  name: string;
  size: number;
  /** Typed array kind (in the viewer). */
  kind: 'f32' | 'u8' | 'u16' | 'u32' | 'i16' | 'i8';
  normalized?: boolean;
  /** All zeros: nothing stored, the viewer makes it. */
  zero?: boolean;
  /** Floats stored as 16-bit steps between these per-component limits. */
  q?: { min: number[]; max: number[] };
  /** Kind of each stored element (u16 when quantised), and bytes per vertex in the meshopt stream. */
  store: 'f32' | 'u8' | 'u16' | 'u32' | 'i16' | 'i8';
  stride: number;
  data: Blob_;
}

export interface ShareGeom {
  /** Vertices. */
  count: number;
  attrs: GeomAttr[];
  /** Smooth tangents made again in the viewer (brushed grain). */
  tangents?: boolean;
  /** Parts drawn in different materials (a CAD mesh's groups). */
  groups?: { start: number; count: number; materialIndex?: number }[];
  /** Triangle list, meshopt-encoded as 32-bit. */
  index?: { count: number; data: Blob_; raw?: boolean };
  /** A form's lighter detail levels (index lists over the same points), made at export. */
  levels?: { count: number; data: Blob_ }[];
  /** A form's mesh: the viewer gives it detail levels. */
  form?: boolean;
}

/** The finish an item (or piece) wears, as in a scene. */
export interface ShareFinish {
  look: Look;
  pvdColor: string;
  beetleFace: string;
  beetleEdge: string;
  welds?: boolean;
  finishOpts: FinishOpts;
}

/** How to make a material again in the viewer. */
export type ShareMaterial =
  | { t: 'look'; finish: ShareFinish | null; material: ItemMaterial | null; welds: boolean; span: number; fillet: number; thick: number; zRange: [number, number] }
  | { t: 'label'; label: SceneLabel }
  | {
      t: 'std';
      color: string;
      metalness: number;
      roughness: number;
      opacity: number;
      emissive?: string;
      side: number;
      vertexColors?: boolean;
      /** PNG / JPEG data URL. */
      map?: string;
    };

export interface ShareNode {
  geom: number;
  /** One material, or one per group. */
  mat: number | number[];
  /** World matrix (column-major, mm, Z up). */
  m: number[];
  /** Label meshes draw after the piece they sit on. */
  label?: boolean;
  /** Part of the Endless background (s76): left out of the scene's size (framing, reflections). */
  bg?: boolean;
  /** Baked shadows (session 49): one byte a point (255 = all the light), each stored as the step from the one before. */
  shade?: Blob_;
}

export interface ShareEnvironment {
  def: StudioDef;
  /** The HDRI file itself (a picture HDRI), or packed small (share/hdri.ts). */
  hdri?: Blob_;
  hdriPacked?: PackedHdri;
  hdriKind?: 'hdr' | 'exr' | 'image';
  angle: number;
  height: number;
  softness: number;
  exposure: number;
  warmth: number;
  backdrop: 'studio' | 'hdri' | 'colour' | 'transparent' | 'black' | 'white';
  colour: string;
  bgBlur: number;
  /** HDRI background: wall distance and camera height (mm); missing = open dome (older files). */
  bgRoom?: number;
  camHeight?: number;
  floor: boolean;
  shadowColour: string;
  /** Endless background (s76): the dome, drawn by the app's own code (share/endlessShare.ts). */
  endless?: ShareEndless;
}

export interface ShareEndless {
  /** The dome (viewer/endless.ts ALL_DOMES id), drawn in the page by the app's own code. */
  dome: string;
  /** Its files, by the app's path (lighter web copies). */
  files: Record<string, Blob_>;
  horizonDeg: number;
  blendDeg: number;
  /** The Endless group's Sky brightness, Ground tint / brightness and eye. */
  gain?: number;
  groundLook?: { gain?: number; tint?: string };
  groundHidden?: boolean;
}

export interface ShareShadow {
  /** Greyscale PNG (white = full shadow), as a data URL. */
  png: string;
  /** Centre and size of the square it covers on the floor (mm). */
  x: number;
  y: number;
  size: number;
  opacity: number;
}

export interface SharePackage {
  v: 1;
  name: string;
  made: string;
  geoms: ShareGeom[];
  mats: ShareMaterial[];
  nodes: ShareNode[];
  env: ShareEnvironment;
  shadow: ShareShadow | null;
  /** Library material pictures used ("tex/kind" → data URL). */
  libTex: Record<string, string>;
  /** AI-made materials the scene wears (their definitions; pictures in libTex). */
  libExtra?: LibMaterial[];
  /** Wrapped forms' seam curves (s70): floats for the weld's curve atlas. */
  curves?: Blob_;
  camera: { position: [number, number, number]; target: [number, number, number]; fov: number };
}

// ── Packing ──────────────────────────────────────────────────────────────

/** Collects byte runs into one block. */
export class BinWriter {
  private parts: Uint8Array[] = [];
  private size = 0;
  add(view: ArrayBufferView): Blob_ {
    // Keep every run 4-byte aligned so typed views can sit on it directly.
    const pad = (4 - (this.size % 4)) % 4;
    if (pad) {
      this.parts.push(new Uint8Array(pad));
      this.size += pad;
    }
    const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
    const at = this.size;
    this.parts.push(bytes.slice());
    this.size += bytes.byteLength;
    return { at, len: bytes.byteLength };
  }
  bytes(): Uint8Array {
    const out = new Uint8Array(this.size);
    let o = 0;
    for (const p of this.parts) {
      out.set(p, o);
      o += p.byteLength;
    }
    return out;
  }
}

/** Header length (4 bytes), header JSON, padding to 4, then the block. */
export function joinPackage(pkg: SharePackage, bin: Uint8Array): Uint8Array {
  const head = new TextEncoder().encode(JSON.stringify(pkg));
  const pad = (4 - ((4 + head.byteLength) % 4)) % 4;
  const out = new Uint8Array(4 + head.byteLength + pad + bin.byteLength);
  new DataView(out.buffer).setUint32(0, head.byteLength, true);
  out.set(head, 4);
  out.set(bin, 4 + head.byteLength + pad);
  return out;
}

export function splitPackage(all: Uint8Array): { pkg: SharePackage; bin: Uint8Array } {
  const n = new DataView(all.buffer, all.byteOffset, all.byteLength).getUint32(0, true);
  const pkg = JSON.parse(new TextDecoder().decode(all.subarray(4, 4 + n))) as SharePackage;
  const pad = (4 - ((4 + n) % 4)) % 4;
  return { pkg, bin: all.subarray(4 + n + pad) };
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Blob([bytes as BlobPart]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}
export const gzip = (b: Uint8Array) => pipe(b, new CompressionStream('gzip'));
export const gunzip = (b: Uint8Array) => pipe(b, new DecompressionStream('gzip'));

export function toBase64(b: Uint8Array): string {
  let s = '';
  const step = 0x8000;
  for (let i = 0; i < b.length; i += step) s += String.fromCharCode.apply(null, b.subarray(i, i + step) as unknown as number[]);
  return btoa(s);
}
export function fromBase64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const KINDS = { f32: Float32Array, u8: Uint8Array, u16: Uint16Array, u32: Uint32Array, i16: Int16Array, i8: Int8Array } as const;
export function kindOf(a: ArrayLike<number>): GeomAttr['kind'] {
  if (a instanceof Float32Array) return 'f32';
  if (a instanceof Uint8Array) return 'u8';
  if (a instanceof Uint16Array) return 'u16';
  if (a instanceof Uint32Array) return 'u32';
  if (a instanceof Int16Array) return 'i16';
  if (a instanceof Int8Array) return 'i8';
  return 'f32';
}
/** A typed view of a run (copied, so it owns aligned memory). */
export function viewOf(bin: Uint8Array, kind: GeomAttr['kind'], b: Blob_) {
  const T = KINDS[kind];
  const bytes = bin.slice(b.at, b.at + b.len);
  return new T(bytes.buffer, 0, b.len / T.BYTES_PER_ELEMENT);
}
