"""Download a Poly Haven model (1k glTF + its files) and pack it into one .glb.
Usage: python -I ph2glb.py asset_id out.glb workdir"""
import sys, json, os, struct, urllib.request
aid, out, work = sys.argv[1:4]
H = {'User-Agent': 'simflate-asset-fetch'}
get = lambda u: urllib.request.urlopen(urllib.request.Request(u, headers=H), timeout=120).read()
files = json.loads(get('https://api.polyhaven.com/files/' + aid))
g = files['gltf']['1k']['gltf']
gl = json.loads(get(g['url']))
inc = {k: get(v['url']) for k, v in g['include'].items()}
blob = bytearray()
def add(data):
    global blob
    while len(blob) % 4: blob.append(0)
    off = len(blob); blob += data; return off, len(data)
# one buffer: the original .bin first, then each image as a bufferView
assert len(gl['buffers']) == 1
binname = gl['buffers'][0]['uri']
off, n = add(inc[binname])
for bv in gl['bufferViews']:
    bv['byteOffset'] = bv.get('byteOffset', 0) + off
for im in gl.get('images', []):
    uri = im.pop('uri')
    o, n2 = add(inc[uri])
    gl['bufferViews'].append({'buffer': 0, 'byteOffset': o, 'byteLength': n2})
    im['bufferView'] = len(gl['bufferViews']) - 1
    im['mimeType'] = 'image/jpeg' if uri.lower().endswith(('.jpg', '.jpeg')) else 'image/png'
while len(blob) % 4: blob.append(0)
gl['buffers'] = [{'byteLength': len(blob)}]
js = json.dumps(gl, separators=(',', ':')).encode()
while len(js) % 4: js += b' '
glb = struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(blob))
glb += struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(blob), 0x004E4942) + bytes(blob)
open(out, 'wb').write(glb)
print(out, len(glb))
