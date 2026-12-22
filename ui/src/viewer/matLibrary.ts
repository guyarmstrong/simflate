// The material library for Scenes (session 39, Guy): ready materials by
// category for anything placed in a scene, CAD models above all (plinths,
// walls, floors). A placed item with a library material shows it instead of
// a Simflate finish, so a form wearing one has no weld line.
//
// Photo materials (stone, brick, tiles, wood …) are CC0 textures from
// ambientCG and Poly Haven (ui/public/materials/CREDITS.md), laid on with triplanar mapping
// (three flat projections blended by the surface's direction) in the part's
// own millimetres, so CAD parts without UVs take them and the grain keeps its
// real size whatever the part's scale. Patinas and some stones are made in
// the shader (two colours in blotchy noise), no images.

import * as THREE from 'three';
import { libWeld, setLibWeld, type TigUniforms } from './materials';

// Metals hold Simflate's own finishes on any metal (materials.ts METALS).
export type MatCat = 'metal' | 'patina' | 'paint' | 'stone' | 'arch' | 'tiles' | 'wood' | 'glass' | 'ai';

export const CATEGORIES: { id: MatCat; name: string }[] = [
  { id: 'metal', name: 'Metals' },
  { id: 'patina', name: 'Patina' },
  { id: 'paint', name: 'Paint & coatings' },
  { id: 'stone', name: 'Stone' },
  { id: 'arch', name: 'Architectural' },
  { id: 'tiles', name: 'Tiles' },
  { id: 'wood', name: 'Wood' },
  { id: 'glass', name: 'Glass & plastic' },
  { id: 'ai', name: 'AI made' },
];

export interface LibMaterial {
  id: string;
  name: string;
  cat: MatCat;
  /** Its colour; for a photo material, a tint over the photo (white = as shot). */
  color: string;
  metalness: number;
  /** Roughness; for a photo material, multiplies the photo's roughness. */
  roughness: number;
  clearcoat?: number;
  transmission?: number;
  ior?: number;
  sheen?: number;
  /** Photo maps in /materials/<tex>/ (color, normal, rough .jpg). */
  tex?: string;
  /** Millimetres one repeat of the photo (or the noise) covers. */
  size?: number;
  /** Bump strength of the photo's normal map. */
  bump?: number;
  /** Has a metalness photo too (patinas: bare metal between the rust). */
  metalMap?: boolean;
  /** Regular patterns (tiles, planks, brick, plate) keep their repeat;
   *  everything else gets the anti-repeat hex tiling. */
  regular?: boolean;
  /** Has a direction (wood grain, banded stone): the anti-repeat tiling
   *  shifts it but never turns it. */
  grain?: boolean;
  /** How it's laid on by default (missing = box). */
  mapping?: MatMapping;
  /** Shader-made blotches: a second colour and roughness mixed in by noise. */
  noise?: { color: string; rough: number; amount: number; metal?: number };
  /** Which photo maps it has (missing = color, normal, rough, and metal with metalMap). */
  texKinds?: TexKind[];
  /** On a form: weld it like this category (AI materials: metal / patina show the TIG weld). */
  weldAs?: MatCat;
  /** What it is, in a line (AI materials). */
  note?: string;
  /** Changes when it is edited (AI materials), so built materials and balls are made afresh. */
  stamp?: string;
}
export type TexKind = 'color' | 'normal' | 'rough' | 'metal';
/** box: from all sides in the part's own millimetres (triplanar), no UVs needed.
 *  uv: along the part's own UVs; on a form, the flat sheet (it stretches with
 *  the metal); on a CAD model one UV square counts as 1 m. */
export type MatMapping = 'box' | 'uv';
export const MAPPINGS: { value: MatMapping; label: string; title: string }[] = [
  { value: 'box', label: 'Box', title: 'From all sides in real millimetres (no UVs needed)' },
  { value: 'uv', label: 'UVs', title: "Along the part's own UVs: on a form the flat sheet, stretching with the metal; on a CAD model one UV square is 1 m (box when it has none)" },
];

const T = (id: string, name: string, cat: MatCat, tex: string, size: number, o: Partial<LibMaterial> = {}): LibMaterial => ({
  id,
  name,
  cat,
  color: '#ffffff',
  metalness: 0,
  roughness: 1,
  tex,
  size,
  bump: 1,
  regular: cat === 'tiles',
  grain: cat === 'wood',
  ...o,
});
const P = (id: string, name: string, cat: MatCat, color: string, metalness: number, roughness: number, o: Partial<LibMaterial> = {}): LibMaterial => ({
  id,
  name,
  cat,
  color,
  metalness,
  roughness,
  ...o,
});

