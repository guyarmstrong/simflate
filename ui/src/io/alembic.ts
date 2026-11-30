// Alembic (.abc) of the inflation (session 45, Guy): the sheet as one
// animated PolyMesh, from flat to inflated, for KeyShot, Houdini, Maya,
// Cinema 4D and Blender. No library exists for writing Alembic outside C++,
// so this writes the Ogawa file the official library writes
// (github.com/alembic/alembic, lib/Alembic/Ogawa and AbcCoreOgawa):
//
//   Ogawa:  16-byte header ("Ogawa", frozen 0xff, version 0 1, root group at 8);
//           data = u64 size + bytes; group = u64 count + u64 child offsets
//           (data children have the top bit set; 0 = empty group,
//           0x8000000000000000 = empty data). Children are written first.
//   Archive root: [i32 0, i32 library version, top object, archive metadata,
//           time samplings, indexed metadata].
//   Object: [its properties (compound), child objects…, child headers + 32 bytes of hashes].
//   Compound: [each property…, property headers].
//   Array property: per stored sample [16-byte digest + values, dimensions (empty for 1-D)].
//   Scalar property: per stored sample [16-byte digest + value].
//
// The mesh: P (points, per frame), .selfBnds (per frame), .faceIndices and
// .faceCounts (triangles, constant), uv (indexed, face-varying, constant).
// Alembic winds faces clockwise and is usually Y up, so both are converted.

/** What a reader needs to tell samples apart: MurmurHash3 x64 128 (seed 0), as Alembic keys samples. */
function murmur128(bytes: Uint8Array): Uint8Array {
  const M = (1n << 64n) - 1n;
  const c1 = 0x87c37b91114253d5n;
  const c2 = 0x4cf5ad432745937fn;
  const rotl = (x: bigint, r: bigint) => ((x << r) | (x >> (64n - r))) & M;
  const fmix = (k: bigint) => {
    k ^= k >> 33n;
    k = (k * 0xff51afd7ed558ccdn) & M;
    k ^= k >> 33n;
    k = (k * 0xc4ceb9fe1a85ec53n) & M;
    k ^= k >> 33n;
    return k;
  };
  const len = bytes.length;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const nblocks = Math.floor(len / 16);
  let h1 = 0n;
  let h2 = 0n;
  for (let i = 0; i < nblocks; i++) {
    let k1 = dv.getBigUint64(i * 16, true);
    let k2 = dv.getBigUint64(i * 16 + 8, true);
    k1 = (k1 * c1) & M;
    k1 = rotl(k1, 31n);
    k1 = (k1 * c2) & M;
    h1 ^= k1;
    h1 = rotl(h1, 27n);
    h1 = (h1 + h2) & M;
    h1 = (h1 * 5n + 0x52dce729n) & M;
    k2 = (k2 * c2) & M;
    k2 = rotl(k2, 33n);
    k2 = (k2 * c1) & M;
    h2 ^= k2;
    h2 = rotl(h2, 31n);
    h2 = (h2 + h1) & M;
    h2 = (h2 * 5n + 0x38495ab5n) & M;
  }
  const tail = nblocks * 16;
  let k1 = 0n;
  let k2 = 0n;
  const rest = len & 15;
  for (let j = rest - 1; j >= 8; j--) k2 = (k2 << 8n) | BigInt(bytes[tail + j]);
  if (rest > 8) {
    k2 = (k2 * c2) & M;
    k2 = rotl(k2, 33n);
    k2 = (k2 * c1) & M;
    h2 ^= k2;
  }
  for (let j = Math.min(rest, 8) - 1; j >= 0; j--) k1 = (k1 << 8n) | BigInt(bytes[tail + j]);
  if (rest > 0) {
    k1 = (k1 * c1) & M;
    k1 = rotl(k1, 31n);
    k1 = (k1 * c2) & M;
    h1 ^= k1;
  }
  h1 ^= BigInt(len);
  h2 ^= BigInt(len);
  h1 = (h1 + h2) & M;
  h2 = (h2 + h1) & M;
  h1 = fmix(h1);
  h2 = fmix(h2);
  h1 = (h1 + h2) & M;
  h2 = (h2 + h1) & M;
  const out = new Uint8Array(16);
  const o = new DataView(out.buffer);
  o.setBigUint64(0, h1, true);
  o.setBigUint64(8, h2, true);
  return out;
}
export const _murmur128ForTests = murmur128;

