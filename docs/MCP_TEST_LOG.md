# MCP test log (session 51)

Test build: a ring of inflated stainless panels in a paved plaza (after Guy's photos of the Gateshead ring), with buildings and a polished box bench as CAD models. Driven only through MCP, from a timed client (scratchpad `t.mjs`: POST to http://127.0.0.1:47830/mcp, times each call, counts reply characters, logs JSON lines). Guy's dev window, visible.

Files: `D:\Gaia\Projects\Stephen Newby\MCP test s51\` (Ring plaza.simflate, Ring plaza oblique.jpg, Leaves backup before s51.simflate = the leaves project that was open, unsaved, at the start).

## Part 1: Ring plaza build (97 calls, 196 s of tool time)

Final build: 3 forms (plain rectangles 421 wide x 686 / 611 / 535 long, Fast V2, Medium, height 100), each 8 to 10 s to inflate. Ring = 1 group, 36 segment groups, 288 tiles (8 around x 36), placed in one scene_add_items call in 0.1 to 0.95 s. Ground, 3 buildings, bench: OBJ written as text through import_model (0.15 to 0.23 s each). 2k render 2.3 s.

Earlier tries: 10 around x 60 (600 tiles), too square and too many (Guy); concave-sided outlines, not needed: plain rectangles pull their sides in when inflated (Guy).

| Tool | Calls | Slowest ms | Median ms | Largest reply (text + structured chars) | Errors |
|---|---|---|---|---|---|
| inflate | 10 | 46 866 (Final, still running at 45 s) | 15 192 | 1 138 | 0 |
| render_picture | 1 | 2 277 | 2 277 | 219 | 0 |
| set_camera | 3 | 1 619 | 72 | 354 | 0 |
| screenshot | 8 | 1 376 | 626 | 116 + image 20 to 96 KB | 1 |
| check_drawing | 1 | 1 118 | 1 118 | 494 | 0 |
| scene_add_items | 3 | 952 (661 items) | 739 | **30 450** | 0 |
| get_scene | 6 | 120 | 104 | **352 132** (no options, 666 items) | 2 |
| get_state | 2 | 140 | 140 | 7 991 (5 shapes) | 0 |
| tools/list | 1 | 87 | | **95 661 raw (87 tools)** | |
| others (add_shape, save_form, form_edit, delete_shapes, import_model, scene_update_items, camera, save_project ...) | | 65 to 265 | | under 1 300 | |

Speed is not the problem: everything except inflate and render answers in under 1 s, most in about 0.1 s. Tokens and round trips are.

## Findings so far (for the ranked list)

Tokens
1. **tools/list is 95.7k chars (~24k tokens)** before any work. Biggest: scene_add_items 4.8k, material_create 4.2k, scene_update_items 4.0k, material_edit 4.0k, add_shape 3.2k. The finish / material blocks are repeated in several tools.
2. **Every reply is sent twice**: pretty-printed JSON text AND structuredContent (bridge.ts `content()`), so raw replies are ~2x. Text is also indented one space per level with one value per line (an [x, y] pair takes 4 lines).
3. **get_scene with no options: 211k text chars (~55k tokens)** for 666 items; `brief: true` still 90k. A newcomer calls it plain to find a material name. Needs a summary by default (counts, top-level items, models, forms) and items only on request; material / HDRI lists are a further 4k on every call.
4. scene_add_items returns every new id (16k chars for 661 items) even when only refs were asked for.

Round trips / clarity
5. get_scene `items: ["Paving"]` answered "No item Paving" though an item is named Paving (name lookup fails; ids work).
6. save_form can't take a name; its reply names the form "2. Custom · 340×366" but form_edit refuses that and "Custom · 340×366" (only the number works). One extra call per form.
7. import_model can't set a material / finish: an extra scene_update_items per model (needs the item id from the reply).
8. screenshot: `view` required, no default (one failed call each time). After inflate the 3D view is the Inflate tab, so a scene screenshot needs set_mode first.
9. scene_undo after several import_model calls undid all of them in one step (same tool in a row joins). Unexpected for an AI that wanted one back.
10. Removing the ring and re-adding a new one left the camera inside a tile (view moved by something; set_camera again fixed it).
11. The first call after connecting carried "Note: the person changed the drawing, the open project, the scenes ..." though nobody had: false alarm from the app's own load.
12. The picked item's move handles show in screenshots.
13. There is no tool to delete a CAD model from the project (a mistaken import stays in the project's models).

## Part 2: exports (Ring plaza: 288 tiles, 5 models)

| Call | ms | Result |
|---|---|---|
| export_mesh form, glb / obj / dae / 3dm / step / stl / 3mf | 4350 / 2116 / 1899 / 3384 / 420 / 400 / 1179 | all written (7.9 MB glb, 8.2 MB obj, 4.5 MB step, 4.4 MB stl) |
| export_scene keyshot | 11 665 | 48.7 MB glb + 8.4 MB hdr + read-me |
| export_scene dae | 9 074 | 27.6 MB + 5 PNGs |
| export_scene 3dm | 11 694, then **the window died: "Out of Memory"** | Guy clicked Refresh |

14. **Scene export to 3dm runs out of memory on a big scene of repeated forms** (and obj / step / stl / 3mf very likely do too): every placed copy is written as its own full mesh (288 x ~37k triangles). KeyShot GLB copes (49 MB). Fix: write each form's mesh once (3dm block instances, OBJ / STL warn or cut), and refuse with a size estimate before starting.
15. **While the page is dead the AI connection hangs** (get_state never answered, no timeout). The bridge should answer "Simflate's window isn't responding" after some seconds.
16. export_mesh writes the texture maps twice under two names (…-1-colour.png and …-colour.png, …-2-normal.png and …-normal.png).

## Part 3: everything else (286 calls in all, 80 of 87 tools, 183 answered under 0.3 s)

Timings: scene exports small scene 3dm 7.6 s / obj 4.1 / step 1.9 / stl 1.2 / 3mf 3.5; animation (live run) glb 1.8 s, abc 1.2 s; web preview Small 6.9 s, Ring plaza 4.8 s (14.7 MB, fits email); export_picture 2k ~0.95 s; outline / sim files < 0.15 s; render_batch 2 envs x 2 cameras at 1200 px 6.0 s; record 8 frames 4.2 s; imports (dxf, svg, svg text, simform, simscene) 0.1 to 1 s; solvers on a 12-piece drawing at Draft: fast B 7.7 s, fast C 10.1, steel B 8.6, steel C 12.9; geometric / reference refuse drawings with flat or clamp areas (clear message).

Parallel (2b): AI window alone 12.5 s for a tile (main 9 s). Two AI windows at once: 18.8 s for both (vs 25 s one after the other). BUT a window that is covered by another crawls at ~0.06 to 0.25 frames/s: ai-1 when ai-2 opened over it (8 frames in 127 s), and Guy's main window when both AI windows opened over it (31 frames in 120 s). Simflate sets no WebView2 anti-throttling flags. A form comes across fine with export_sim_file / import_sim_file (0.1 s each).

More findings
17. **Covered windows are throttled** (above): the parallel idea only works once AI windows (and main) aren't slowed when hidden: WebView2 args --disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-background-timer-throttling, or open AI windows beside / minimised-safe.
18. **inflate and sweep run on a drawing check_drawing calls not ready** (overlapping shapes) and quietly return a low height (13.6 mm for 70): no warning in the reply.
19. export_sim_file with a folder path writes "<folder>.simform" next to the folder (other exports put files inside the folder).
20. export_animation form: always "no run with frames to animate" (only the live run works).
21. scene_copy_items copies only FROM the open scene ("That is the open scene" when you name it as target); needs from_scene.
22. finish without look is refused ("finish.look must be one of …") though look reads as optional.
23. item_bounds on a group returns no items (only the scene box).
24. material_create apply_to wants [{item}] objects; everywhere else ids are strings.
25. label has no text option (an AI writes SVG text for "SIT"); set_view finish takes different keys from scene finish (no look).
26. get_scene under: "Bench and block" (2 items) still returned 10.6k chars; mesh_check pieces are numbered but not named.
27. An imported .simform takes the file's name, not the form's own.
28. set_frame returns the full results (2.5k) each time; list_folder recursive 12k.
29. `window` works on every tool but is in no schema (only window_use / window_close mention it).
30. Mirror finish on a plain CAD box renders near black (flat faces only reflect one spot of the HDRI).

Corrected: finding 11 was wrong. At the first save Guy had just pressed New, so the note "the person changed …" was true, and the "Leaves backup" file is the blank project (Guy's leaves are on disk as Rev C, 16:32).

## Ranked improvements (proposed)

Tokens (biggest saving first)
A. get_scene: summary by default (scenes, counts, forms, models, top-level groups with item counts); items only with items / under / depth; brief as compact rows ("id|name|kind|parent"); materials / HDRIs only with list: true. 211k -> about 2k for the ring.
B. Replies once, compact: JSON without indentation (or arrays on one line), and structuredContent dropped or text dropped when the client reads structured. Roughly halves every reply.
C. tools/list 95.7k -> under 50k: shared finish / material text written once (server instructions) and referred to; shorter descriptions on the big five; debug tools hidden.
D. scene_add_items: ids by ref only, plus a count (16k -> under 1k for 661 items); set_frame / sweep brief.

Round trips and traps
E. inflate / sweep refuse (or warn first in the reply) when the drawing isn't ready.
F. save_form name; import_model material / finish; screenshot view defaults (3d in Inflate / Forms / Scenes, board in Draw); names that work as written in replies ("2. Custom" vs "Custom").
G. get_scene items / item_bounds / material_group by name and for groups; apply_to as ids; scene_copy_items from_scene.
H. scene_undo per call for import_model (or say "undid N calls").
I. AI connection answers "Simflate's window isn't responding" after a few seconds instead of hanging.

Big scenes and parallel work
J. Scene exports of repeated forms: write each form once (3dm blocks / instances), estimate size and refuse before running out of memory.
K. No throttling of hidden windows (main and AI windows) so parallel inflation is real; then an inflate_queue tool (drawings in, forms into the main file).

First-time AI
L. A short "how to" in the server instructions with a worked example (draw -> inflate -> save_form name -> scene_add_items with groups -> render), the window param, and the limits (no text labels, finish keys).

More corrections: finding 6 was mine (the form's real name starts with its number, "2. Custom · 340×366", and that works); finding 13 was wrong (model_edit delete: true removes a model).

## Fixed in session 51 (options 1 and 3) and measured again

| Call | Before | After |
|---|---|---|
| get_scene, no options (ring scene) | 210 749 chars (666 items) | 4 464 (332 items; summary: top-level items, groups with counts) |
| get_scene brief, whole scene | 90 427 | 35 004 (full: true, brief: true) |
| get_scene items: one item | 3 686 | 143 |
| get_scene by the name an item shows ("Plaza paving") | error | found |
| get_state (1 shape) | 4 603 (5 shapes) | 1 057 |
| scene_add_items, 288 tiles + 37 groups | 16 349 (661) | 1 056 |
| Every reply on the wire | text + structuredContent, indented | compact text once (about half or less) |
| save_form then rename | 2 calls | 1 (name) |
| import_model then material | 2 calls | 1 (material / finish) |
| screenshot without view | error | the view on screen |
| inflate on a drawing with crossing welds | ran, 13.6 mm for 70, no word | refused with the problems (force: true runs) |
| finish { coat: pvd } without look | error | polished + PVD |
| material_create apply_to: ["Plinth"] | error (objects only) | ids or names |
| export_sim_file to a folder | "<folder>.simform" beside it | "<folder>/<form>.simform" |

Also fixed: the Forms tab showed the scene's held full-quality picture after a tab change made without a click (Viewport3D: the picture is dropped on leaving Scenes).

## Second round (session 51, Guy: "do all those plus the orange selection")

| | Before | After |
|---|---|---|
| Server instructions (initialize) | 6 206 chars | 2 137 (points to guide) |
| tools/list | 95 661 | 69 525 (briefs, cut notes, enums and option objects by name, 2 annotations) |
| First contact in all | ~102k chars (~25k tokens) | ~72k (~17k tokens) |
| guide tool | none | topics start, scenes, finishes, exports, windows, files; guide {tool} = full text |
| Ring scene to Rhino .3dm (288 panels) | window out of memory | 7.6 MB, 19 s: 3 blocks, 288 block instances |
| Ring scene to OBJ / STL / STEP / 3MF | out of memory | refused at once: "25.3 million triangles … use Rhino or KeyShot" |
| Picked item in Scenes | handles only | orange KeyShot-style outline (group with all it holds); scene_select picks from the AI |

Rust (merged ec1d272, Guy's window restarted on it):
- A call to a crashed / reloaded / closed window is answered: tested by freezing an AI window's page: answered after 46 s ("hasn't responded for 46 s: it may have crashed …") instead of hanging up to 20 min.
- Covered windows: the Chromium switches (--disable-backgrounding-occluded-windows, --disable-renderer-backgrounding, --disable-background-timer-throttling, CalculateNativeWinOcclusion off) reach main and AI windows (checked on the msedgewebview2 command lines) but did NOT help: three AI windows on top of each other, the bottom one 4 frames in 157 s; one AI window behind Guy's maximised main window 1.1 frames/s; the same window brought to the front finished (115 frames) in seconds. Then UseEcoQoSForBackgroundProcess and IntensiveWakeUpThrottling off too (merged 216537a, on the command line): still ~1 frame/s covered (60 frames in 60 s). Found and fixed the same evening (db08e80): the solver runs natively in Rust at full speed covered or not (~4 cores both); the page takes frames in about once a second when covered, and native.rs waited for each frame. Now a sender hands frames over once the page has taken the last, everything that piled up meanwhile in one batch, and each window has its own native run (one for the whole app before: starting a run in one AI window stopped another's, which is why the bottom of three windows got 4 frames).

| Run (Medium tile, Fast V2) | Before | After |
|---|---|---|
| AI window in front | ~12 s | 8.7 s |
| AI window covered by the main window | ~1 frame/s (60 frames in 60 s) | 7.7 s, all 115 frames |
| Three AI windows on top of each other at once | bottom one 4 frames in 157 s | all three done, 115 frames each, 45 s |

Three at once (45 s) is slower than one after another (~25 s): the native solver already uses every core. So an inflate queue should run its jobs one after another (in any window), not side by side.

Outline after Guy's notes (538516f): thin light-orange line (#ffc27a), 2 px off the silhouette, 1.5 px wide, no tint inside.

Still open from the list: C (tools/list 95.7k), H (undo joins same-tool calls), I (hung connection when the page dies; Rust), J (big scene exports), K (throttled hidden windows; Rust / WebView2 args), L (newcomer guide), 21 scene_copy_items from_scene, 23 item_bounds groups, 25 label text, 26 mesh_check piece names, 27 imported .simform name, 20 animation of a saved form, window tools' replies (Rust) still doubled.

Guy's to-dos (UI, session 51):
- Background: a backplate (an image behind the scene, as KeyShot): choosing it opens an image import.
- Background colour: a colour picker with an eyedropper that also picks from the HDRI preview rectangle.

Guy's note (UI, later): select an item or group in the view and show its extent as KeyShot does: an orange glowing outline round the selected geometry, so it's clear which group a clicked part belongs to (e.g. a ring segment).

Working well: scene_add_items with groups (ref / parent) built a 288-tile torus first time from simple maths; library materials by id; import_model from OBJ text with recipe; render_picture to a path; errors that list the valid names (form_edit).

## Session 52: fresh-AI newcomer test

A helper Claude with no Simflate knowledge built a wall piece (five PVD leaves of two sizes on a brushed CAD plate, plaza HDRI, a camera, 2k picture, Rhino export) in its own AI window, using only the server instructions and `guide`. Files: `D:\Gaia\Projects\Stephen Newby\MCP test s52\` (Wall leaves / Wall leaves 2).

| | Run 1 (before fixes) | Run 2 (after c80bf46) |
|---|---|---|
| Simflate calls | 43 | 24 (+2 guide) |
| Errors | 0 | 0 |
| Reply text | ~36 000 chars + 5 screenshots | ~13 000 chars + 1 screenshot |
| Replies over 3 000 chars | 2 (get_scene lists 5.3k, guide tool 3.9k) | 0 |
| Wasted inflates | 3 (heightMm ignored; medium tried for flat leaves) | 2 (thickness found from the reply's advice) |
| Screenshots to understand state | 3 | 0 |
| dev_eval | 0 | 0 |
| Brushed plate | flat grey (OBJ without UVs) | grain shows (make_model) |

What tripped run 1, and the fix: heightMm alone did nothing (now sets inflateBy height; height_note when the pressure tops out); small leaves with a midrib stayed flat and the reply blamed the mesh (cause: 1 mm sheet over ~70 mm chambers; advice now names it, once per reply); get_scene lists gave every material (lists: "hdris" …); 10 add_shape calls (shapes: [...]); no wall recipe (guide scenes); export file name had a date stamp (folder exports now named after the scene); hand-written OBJ plate had no UVs (CAD models get box UVs; make_model box / cylinder / sphere / extrude / revolve with UVs).

Run 2 leftovers, fixed in the guide: the wall example's z:500 floated the plate (now: no z, stands on the floor); rz after rx 90 fans a form in the plate; small pieces need thicknessMm 0.5 / 0.3; different settings = one run and form each. Not changed (Guy's call): PVD's colour variation shows as red / olive blotches on leaf-sized pieces (thin-film, pvdAmount 1, 250 mm); Guy chose to leave it.

Seen on the side: one small leaf at 0.5 mm rose 147 mm (balloon-like) on Fast V2 + collisions, Draft. Not looked into.
Also: the VS Code extension has no /mcp reconnect; Reload Window refreshes the tool list. Simflate could send notifications/tools/list_changed (Rust) so that step goes.