export const LIBRARY: LibMaterial[] = [
  // Metals: Simflate's finishes on any metal come first (materials.ts METALS);
  // these are sheet and plate with a pattern of their own (no weld line).
  T('tread-plate', 'Tread plate', 'metal', 'tread-plate', 300, { metalness: 1, metalMap: true, regular: true }),
  T('diamond-plate', 'Diamond plate', 'metal', 'diamond-plate', 600, { metalness: 1, metalMap: true, regular: true }),
  T('corrugated', 'Corrugated', 'metal', 'corrugated', 900, { metalness: 1, metalMap: true, regular: true }),
  T('metal-panels', 'Metal panels', 'metal', 'metal-panels', 1500, { metalness: 1, metalMap: true, regular: true }),
  T('spun-aluminium', 'Spun aluminium', 'metal', 'spun-aluminium', 600, { metalness: 1, metalMap: true, regular: true }),

  // Patina: weathered and treated metal. Photos (bare metal between the rust
  // from their metalness maps) and shader blotches that never repeat.
  T('rust', 'Heavy rust', 'patina', 'rust', 900, { metalness: 1, metalMap: true }),
  T('rust-even', 'Even rust', 'patina', 'rust-even', 1000),
  T('corten', 'Corten', 'patina', 'corten', 1200),
  T('rust-blotched', 'Rust blotches', 'patina', 'rust-blotched', 1000, { metalness: 1, metalMap: true }),
  T('rust-spots', 'Rust spots', 'patina', 'rust-spots', 1000, { metalness: 1, metalMap: true }),
  T('steel-streaked', 'Streaked steel', 'patina', 'steel-streaked', 1000, { metalness: 1, metalMap: true }),
  T('rust-plates', 'Rusted plates', 'patina', 'rust-plates', 1500, { metalness: 1, metalMap: true, regular: true }),
  T('paint-chipped', 'Chipped paint', 'patina', 'paint-chipped', 1000, { metalness: 1, metalMap: true }),
  T('blackened-steel', 'Blackened steel', 'patina', 'blackened', 800, { metalness: 1, metalMap: true }),
  T('oxide-dark', 'Dark oxide', 'patina', 'oxide-dark', 1000, { metalness: 1, metalMap: true }),
  T('copper-oxide', 'Copper oxide', 'patina', 'copper-oxide', 1000, { metalness: 1, metalMap: true }),
  T('copper-worn', 'Worn copper', 'patina', 'copper-worn', 1000, { metalness: 1, metalMap: true }),
  P('verdigris', 'Verdigris', 'patina', '#5f9e88', 0.1, 0.8, { size: 120, noise: { color: '#3d6a55', rough: 0.9, amount: 0.5 } }),
  P('bronze-brown', 'Bronze brown', 'patina', '#5a3c24', 0.75, 0.45, { size: 160, noise: { color: '#2e1e12', rough: 0.6, amount: 0.45, metal: 0.6 } }),
  P('oxidised-zinc', 'Oxidised zinc', 'patina', '#9aa3a6', 0.55, 0.65, { size: 220, noise: { color: '#c8cfcd', rough: 0.85, amount: 0.4, metal: 0.2 } }),
  P('aged-brass', 'Aged brass', 'patina', '#b08d4a', 0.9, 0.42, { size: 140, noise: { color: '#5e4c26', rough: 0.7, amount: 0.45, metal: 0.7 } }),
  P('weathered-copper', 'Weathered copper', 'patina', '#9a5e3e', 0.8, 0.45, { size: 140, noise: { color: '#5f9e88', rough: 0.85, amount: 0.35, metal: 0.1 } }),

  // Paint & coatings: every one takes any colour.
  P('paint-matte', 'Matte paint', 'paint', '#e6e2da', 0, 0.85),
  P('paint-satin', 'Satin paint', 'paint', '#e6e2da', 0, 0.45),
  P('paint-gloss', 'Gloss paint', 'paint', '#c8312b', 0, 0.12, { clearcoat: 0.6 }),
  P('paint-metallic', 'Metallic paint', 'paint', '#4a6d8c', 0.6, 0.35, { clearcoat: 0.6 }),
  P('powder-fine', 'Powder coat', 'paint', '#2e3236', 0, 0.55, { size: 6, noise: { color: '#26292c', rough: 0.7, amount: 0.3 } }),
  P('enamel', 'Enamel', 'paint', '#f2efe6', 0, 0.08, { clearcoat: 1 }),
  P('car-paint', 'Car paint', 'paint', '#7c1420', 0.45, 0.3, { clearcoat: 1 }),
  P('primer', 'Primer grey', 'paint', '#8d9196', 0, 0.9),

  // Stone.
  T('marble-white', 'White marble', 'stone', 'marble-white', 1000, { roughness: 0.6, clearcoat: 0.5 }),
  T('marble-black', 'Black marble', 'stone', 'marble-black', 1000, { roughness: 0.6, clearcoat: 0.5 }),
  T('granite', 'Granite', 'stone', 'granite', 600, { roughness: 0.8 }),
  T('limestone', 'Limestone', 'stone', 'limestone', 900, { grain: true }),
  T('travertine', 'Travertine', 'stone', 'travertine', 900, { grain: true }),
  T('sandstone', 'Sandstone', 'stone', 'sandstone', 1200),
  P('slate', 'Slate', 'stone', '#3e4347', 0, 0.75, { size: 300, noise: { color: '#2c3034', rough: 0.6, amount: 0.5 } }),
  P('basalt', 'Basalt', 'stone', '#2b2c2e', 0, 0.85, { size: 40, noise: { color: '#3a3b3d', rough: 0.95, amount: 0.5 } }),

  // Architectural: urban concretes, walls, ground.
  T('concrete-smooth', 'Smooth concrete', 'arch', 'concrete', 1500),
  T('concrete-fairface', 'Fair-faced concrete', 'arch', 'concrete-fairface', 1800),
  T('concrete-polished', 'Polished concrete', 'arch', 'concrete-polished', 1500, { roughness: 0.45, clearcoat: 0.3 }),
  T('concrete-industrial', 'Industrial floor', 'arch', 'concrete-industrial', 2000),
  T('concrete-beige', 'Warm concrete', 'arch', 'concrete-beige', 1800),
  T('concrete-board', 'Board-formed concrete', 'arch', 'concrete-board', 2000, { regular: true }),
  T('concrete-panel', 'Precast panels', 'arch', 'concrete-panel', 2400, { regular: true }),
  T('concrete-fluted', 'Fluted concrete', 'arch', 'concrete-fluted', 1200, { regular: true }),
  T('concrete-sandblasted', 'Sandblasted concrete', 'arch', 'concrete-sandblasted', 1200),
  T('concrete-weathered', 'Weathered concrete', 'arch', 'concrete-weathered', 2000),
  T('concrete-damaged', 'Damaged concrete', 'arch', 'concrete-damaged', 2000),
  T('concrete-mossy', 'Mossy concrete', 'arch', 'concrete-mossy', 2000),
  T('plaster', 'Plaster', 'arch', 'plaster', 1500),
  P('render', 'Render', 'arch', '#ddd6c9', 0, 0.95, { size: 25, noise: { color: '#cfc7b8', rough: 1, amount: 0.4 } }),
  T('brick', 'Brick', 'arch', 'brick', 1200, { regular: true }),
  T('terrazzo', 'Terrazzo', 'arch', 'terrazzo', 600, { roughness: 0.6, clearcoat: 0.3 }),
  T('asphalt', 'Asphalt', 'arch', 'asphalt', 2100),
  T('paving-city', 'City paving', 'arch', 'paving-city', 1500, { regular: true }),
  // Gravel and ground.
  T('gravel-fine', 'Fine gravel', 'arch', 'gravel-fine', 800, { bump: 1.3 }),
  T('gravel-pea', 'Pea gravel', 'arch', 'gravel-pea', 800, { bump: 1.4 }),
  T('gravel-white', 'White chippings', 'arch', 'gravel-white', 800, { bump: 1.4 }),
  T('gravel-slate', 'Slate chippings', 'arch', 'gravel-slate', 900, { bump: 1.4 }),
  T('gravel', 'Beach pebbles', 'arch', 'gravel', 800, { bump: 1.5 }),
  T('pebbles-river', 'River pebbles', 'arch', 'pebbles-river', 700, { bump: 1.5 }),
  T('gravel-path', 'Gravel path', 'arch', 'gravel-path', 1500, { bump: 1.3 }),
  T('ground-rough', 'Rough ground', 'arch', 'ground-rough', 3000, { bump: 1.4 }),

  // Tiles (tile size: the Scale slider).
  T('tile-ceramic', 'Ceramic', 'tiles', 'tile-square', 600, { roughness: 0.5, clearcoat: 0.6 }),
  T('tile-modern', 'Modern white', 'tiles', 'tile-modern', 600, { roughness: 0.5, clearcoat: 0.6 }),
  T('tile-subway', 'Subway', 'tiles', 'tile-subway', 600, { roughness: 0.5, clearcoat: 0.6 }),
  T('tile-offset', 'Offset white', 'tiles', 'tile-offset', 600, { roughness: 0.5, clearcoat: 0.6 }),
  T('tile-hex', 'Hexagon', 'tiles', 'tile-hex', 300, { roughness: 0.6, clearcoat: 0.4 }),
  T('tile-penny', 'Penny round', 'tiles', 'tile-penny', 300, { roughness: 0.5, clearcoat: 0.6 }),
  T('tile-checker', 'Checkerboard', 'tiles', 'tile-checker', 800, { roughness: 0.5, clearcoat: 0.5 }),
  T('tile-black', 'Black tile', 'tiles', 'tile-black', 800, { roughness: 0.6, clearcoat: 0.4 }),
  T('tile-black-stone', 'Black stone', 'tiles', 'tile-black-stone', 1200),
  T('tile-cream-stone', 'Cream stone', 'tiles', 'tile-cream-stone', 1200),
  T('tile-stone', 'Stone slab', 'tiles', 'tile-stone', 2000),
  T('tile-slate', 'Slate tile', 'tiles', 'tile-slate', 1200),
  T('tile-terrazzo', 'Terrazzo tile', 'tiles', 'tile-terrazzo', 1200, { roughness: 0.6, clearcoat: 0.3 }),
  T('tile-crazy', 'Crazy paving', 'tiles', 'tile-crazy', 1500),
  T('tile-pool', 'Pool blue', 'tiles', 'tile-pool', 600, { roughness: 0.5, clearcoat: 0.6 }),
  T('tile-pool-glass', 'Pool glass', 'tiles', 'tile-pool-glass', 400, { roughness: 0.4, clearcoat: 0.8 }),
  T('tile-pattern', 'Patterned', 'tiles', 'tile-pattern', 1000, { roughness: 0.6, clearcoat: 0.3 }),
  T('tile-terracotta', 'Terracotta', 'tiles', 'tile-terracotta', 300),

  // Wood (grain direction: the Rotation slider).
  T('oak', 'Oak', 'wood', 'oak', 1000),
  T('walnut', 'Walnut', 'wood', 'walnut', 1000),
  T('ash', 'Ash', 'wood', 'ash', 1000),
  T('pine', 'Pine', 'wood', 'pine', 1000),
  T('birch-ply', 'Birch ply', 'wood', 'birch', 1000),
  T('smoked-oak', 'Smoked oak', 'wood', 'smoked-oak', 1000),
  T('charred', 'Charred', 'wood', 'dark-wood', 900, { color: '#4a403a', bump: 1.6 }),
  T('weathered', 'Weathered', 'wood', 'planks', 2000, { regular: true }),
  P('painted-wood', 'Painted', 'wood', '#efece6', 0, 0.6),

  // Glass & plastic (glass: see-through with edge reflections, see glassMaterial).
  P('glass-clear', 'Clear glass', 'glass', '#ffffff', 0, 0.02, { transmission: 1, ior: 1.5 }),
  P('glass-frosted', 'Frosted glass', 'glass', '#e8f0f2', 0, 0.45, { transmission: 0.9, ior: 1.5 }),
  P('glass-tinted', 'Tinted glass', 'glass', '#5f7d7a', 0, 0.03, { transmission: 0.6, ior: 1.5 }),
  P('glass-bronze', 'Bronze glass', 'glass', '#8a6a48', 0, 0.03, { transmission: 0.6, ior: 1.5 }),
  P('mirror', 'Mirror', 'glass', '#f4f4f4', 1, 0.02),
  P('acrylic', 'Clear acrylic', 'glass', '#ffffff', 0, 0.03, { transmission: 1, ior: 1.49 }),
  P('acrylic-opal', 'Opal acrylic', 'glass', '#f4f4f2', 0, 0.35, { transmission: 0.5, ior: 1.49 }),
  P('polycarbonate', 'Polycarbonate', 'glass', '#e4edf6', 0, 0.2, { transmission: 0.85, ior: 1.58 }),
  P('resin', 'Resin', 'glass', '#c48a3a', 0, 0.06, { transmission: 0.55, ior: 1.54, clearcoat: 0.5 }),
  P('plastic-matte', 'Matte plastic', 'glass', '#d8d8d6', 0, 0.62, { sheen: 0.15 }),
  P('plastic-gloss', 'Gloss plastic', 'glass', '#1f5fae', 0, 0.12, { clearcoat: 0.4 }),
  P('plastic-black', 'Black plastic', 'glass', '#18191b', 0, 0.4, { clearcoat: 0.2 }),
  P('rubber', 'Rubber', 'glass', '#222324', 0, 0.9, { sheen: 0.3 }),
];

