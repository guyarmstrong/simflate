"""Tint a GLB: multiply a material's base colour, and/or darken the bottom of every mesh with
vertex colours (glTF multiplies COLOR_0 into the base colour).
Usage: python -I glbtint.py in.glb out.glb [--mat INDEX R G B]... [--bottom FRACTION R G B]
--bottom: points lower than FRACTION of the model's height (Y up) get colour R G B, the rest white."""
import sys, json, struct
args = sys.argv[1:]
src, dst = args[0], args[1]
mats, bottom = [], None
i = 2
while i < len(args):
    if args[i] == '--mat':
        mats.append((int(args[i + 1]), [float(v) for v in args[i + 2:i + 5]])); i += 5
    elif args[i] == '--bottom':
        bottom = (float(args[i + 1]), [float(v) for v in args[i + 2:i + 5]]); i += 5
    else:
        raise SystemExit('unknown ' + args[i])
b = open(src, 'rb').read()
jl = struct.unpack('<I', b[12:16])[0]
j = json.loads(b[20:20 + jl])
bl = struct.unpack('<I', b[20 + jl:24 + jl])[0]
binb = bytearray(b[28 + jl:28 + jl + bl])
for k, rgb in mats:
    pbr = j['materials'][k].setdefault('pbrMetallicRoughness', {})
    f = pbr.get('baseColorFactor', [1, 1, 1, 1])
    pbr['baseColorFactor'] = [f[0] * rgb[0], f[1] * rgb[1], f[2] * rgb[2], f[3]]
if bottom:
    frac, rgb = bottom
    prims = [p for m in j['meshes'] for p in m['primitives']]
    def ys(p):
        a = j['accessors'][p['attributes']['POSITION']]; bv = j['bufferViews'][a['bufferView']]
        st = bv.get('byteStride', 12); off = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
        return [struct.unpack_from('<f', binb, off + n * st + 4)[0] for n in range(a['count'])]
    allys = [y for p in prims for y in ys(p)]
    lo, hi = min(allys), max(allys); cut = lo + frac * (hi - lo)
    for p in prims:
        assert 'COLOR_0' not in p['attributes']
        data = bytearray()
        for y in ys(p):
            c = rgb if y < cut else [1.0, 1.0, 1.0]
            data += struct.pack('<3f', *c)
        while len(binb) % 4: binb.append(0)
        off = len(binb); binb += data
        j['bufferViews'].append({'buffer': 0, 'byteOffset': off, 'byteLength': len(data)})
        j['accessors'].append({'bufferView': len(j['bufferViews']) - 1, 'componentType': 5126, 'count': len(data) // 12, 'type': 'VEC3'})
        p['attributes']['COLOR_0'] = len(j['accessors']) - 1
while len(binb) % 4: binb.append(0)
j['buffers'][0]['byteLength'] = len(binb)
js = json.dumps(j, separators=(',', ':')).encode()
while len(js) % 4: js += b' '
out = struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(binb)) + struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(binb), 0x004E4942) + bytes(binb)
open(dst, 'wb').write(out)
print(dst, len(out))
