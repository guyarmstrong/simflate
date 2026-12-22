"""Radiance .hdr -> small tone-mapped PNG (every 4th pixel), plus the colour of the brightest
lights and the average sky / ground. Usage: python -I hdr2png.py in.hdr out.png [exposure]"""
import sys, struct, zlib, math
path, out = sys.argv[1], sys.argv[2]
expo = float(sys.argv[3]) if len(sys.argv) > 3 else 1.0
data = open(path, 'rb').read()
pos = data.index(b'\n\n') + 2
end = data.index(b'\n', pos)
dims = data[pos:end].split(); H, W = int(dims[1]), int(dims[3]); pos = end + 1
rows = []
for y in range(H):
    if data[pos] == 2 and data[pos + 1] == 2:
        pos += 4
        ch = []
        for c in range(4):
            line = bytearray();
            while len(line) < W:
                n = data[pos]; pos += 1
                if n > 128:
                    line += bytes([data[pos]]) * (n - 128); pos += 1
                else:
                    line += data[pos:pos + n]; pos += n
            ch.append(line)
        rows.append(ch)
    else:
        raise SystemExit('flat hdr not handled')
S = int(sys.argv[4]) if len(sys.argv) > 4 else 4
w, h = W // S, H // S
img = bytearray(); lights = []; skyc = [0, 0, 0]; gr = [0, 0, 0]; ns = ng = 0
for yy in range(h):
    r_, g_, b_, e_ = rows[yy * S]
    img.append(0)
    for xx in range(w):
        x = xx * S; e = e_[x]
        f = math.ldexp(1.0, e - 136) if e else 0.0
        r, g, b = r_[x] * f, g_[x] * f, b_[x] * f
        if yy < h * 0.45: skyc[0] += r; skyc[1] += g; skyc[2] += b; ns += 1
        elif yy > h * 0.55: gr[0] += r; gr[1] += g; gr[2] += b; ng += 1
        L = 0.2126 * r + 0.7152 * g + 0.0722 * b
        if L > 0: lights.append((L, r, g, b))
        for v in (r, g, b):
            v *= expo; v = v / (1 + v); img.append(min(255, int(255 * v ** (1 / 2.2))))
def chunk(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
open(out, 'wb').write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(bytes(img), 6)) + chunk(b'IEND', b''))
lights.sort(reverse=True)
top = lights[:max(1, len(lights) // 500)]
def hexc(r, g, b):
    m = max(r, g, b) or 1
    return '#%02x%02x%02x' % tuple(int(255 * v / m) for v in (r, g, b))
print(path.split('/')[-1], W, H, 'lights hue', hexc(sum(t[1] for t in top), sum(t[2] for t in top), sum(t[3] for t in top)),
      'sky', hexc(*skyc), 'ground', hexc(*gr))