/** What a placed item keeps: which library material, and its own changes to it. */
export interface ItemMaterial {
  id: string;
  color?: string;
  roughness?: number;
  /** Size of the pattern: 1 = as in the library. */
  scale?: number;
  /** Turn of the pattern (wood grain, tile lines), degrees. */
  rotation?: number;
  /** How the photo is laid on (missing = the material's own, else box). */
  mapping?: MatMapping;
  /** On a form: its weld switch (session 41: kept from the finish it had; missing = on). */
  welds?: boolean;
}

// AI-made materials of the open project (state/aiMaterials.ts; session 41),
// found by id like the built-in ones; their pictures are data URLs.
const extra = new Map<string, LibMaterial>();
const extraTex = new Map<string, string>();
let extraVersion = 0;
/** The open project's AI materials, each with its pictures ("tex/kind" → data URL). */
export function setExtraMaterials(list: { lib: LibMaterial; maps: Record<string, string> }[]) {
  extra.clear();
  extraTex.clear();
  for (const { lib, maps } of list) {
    extra.set(lib.id, lib);
    for (const [k, url] of Object.entries(maps)) extraTex.set(k, url);
  }
  extraVersion++;
}
/** The AI materials now (for the 'AI made' category). */
export const extraMaterials = () => [...extra.values()];
export const extraMaterialsVersion = () => extraVersion;
export const libById = (id: string) => LIBRARY.find((m) => m.id === id) ?? extra.get(id);
/** For cache keys: '' for built-in materials, the edit stamp for AI ones. */
export const matStamp = (m?: { id: string } | null) => (m ? (extra.get(m.id)?.stamp ?? '') : '');
/** Whether it has a pattern (photo or blotches) that Scale and Rotation act on. */
export const hasPattern = (m: LibMaterial) => !!(m.tex || m.noise);