// ── Ogawa ─────────────────────────────────────────────────────────────────

type Child = { group: Group } | { data: Uint8Array[] } | 'emptyGroup' | 'emptyData';
interface Group {
  children: Child[];
}
const DATA_BIT = 0x80000000; // top bit of the high word

/** Writes a group tree the way Ogawa does: children before their group. */
class OgawaWriter {
  private parts: Uint8Array[] = [];
  private pos = 16;
  private push(b: Uint8Array) {
    this.parts.push(b);
    this.pos += b.length;
  }
  private u64(n: number, hiFlag = 0): Uint8Array {
    const b = new Uint8Array(8);
    const dv = new DataView(b.buffer);
    dv.setUint32(0, n >>> 0, true);
    dv.setUint32(4, (Math.floor(n / 0x100000000) | hiFlag) >>> 0, true);
    return b;
  }
  /** One child's 8-byte reference. */
  private child(c: Child): Uint8Array {
    if (c === 'emptyGroup') return this.u64(0);
    if (c === 'emptyData') return this.u64(0, DATA_BIT);
    if ('data' in c) {
      const size = c.data.reduce((s, x) => s + x.length, 0);
      if (!size) return this.u64(0, DATA_BIT);
      const at = this.pos;
      this.push(this.u64(size));
      for (const x of c.data) if (x.length) this.push(x);
      return this.u64(at, DATA_BIT);
    }
    const at = this.group(c.group);
    return this.u64(at);
  }
  /** Returns where the group was written (0 = empty). */
  private group(g: Group): number {
    if (!g.children.length) return 0;
    const refs = g.children.map((c) => this.child(c));
    const at = this.pos;
    this.push(this.u64(g.children.length));
    for (const r of refs) this.push(r);
    return at;
  }
  finish(root: Group): Blob {
    const rootAt = this.group(root);
    const head = new Uint8Array(16);
    head.set([0x4f, 0x67, 0x61, 0x77, 0x61, 0xff, 0, 1]); // "Ogawa", frozen, version 0 1
    head.set(this.u64(rootAt), 8);
    return new Blob([head, ...this.parts] as BlobPart[], { type: 'application/octet-stream' });
  }
}

// ── Alembic ───────────────────────────────────────────────────────────────

const POD = { int32: 6, uint32: 5, float32: 10, float64: 11 } as const;

/** Indexed metadata (strings under 256 characters, up to 254 of them). */
class MetaData {
  list: string[] = [];
  index(s: string): number {
    if (!s) return 0;
    if (s.length >= 256) return 255;
    let i = this.list.indexOf(s);
    if (i < 0) {
      if (this.list.length >= 254) return 255;
      i = this.list.push(s) - 1;
    }
    return i + 1;
  }
}

const enc = new TextEncoder();

class Bytes {
  b: number[] = [];
  u8(v: number) {
    this.b.push(v & 0xff);
  }
  /** As pushUint32WithHint: 1, 2 or 4 bytes. */
  hinted(v: number, hint: number) {
    const n = hint === 0 ? 1 : hint === 1 ? 2 : 4;
    for (let i = 0; i < n; i++) this.b.push((v >>> (8 * i)) & 0xff);
  }
  f64(v: number) {
    const x = new Uint8Array(8);
    new DataView(x.buffer).setFloat64(0, v, true);
    this.b.push(...x);
  }
  str(s: string) {
    this.b.push(...enc.encode(s));
  }
  done() {
    return Uint8Array.from(this.b);
  }
}

interface Prop {
  name: string;
  md: string;
  kind: 'compound' | 'scalar' | 'array';
  /** Scalar / array. */
  pod?: number;
  extent?: number;
  /** Stored samples (each its raw bytes), and how many samples it has in all. */
  samples?: Uint8Array[];
  numSamples?: number;
  /** All points per sample the same count (arrays). */
  homogenous?: boolean;
  /** Compound. */
  props?: Prop[];
}

const TS = 1; // every animated property uses the archive's second time sampling

