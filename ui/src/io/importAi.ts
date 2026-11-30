// Illustrator .ai → contours (mm). A modern .ai is a PDF with Illustrator's own
// data alongside (kept in private streams, compressed in a way a browser can't
// read), so this reads the PDF's drawing: paths with their layers and colours,
// through `q`/`Q`/`cm` transforms and form XObjects. That needs "Create PDF
// Compatible File", which is Illustrator's default. Lines become contours as
// from an SVG: same layer + stroke colour keys, so Line types choices carry over.

import { unzlibSync } from 'three/examples/jsm/libs/fflate.module.js';
import type { Vec2 } from '../model/geometry';
import { DXF_IN_ILLUSTRATOR, illustratorScale } from './clipboard';
import { joinChains, type SourcedContour } from './chains';
import type { ImportResult } from './importDxf';
import { sourceKey } from './lineTypes';

const NOT_PDF = 'This .ai has no PDF copy inside: in Illustrator use Save As with "Create PDF Compatible File" on, or copy and paste it instead';
const CURVE_STEPS = 24;
const MAX_DEPTH = 8;

type Xf = [number, number, number, number, number, number];
const IDENTITY: Xf = [1, 0, 0, 1, 0, 0];

interface PdfObject {
  dict: string;
  stream?: [number, number];
}

/** A file's bytes as a string of one character per byte, the form .ai files
 *  travel in (a project's text does, too, so it needs no separate route). */
export function binaryString(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += 0x8000) parts.push(String.fromCharCode(...bytes.subarray(i, i + 0x8000)));
  return parts.join('');
}

function toBytes(text: string, from: number, to: number): Uint8Array {
  const out = new Uint8Array(to - from);
  for (let i = from; i < to; i++) out[i - from] = text.charCodeAt(i);
  return out;
}

function readObjects(file: string): Map<number, PdfObject> {
  const objects = new Map<number, PdfObject>();
  const head = /(\d+)\s+\d+\s+obj\b/g;
  for (let m = head.exec(file); m; m = head.exec(file)) {
    const start = m.index + m[0].length;
    const end = file.indexOf('endobj', start);
    if (end < 0) break;
    const at = file.indexOf('stream', start);
    if (at >= 0 && at < end) {
      let from = at + 6;
      if (file[from] === '\r') from++;
      if (file[from] === '\n') from++;
      objects.set(Number(m[1]), { dict: file.slice(start, at), stream: [from, file.lastIndexOf('endstream', end)] });
    } else {
      objects.set(Number(m[1]), { dict: file.slice(start, end) });
    }
    head.lastIndex = end;
  }
  return objects;
}

/** A stream's contents as one character per byte, or null if it can't be read. */
function streamText(file: string, o: PdfObject | undefined): string | null {
  if (!o?.stream) return null;
  const raw = toBytes(file, o.stream[0], o.stream[1]);
  if (!/\/Filter/.test(o.dict)) return binaryString(raw);
  if (!/\/Filter\s*\[?\s*\/FlateDecode\s*\]?/.test(o.dict)) return null;
  try {
    return binaryString(unzlibSync(raw));
  } catch {
    return null;
  }
}

/** Objects packed inside object streams join the others. */
function unpackObjectStreams(file: string, objects: Map<number, PdfObject>) {
  for (const o of [...objects.values()]) {
    if (!/\/Type\s*\/ObjStm/.test(o.dict)) continue;
    const text = streamText(file, o);
    const n = Number(/\/N\s+(\d+)/.exec(o.dict)?.[1]);
    const first = Number(/\/First\s+(\d+)/.exec(o.dict)?.[1]);
    if (text === null || !n || !Number.isFinite(first)) continue;
    const nums = text.slice(0, first).trim().split(/\s+/).map(Number);
    for (let i = 0; i < n; i++) {
      const start = first + nums[i * 2 + 1];
      const end = i + 1 < n ? first + nums[i * 2 + 3] : text.length;
      if (!objects.has(nums[i * 2])) objects.set(nums[i * 2], { dict: text.slice(start, end) });
    }
  }
}

