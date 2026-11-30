"""Validate Simflate's AI connection (MCP) end to end against a running app.

    python scripts/mcp-validate.py [--out FOLDER] [--steel] [--url http://127.0.0.1:47830/mcp]

Simflate must be open with About & diagnostics -> AI connection on (or started
with SIMFLATE_MCP=1). Testing tools (ui_click, ui_drag_row) need a development
build or SIMFLATE_MCP_DEBUG=1; without them those checks are skipped.
It starts a NEW drawing in the open window (refuses if there are unsaved
changes) and writes its files to --out (default: a temp folder).
Prints PASS / FAIL per check and a summary; exit code 1 if anything failed.
Standard library only (session 31).
"""

import argparse, base64, json, os, sys, tempfile, time, urllib.request, urllib.error

ap = argparse.ArgumentParser()
ap.add_argument('--url', default='http://127.0.0.1:47830/mcp')
ap.add_argument('--out', default=os.path.join(tempfile.gettempdir(), 'simflate-mcp-validate'))
ap.add_argument('--steel', action='store_true', help='also run Steel V2 and V2 + collisions (several minutes each)')
ap.add_argument('--force', action='store_true', help='start a new drawing even if the open one is unsaved')
A = ap.parse_args()
OUT = os.path.abspath(A.out).replace('\\', '/')
os.makedirs(OUT, exist_ok=True)
opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
results = []


def post(body, ctype='application/json', headers=None):
    h = {'Content-Type': ctype, 'Accept': 'application/json, text/event-stream', **(headers or {})}
    req = urllib.request.Request(A.url, json.dumps(body).encode(), h)
    try:
        r = opener.open(req, timeout=1000)
        return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()


def rpc(method, params=None):
    code, raw = post({'jsonrpc': '2.0', 'id': 1, 'method': method, 'params': params or {}})
    if code != 200:
        raise RuntimeError(f'HTTP {code}: {raw[:200]!r}')
    return json.loads(raw)


# Wait for Simflate to be up and its window listening (up to a minute).
for _ in range(60):
    try:
        r = rpc('ping')
        if 'result' in r:
            break
    except Exception:  # noqa: BLE001
        pass
    time.sleep(1)
else:
    raise SystemExit(f'Simflate is not answering at {A.url}: open it and switch on About & diagnostics -> AI connection.')


def call(name, args=None, expect_error=False):
    r = rpc('tools/call', {'name': name, 'arguments': args or {}})
    if 'error' in r:
        raise RuntimeError(f"{name}: {r['error']['message']}")
    res = r['result']
    text = next((c['text'] for c in res['content'] if c['type'] == 'text'), '')
    if res.get('isError') and not expect_error:
        raise RuntimeError(f'{name}: {text}')
    if expect_error:
        return res.get('isError', False), text
    imgs = [c for c in res['content'] if c['type'] == 'image']
    if imgs:
        return imgs
    return res.get('structuredContent') or (json.loads(text) if text[:1] in '{[' else text)


def check(label, fn):
    t = time.time()
    try:
        note = fn()
        results.append((True, label))
        print(f'PASS  {label}  ({time.time() - t:.1f} s){"  " + str(note) if note else ""}', flush=True)
    except Exception as e:  # noqa: BLE001
        results.append((False, label))
        print(f'FAIL  {label}  ({time.time() - t:.1f} s)  {e}', flush=True)


def need(cond, msg):
    if not cond:
        raise AssertionError(msg)


S = {}

# ── Connection and safety ────────────────────────────────────────────────
def c_init():
    r = rpc('initialize', {'protocolVersion': '2025-06-18', 'capabilities': {}, 'clientInfo': {'name': 'mcp-validate', 'version': '1'}})['result']
    need(r['serverInfo']['name'] == 'simflate', r)
    post({'jsonrpc': '2.0', 'method': 'notifications/initialized'})
    tools = rpc('tools/list')['result']['tools']
    S['tools'] = {t['name']: t for t in tools}
    need(all('annotations' in t for t in tools), 'annotations missing')
    return f"v{r['serverInfo']['version']}, {len(tools)} tools"
