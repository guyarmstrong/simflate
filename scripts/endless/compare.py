"""Stack two equirects' horizon bands (rows y0..y1, 2x tall) with a red line every 5 rows
and a yellow line at the horizon, to compare heights. Usage: python -I compare.py a.png b.png out.png y0 y1 x0 x1"""
import sys, struct, zlib
import os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from png import read_png
a, b, out = sys.argv[1:4]
y0, y1, x0, x1 = map(int, sys.argv[4:8])
rows = []
for path in (a, b):
    W, H, ch, px = read_png(path)
    for y in range(y0, y1):
        line = bytearray()
        for x in range(x0, x1):
            i = (y * W + x) * ch
            r, g, bb = px[i], px[i + 1], px[i + 2]
            if y == H // 2: r, g, bb = 255, 255, 0
            elif y % 10 == 0 and x % 4 == 0: r, g, bb = 255, 0, 0
            line += bytes((r, g, bb))
        rows.append(line); rows.append(line)
    rows.append(bytes(3 * (x1 - x0)) * 1); rows.append(bytes(3 * (x1 - x0)))
W2 = x1 - x0; H2 = len(rows)
raw = b''.join(b'\x00' + bytes(r) for r in rows)
def chunk(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
open(out, 'wb').write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', W2, H2, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))