function propertyHeader(out: Bytes, p: Prop, mdMap: MetaData) {
  const mdIndex = mdMap.index(p.md);
  const nameLen = enc.encode(p.name).length;
  const mdLen = enc.encode(p.md).length;
  let maxSize = Math.max(mdLen, nameLen);
  if (p.kind !== 'compound') maxSize = Math.max(maxSize, p.numSamples!, TS);
  const hint = maxSize > 255 && maxSize < 65536 ? 1 : maxSize >= 65536 ? 2 : 0;
  let info = 0x000c & (hint << 2);
  info |= 0xff00000 & (mdIndex << 20);
  if (p.kind !== 'compound') {
    const stored = p.samples!.length;
    const scalarLike = p.kind === 'scalar' ? 1 : 0;
    info |= p.kind === 'scalar' ? 1 : 2;
    info |= scalarLike;
    info |= 0x00f0 & (p.pod! << 4);
    info |= 0x0100; // a time sampling other than the default
    // Constant (one stored sample): first = last = 0. Otherwise every sample is stored (first 1, last n - 1).
    if (stored === 1) info |= 0x800;
    info |= 0xff000 & (p.extent! << 12);
    if (p.homogenous !== false) info |= 0x400;
    out.hinted(info >>> 0, 2);
    out.hinted(p.numSamples!, hint);
    out.hinted(TS, hint);
  } else {
    out.hinted(info >>> 0, 2);
  }
  out.hinted(nameLen, hint);
  out.str(p.name);
  if (mdIndex === 255) {
    out.hinted(mdLen, hint);
    out.str(p.md);
  }
}

function propertyGroup(p: Prop, mdMap: MetaData): Group {
  if (p.kind === 'compound') return compoundGroup(p.props!, mdMap);
  const children: Child[] = [];
  for (const s of p.samples!) {
    children.push({ data: [murmur128(s), s] });
    if (p.kind === 'array') children.push('emptyData'); // 1-D: no dimensions stored
  }
  return { children };
}

function compoundGroup(props: Prop[], mdMap: MetaData): Group {
  const children: Child[] = props.map((p) => ({ group: propertyGroup(p, mdMap) }));
  if (props.length) {
    const h = new Bytes();
    for (const p of props) propertyHeader(h, p, mdMap);
    children.push({ data: [h.done()] });
  }
  return { children };
}

interface AbcObject {
  name: string;
  md: string;
  props: Prop[];
  children: AbcObject[];
}

function objectGroup(o: AbcObject, mdMap: MetaData): Group {
  const props = compoundGroup(o.props, mdMap);
  const children: Child[] = [props.children.length ? { group: props } : 'emptyGroup'];
  for (const c of o.children) children.push({ group: objectGroup(c, mdMap) });
  const h = new Bytes();
  for (const c of o.children) {
    const name = enc.encode(c.name);
    h.hinted(name.length, 2);
    h.b.push(...name);
    const mi = mdMap.index(c.md);
    h.hinted(mi, 0);
    if (mi === 255) {
      h.hinted(enc.encode(c.md).length, 2);
      h.str(c.md);
    }
  }
  // Property and child hashes (readers use them only to spot identical objects): from the names.
  const hash = murmur128(enc.encode(`${o.name}|${o.props.map((p) => p.name).join(',')}|${o.children.map((c) => c.name).join(',')}`));
  h.b.push(...hash, ...hash.slice().reverse());
  children.push({ data: [h.done()] });
  return { children };
}

// ── The inflation ─────────────────────────────────────────────────────────

export interface AlembicOptions {
  /** Frames per second. */
  fps: number;
  /** The first frame's number (its time is first / fps). */
  firstFrame: number;
  /** Metres per scene unit: 0.001 = millimetres, 0.01 = cm, 1 = metres. */
  unitScale: number;
  /** 'y': Y up (most programs); 'z': Z up as Simflate. */
  up: 'y' | 'z';
}

export interface AlembicInput {
  name: string;
  /** Points per frame (mm, Z up), all with the same count. */
  frames: Float32Array[];
  /** Triangles (counter-clockwise from outside, as Simflate keeps them). */
  indices: Uint32Array;
  /** Flat-pattern UVs, one per point. */
  uv: Float32Array;
}

