// Reads and unpacks an HDR / EXR lighting file off the main thread (s77, Guy: "can we make it
// not block anything"). Unpacking a 16 MB panorama takes the page 0.2–0.3 s; here it runs beside
// the app, and only the finished pixels come back (moved, not copied).

import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js';

type Ask = { id: number; url: string; kind: 'hdr' | 'exr' };

self.onmessage = async (e: MessageEvent<Ask>) => {
  const { id, url, kind } = e.data;
  try {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${r.status} ${r.statusText}`);
    const buf = await r.arrayBuffer();
    const t = (kind === 'exr' ? new EXRLoader() : new HDRLoader()).parse(buf) as {
      width: number; height: number; data: Uint16Array | Float32Array; format?: number; type?: number;
      colorSpace?: string; flipY?: boolean;
    };
    const out = { id, width: t.width, height: t.height, data: t.data, format: t.format, type: t.type, colorSpace: t.colorSpace, flipY: t.flipY };
    (self as unknown as Worker).postMessage(out, [t.data.buffer]);
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, error: String((err as Error)?.message ?? err) });
  }
};