/** The library material with the item's own changes. */
export function resolved(m: ItemMaterial): LibMaterial | null {
  const base = libById(m.id);
  if (!base) return null;
  return { ...base, color: m.color ?? base.color, roughness: m.roughness ?? base.roughness, size: (base.size ?? 100) * (m.scale ?? 1), mapping: m.mapping ?? base.mapping ?? 'box' };
}

// ── Photo maps: loaded once each, shared by every material using them. ──
const loader = new THREE.TextureLoader();
const maps = new Map<string, THREE.Texture>();
const pending = new Set<Promise<unknown>>();
/** Where a library picture comes from: the app's own folder, or (Web 3D preview) a picture packed in the page. */
let texUrl = (tex: string, kind: string) => extraTex.get(`${tex}/${kind}`) ?? `${import.meta.env.BASE_URL}materials/${tex}/${kind}.jpg`;
export function setLibTextureUrl(f: (tex: string, kind: string) => string) {
  texUrl = f;
}
/** The library pictures a material uses ("tex/kind"), for packing. */
export function libTextureKeys(m: ItemMaterial): string[] {
  const r = resolved(m);
  if (!r?.tex || r.transmission) return [];
  return texKindsOf(r).map((k) => `${r.tex}/${k}`);
}
const texKindsOf = (r: LibMaterial): TexKind[] => r.texKinds ?? ['color', 'normal', 'rough', ...(r.metalMap ? (['metal'] as const) : [])];
/** A packed picture of an AI material (Web 3D preview), by its "tex/kind" key. */
export function extraTexture(key: string): string | undefined {
  return extraTex.get(key);
}