check('initialize, tools/list, annotations', c_init)

def c_web():
    body = {'jsonrpc': '2.0', 'id': 1, 'method': 'ping'}
    codes = [post(body, 'text/plain')[0], post(body, headers={'Origin': 'https://example.com'})[0], post(body, headers={'Sec-Fetch-Site': 'cross-site'})[0]]
    need(codes == [415, 403, 403], codes)
check('web pages refused (text/plain 415, foreign Origin 403, cross-site 403)', c_web)

def c_args():
    bad1, t1 = call('set_mode', {'mode': 'banana'}, expect_error=True)
    bad2, t2 = call('add_shape', {'kind': 'rect', 'widht': 5}, expect_error=True)
    need(bad1 and 'one of' in t1 and bad2 and 'Unknown argument' in t2, (t1, t2))
check('bad arguments refused', c_args)

# ── Drawing ──────────────────────────────────────────────────────────────
def c_draw():
    st = call('get_state')
    if st['project']['dirty'] and not A.force:
        raise SystemExit('The open project has unsaved changes: save it in Simflate, or run with --force.')
    call('new_drawing', {'force': True})
    S['frame'] = call('add_shape', {'kind': 'rect', 'width': 400, 'height': 300, 'name': 'Frame'})['added']['id']
    S['flat'] = call('add_shape', {'kind': 'circle', 'x': -110, 'diameter': 70, 'layer': 'weld', 'inflate': False, 'name': 'Flat loop'})['added']['id']
    S['ring'] = call('add_shape', {'kind': 'circle', 'x': 90, 'diameter': 160, 'layer': 'clamp', 'top': True, 'bottom': True, 'name': 'Clamp ring'})['added']['id']
    r = call('add_shape', {'kind': 'circle', 'x': 90, 'diameter': 80, 'layer': 'clamp', 'hole': True, 'name': 'Ring hole'})
    S['hole'] = r['added']['id']
    c = r['check']
    need(c['ready'] and c['pieces'] == 1 and c['flat_loops'] == 1 and c['clamp_areas'] == 2, c)
check('draw: outline, flat weld loop, top+bottom clamp ring, hole; weld check sealed', c_draw)

def c_board():
    img = call('screenshot', {'view': 'board', 'save_to': f'{OUT}/board.png'})
    need(img and img[0]['mimeType'] == 'image/png' and len(img[0]['data']) > 1000, 'no picture')
check('picture of the Draft board', c_board)

def c_settings():
    # A known starting point: every main setting, not whatever the window had.
    s = call('set_settings', {'settings': {'solver': 'fast', 'solverRev': 'B', 'quality': 'medium', 'inflateBy': 'pressure', 'pressure': 89, 'thicknessMm': 1, 'character': 0.3,
                                           'material': 'metal', 'seed': 1, 'platesOn': True, 'plateThicknessMm': 20, 'plateOffsetMm': 0, 'clampTopRadiusMm': 10, 'clampBottomRadiusMm': 10}})
    need(s['platesOn'] and s['plateThicknessMm'] == 20, s)
check('settings: Fast, clamp plates, Gap 20', c_settings)

# ── Inflating ────────────────────────────────────────────────────────────
def inflate_and_ring(label, extra):
    def f():
        r = call('inflate', {'settings': extra, 'wait_s': 45})
        while not r['finished']:
            r = call('wait_until_settled', {'wait_s': 45})
        m = call('measure_heights', {'id': S['ring'], 'exclude': [S['hole']], 'inset_mm': 12})
        top, bot = m['top_sheet'], m['bottom_sheet']
        need(r['status'] == 'settled', r['status'])
        need(top['points'] > 0 and top['max_z'] <= 10.05 and bot['min_z'] >= -10.05, f'ring top {top} bottom {bot}')
        S[label] = r
        return f"height {r['height_mm']} mm, {r['volume_l']} L, ring {top['min_z']}..{top['max_z']} / {bot['min_z']}..{bot['max_z']}, {r.get('finished_by')}"
    return f