/** The dictionary called `key` in `dict`, following a reference. */
function subDict(dict: string, key: string, objects: Map<number, PdfObject>): string {
  const ref = new RegExp(`/${key}\\s+(\\d+)\\s+\\d+\\s+R`).exec(dict);
  if (ref) return objects.get(Number(ref[1]))?.dict ?? '';
  const at = new RegExp(`/${key}\\s*<<`).exec(dict);
  if (!at) return '';
  let depth = 0;
  const start = at.index + at[0].length - 2;
  for (let i = start; i < dict.length - 1; i++) {
    const two = dict.slice(i, i + 2);
    if (two === '<<') {
      depth++;
      i++;
    } else if (two === '>>') {
      depth--;
      i++;
      if (depth === 0) return dict.slice(start + 2, i - 1);
    }
  }
  return '';
}

/** Names in a dictionary that point at objects: { MC0: 18 }. */
function refs(dict: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const m of dict.matchAll(/\/([^\s/<>()[\]{}%]+)\s+(\d+)\s+\d+\s+R/g)) out.set(m[1], Number(m[2]));
  return out;
}

/** A PDF text string: escapes undone, UTF-16 when it says so. */
function pdfString(s: string): string {
  const bytes = s.replace(/\\(\d{1,3}|.)/gs, (_, c: string) => {
    if (/^\d/.test(c)) return String.fromCharCode(parseInt(c, 8));
    return ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' } as Record<string, string>)[c] ?? c;
  });
  if (!bytes.startsWith('\xfe\xff')) return bytes;
  let out = '';
  for (let i = 2; i + 1 < bytes.length; i += 2) out += String.fromCharCode((bytes.charCodeAt(i) << 8) | bytes.charCodeAt(i + 1));
  return out;
}

function hex(rgb: number[]): string {
  return `#${rgb.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('')}`;
}

/** Colour from one (grey), three (RGB) or four (CMYK) numbers. */
function colourOf(n: number[]): string | null {
  if (n.length === 1) return hex([n[0], n[0], n[0]]);
  if (n.length === 3) return hex(n);
  if (n.length === 4) return hex([(1 - n[0]) * (1 - n[3]), (1 - n[1]) * (1 - n[3]), (1 - n[2]) * (1 - n[3])]);
  return null;
}

const mul = (m: Xf, n: Xf): Xf => [
  m[0] * n[0] + m[1] * n[2],
  m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2],
  m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4],
  m[4] * n[1] + m[5] * n[3] + n[5],
];

