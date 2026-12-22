"""Mean difference between two same-size pictures, per band of rows, and per column band;
plus each picture's left/right edge difference (wrap seam)."""
import sys
import os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from png import read_png
W, H, c1, a = read_png(sys.argv[1])
W2, H2, c2, b = read_png(sys.argv[2])
assert (W, H) == (W2, H2), (W, H, W2, H2)
B = 64
for y0 in range(0, H, B):
    s = n = 0
    for y in range(y0, y0 + B, 4):
        for x in range(0, W, 8):
            i, j = (y * W + x) * c1, (y * W + x) * c2
            s += abs(a[i] - b[j]) + abs(a[i + 1] - b[j + 1]) + abs(a[i + 2] - b[j + 2]); n += 3
    print(f"rows {y0:5d}-{y0+B:5d}  diff {s/n:5.1f}")
cols = []
for x0 in range(0, W, 256):
    s = n = 0
    for y in range(0, H, 8):
        for x in range(x0, x0 + 256, 8):
            i, j = (y * W + x) * c1, (y * W + x) * c2
            s += abs(a[i] - b[j]); n += 1
    cols.append(round(s / n, 1))
print('cols', cols)
for nm, p, ch in (('new', b, c2), ('old', a, c1)):
    e = sum(abs(p[(y * W) * ch + k] - p[(y * W + W - 1) * ch + k]) for y in range(H) for k in range(3)) / (H * 3)
    print(nm, 'edge diff', round(e, 2))
