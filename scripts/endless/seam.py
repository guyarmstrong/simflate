"""Blend an equirect picture's left and right edges so it wraps with no seam.
Usage: python -I seam.py in.png out.png [band px]"""
import sys, struct, zlib
import os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from png import read_png
W, H, ch, px = read_png(sys.argv[1])
k = int(sys.argv[3]) if len(sys.argv) > 3 else 24
src = bytes(px)
for y in range(H):
    for j in range(k):
        w = 0.5 * (1 - j / k) ** 2 * 2 if j else 0.5  # 0.5 at the edge, easing to 0
        w = min(w, 0.5)
        L, R = (y * W + j) * ch, (y * W + W - 1 - j) * ch
        L0, R0 = (y * W) * ch, (y * W + W - 1) * ch
        for c in range(3):
            # each edge leans toward the other edge's outermost column
            px[L + c] = round(src[L + c] * (1 - w) + src[R0 + c] * w)
            px[R + c] = round(src[R + c] * (1 - w) + src[L0 + c] * w)
raw = b''.join(b'\x00' + bytes(px[y * W * ch:(y + 1) * W * ch]) for y in range(H))
def chunk(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
ct = {3: 2, 4: 6}[ch]
open(sys.argv[2], 'wb').write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', W, H, 8, ct, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))
W2, H2, ch2, p2 = read_png(sys.argv[2])
P = lambda x, y, c: p2[(y * W2 + x) * ch2 + c]
print('edge diff now', round(sum(abs(P(0, y, c) - P(W2 - 1, y, c)) for y in range(H2) for c in range(3)) / (H2 * 3), 2))
