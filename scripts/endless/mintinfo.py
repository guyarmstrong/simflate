"""For each Mint slug: triangle count, GLB size, licence, and save the og:image thumbnail.
Usage: python -I mintinfo.py outdir slug slug ..."""
import sys, re, urllib.request, os
out = sys.argv[1]
H = {'User-Agent': 'simflate-asset-fetch'}
def get(u):
    return urllib.request.urlopen(urllib.request.Request(u, headers=H), timeout=60).read()
for slug in sys.argv[2:]:
    try:
        t = get('https://mint.gg/free-3d-models/' + slug).decode('utf-8', 'replace')
    except Exception as e:
        print(slug, 'ERR', e); continue
    tri = re.search(r'([\d,]+) triangles', t)
    size = re.search(r'Download GLB \(([^)]+)\)', t)
    lic = 'cc0' if 'publicdomain/zero' in t else '?'
    img = re.search(r'<meta property="og:image" content="([^"]+)"', t)
    if img:
        try:
            open(os.path.join(out, slug + '.webp'), 'wb').write(get(img.group(1).replace('&amp;', '&')))
        except Exception as e:
            print(slug, 'img ERR', e)
    print(slug, tri.group(1) if tri else '?', size.group(1) if size else '?', lic)