// Until a photo arrives its texture is a one-pixel stand-in (session 47, Guy: the
// Ship Atrium's plaster decks came in black and shiny for seconds, an empty map
// reading as black colour and zero roughness): the photo's own average once it
// has been seen (kept in this browser), else a neutral matte grey. Photos decode
// off the main thread (ImageBitmap), so a big scene loading doesn't hold them up.
const AVG_KEY = 'simflate.texAverages';
let averages: Record<string, [number, number, number]> = {};
try {
  averages = JSON.parse(localStorage.getItem(AVG_KEY) ?? '{}');
} catch {
  averages = {};
}
const STAND_IN: Record<TexKind, [number, number, number]> = { color: [150, 150, 150], normal: [128, 128, 255], rough: [190, 190, 190], metal: [128, 128, 128] };
function standIn(key: string, kind: TexKind): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = 1;
  const [r, g, b] = averages[key] ?? STAND_IN[kind];
  const x = c.getContext('2d')!;
  x.fillStyle = `rgb(${r},${g},${b})`;
  x.fillRect(0, 0, 1, 1);
  return c;
}
function rememberAverage(key: string, img: CanvasImageSource) {
  try {
    const c = document.createElement('canvas');
    c.width = c.height = 1;
    const x = c.getContext('2d', { willReadFrequently: true })!;
    x.drawImage(img, 0, 0, 1, 1);
    const d = x.getImageData(0, 0, 1, 1).data;
    averages[key] = [d[0], d[1], d[2]];
    localStorage.setItem(AVG_KEY, JSON.stringify(averages));
  } catch {
    /* blocked storage or a tainted picture: grey next time */
  }
}
const bitmaps = typeof createImageBitmap === 'function' ? new THREE.ImageBitmapLoader().setOptions({ imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' }) : null;

function map(tex: string, kind: 'color' | 'normal' | 'rough' | 'metal'): THREE.Texture {
  const key = `${tex}/${kind}`;
  let t = maps.get(key);
  if (!t) {
    let done!: () => void;
    const p = new Promise<void>((r) => (done = r));
    pending.add(p);
    const tx = new THREE.Texture<CanvasImageSource>(standIn(key, kind));
    tx.needsUpdate = true;
    const finish = () => (done(), pending.delete(p));
    const arrived = (img: ImageBitmap | HTMLImageElement, flipped: boolean) => {
      if (!averages[key]) rememberAverage(key, img);
      // A new size: free the stand-in's GPU copy first (it is made again on use).
      tx.dispose();
      tx.image = img;
      tx.flipY = !flipped;
      tx.needsUpdate = true;
      finish();
    };
    if (bitmaps) bitmaps.load(texUrl(tex, kind), (img) => arrived(img, true), undefined, finish);
    else loader.load(texUrl(tex, kind), (t2) => arrived(t2.image as HTMLImageElement, false), undefined, finish);
    t = tx;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    if (kind === 'color') t.colorSpace = THREE.SRGBColorSpace;
    maps.set(key, t);
  }
  return t;
}
/** Resolves once every photo map asked for so far has loaded (Render waits on it). */
export const libTexturesReady = () => Promise.all([...pending]);

// ── Triplanar mapping in the part's own millimetres. ──
const VERT_HEAD = /* glsl */ `
varying vec3 vTriP;
varying vec3 vTriN;
varying mat3 vTriM;
varying vec2 vTriUv;
`;
const VERT_BODY = /* glsl */ `
{
  vec3 triP = position;
  vec3 triN = normal;
  mat3 triM = normalMatrix;
  #ifdef USE_INSTANCING
    triP = (instanceMatrix * vec4(position, 1.0)).xyz;
    triN = mat3(instanceMatrix) * normal;
    triM = normalMatrix * mat3(instanceMatrix);
  #endif
  // In millimetres whatever the part's own scale (a CAD file in metres too).
  vTriP = triP * length(modelMatrix[0].xyz);
  vTriN = triN;
  vTriM = triM;
  vTriUv = uv;
}
`;
const FRAG_HEAD = /* glsl */ `
// UV mapping's tangent frame from the screen derivatives (three's
// getTangentFrame, under our own name: three leaves it out when the geometry
// carries tangents, as forms do, and the shader then failed: s70).
mat3 triTangentFrame(vec3 eye, vec3 N, vec2 uv) {
  vec3 q0 = dFdx(eye), q1 = dFdy(eye);
  vec2 st0 = dFdx(uv), st1 = dFdy(uv);
  vec3 q1perp = cross(q1, N), q0perp = cross(N, q0);
  vec3 T = q1perp * st0.x + q0perp * st1.x;
  vec3 B = q1perp * st0.y + q0perp * st1.y;
  float det = max(dot(T, T), dot(B, B));
  float k = det == 0.0 ? 0.0 : inversesqrt(det);
  return mat3(T * k, B * k, N);
}
varying vec3 vTriP;
varying vec3 vTriN;
varying mat3 vTriM;
varying vec2 vTriUv;
uniform float uTriSize;
uniform float uUvMm;
uniform float uTriRot;
uniform vec3 uNoiseColor;
uniform float uNoiseRough;
uniform float uNoiseAmount;
uniform float uNoiseMetal;
uniform float uBump;
vec2 triRot(vec2 uv) {
  float c = cos(uTriRot), s = sin(uTriRot);
  return mat2(c, -s, s, c) * uv;
}
// The three projections' shares; one under 1% is dropped (and skipped below),
// so a flat floor or wall reads its photos once, not three times.
vec3 triWeights(vec3 n) {
  vec3 w = pow(abs(n), vec3(4.0));
  w /= w.x + w.y + w.z;
  w *= step(vec3(0.01), w);
  return w / (w.x + w.y + w.z);
}
float triHash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float triNoise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(triHash(i), triHash(i + vec3(1, 0, 0)), f.x), mix(triHash(i + vec3(0, 1, 0)), triHash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(triHash(i + vec3(0, 0, 1)), triHash(i + vec3(1, 0, 1)), f.x), mix(triHash(i + vec3(0, 1, 1)), triHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float triFbm(vec3 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { v += a * triNoise(p); p = p * 2.03 + 7.1; a *= 0.5; }
  return v;
}
// One projection's place on the photo, worked out once and read by every map.
// Anti-repeat (TRI_VARY, session 49): hex tiling (Mikkelsen 2022). The plane
// is cut into triangles one repeat across; each corner shows the photo with
// its own random shift (and turn, TRI_VARY_ROT: not for grain), blended by
// sharpened weights that keep the photo's contrast. No grid of repeats shows
// on big walls and floors. Derivatives are passed in (textureGrad), so the
// cell edges get no seams and skipped projections are safe.
struct TriP {
  vec2 uv;
  vec2 dx;
  vec2 dy;
  #ifdef TRI_VARY
    vec2 u0, u1, u2;
    mat2 r0, r1, r2;
    vec3 a;
    float k;
  #endif
};
vec2 triHash2(vec2 p) {
  vec3 q = fract(p.xyx * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.xx + q.yz) * q.zy);
}
mat2 triCellRot(vec2 v) {
  #ifdef TRI_VARY_ROT
    float an = triHash2(v + 17.0).x * 6.2831853;
    float c = cos(an), s = sin(an);
    return mat2(c, -s, s, c);
  #else
    return mat2(1.0);
  #endif
}
TriP triMake(vec2 p, vec2 px, vec2 py) {
  TriP o;
  o.uv = triRot(p / uTriSize);
  o.dx = triRot(px / uTriSize);
  o.dy = triRot(py / uTriSize);
  #ifdef TRI_VARY
    vec2 sk = vec2(o.uv.x + 0.57735027 * o.uv.y, 1.15470054 * o.uv.y);
    vec2 b = floor(sk), f = sk - b;
    float z = 1.0 - f.x - f.y;
    vec2 v0, v1, v2;
    vec3 w;
    if (z > 0.0) { w = vec3(z, f.y, f.x); v0 = b; v1 = b + vec2(0.0, 1.0); v2 = b + vec2(1.0, 0.0); }
    else { w = vec3(-z, 1.0 - f.y, 1.0 - f.x); v0 = b + 1.0; v1 = b + vec2(1.0, 0.0); v2 = b + vec2(0.0, 1.0); }
    w = w * w * w * w * w;
    o.a = w / (w.x + w.y + w.z);
    o.k = inversesqrt(dot(o.a, o.a));
    o.r0 = triCellRot(v0); o.r1 = triCellRot(v1); o.r2 = triCellRot(v2);
    o.u0 = o.r0 * o.uv + triHash2(v0);
    o.u1 = o.r1 * o.uv + triHash2(v1);
    o.u2 = o.r2 * o.uv + triHash2(v2);
  #endif
  return o;
}
vec4 triS(sampler2D t, TriP o) {
  #ifdef TRI_VARY
    vec4 m = textureLod(t, vec2(0.5), 12.0);
    vec4 s = (textureGrad(t, o.u0, o.r0 * o.dx, o.r0 * o.dy) - m) * o.a.x
           + (textureGrad(t, o.u1, o.r1 * o.dx, o.r1 * o.dy) - m) * o.a.y
           + (textureGrad(t, o.u2, o.r2 * o.dx, o.r2 * o.dy) - m) * o.a.z;
    return max(m + s * o.k, 0.0);
  #else
    return textureGrad(t, o.uv, o.dx, o.dy);
  #endif
}
vec3 triSN(sampler2D t, TriP o) {
  #ifdef TRI_VARY
    vec3 n0 = textureGrad(t, o.u0, o.r0 * o.dx, o.r0 * o.dy).xyz * 2.0 - 1.0;
    vec3 n1 = textureGrad(t, o.u1, o.r1 * o.dx, o.r1 * o.dy).xyz * 2.0 - 1.0;
    vec3 n2 = textureGrad(t, o.u2, o.r2 * o.dx, o.r2 * o.dy).xyz * 2.0 - 1.0;
    // The photo's own average tilt stays put (turned with the cell it would
    // tip each cell a different way and show the cells as facets).
    vec3 m = textureLod(t, vec2(0.5), 12.0).xyz * 2.0 - 1.0;
    n0.xy = transpose(o.r0) * (n0.xy - m.xy);
    n1.xy = transpose(o.r1) * (n1.xy - m.xy);
    n2.xy = transpose(o.r2) * (n2.xy - m.xy);
    vec3 n = n0 * o.a.x + n1 * o.a.y + n2 * o.a.z;
    n.xy = n.xy * o.k + m.xy;
    return n;
  #else
    return textureGrad(t, o.uv, o.dx, o.dy).xyz * 2.0 - 1.0;
  #endif
}
vec4 triTex(sampler2D t, TriP x, TriP y, TriP z, vec3 w) {
  vec4 c = vec4(0.0);
  if (w.x > 0.0) c += triS(t, x) * w.x;
  if (w.y > 0.0) c += triS(t, y) * w.y;
  if (w.z > 0.0) c += triS(t, z) * w.z;
  return c;
}
// Slow brightness drift over metres (about +-6% at ~8 m), so a big floor
// isn't one even tone.
float triMacro(vec3 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * triNoise(p); p = p * 2.03 + 7.1; a *= 0.5; }
  return v / 0.9375;
}
`;
const FRAG_MAP = /* glsl */ `
vec3 triN0 = normalize(vTriN);
vec3 triW = triWeights(triN0);
#if defined(TRI_TEX) && defined(TRI_UV)
  // Along the part's UVs (uUvMm millimetres per UV square): one "projection".
  vec2 triUvMm = vTriUv * uUvMm;
  TriP triZ = triMake(triUvMm, dFdx(triUvMm), dFdy(triUvMm));
  TriP triX = triZ, triY = triZ;
  triW = vec3(0.0, 0.0, 1.0);
#elif defined(TRI_TEX)
  vec3 triPX = dFdx(vTriP), triPY = dFdy(vTriP);
  TriP triX = triMake(vTriP.zy, triPX.zy, triPY.zy);
  TriP triY = triMake(vTriP.xz, triPX.xz, triPY.xz);
  TriP triZ = triMake(vTriP.xy, triPX.xy, triPY.xy);
#endif
#ifdef USE_MAP
  diffuseColor *= triTex(map, triX, triY, triZ, triW);
  #ifdef TRI_VARY
    diffuseColor.rgb *= 1.0 + 0.12 * (triMacro(vTriP / 8000.0) - 0.5);
  #endif
#endif
float triMask = 0.0;
#ifdef TRI_NOISE
  float nz = triFbm(vTriP / uTriSize * 4.0);
  triMask = smoothstep(0.62 - uNoiseAmount * 0.4, 0.72 - uNoiseAmount * 0.25, nz);
  diffuseColor.rgb = mix(diffuseColor.rgb, uNoiseColor, triMask);
#endif
`;
const FRAG_ROUGH = /* glsl */ `
float roughnessFactor = roughness;
#ifdef USE_ROUGHNESSMAP
  roughnessFactor *= triTex(roughnessMap, triX, triY, triZ, triW).g;
#endif
#ifdef TRI_NOISE
  roughnessFactor = mix(roughnessFactor, uNoiseRough, triMask);
#endif
`;
const FRAG_METAL = /* glsl */ `
float metalnessFactor = metalness;
#ifdef USE_METALNESSMAP
  metalnessFactor *= triTex(metalnessMap, triX, triY, triZ, triW).b;
#endif
#ifdef TRI_NOISE
  metalnessFactor = mix(metalnessFactor, uNoiseMetal, triMask);
#endif
`;
// Photo bumps: each projection's normal map, blended the "whiteout" way
// (Golus), then into view space.
const FRAG_NORMAL = /* glsl */ `
#if defined(USE_NORMALMAP) && defined(TRI_UV)
{
  // UVs: the photo's bumps in the surface's own UV directions.
  vec3 tn = triSN(normalMap, triZ);
  tn.xy *= uBump;
  mat3 triTbn = triTangentFrame(-vViewPosition, normal, triZ.uv);
  #if defined(DOUBLE_SIDED) && !defined(FLAT_SHADED)
    triTbn[0] *= faceDirection;
    triTbn[1] *= faceDirection;
  #endif
  normal = normalize(triTbn * tn);
}
#elif defined(USE_NORMALMAP)
{
  vec3 Nn = triN0 * faceDirection;
  float c = cos(uTriRot), s = sin(uTriRot);
  mat2 back = mat2(c, s, -s, c);
  vec3 tX = triW.x > 0.0 ? triSN(normalMap, triX) : vec3(0.0, 0.0, 1.0);
  vec3 tY = triW.y > 0.0 ? triSN(normalMap, triY) : vec3(0.0, 0.0, 1.0);
  vec3 tZ = triW.z > 0.0 ? triSN(normalMap, triZ) : vec3(0.0, 0.0, 1.0);
  tX.xy = back * tX.xy * uBump;
  tY.xy = back * tY.xy * uBump;
  tZ.xy = back * tZ.xy * uBump;
  tX = vec3(tX.xy + Nn.zy, abs(tX.z) * Nn.x);
  tY = vec3(tY.xy + Nn.xz, abs(tY.z) * Nn.y);
  tZ = vec3(tZ.xy + Nn.xy, abs(tZ.z) * Nn.z);
  vec3 nObj = normalize(tX.zyx * triW.x + tY.xzy * triW.y + tZ.xyz * triW.z);
  normal = normalize(vTriM * nObj);
}
#endif
`;

/** The three.js material for it (lit by the scene's environment like the rest).
 *  uvMm: millimetres one UV square stands for, for UV mapping (a form: its
 *  flat sheet's span; a CAD model: 1 m). */
export function buildLibMaterial(m: ItemMaterial, sizeOverride?: number, weld?: TigUniforms, uvMm = 1000): THREE.Material {
  return buildFrom(resolved(m) ?? LIBRARY[0], m, sizeOverride, weld, uvMm);
}

/** A material not in the library list, built exactly as a library one (the
 *  anti-repeat tiling, photo bumps, sheen): the Endless grass ground (s74, Guy:
 *  a plain three material showed the 2 m repeat the lawn item never did). */
export function buildMaterialFrom(r: LibMaterial): THREE.Material {
  return buildFrom({ mapping: 'box', ...r }, { id: r.id });
}

function buildFrom(r: LibMaterial, m: ItemMaterial, sizeOverride?: number, weld?: TigUniforms, uvMm = 1000): THREE.Material {
  if (r.transmission) return glassMaterial(r);
  // On a form: the weld (shape always, dirty TIG on metals when on).
  if (weld) setLibWeld(weld, r.weldAs ?? r.cat, m.welds ?? true);
  const mat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(r.color),
    metalness: r.metalness,
    roughness: r.roughness,
    clearcoat: r.clearcoat ?? 0,
    clearcoatRoughness: 0.1,
    sheen: r.sheen ?? 0,
    sheenColor: new THREE.Color(r.color),
    sheenRoughness: 0.8,
    side: THREE.DoubleSide,
  });
  if (r.tex) {
    const kinds = texKindsOf(r);
    if (kinds.includes('color')) mat.map = map(r.tex, 'color');
    if (kinds.includes('normal')) mat.normalMap = map(r.tex, 'normal');
    if (kinds.includes('rough')) mat.roughnessMap = map(r.tex, 'rough');
    if (kinds.includes('metal')) mat.metalnessMap = map(r.tex, 'metal');
  }
  if (!r.tex && !r.noise) {
    if (weld) {
      mat.onBeforeCompile = (sh) => libWeld(sh, weld);
      mat.customProgramCacheKey = () => 'lib-weld';
    }
    return mat;
  }
  const n = r.noise;
  const uniforms = {
    uTriSize: { value: sizeOverride ?? r.size ?? 100 },
    uTriRot: { value: THREE.MathUtils.degToRad(m.rotation ?? 0) },
    uNoiseColor: { value: new THREE.Color(n?.color ?? '#000') },
    uNoiseRough: { value: n?.rough ?? 0.5 },
    uNoiseAmount: { value: n?.amount ?? 0 },
    uNoiseMetal: { value: n?.metal ?? r.metalness },
    uBump: { value: r.bump ?? 1 },
    uUvMm: { value: uvMm },
  };
  mat.userData.tri = uniforms;
  const vary = !!r.tex && !r.regular;
  const turn = vary && !r.grain;
  const uv = !!r.tex && r.mapping === 'uv';
  mat.defines = {
    ...mat.defines,
    ...(r.tex ? { TRI_TEX: '' } : {}),
    ...(uv ? { TRI_UV: '' } : {}),
    ...(n ? { TRI_NOISE: '' } : {}),
    ...(vary ? { TRI_VARY: '' } : {}),
    ...(turn ? { TRI_VARY_ROT: '' } : {}),
  };
  mat.onBeforeCompile = (sh) => {
    if (weld) libWeld(sh, weld);
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = VERT_HEAD + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + VERT_BODY);
    sh.fragmentShader =
      FRAG_HEAD +
      sh.fragmentShader
        .replace('#include <map_fragment>', FRAG_MAP)
        .replace('#include <roughnessmap_fragment>', FRAG_ROUGH)
        .replace('#include <metalnessmap_fragment>', FRAG_METAL)
        .replace('#include <normal_fragment_maps>', FRAG_NORMAL);
  };
  mat.customProgramCacheKey = () => `lib-tri|${r.tex ? 1 : 0}|${n ? 1 : 0}|${vary ? (turn ? 2 : 1) : 0}|${uv ? 1 : 0}|${r.metalMap ? 1 : 0}|${weld ? 1 : 0}`;
  return mat;
}