check('inflate on Fast; clamped ring stays within +-10 mm', inflate_and_ring('fast', {'solver': 'fast'}))
if A.steel:
    check('inflate on Steel V2 (Rev B); ring within +-10 mm', inflate_and_ring('steelB', {'solver': 'steel', 'solverRev': 'B'}))
    check('inflate on Steel V2 + collisions (Rev C); ring within +-10 mm', inflate_and_ring('steelC', {'solver': 'steel', 'solverRev': 'C'}))
    call('inflate', {'settings': {'solver': 'fast', 'solverRev': 'B'}})

def c_results():
    r = call('get_results')
    for k in ('height_mm', 'volume_l', 'on_plates_pct', 'split_risk', 'weight_kg'):
        need(k in r, f'{k} missing')
    h = call('frame_history', {'samples': 5})
    items = h['items'] if isinstance(h, dict) else h
    need(len(items) >= 3, h)
    return f"split risk {r['split_risk']['verdict']}"
check('results, split risk, frame history', c_results)

def c_3d():
    img = call('screenshot', {'view': '3d', 'save_to': f'{OUT}/3d.jpg'})
    need(img[0]['mimeType'] == 'image/jpeg', img[0]['mimeType'])
    return f"{len(base64.b64decode(img[0]['data'])) // 1024} KB"
check('picture of the 3D view (JPEG)', c_3d)

def c_window():
    img = call('screenshot', {'view': 'window', 'save_to': f'{OUT}/window.jpg'})
    need(len(img[0]['data']) > 1000, 'empty')
check('picture of the whole window', c_window)

def c_nore():
    before = call('get_results')['frames']
    call('set_settings', {'settings': {'pressure': 80}})
    time.sleep(2)
    r = call('get_results')
    need(r['frames'] == before and r.get('changed_since_run'), r)
    bad, t = call('save_form', {}, expect_error=True)
    need(bad, 'save_form should refuse')
    call('set_settings', {'settings': {'pressure': S['fast']['pressure']}})
check('set_settings does not re-run; save_form refuses until re-run', c_nore)

def c_form():
    r = call('save_form')
    need(r['saved'], r)
check('save form', c_form)

def c_project():
    p = f'{OUT}/MCP validate Rev A.simflate'
    call('save_project', {'path': p})
    need(os.path.getsize(p) > 1000, 'file small')
    call('new_drawing', {'force': True})
    o = call('open_project', {'path': p})
    names = {s['name']: s for s in o['shapes']}
    need(set(names) == {'Frame', 'Flat loop', 'Clamp ring', 'Ring hole'}, names.keys())
    need(names['Flat loop'].get('inflate') is False and names['Ring hole'].get('hole') is True, names)
    need(o['settings']['platesOn'] and o['settings']['plateThicknessMm'] == 20 and len(o['forms']) >= 1, o['settings'])
check('save project, new, reopen: shapes, ticks, Gap 20 and form back', c_project)

def c_move():
    r = call('move_shape', {'id': S['flat'], 'layer': 'clamp'})
    need(S['flat'] in r['tree']['clamp'], r['tree'])
    r = call('move_shape', {'id': S['flat'], 'layer': 'weld'})
    need(S['flat'] in r['tree']['weld'], r['tree'])
    call('undo', {'steps': 2})
check('move_shape between layers (the tree drag), undo', c_move)

