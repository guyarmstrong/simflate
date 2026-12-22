"""Measure an equirect city picture's border: per 5 deg of azimuth, the row where the
plaza paving meets the first upright thing (scanning up from the paving), as a distance
in mm at the given eye height. Prints a JS array (index i = picture u of i/72).
Usage: python -I profile.py picture.png [eye_mm]"""
import sys, math
import os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from png import read_png
W, H, ch, px = read_png(sys.argv[1])
eye = float(sys.argv[2]) if len(sys.argv) > 2 else 1700
def L(x, y):
    i = (y * W + x) * ch
    return (px[i] + px[i + 1] + px[i + 2]) / 3
N = 72
rows = []
for i in range(N):
    xc = int(i / N * W)
    xs = [(xc + d) % W for d in range(-6, 7)]
    col = {y: sum(L(x, y) for x in xs) / len(xs) for y in range(int(H * 0.5) + 2, int(H * 0.66))}
    lo = int(H * 0.60)
    base = sum(col[y] for y in range(lo, lo + 15)) / 15
    hit = None
    for y in range(lo, int(H * 0.5) + 2, -1):
        if abs(col[y] - base) > 18:
            hit = y
            break
    rows.append(hit if hit else int(H * 0.54))
# Smooth: median of 5 (circular).
sm = [sorted(rows[(i + k) % N] for k in range(-2, 3))[2] for i in range(N)]
mm = []
for y in sm:
    el = (y + 1) / H * math.pi - math.pi / 2
    mm.append(round(eye / math.tan(max(el, 0.004))))
print('rows', sm)
print('[' + ', '.join(str(v) for v in mm) + ']')
print('min', min(mm), 'max', max(mm))
