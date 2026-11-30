/**
 * Where an HDRI's light comes from (session 42, Guy: "shadows don't update with
 * HDRIs"). The photographed rooms have no light panels, so the floor shadow
 * used to come from one made-up light for every HDRI. This finds the photo's
 * own main light (the sun, a window, a skylight) and says how concentrated it is:
 *
 *  - dir: towards the light, in the room as studioScene places the HDRI at
 *    angle 0 / height 0 (Z up);
 *  - radius: how big it looks (degrees): the sun is small (crisp shadow), an
 *    overcast sky or a wall of windows big (soft);
 *  - share: how much of the light from above comes from it, 0 … 1: hard sun
 *    near 1 (dark shadow), overcast low (faint).
 *
 * Pure numbers (no DOM, no three) so scripts can run it on the .hdr files too.
 */
export interface HdriLight {
  dir: [number, number, number];
  radius: number;
  share: number;
}

/** Grid the photo is reduced to: 2.8° a cell. */
const W = 128;
const H = 64;
/** The light: cells at least this bright against the brightest … */
const KEEP = 0.2;
/** … within this angle of it (degrees). */
const REACH = 35;

/** Direction of a grid cell, as studioScene's sphere shows the equirect
 *  (row 0 = straight up; column 0 = +X, going towards −Y). */
function cellDir(bx: number, by: number): [number, number, number] {
  const t = ((by + 0.5) / H) * Math.PI;
  const p = ((bx + 0.5) / W) * 2 * Math.PI;
  return [Math.cos(p) * Math.sin(t), -Math.sin(p) * Math.sin(t), Math.cos(t)];
}

/** `lum(x, y)`: linear luminance of the photo's pixel (row 0 at the top). */
export function findLight(lum: (x: number, y: number) => number, w: number, h: number): HdriLight | null {
  const sum = new Float64Array(W * H);
  const cnt = new Uint32Array(W * H);
  // Every other pixel is plenty: a 2K sun is still ~10 px across.
  const step = w >= 1024 ? 2 : 1;
  for (let y = 0; y < h; y += step) {
    const by = Math.min(H - 1, Math.floor((y * H) / h));
    for (let x = 0; x < w; x += step) {
      const v = lum(x, y);
      if (!(v >= 0) || !Number.isFinite(v)) continue;
      const b = by * W + Math.min(W - 1, Math.floor((x * W) / w));
      sum[b] += v;
      cnt[b]++;
    }
  }
  // Only light from above the horizon casts a floor shadow.
  const rows = Math.floor(H * (88 / 180));
  let peak = -1;
  let peakL = 0;
  let total = 0;
  for (let by = 0; by < rows; by++) {
    const sa = Math.sin(((by + 0.5) / H) * Math.PI);
    for (let bx = 0; bx < W; bx++) {
      const b = by * W + bx;
      const L = cnt[b] ? sum[b] / cnt[b] : 0;
      total += L * sa;
      if (L > peakL) {
        peakL = L;
        peak = b;
      }
    }
  }
  if (peak < 0 || total <= 0) return null;
  const pd = cellDir(peak % W, Math.floor(peak / W));
  const cosReach = Math.cos((REACH * Math.PI) / 180);
  let wsum = 0;
  const d = [0, 0, 0];
  const cells: { dir: [number, number, number]; w: number }[] = [];
  for (let by = 0; by < rows; by++) {
    const sa = Math.sin(((by + 0.5) / H) * Math.PI);
    for (let bx = 0; bx < W; bx++) {
      const b = by * W + bx;
      const L = cnt[b] ? sum[b] / cnt[b] : 0;
      if (L < KEEP * peakL) continue;
      const c = cellDir(bx, by);
      if (c[0] * pd[0] + c[1] * pd[1] + c[2] * pd[2] < cosReach) continue;
      const wt = L * sa;
      wsum += wt;
      d[0] += c[0] * wt;
      d[1] += c[1] * wt;
      d[2] += c[2] * wt;
      cells.push({ dir: c, w: wt });
    }
  }
  const n = Math.hypot(d[0], d[1], d[2]) || 1;
  const dir: [number, number, number] = [d[0] / n, d[1] / n, d[2] / n];
  // Spread round the mean direction (weighted RMS angle), at least one cell.
  let a2 = 0;
  for (const c of cells) {
    const cos = Math.min(1, c.dir[0] * dir[0] + c.dir[1] * dir[1] + c.dir[2] * dir[2]);
    a2 += Math.acos(cos) ** 2 * c.w;
  }
  const spread = (Math.sqrt(a2 / wsum) * 180) / Math.PI;
  return { dir, radius: Math.min(45, Math.max(2, spread)), share: wsum / total };
}