/** Thin glass: what's behind shows through (dimmed by `transmission`'s
 *  opposite, tinted by the body colour), reflections are added on top and
 *  rise to a full mirror at grazing angles (Fresnel), as on real glass. */
function glassMaterial(r: LibMaterial): THREE.Material {
  const tint = new THREE.Color(r.color);
  const clear = (r.transmission ?? 1) >= 0.95 && tint.r + tint.g + tint.b > 2.7;
  const mat = new THREE.MeshPhysicalMaterial({
    // The body: none for clear glass, a lit tint for coloured or frosted.
    color: clear ? new THREE.Color(0) : tint.clone().multiplyScalar(r.roughness > 0.3 ? 0.55 : 0.25),
    metalness: 0,
    roughness: r.roughness,
    ior: r.ior ?? 1.5,
    clearcoat: r.clearcoat ?? 0,
    transparent: true,
    opacity: clear ? 0.03 : Math.min(0.85, 1.05 - (r.transmission ?? 1)) + (r.roughness > 0.3 ? 0.35 : 0.1),
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
  });
  mat.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace(
      '#include <opaque_fragment>',
      `#include <opaque_fragment>
      {
        float fr = pow(1.0 - clamp(abs(dot(normalize(vViewPosition), normal)), 0.0, 1.0), 5.0);
        gl_FragColor.a = clamp(gl_FragColor.a + fr * 0.85, 0.0, 1.0);
      }`,
    );
  };
  mat.customProgramCacheKey = () => 'lib-glass';
  return mat;
}

/** A CSS stand-in ball, shown until the rendered one is ready. */
export function ballCss(r: LibMaterial): string {
  const c = new THREE.Color(r.color);
  const lit = c.clone().lerp(new THREE.Color('#ffffff'), r.metalness > 0.5 ? 0.55 : 0.35 * (1 - Math.min(r.roughness, 1)) + 0.15).getStyle();
  const dark = c.clone().multiplyScalar(r.metalness > 0.5 ? 0.25 : 0.45).getStyle();
  return `radial-gradient(circle at 35% 30%, ${lit}, ${c.getStyle()} 45%, ${dark} 85%)`;
}