const TOKEN = /\((?:\\[\s\S]|[^\\()])*\)|<<|>>|<[0-9A-Fa-f\s]*>|\[|\]|\/[^\s/<>()[\]{}%]+|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?|[A-Za-z'"*][A-Za-z0-9'"*]*/g;

export function importAi(file: string): ImportResult {
  if (!file.slice(0, 1024).includes('%PDF-')) throw new Error(NOT_PDF);
  const objects = readObjects(file);
  unpackObjectStreams(file, objects);
  const page = [...objects.values()].find((o) => /\/Type\s*\/Page(?![a-zA-Z])/.test(o.dict));
  if (!page) throw new Error(NOT_PDF);

  const contents = /\/Contents\s*(\[[^\]]*\]|\d+\s+\d+\s+R)/.exec(page.dict)?.[1] ?? '';
  const content = [...contents.matchAll(/(\d+)\s+\d+\s+R/g)].map((m) => streamText(file, objects.get(Number(m[1]))) ?? '').join('\n');
  if (!content) throw new Error(NOT_PDF);

  const hiddenLayers = new Set([...(/\/OFF\s*\[([^\]]*)\]/.exec([...objects.values()].map((o) => o.dict).join('\n'))?.[1] ?? '').matchAll(/(\d+)\s+\d+\s+R/g)].map((m) => Number(m[1])));
  const userUnit = Number(/\/UserUnit\s+([\d.]+)/.exec(page.dict)?.[1]) || 1;
  // Points, or the numbers read as mm for a DXF opened in Illustrator (Edit → Illustrator pastes).
  const asDxf = illustratorScale() === 'dxf';
  const mm = ((25.4 / 72) * userUnit * (asDxf ? DXF_IN_ILLUSTRATOR : 1));

  const parts: SourcedContour[] = [];
  const sources: ImportResult['sources'] = new Map();
  // The same outline is often painted twice (fill, then stroke): one contour.
  const seen = new Map<string, SourcedContour[]>();

  const run = (text: string, resources: string, start: Xf, depth: number, outerLayer: string, outerHidden: boolean) => {
    const properties = refs(subDict(resources, 'Properties', objects));
    const xobjects = refs(subDict(resources, 'XObject', objects));
    let ctm = start;
    let stroke = '#000000';
    let fill = '#000000';
    const stack: { ctm: Xf; stroke: string; fill: string }[] = [];
    // Marked content: a layer name, or null for anything else (kept in step with EMC).
    const marks: ({ name: string; hidden: boolean } | null)[] = [];
    let subs: { pts: Vec2[]; closed: boolean }[] = [];
    let cur: { pts: Vec2[]; closed: boolean } | null = null;
    let args: (number | string)[] = [];
    const nums = () => args.filter((a): a is number => typeof a === 'number');
    const xf = (x: number, y: number): Vec2 => [ctm[0] * x + ctm[2] * y + ctm[4], ctm[1] * x + ctm[3] * y + ctm[5]];
    const curve = (p1: Vec2, p2: Vec2, p3: Vec2) => {
      if (!cur?.pts.length) return;
      const p0 = cur.pts[cur.pts.length - 1];
      for (let k = 1; k <= CURVE_STEPS; k++) {
        const t = k / CURVE_STEPS;
        const u = 1 - t;
        cur.pts.push([
          u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
          u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1],
        ]);
      }
    };
    const paint = (stroked: boolean, filled: boolean) => {
      const layerMark = marks.find((m) => m);
      const layer = layerMark?.name ?? outerLayer;
      const hidden = layerMark?.hidden ?? outerHidden;
      const color = stroked ? stroke : fill;
      // A closed path may or may not repeat its first point at the end.
      const open = (s: { pts: Vec2[]; closed: boolean }) => {
        const [a, b] = [s.pts[0], s.pts[s.pts.length - 1]];
        return s.pts.length > 1 && a[0] === b[0] && a[1] === b[1] ? s.pts.slice(0, -1) : s.pts;
      };
      const key = `${layer}|${subs.map((s) => open(s).map((p) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(' ')).join(';')}`;
      const src = sourceKey(layer, color);
      if (!sources.has(src)) sources.set(src, { label: layer, color, hidden });
      const twin = seen.get(key);
      if (twin) {
        // Painted again: the stroke's colour is the one that names the line.
        if (stroked) for (const c of twin) c.src = src;
        return;
      }
      if (!stroked && !filled) return;
      const made = subs
        .map((s) => {
          const closed = s.closed && s.pts.length > 2;
          return { closed, pts: (closed ? open(s) : s.pts).map(([x, y]) => [x * mm, y * mm] as Vec2), src };
        })
        .filter((c) => c.pts.length >= 2);
      seen.set(key, made);
      parts.push(...made);
    };
    for (const token of text.matchAll(TOKEN)) {
      const t = token[0];
      if (t[0] === '/') {
        args.push(t.slice(1));
        continue;
      }
      if (/^[-+.\d]/.test(t)) {
        args.push(parseFloat(t));
        continue;
      }
      if (t[0] === '(' || t[0] === '<' || t === '[' || t === ']' || t === '>>') continue;
      const n = nums();
      switch (t) {
        case 'q':
          stack.push({ ctm, stroke, fill });
          break;
        case 'Q': {
          const s = stack.pop();
          if (s) ({ ctm, stroke, fill } = s);
          break;
        }
        case 'cm':
          if (n.length >= 6) ctm = mul(n.slice(-6) as Xf, ctm);
          break;
        case 'BDC': {
          const id = properties.get(String(args[args.length - 1]));
          const ocg = args[0] === 'OC' && id !== undefined ? objects.get(id) : undefined;
          const name = ocg && /\((?:\\[\s\S]|[^\\()])*\)/.exec(/\/Name\s*(\((?:\\[\s\S]|[^\\()])*\))/.exec(ocg.dict)?.[1] ?? '');
          marks.push(name ? { name: pdfString(name[0].slice(1, -1)), hidden: hiddenLayers.has(id!) } : null);
          break;
        }
        case 'BMC':
          marks.push(null);
          break;
        case 'EMC':
          marks.pop();
          break;
        case 'RG':
        case 'G':
        case 'K':
        case 'SC':
        case 'SCN':
          stroke = colourOf(n) ?? stroke;
          break;
        case 'rg':
        case 'g':
        case 'k':
        case 'sc':
        case 'scn':
          fill = colourOf(n) ?? fill;
          break;
        case 'm':
          cur = { pts: [xf(n[0], n[1])], closed: false };
          subs.push(cur);
          break;
        case 'l':
          cur?.pts.push(xf(n[0], n[1]));
          break;
        case 'c':
          curve(xf(n[0], n[1]), xf(n[2], n[3]), xf(n[4], n[5]));
          break;
        case 'v':
          if (cur?.pts.length) curve(cur.pts[cur.pts.length - 1], xf(n[0], n[1]), xf(n[2], n[3]));
          break;
        case 'y':
          curve(xf(n[0], n[1]), xf(n[2], n[3]), xf(n[2], n[3]));
          break;
        case 'h':
          if (cur) cur.closed = true;
          break;
        case 're': {
          const [x, y, w, h] = n;
          subs.push({ pts: [xf(x, y), xf(x + w, y), xf(x + w, y + h), xf(x, y + h)], closed: true });
          cur = null;
          break;
        }
        case 'S':
        case 's':
        case 'f':
        case 'F':
        case 'f*':
        case 'B':
        case 'B*':
        case 'b':
        case 'b*':
          if (t === 's' || t === 'b' || t === 'b*') subs.forEach((s) => (s.closed = true));
          paint(/^[SsBb]/.test(t), /^[fFBb]/.test(t));
          subs = [];
          cur = null;
          break;
        case 'n':
          subs = [];
          cur = null;
          break;
        case 'Do': {
          const form = objects.get(xobjects.get(String(args[args.length - 1])) ?? -1);
          if (!form || depth >= MAX_DEPTH || !/\/Subtype\s*\/Form/.test(form.dict)) break;
          const inner = streamText(file, form);
          if (inner === null) break;
          const matrix = /\/Matrix\s*\[([^\]]*)\]/.exec(form.dict)?.[1].trim().split(/\s+/).map(Number);
          const mark = marks.find((m) => m);
          run(inner, subDict(form.dict, 'Resources', objects) || resources, matrix?.length === 6 ? mul(matrix as Xf, ctm) : ctm, depth + 1, mark?.name ?? outerLayer, mark?.hidden ?? outerHidden);
          break;
        }
      }
      args = [];
    }
  };
  run(content, subDict(page.dict, 'Resources', objects), IDENTITY, 0, 'Drawing', false);

  return { contours: joinChains(parts, 0.05), unitNote: asDxf ? 'Numbers read as mm (Edit → Illustrator pastes)' : 'Real size from Illustrator', sources };
}