/** The .abc file. */
export function buildAlembic(src: AlembicInput, o: AlembicOptions): Blob {
  const n = src.frames.length;
  const k = 0.001 / o.unitScale; // mm → the chosen unit
  const P: Uint8Array[] = [];
  const B: Uint8Array[] = [];
  for (const f of src.frames) {
    const out = new Float32Array(f.length);
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let i = 0; i < f.length; i += 3) {
      const x = f[i] * k;
      const y = o.up === 'y' ? f[i + 2] * k : f[i + 1] * k;
      const z = o.up === 'y' ? -f[i + 1] * k : f[i + 2] * k;
      out[i] = x;
      out[i + 1] = y;
      out[i + 2] = z;
      if (x < x0) x0 = x;
      if (y < y0) y0 = y;
      if (z < z0) z0 = z;
      if (x > x1) x1 = x;
      if (y > y1) y1 = y;
      if (z > z1) z1 = z;
    }
    P.push(new Uint8Array(out.buffer));
    B.push(new Uint8Array(new Float64Array([x0, y0, z0, x1, y1, z1]).buffer));
  }
  // Clockwise faces (Alembic's winding).
  const tri = new Int32Array(src.indices.length);
  for (let t = 0; t < tri.length; t += 3) {
    tri[t] = src.indices[t];
    tri[t + 1] = src.indices[t + 2];
    tri[t + 2] = src.indices[t + 1];
  }
  const counts = new Int32Array(tri.length / 3).fill(3);
  const uvIdx = new Uint32Array(tri);
  const bytes = (a: ArrayBufferView) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);

  const uvMd = 'arrayExtent=1;geoScope=fvr;interpretation=vector;isGeomParam=true;podExtent=2;podName=float32_t';
  const geom: Prop = {
    name: '.geom',
    md: 'schema=AbcGeom_PolyMesh_v1;schemaBaseType=AbcGeom_GeomBase_v1',
    kind: 'compound',
    props: [
      { name: 'P', md: 'geoScope=vtx;interpretation=point', kind: 'array', pod: POD.float32, extent: 3, samples: P, numSamples: n },
      { name: '.selfBnds', md: 'interpretation=box', kind: 'scalar', pod: POD.float64, extent: 6, samples: B, numSamples: n },
      { name: '.faceIndices', md: '', kind: 'array', pod: POD.int32, extent: 1, samples: [bytes(tri)], numSamples: n },
      { name: '.faceCounts', md: '', kind: 'array', pod: POD.int32, extent: 1, samples: [bytes(counts)], numSamples: n },
      {
        name: 'uv',
        md: uvMd,
        kind: 'compound',
        props: [
          { name: '.vals', md: uvMd, kind: 'array', pod: POD.float32, extent: 2, samples: [bytes(src.uv)], numSamples: n },
          { name: '.indices', md: '', kind: 'array', pod: POD.uint32, extent: 1, samples: [bytes(uvIdx)], numSamples: n },
        ],
      },
    ],
  };
  const safe = src.name.replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'Simflate_form';
  const mesh: AbcObject = {
    name: safe,
    md: 'schema=AbcGeom_PolyMesh_v1;schemaBaseType=AbcGeom_GeomBase_v1;schemaObjTitle=AbcGeom_PolyMesh_v1:.geom',
    props: [geom],
    children: [],
  };
  const top: AbcObject = { name: 'ABC', md: '', props: [], children: [mesh] };

  const mdMap = new MetaData();
  const topGroup = objectGroup(top, mdMap);

  const now = new Date().toUTCString();
  const archiveMd = `_ai_AlembicVersion=Alembic 1.8.8 (Simflate writer);_ai_Application=Simflate;_ai_DateLastWritten=${now};_ai_Description=${src.name.replace(/[;=]/g, ' ')}`;
  // Time samplings: the default one (1 s a sample, from 0) and ours.
  const ts = new Bytes();
  ts.hinted(0, 2);
  ts.f64(1);
  ts.hinted(1, 2);
  ts.f64(0);
  ts.hinted(n, 2);
  ts.f64(1 / o.fps);
  ts.hinted(1, 2);
  ts.f64(o.firstFrame / o.fps);
  const indexed = new Bytes();
  for (const s of mdMap.list) {
    indexed.u8(enc.encode(s).length);
    indexed.str(s);
  }
  const i32 = (v: number) => new Uint8Array(new Int32Array([v]).buffer);
  const root: Group = {
    children: [
      { data: [i32(0)] },
      { data: [i32(10808)] },
      { group: topGroup },
      { data: [enc.encode(archiveMd)] },
      { data: [ts.done()] },
      mdMap.list.length ? { data: [indexed.done()] } : 'emptyData',
    ],
  };
  return new OgawaWriter().finish(root);
}

/** Which of `total` frames to keep: `want` spread evenly, always the first and the last. */
export function pickFrames(total: number, want: number | null): number[] {
  if (!want || want >= total) return Array.from({ length: total }, (_, i) => i);
  if (want < 2) return [total - 1];
  return Array.from({ length: want }, (_, i) => Math.round((i * (total - 1)) / (want - 1)));
}