if 'ui_drag_row' in S.get('tools', {}):
    def c_drag():
        r = call('ui_drag_row', {'id': S['flat'], 'layer': 'clamp'})
        need(r['changed'] and r['shape']['layer'] == 'clamp', r)
        r = call('ui_drag_row', {'id': S['flat'], 'layer': 'weld'})
        need(r['changed'] and r['shape']['layer'] == 'weld' and r['shape'].get('inflate') is False, r)
    check('real drag in the window: row to Clamps and back to Weld', c_drag)
    def c_takeover():
        call('ui_click', {'testid': 'ai-pause'})
        bad, t = call('add_shape', {'kind': 'circle', 'diameter': 20}, expect_error=True)
        need(bad and 'Paused' in t, t)
        call('get_results')  # looking is still allowed
        r = call('resume_control')
        need(r['resumed'], r)
    check('Pause switch in the top bar pauses the AI (changes refused, reading allowed); resume_control hands back', c_takeover)
else:
    print('SKIP  real drag in the window, Take over (testing tools not listed: SIMFLATE_MCP_DEBUG=1)')

def c_batch():
    d = f'{OUT}/batch'
    svgs = {
        'pillow.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="300mm" height="200mm" viewBox="0 0 300 200"><g id="Outline"><rect width="300" height="200" fill="none" stroke="#000"/></g><g id="Weld"><line x1="150" y1="20" x2="150" y2="180" stroke="#00f"/></g></svg>',
        'hexagon.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="260mm" height="226mm" viewBox="0 0 260 226"><g id="Outline"><polygon points="65,0 195,0 260,113 195,226 65,226 0,113" fill="none" stroke="#000"/></g><g id="Clamp top"><circle cx="130" cy="113" r="40" fill="none" stroke="#f80"/></g></svg>',
    }
    for n, t in svgs.items():
        call('write_file', {'path': f'{d}/{n}', 'text': t})
    files = call('list_folder', {'path': d, 'ext': ['svg']})
    files = files['items'] if isinstance(files, dict) else files
    need(len(files) == 2, files)
    rows = []
    for f in files:
        call('new_drawing', {'force': True})
        imp = call('import_file', {'path': f['path']})
        need(imp['check']['ready'], imp['check'])
        r = call('inflate', {'settings': {'platesOn': any(s['layer'] == 'clamp' for s in imp['shapes']), 'plateThicknessMm': 0}})
        while not r['finished']:
            r = call('wait_until_settled')
        call('save_form')
        out = f['path'].replace('\\', '/')[:-4] + ' Rev A.simflate'
        call('save_project', {'path': out})
        need(os.path.exists(out), out)
        rows.append(f"{f['name']} {r['height_mm']} mm")
    return '; '.join(rows)
check('folder batch: write SVGs, list, import, inflate, form, save .simflate beside each', c_batch)

def c_sweep():
    r = call('sweep', {'setting': 'pressure', 'values': [60, 100], 'settings': {'quality': 'draft'}})
    call('set_settings', {'settings': {'pressure': 89, 'quality': 'medium'}})  # leave the window as it was
    need(len(r['rows']) == 2 and r['rows'][1]['height_mm'] > r['rows'][0]['height_mm'], r)
    return ', '.join(f"P{x['pressure']}: {x['height_mm']} mm" for x in r['rows'])
check('sweep pressure 60 / 100 (higher pressure, taller)', c_sweep)

def c_export():
    call('export_mesh', {'path': f'{OUT}/piece.obj'})
    call('export_mesh', {'path': f'{OUT}/piece.stl', 'raw': True})
    call('export_outline', {'path': f'{OUT}/drawing.svg'})
    for n in ('piece.obj', 'piece.mtl', 'piece.stl', 'drawing.svg'):
        need(os.path.getsize(f'{OUT}/{n}') > 100, n)
check('export OBJ + MTL, STL, SVG', c_export)

ok = sum(1 for r in results if r[0])
print(f'\n{ok} of {len(results)} checks passed. Files in {OUT}')
sys.exit(0 if ok == len(results) else 1)
