"""Mean brightness per row (as a fraction of height) for two equirects, side by side.
Also the row-to-row change, to find the paving step and the building bases."""
import sys
import os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from png import read_png
def prof(path):
    W, H, ch, px = read_png(path)
    out = {}
    for k in range(500, 580):
        f = k / 1000
        y = int(f * H)
        s = 0; n = 0
        for x in range(0, W, max(1, W // 600)):
            i = (y * W + x) * ch
            s += px[i] + px[i + 1] + px[i + 2]; n += 3
        out[k] = s / n
    return out
a = prof(sys.argv[1]); b = prof(sys.argv[2])
for k in range(501, 580):
    print(f"{k/1000:.3f}  new {a[k]:6.1f} d{a[k]-a[k-1]:6.1f}   old {b[k]:6.1f} d{b[k]-b[k-1]:6.1f}")
