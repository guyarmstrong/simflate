"""Sharpest bends near the plate's contact edge: for every edge between two top-sheet triangles,
the fold angle and the bend radius it implies (triangle height across the edge / angle), grouped
by how far the edge is from the plate-contact region, and where the sharp ones are.
Usage: python plate_bends.py <runs dir> <run>..."""
import json, math, os, struct, sys
sys.stdout.reconfigure(encoding="utf-8")

def sub(a, b): return (a[0]-b[0], a[1]-b[1], a[2]-b[2])
def cross(a, b): return (a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0])
def norm(a):
    l = math.sqrt(sum(x*x for x in a)) or 1
    return tuple(x/l for x in a)

root = sys.argv[1]
for name in sys.argv[2:]:
    d = os.path.join(root, name)
    m = json.load(open(os.path.join(d, 'mesh.json')))
    frames = sorted(os.listdir(os.path.join(d, 'frames')))
    raw = open(os.path.join(d, 'frames', frames[-1]), 'rb').read()
    f = struct.unpack(f'<{len(raw)//4}f', raw)
    P = [f[i:i + 3] for i in range(0, len(f), 3)]
    idx = m['indices']; top = m['topTriangles']; weld = m['weld']
    zt = max(p[2] for p in P)
    touch = [p[2] > zt - 0.05 for p in P]
    tris = [idx[3*t:3*t+3] for t in range(top)]
    nrm = [norm(cross(sub(P[b], P[a]), sub(P[c], P[a]))) for a, b, c in tris]
    edges = {}
    for t, (a, b, c) in enumerate(tris):
        for u, v in ((a, b), (b, c), (c, a)):
            edges.setdefault((min(u, v), max(u, v)), []).append(t)
    # Distance (in xy) from each point to the nearest touching point.
    tp = [P[i] for i in range(len(P)) if touch[i]]
    cell = 10.0
    grid = {}
    for p in tp:
        grid.setdefault((int(p[0] // cell), int(p[1] // cell)), []).append(p)
    def dist(p):
        i0, j0 = int(p[0] // cell), int(p[1] // cell)
        best = 1e9
        for r in range(0, 6):
            for i in range(i0 - r, i0 + r + 1):
                for j in range(j0 - r, j0 + r + 1):
                    if max(abs(i - i0), abs(j - j0)) != r: continue
                    for q in grid.get((i, j), []):
                        best = min(best, math.hypot(p[0]-q[0], p[1]-q[1]))
            if best < r * cell: break
        return best
    rows = []
    for (u, v), ts in edges.items():
        if len(ts) != 2 or weld[u] or weld[v]: continue
        if touch[u] and touch[v]:
            # both ends on the plate: flat
            continue
        n1, n2 = nrm[ts[0]], nrm[ts[1]]
        ang = math.acos(max(-1, min(1, sum(x*y for x, y in zip(n1, n2)))))
        mid = tuple((P[u][k] + P[v][k]) / 2 for k in range(3))
        L = math.dist(P[u], P[v])
        # height of the two triangles across the edge ~ area*2/L, averaged
        h = 0
        for t in ts:
            a, b, c = tris[t]
            ar = 0.5 * math.sqrt(sum(x*x for x in cross(sub(P[b], P[a]), sub(P[c], P[a]))))
            h += ar * 2 / L / 2
        rows.append((ang, h / max(ang, 1e-6), dist(mid), mid, touch[u] or touch[v]))
    near = [r for r in rows if r[2] < 8]
    far = [r for r in rows if r[2] >= 25]
    def summary(rs):
        if not rs: return 'none'
        rs = sorted(rs, reverse=True)
        top = rs[:max(1, len(rs) // 100)]
        return f'{len(rs)} edges, sharpest {math.degrees(rs[0][0]):.0f}° (radius {rs[0][1]:.1f} mm), top 1 % ≥ {math.degrees(top[-1][0]):.0f}°'
    print(f'{name}: plate {zt:.1f} mm')
    print(f'   within 8 mm of the contact edge: {summary(near)}')
    print(f'   25 mm+ away (the free sides):     {summary(far)}')
    sharp = sorted(near, reverse=True)[:6]
    print('   sharpest near the edge at (x, y):', ', '.join(f'({r[3][0]:.0f},{r[3][1]:.0f}) {math.degrees(r[0]):.0f}°' for r in sharp))
