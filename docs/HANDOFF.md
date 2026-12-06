# Handoff — Simflate (was BlownSim v2)

_Last updated: 2026-12-04, session 55 before compact (draw-in correction mode, feature 9). Before: 2026-12-03, end of session 54 (1.2.1: ChatGPT connect row, last-connected status; Windows installed, Mac built). Before: 2026-11-30, end of session 52 (newcomer test and fixes, make_model, inflate_queue, tool-list notices; next: release 1.2.0 to Steve). Before: 2026-11-29, end of session 51 (MCP test and fixes: smaller replies, guide tool, Rhino blocks, hung calls answered, selection outline). Before: end of session 49 (Camera and Environment tabs, baked shadows in the Web 3D preview, materials that don't repeat). Before: end of session 48 (solvers panel, File menu and save order, .simflate / .simform / .simscene import and export, scene copy and merge, AI file tools). Before: 2026-11-28, end of session 47 (Ship Atrium scene through MCP and its fixes; shadows reworked; smooth navigation; Fit in every mode; kept material balls; AI connection catch-up). Before: 2026-11-28, session 47 before compact (Ship Atrium render scene built through MCP, Center and fit, shadows and depth, Web preview camera). Before: 2026-11-27, end of session 46 (Steve's leaves, weld check and import fixes, Select other, All to Construction). Before: end of session 45 (scene and animation exports, Balanced V3 on Final, solver time table). Before: 2026-11-26, end of session 44 (Balanced V3 with collisions, experimental: Draft and Medium; quick collision checks). Before: session 43 (collision knot fixed in Fast V3, crossing checker, CAD part handles, solver names). Before: 2026-11-25, session 42 before compact (HDRI room + shadows, AI materials, material linking, CAD assemblies as groups, Fast Rev C self-contact). Before: end of session 41 (black peg fixed, library welds, solver Rev C, AI connection smoothing, Web 3D preview fast and email-safe). Before: end of session 40 (24 HDRIs, ground-projected HDRI background, Web 3D preview, Studio tab that never scrolls, Full Blown bouquet). Before: 2026-11-24, end of session 39 (materials library, labels, per-piece looks, weather, place panel, Studio tab). Before: sessions 38, 37, 36, 35._

## NEXT SESSION (56): 3D DRAWINGS AND 3D INFLATION OF BOXES

Guy's focus for session 56: drawing in 3D and inflating boxes (3D forms, not only flat two-sheet pieces). Start by discussing the design with Guy (numbered short options, mock first), before building.
Still paused from session 54: Mac test of 1.2.1 (dmg, ChatGPT row, Mac Claude/ChatGPT commands); delete C:\Program Files\Simflatelownsim-old.exe after a restart; installer: admin prompt before the "uninstall first?" page.

## SESSION 55: DRAW-IN CORRECTION (done, tested; last commit f094381)

Feature 9: inflating pulls the edge in; Simflate makes a corrected outline that inflates back onto the drawing. UI only (no Rust), on v2-thickness.

How it works now (Guy's design):
- Switch (`ui/src/ui/DrawInButton.tsx`): a pill with RotateCw, far left of the row under the mode switch in Draw and Inflate. Three states: greyed until a run of this drawing + settings has stopped or settled (click: 2.5 s toast "Inflate and settle or stop first"); off; on = corrects at the height of the frame on screen (or the settled form), loops until 0.5 mm, max 10 passes, stops when the average stops improving. While on everything is locked (settings, drawing, undo, Inflate, New/Open); Draw <-> Inflate allowed. Off ends that run (a new run is needed to turn it on again).
- Key in the 3D view: yellow dashed original, blue (#2e8bff) adjusted, plus a readout (height, "3 max 10", off average/worst; status line only at the end: Done / As close as it gets / Stopped).
- Overlap: the full correction is kept, the mode ends, toast with "Back to drawing" (fits the drawing), red circles on board and in Inflate, names not letters.
- Inflate Fit (`viewer/Viewport3D.tsx` frameCamera): projects the real outline + draw-in points, centres and backs off until they fill the view; frames once per correction (s.drawInFramed).
- Algorithm (`model/drawIn.ts`): error per sample from the run's seam movement, smoothed along the edge, then least-squares fitted to the drawing's own points. Long straight sides (>= 30 mm) are split (still straight) and fitted as ends + ONE parabolic bow (an inflated straight edge pulls in most mid-side, so the cut bows out a little; Guy: real-life accurate, no setting). A straight side meeting a curve smoothly is pinned at the joint to the curve (no step). Step size halves when a pass lands further off (`sim/drawInRun.ts`). Clamp areas go into the copy unchanged (ghost, never corrected).
- Text (`model/text.ts`): text stays text until Create Outlines (Ctrl+Shift+O, right-click), Spacing field, double-click edits the word.

Bench results (avg / worst mm; 200 mm, Draft, Fast V2 Rev B, thickness 0.11, character 1, pressure 100, ~24 mm high): rect 0.4/1.2, pill 0.1/0.2, L 0.2/0.4, U 0.3/0.9, S 0.3/1.5, circle 0.2/0.3, star 0.3/0.3, O 0.1/0.3, panel with weld line + clamp + flat loop 0.1/0.5; LOVE 300 mm Final 0.1/0.7 (4 passes); U on Balanced V3 0.5/1.6 after 2 passes; save + reopen mid-correction continues (0.2/0.5).
Bench method: dev_eval in an AI window starts an async loop calling TOOLS.run (import the module URL from performance entries, not a stale copy), results via console.log, read with console_log (read tools work while the loop is busy).
Open: sharp outside corners stay ~1 mm off (can't be cut further out); overinflated shapes (40% stretch) wrinkle and correct poorly.

## SESSION 55: START HERE

**1.2.1 built (session 54, BUILD_LOG).** `D:\Gaia\Projects\Stephen Newby\Simflate 1.2.1 installers\`: Windows exe (installed on this PC, ChatGPT connects), universal dmg (not yet opened on a Mac), Word guide "Connect Simflate to ChatGPT or Claude". Not sent to Steve. Private branch not pushed (public copy published).

To do: (1) test Mac when SSH to the test Mac works: Guy installs the dmg; check the ChatGPT row; run the Mac ChatGPT and Mac Claude commands from the guide (Mac Claude never run). (2) Delete `C:\Program Files\Simflate\blownsim-old.exe` after a restart. (3) Installer: admin prompt should come before the "uninstall first?" page. (4) Code signing would stop antivirus holding the exe (money rule: ask Guy). Launch installers with `explorer.exe <path>`, never from a tool call that may be stopped; don't poll the installed exe while it installs.

## SESSION 54 (done): was START HERE

**1.2.0 is built and tested on Windows and the Mac (session 53, see BUILD_LOG).** Installers in `D:\Gaia\Projects\Stephen Newby\Simflate 1.2 installers\` (keep the 1.1 ones: Steve's fallback). For Steve: `D:\Gaia\Projects\Stephen Newby\Simflate installers for Steve\` (1.2 new + 1.1 fallback, install notes) and its .zip (1.28 GB; Guy sends it and explains what's new himself). Not pushed: Guy decides whether to push v2-thickness / tag v1.2.0.

Open, not essential: AI window closed silently on a connection drop (calls fall back to main); second start crashes with WebView "resource in use"; depth of field turns the floor navy and blurs faintly. Test Mac: memory simflate-mac-ssh (never replace /Applications over SSH).

## Session 53 plan (done)

Opening prompt: docs/NEXT_SESSION_PROMPT.md. **This session: release 1.2.0 to Steve** (last release 1.1.3, 2 Nov; everything since: scenes, renders, exports, AI connection). Test, fix only what is essential, then the Windows installer here and the Mac build, tested on a Mac Guy can reach over SSH (ask him for the host details). Branch `v2-thickness`, all committed, NOT pushed (Guy decides; the Mac build needs the public copy anyway: scripts/publish-public.mjs).

**Keep Steve's previous installers** (`D:\Gaia\Projects\Stephen Newby\Simflate 1.1 installers\` and the .zip): his fallback. New ones go in `Simflate 1.2 installers\`.

**Guy's five (all to do, in this order):**
1. Session 52's untested fixes, in an AI window, Fast V2 without collisions (solverRev "B"), Draft: item_bounds on a group by name; label {action:"add", text:"SIT"}; three make_model then scene_undo once leaves two; export_animation {form} refuses with how; tool-list notice: after the restart and one Reload Window, add nothing but let a hot reload happen and check the app log for "tool list changed, telling N stream(s)" with N > 0 (if Claude Code never opens the stream, N stays 0: then the reconnect step stays, not essential).
2. Steve's older files open: a 1.1.3-era .simflate (forms, settings, smooth mesh).
3. Save and reopen a .simflate with scenes, environments, CAD (STEP too), an imported HDRI, labels: nothing dropped.
4. Windows installer: version 1.2.0 (package.json, src-tauri/Cargo.toml, docs/VERSIONS.md line), `npx tauri build --bundles nsis` (OpenCourant upstream check runs first), install, launch, inflate, render, `python scripts/mcp-validate.py --steel` (18 checks).
5. Mac: publish-public (gitleaks first, no history, no email), GitHub build on guyarmstrong/simflate, then test on the Mac over SSH (start-up, Mac menu bar and native Save changes? box never tried on a Mac, native solver per window, Reference engine).

**State at the end of session 52:** Guy's dev window was being rebuilt (`npm run app` started by Claude; the Rust side changed). The installed Simflate (C:\Program Files) had held port 47830 and blocked it; it was closed. A zombie dev blownsim.exe PID 28800 (26 Nov) can't be killed (Windows: no running instance); harmless so far. Worktree `D:\Gaia\Projects\Stephen Newby\simflate-s52-rust` (merged) has an empty untracked resources\opencourant folder: `git worktree remove --force` is fine. Old worktree `simflate-s51-rust` has a junction to resources\opencourant: delete the junction by hand before removing it.

**Not critical, known:** Balanced V2 + collisions leaves 2 tiny seam crossings at Draft; star of wrinkles on the knot strip; a 0.5 mm small leaf ballooned (147 mm) on Fast V2 + collisions Draft once; a form dropped into a group lands half below the floor; PVD blotches on leaf-sized pieces (Guy keeps them, default variation now 0.8); Intel Macs and macOS < 14 never tried; inflate_queue not yet tried by a fresh AI.

## Session 52 (2026-11-29/30): what was done

See BUILD_LOG session 52 and MCP_TEST_LOG session 52. Newcomer test 43 -> 24 calls, ~36k -> ~13k reply characters. New: make_model, inflate_queue (+ import_sim_file folder), text labels, undo per AI call, item_bounds groups, tool-list notices (Rust), box UVs for CAD without UVs, flat-stroke advice, PVD default 0.8, wider Form material dialog.

## Session 51 (2026-11-29): what was done

- **Full MCP test** (docs/MCP_TEST_LOG.md): 286+ timed calls over 80 of 87 tools, building a ring sculpture in a plaza (Guy's photos): 3 inflated rectangles placed 288 times in groups, OBJ ground / buildings / bench from text, every export, files in and out, materials, labels, cameras, render batch, AI windows in parallel. Speed was fine (most calls ~0.1 s); tokens and round trips were the cost.
- **Smaller replies:** compact JSON once (no structuredContent copy); get_scene a summary by default (211k -> 4.5k characters on the ring), items / under / full / lists on request; scene_add_items ids by ref (16k -> 1k); items found by the name they show.
- **Fewer extra calls:** save_form name; import_model material / finish; screenshot defaults to the view on screen; inflate / sweep refuse a drawing with weld problems (force); finish without look; apply_to by id or name; export_sim_file into a folder.
- **Short tool list and a `guide` tool:** instructions 6.2k -> 2.1k, tools/list 95.7k -> 69.5k (hand-written briefs, cut notes, long enums and option objects listed by name); guide topics start, scenes, finishes, exports, windows, files; guide {tool} = full text and schema.
- **Rhino scene export as blocks:** each repeated form once, every copy a block instance (the ring: out of memory before, 7.6 MB in 19 s now); OBJ / STL / STEP / 3MF refuse above 3 million triangles with the scene's size.
- **Hung calls answered:** pages say alive every 2 s; a call to a window quiet for 45 s, reloaded or closed is answered with what happened (tested: a frozen page answered at 46 s instead of 20 min).
- **Scenes: KeyShot-style selection outline** (Guy's refinements): a thin light-orange line 2 px off the picked item's silhouette, no tint (the material is judged with it picked); a group shows with all it holds; live view and still frame, never in pictures. MCP scene_select picks items.
- **Fixed:** the Forms tab showed the scene's held full-quality picture after a tab change made without a click.

## Session 50 (2026-11-29): what was done

- **Scene exports honour Mapping** (89536bd): UVs mapping (form: flat sheet, span a UV square; CAD: 1 m), Box as the view lays it (faces, rotation sense), CAD files in metres (were 1000x too small); Web preview CAD UV span 300 -> 1000. Checked by numbers in an AI window.
- **Travertine** photo now ambientCG Travertine004 (helper; repeat score 17.1 -> 7.6; a bit greyer).
- **Top bar:** New file icon removed; file name shown as on disk in one colour (also the Forms panel heading); no em dashes in its tooltips.
- **Move / turn handles** a quarter smaller (0.75 / 0.68).
- **Forms to scenes:** right-click a form card (Add to new scene, Add to scene >), Ctrl / Shift-click picks several, bottom-right "Add to new scene" button with a chevron for the scene; Add a form window: tick boxes + "Add N to the scene" (double-click adds one).
- **Switches** (Segmented) share their width evenly everywhere. **Export picture:** PNG or JPEG. **Animation export:** "about N MB" on Save (within 0.5 % of real Alembic / GLB).
- **Balanced V2 + collisions:** tried `static_wedge` (weld-wedge pairs watched and slid): Draft knot 2 -> 0 crossings, but full Final to rest 0 -> 23, so left OFF (f876443). The 4 crossings seen at Final frame 60 clear by rest without it. Speed tests (cap-refactor, margin, refactor threshold): no gain over a full run.
- **MCP coverage audit** (docs/MCP_COVERAGE.md) and a helper adding the missing tools (exports to a path, camera tab, HDRI import, finish options, descriptions): see its commits.
- **Windows title bar** shows the file name (a dot while unsaved).
- Lesson: Rust edits restart Guy's tauri dev window (lost work once); solver work goes in a worktree.

## Session 49 (2026-11-29): what was done

- **Camera and Environment tabs** (were one Studio tab; commit 1107b13). Camera: list with grip (6 rows), no empty columns before the icon, 16 px icons, Save (disk) / Revert (arrow) on a changed row and a blue dot for "changed" (moving away still drops an unsaved change: Guy's choice; Render uses the view on screen), right-click Duplicate / Rename / Delete. Position: Distance, Rotation, Height, Twist (follow the view; `studio.setOrbit`, `orbitOf`), Standard view. Lens: Focal length keeps the framing (`setLensKeepFraming`: the camera steps in or back, so perspective changes), Depth of field with Focus / Aperture always shown, greyed while off, kept when off. Environment: list with grip (3 rows); Lighting picker shows the HDRI as a 2:1 picture under its name (`studioPano`, cube capture unwrapped); Import HDRI on the Lighting heading; drop-down list as wide as the picker; Light angle renamed Rotation.
- **Baked shadows in the Web 3D preview** (commit e795fa8). `envShadow.ts bakeVertexShade`: the app's own shadow method per point (256 directions, 2048 maps, points drawn as pixels of a float sheet), at the scene's Shadows strength; `capture.ts`: big flat parts split finer (`splitLong`, edges ≤ scene size / 90), a byte a point stored as steps (`node.shade`); viewer `share/viewer/shade.ts`: one R8 texture read by point number (instanced copies via a `shadeInst` attribute). Panel: Shadows switch, two-part size bar with an email tick, one-line size text. Ship Atrium: export ~11 s, 17.9 MB of which shadows ~4.3 (mostly the 103 leaves × 61k points); estimate re-calibrated (0.28 of float attributes, 0.48 B an index, 0.5 B a shade point) now 17.6.
- **Materials that don't repeat** (helper agent; commit e795fa8): hex tiling with random shift / turn (shift only for grain: wood, travertine, limestone) and macro brightness drift replaces TRI_VARY; wood non-regular; six photos replaced (ground-rough, concrete damaged / weathered / industrial, asphalt, ash). Every library material panel: Tint / Colour, Roughness (photos: % of the photo's own), Scale (mm), Mapping (Box / UVs; "Solid" on shader-made patterns), Rotate; AI tools take `{ id, color, roughness, size_mm, rotation, mapping }`. Scripts and contact sheets were in the session scratchpad (not kept).
- Working note: `dev_eval` with `import('/src/...')` after hot reloads can get a fresh copy of a store (e.g. useRender), so values read or set there may not be Guy's; use the MCP tools (set_lighting, get_scene) for real state. A timed-out dev_eval left Guy's Shadows off once (put back to 0.41).

**Future (Guy, session 49, set aside): lights.** Light objects in scenes (point and spot first, shadow-mapped, no ray tracing: e.g. a lamp inside a pierced sculpture shining out of the holes), light (emissive) materials to go with them, and under the Lighting picture a two-part switch Settings | Lights (KeyShot's HDRI editor idea: list of lights, the picked one's brightness / colour / size below, moved in the view like an item). Open questions discussed: lights in the environment, the scene or both (recommended both); switch name.

**Later:** our own title bar with the file name; Fast softer on finer meshes (130 mm Final vs 152 mm X fine); still-frame stall ~0.15 s as it starts and ~0.8 s for the first of a session (shaders); push to GitHub (Guy's call).

## Session 48 (2026-11-28/29): what was done

- **Solvers panel** (ⓘ beside Reset): centred full panel, per solver time per frame and time to rest for every Mesh setting (Draft / Medium / Final / X fine), "×N" against Fast V2 Draft, colour key; X fine on every solver. "V3" renamed "V2 + collisions" (ids still `-v3`). Times in `RUN_TIMES`, `ui/src/ui/SolverPicker.tsx`.
- **Balanced V2 + collisions freeze fixed** (`statics.rs static_first_crossing`: weld-wedge triangles skipped).
- **Top bar / menus:** About button, Windows-style menus (Alt keys, arrows), File: New, Open…, Open recent ›, Save, Save as, Save as Rev, Import… (Ctrl+I), Export › by tab, Exit. Mac native menu bar added (untested).
- **Save changes?** asked BEFORE New / Open / Exit with a native Save / Don't Save / Cancel (`io/unsaved.ts`, `ask_save_changes` in `lib.rs`; `window.confirm` doesn't wait in Tauri). One close listener (double Cancel fixed).
- **Files:** Open takes .simflate / .simform / .simscene (form or scene opens as a new project); Import a .simflate opens a pick window (`ui/ImportProject.tsx`): drawing, form cards, scenes; forms already here, unchanged, are greyed out (Guy: only a changed or renamed form may come in again). Forms → Export ".simform", Scenes → Export ".simscene"; SketchUp row removed; export folder remembered per project.
- **Scenes:** right-click "Copy to scene ›", scene-row menu (Open, Merge into ›, Merge into this scene ›, Duplicate, Rename, Export, Delete), multi-pick merge; merged scenes removed (Undo restores); scene contents indented under a banded scene row.
- **AI tools:** `import_project`, `form_edit` (rename / delete), `scene_copy_items`, `scene_merge`, `open_project` for .simform / .simscene, `ui_click` right_click / hover. End-to-end MCP test passed (draw, inflate, save forms, rename, save project, export form and scene, two scenes, copy, merge, open .simform and .simscene, import with picks; exact copies skipped). Found and fixed: `scene_add_items` placed EMPTY items when `kind` was left out (now taken from form / model, refused if neither).
- Note: the Claude Code tool list for `simflate` is fixed at connect time; new tools need /mcp reconnect (or call http://127.0.0.1:47830/mcp directly).

## Session 47 (2026-11-28): what was done (history)

Guy's intermediary task is done (commit 77413fe, not pushed; BUILD_LOG top): the Ship Atrium render scene was built through the AI connection in `Ship Atrium Bloom/Final Leaves Inflated 27.11.26/Finished leaves picked by Guy/Finished leaves picked by Guy Rev B.simflate` (scene "Ship Atrium Bloom Rev AR"). **Now: fix the MCP / workflow bugs found**, in this order (Guy: bugs next):

1. **get_scene / scene_update_items replies too big** (~1 MB for the vine): each model part item repeats the model's whole `piece_map` (152 entries). Give a part item its own part name only; piece_map once per model (or only with a flag).
2. **OBJ import ignores the .mtl** (`state/models.ts` parse: OBJLoader only). Read the .mtl next to the file (path imports) with MTLLoader: Kd colour, d opacity. Also: OBJ line objects (`l`) dropped silently (say so in the reply); parts named by `g` not `o` (S1_branch_1_Ø22 lost; prefer `o` names when both).
3. **material_group link_same links by material, not by form**: XL and L (same material) got one link. Add a by-form option (link every item showing the same form), or make link_same name the link after the form.
4. **find_same / reply shows "polished pvd" only**: add the PVD colour (and finish essentials) so different colours read differently.
5. **item_bounds rows have no names**; **scene_add_items returns ids only for refs** (return every new id in order); **scene_group refuses one item** (allow a group of one); **inspect scene items** has no id filter (path by index only).
6. **Scenes undo**: Guy's accidental turn of the Ship decks group (rx 76°) wasn't undone by Edit → Undo; suspect the 500 ms join with AI steps (`state/sceneHistory.ts`). Reproduce.
7. **get_state project rev "A"** for the Rev B file (rev from the file name?).
8. OBJ default up is y: a Z-up OBJ came in lying down unless up: z is given; consider guessing from the extents or saying so in the reply.

**Done in commit 072e4ab:** 1 (part name only; get_scene items / under / brief filters; 1.2 MB → 78 KB), 2 (.mtl kept with the model as `mtl`, HDRI-lit materials, `o` names, line objects and Y-up reported), 3 (find_same_form / link_same_form), 4 (PVD colour in finish names), 5 (new_ids, names in item_bounds, group of one; inspect id filter not done: use get_scene items), 7 (rev now reads B after Guy's save: not a bug), 8 (note only, no guessing). Tested: OBJ in an AI window (colours, S1_branch_1_Ø22 names, notes), find_same_form on XL (19) and Ø22 branches (59), get_scene under "Ship decks". **Still open: 6 (scenes undo of Guy's turn: not reproduced).** The "+ Model" button (file picker) does not read a .mtl yet: only the AI path import does.

**Later in session 47 (done):** "+ Model" reads a .mtl picked with the OBJ (1841968). **Shadows reworked** (Guy: "shadows are what they are in the real world, you dial in how much"): `viewer/envShadow.ts` reads where the studio / HDRI light comes from (128 × 64 map), splits it into directions (half by brightness, half spread round; balanced weights), draws a shadow map per direction (96 on the still view, 384 at 4096 px in Render), sums the light reaching each pixel against the unblocked light, smooths it keeping the pieces' edges (depth-aware), adds bounce light (Jimenez 2016 multi-bounce, albedo 0.5) and multiplies it over the picture. UI: Shadows and depth = Shadows (switch + 0…100, 100 = physical) and Ambient occlusion (0…100, items only: no more band on the HDRI background); Shadow softness (Ground) now softens every shadow and isn't greyed with the floor off. set_lighting / get_scene: `shadows`, `ambient_occlusion`. Old sun shadows, AO reach and room depth removed. Checked on the Ship Atrium scene: off, the decks read as one mass; on, each deck is shaded by the one above (darker to the core, light from the open side). Cost: ~0.7 s still view, ~3 s at Render. Also fixed: the still frame stayed over the view after a tool moved the camera (now any camera move wakes it), and a camera set by set_camera (or by hand) was undone a few seconds later by the scene framing itself as forms loaded (`camSetFor`). Then (Guy: navigation must stay smooth; stripes): the still frame's shadows run in steps (each finished on the graphics chip, any touch stops them), the view doesn't redraw meanwhile (`refining`), shadow maps use each form's light detail level (FormLOD.mapPx: they were at full detail, 40 → 4 ms a direction), the view's layers are half size and read from their own targets, the AO pass is kept between still frames, the finished frame is shown as a canvas (no JPEG). Ship Atrium: longest stall on reaching rest ~0.2 s (the full-quality frame itself), shadow steps ~35 ms; first still frame of a session ~0.8 s (shaders). Also fixed: a touch during a still frame left the view at 2–3× sharpness (slow orbit). Stripes: the drawn floor shadow (softShadow's `show`) and floor disc / mirror / HDRI ground pushed behind items in depth (`behindItems`), floor disc lowered by a scene-scaled hair (`floorGap`). Not done: light bouncing between pieces in colour (would need a path tracer, which would lose Simflate's own finishes: TIG, beetle, patinas); stripes on the bottom deck where it meets the studio floor (z-fighting, older).

**Then (later still, session 47):** Fit is one button (ui/FitViewButton.tsx) at the right end of the top bar in all four modes (bigger icon; F key everywhere; Draw palette's Fit removed; Inflate / Forms frame the piece via viewStats.fitPiece). Still-frame badge shows its steps (Quality… → Shadows… / Depth of field… → Full quality; hover: seconds per step). Scene / environment / camera picks size to their names and end in "…". Material balls kept between sessions in IndexedDB (`simflate-balls`, keyed by look + settings + a fingerprint of the shader sources), a coat / finish ball shows the metal's polished no-coat ball while drawn. Library photo maps: 1 px stand-in (the photo's remembered average, else matte grey) until the photo decodes (ImageBitmap, off the main thread): no more black shiny decks. Detail levels now built for any form over 1.5 × 1,500 triangles (the smooth leaves, ~37k, had none: shadows 1.9 s → 0.45 s on Ship Atrium).

**Guy's to-do list (added session 47, for later):** 1. export and import paths for .form and .scene files; 2. camera layout improvements; 3. better architectural materials that don't repeat; 4. AI / MCP optimisation of all the new features (shadows, fit, badge, materials).

Then the list from session 46 below.

Working notes: get Guy's file saved before editing UI code (App.tsx / panels reload his window and lose unsaved work); MCP tool edits (mcp/*.ts) reloaded safely. Web 3D preview fixes are in `share/dist/viewer.js` (rebuilt): Guy re-exports to get them.

## FIRST TASKS AFTER SESSION 46 (2026-11-27)

Guy opens session 47 with an **intermediary task** (he gives it in the new chat). Do that first. Then offer this list:

1. **Import a `.simflate` into the open file** (Guy's first ask of s46): its drawing, forms and scenes join the open file instead of replacing it (today Import → .simflate opens it as the project). Rule agreed: a form file's name wins; only an exact match counts as already there (with a message); never drop anything silently. Mock first.
2. Small checks: AI tool `all_to_construction` after /mcp reconnect; a real `.simscene` import with the new form-id remap.
3. Optional for Steve: CAD exports (STEP / STL …) of the five leaves in `Ship Atrium Bloom/Final Leaves Inflated 27.11.26/Finished leaves picked by Guy/`.
4. The session 45 list below (solver times, V3 on Final, Guy to try exports, star of wrinkles, CAD handles).

Session 46 in brief (commit e428e20, not pushed): Steve's leaves gathered into one project + one .simform each; weld lines on an outline edge no longer a false error; form import naming rule; Select other; All to Construction and a compact Weld check. Details below and in BUILD_LOG.

## First tasks after session 45

1. **Time every solver for the ⓘ table** (Guy, session 45: next session, not before). Inflate → Solver → ⓘ shows "Time to rest" per solver at Draft / Medium / Final. Only Balanced V2 and V3 are filled (knot strip, from TUNING_LOG s45); fill `RUN_TIMES` in `ui/src/ui/SolverPicker.tsx` by running each solver on the same 300 mm knot strip (`docs/next-session/collision-knot-inputs.json`) at all three meshes, command line only, 2 threads each, a few at once, stop when steady.
2. **Balanced V3 speed on Final** (merged, works, about 4x V2's time). Next lever: a push that doesn't grow with mesh density; then the slow creep after 56 mm. Dead ends: TUNING_LOG s45.
3. **Guy to try:** Scenes → Export (KeyShot .glb + .hdr, SketchUp, Rhino, OBJ, STEP, STL, 3MF); Inflate → Export → Animation (Alembic / GLB). Not yet checked inside KeyShot itself (no KeyShot on this PC): how it reads the GLB cameras and which way it turns the .hdr.
4. From session 44: the star of wrinkles on the knot strip (Medium, V2 too); CAD part handles and session 42 AI tools with Guy.

**Done in session 46 (uncommitted until Guy says):** (a) weld check: when the test point lies on an edge, the line's points clear of every edge vote; a line all along an edge stays a weld of that piece with a "Tidied: N weld lines on an outline" note (`model/pieces.ts` voteHost; scratch cases: inside, end to end, outside, on edge, edge then in, edge then out, in a cut-out all as expected). (b) importing forms (`library.addToFile`, `io/simfiles.ts`): a .simform's file name is the form's name unless it is the name Simflate saved it under; only an exact match (name, form, settings, finish) counts as already in the file, with a toast naming it; anything else comes in with a new id; a .simscene's scene is pointed at the new ids (not yet tried with a real .simscene). (c) Select other (`editor/Editor2D.tsx` selectOther): clicking the same spot again steps through the lines lying there, label "2 of 3 here" (tested A → B → A on two stacked outlines; note a click on a selected shape's edge middle grabs the scale handle instead). (d) Weld check, only when red: tip "Hidden or stacked lines can cause this…" and an All to Construction button (one undo step); AI tool `all_to_construction` (needs an /mcp reconnect to show). With problems the Weld check is compact so the fix is always in view: numbers on one line, tip + button under the heading, problems in their own scrolling box (32vh), the same problem on several lines told once with each line's name as a link (`problemGroups` in `ui/ShapePanel.tsx`). Guy: no import option for it (you can't know at import that a drawing will be a problem); "keep selected" and stack warnings dropped as niche. Notes below kept for the history.

**Parked (session 46, Guy): weld line lying on the outline edge.** Steve's XXL leaf (`Ship Atrium Bloom/Final Leaves Inflated 27.11.26/XXL Rev A.simflate`, line 2) is a copy of part of the leaf's edge. `ui/src/model/pieces.ts` tests one point (middle of the first stretch); on the edge "inside" is a coin toss, so it warns "weld line outside any outline" (his own app inflated it with both welds). Guy: fix it without limiting future drawings (any shapes, layers, weld lines) or opening new holes. Idea to discuss: test every point with a small tolerance; points on an edge count as neutral; warn only when a point is clearly outside; a line that is all on the edge does nothing (the edge is welded already), so a gentle note, not an error; on an edge shared by two pieces it belongs to the piece holding most of its clearly-inside points.

**To decide (session 46): forms imported with an ID the app already holds** keep the held copy (`library.addToFile`), so a renamed or changed `.simform` comes in under its old name. Proposal in the session 46 chat; build with the import-into-this-file feature.

Session 45 in brief: scene exports for KeyShot / SketchUp / Rhino (rhino3dm 8.35.0) / OBJ / STEP / STL / 3MF, Rhino and 3MF for forms too; Export panels in two sections, one-line rows, frames scroll in their own box; Animation export (own Alembic writer, animated GLB), checked in Blender 5.2; Balanced V3 merged (static_slide); solver time table under ⓘ. All validated with independent readers (Khronos glTF Validator, OpenCascade, rhino3dm, Blender). `npm run wasm` not re-run (browser copies only).

## Earlier: first tasks after session 44

1. **Balanced V3 on Final.** It works on Draft and Medium (crossings 433 → 0 on the knot strip, 340+ → 0 for an O in a U's mouth, same as V2 where nothing touches, about V2's total time). On Final it stops early: knot run halts at frame 117, 30 mm (V2 rests at 56 mm), not at rest (force left 0.11 against 0.0013), and refactors ~6× as often as V2. The solver list and the AI text tell people to use it on Draft / Medium only. Lever to try first: why steps get cut short on the fine mesh (the 4 mm step cap against Final's long early steps; refactor count). Findings and dead ends: TUNING_LOG session 44 (don't repeat: bolt-on of Fast's collision step, per-point stops, refusing whole steps).
2. **Work method (Guy, session 44):** validate with `node scripts/collision-check.mjs` (3 to 5 min, runs stop when steady, V2 and V3 side by side; `--final` adds Final's first 60 frames); try variants as `--tune` settings, several at once (2 threads each); report one table, not running commentary. Try the cheap option first (e.g. reuse what works) and measure before building the hard one.
3. **The star of wrinkles** on the knot strip (Guy's picture, Medium): in Balanced V2 too, older. Guy: a form inflated on Balanced looked fine, then went to spaghetti with the smoother on. Folded-back spots (edges bent past 120°) away from the welds exist in both (13 to 15 at Medium). Trace one through the run.
4. **From session 43, still to do with Guy:** try the CAD part handles (Scenes, CAD test (2), nut) and the AI tools from session 42 after /mcp reconnect.

Not committed by request: `Simflate - Suggested features Rev H.docx` (not from these sessions). Uncommitted helper scripts live only in Claude's scratchpad.

## Earlier: first tasks after session 43


1. **Balanced collision version (Guy's go).** "Balanced · Static analysis + collisions V3": the same collision method as Fast V3 (`contact.rs` SelfContact: the other sheet always, parts beyond the Collision limit, each point's path checked). Balanced solves the whole shape per frame (Newton, `solver/statics.rs`), so collisions go inside the solve as energy terms like `plate_penalty`, not as corrections afterwards. Test on `docs/next-session/collision-knot-inputs.json` with `blown-cli check`, one run at a time. Then add the row to the solver list (`SolverPicker.tsx` ROWS; `presets.ts` maps Steel Rev C to B today).
2. **Fast V3 leftovers:** edge-edge crossings (Bridson's other half); a few deep crossings remain on the knot case (about 600 pairs, steady).
3. **Guy to try:** CAD part handles at the part's centre (Scenes, CAD test (2), nut); the AI tools from session 42 (labels, materials, linking, depth of field, collisionLimitMm) after /mcp reconnect.

Session 43 is in BUILD_LOG (top) and TUNING_LOG (end). Notes: solver code edits restart Guy's dev window (tauri dev watches the crates); if it then fails with LNK2019, `cargo clean -p blownsim` and relaunch. `npm run wasm` not re-run after the last solver edits (browser copies only; the desktop window uses the native build). Guy's rule: no em dashes in UI text.

## Done in session 43: first tasks from session 42: pictures in `docs/next-session/`

Guy tested everything from session 42: all working, except these three.

1. **Collision knot (top priority, the one tested last).** Fast Collision Detection (Rev C), Collision limit 30, Final, target height 388, t 0.25, plates 70, character 0: where the sheet collides it ties the mesh into a knot. Picture: `collision-knot.png` (and `collision-fold-10mm.png`, the earlier fold that passed through itself). Inputs: `collision-knot-inputs.json` (export_run_inputs; run with `blown-cli run --inputs <file> --name x`). Notes:
   - Below 15 mm the limit made the piece sink, even with the deep-push guard, so the minimum is 15 mm (commit 008ec28).
   - Final at this size takes ~3 s a frame: run the tests one at a time, never in parallel (Guy).
   - The scratch `selfpen.mjs` check can't read this piece (holes and plates give a false "inside" count). A better check is needed: triangle-triangle intersections, or points that have crossed a far triangle since the last frame.
2. **CAD part handles in the wrong place.** Scenes → CAD test (2) → as1-oc-214 → rod-assembly → **nut** selected: the move / turn handles sit at the assembly's corner, not on the nut. Picture: `cad-nut-gizmo.png`. Put the handles at the picked part's centre (its bounds), as KeyShot does.
3. **AI (MCP) tools from session 42 not yet tried by Guy:** label (add / dress / move), material tools, material linking, set_camera depth_of_field, collisionLimitMm. Do it with him after /mcp reconnect.

## Session 42, after second break: labels as parts, depth of field (done) and Rev C round 2

- Labels as parts, curved frames, depth of field and their AI tools are built and pushed (BUILD_LOG session 42, "Later"). Guy to try them (HOW_TO_TEST top).
- Next on the list: Render / KeyShot matching buttons in Export (mock first); scene-level KeyShot export; iPhone preview (parked); Claude for desktop bridge (low).
- Node: nothing changed. Run npm / tsc with Node 22 first on PATH (`PATH="/c/Users/guyke/AppData/Roaming/nvm/v22.20.0:$PATH"`); the system default is Node 18.
- Rev C round 2 helper paused (uncommitted crate files): distance along the drawing, crease rings (default 0 = off), re-search each substep, no-speed pushes, weld points pushed in-plane only. 47 tests pass. U 10 mm: Rev B 1222 points through, Rev C 0; U 90 mm: 0. Plain and wrinkled squares byte-identical to Rev B. Left: `contact_margin_mm` back from 3 to 8 (3 made it 20–45 % slower) and re-time; measure U 20 / C / S; npm run wasm; TUNING_LOG. It did not touch node_modules. Risk: pairs between crease depth and 30 mm along the drawing aren't checked.

## Next chat (session 42, after compact): start here

Session 42 so far is in BUILD_LOG (top entry). All pushed except: the helper's Rev C round 2 work in `crates/blown-core/src/{config,contact,solver}.rs` (uncommitted until it reports; check `git diff` and its report) and `ui/src/viewer/materials.ts` (shows M from line endings only; `git diff` is empty).

**Waiting on Guy:** labels next? (1) drag a label to move it on the surface, (2) library material as a label finish — or skip to depth of field.

**In flight:** Rev C round 2 helper (agent resumed via SendMessage; one helper at a time). When it reports: check tests (`cargo test --release -p blown-core`), commit, tell Guy the U 10 / 20 / 90 mm, S, C, wrinkled-piece numbers and the recommended crease depth; then mock a "Crease contact" slider (Inflate panel) before adding UI. Then Steel Rev C needs contact inside its own solve (like plate_penalty).

**Remaining list (Guy, in order, "keep going systematically"):** labels (above); depth of field; Render / KeyShot matching buttons in Export (mock first); scene-level KeyShot export; iPhone preview (parked); Claude for desktop bridge (low). Also look at: Claude for desktop launches the INSTALLED Simflate (`C:\Program Files\Simflate\blownsim.exe`) as its MCP server, windowless; those processes blocked the dev window (single instance). Guy's log only showed start-up lines (2026-11-17); ask for [error] lines if it recurs.

**Guy to try:** material right-click menu (tree + view); a STEP assembly (+ Model): double-click into groups, move a part, dress a group; HDRI Room size row; HDRI shadows; /mcp reconnect for material_create, material_edit, material_group.

**Working method:** one helper at a time; off-screen test copies (port 1499 isolated server, restart it after edits; page needs ~8 s settle after load); short replies (Guy); KeyShot wording for menus.

## Session 42 start (from session 41)

Session 41 is in BUILD_LOG. Pushed and done: see the review list below. **Uncommitted in the tree (check with Guy before committing or discarding):**
- `ui/src/viewer/groundSky.ts`: HDRI room-size mock (`room` argument, default 0 = today). Waiting for Guy's OK (pictures `Simflate pending test\HDRI floor\`).
- `ui/src/viewer/labels.ts`: embossed / engraved bevel mock, live in Guy's window. Waiting for his OK (`Simflate pending test\Labels\`).
- `ui/src/viewer/materials.ts`: weathering in hollows (`WEATHER_CAVITY`), strength not yet judged.
- `ui/src/state/aiMaterials.ts` (new) + `ui/src/viewer/matLibrary.ts` edits: AI material tools, half done (helper stopped at the usage limit). Resume or redo.
- `App.tsx`, `state/scenes.ts`, `ui/RenderPanel.tsx`, `viewer/Viewport3D.tsx`: the parallel session's piece-moving work (still Guy's decision). Session 41's own lines in those files are committed (staged with blob-level staging; see git log).

**Next, in order:** Guy's answers on the HDRI room size and label bevels; `npm run wasm` (with Guy's window closed or at a good moment) so the app gets solver Rev C, then Guy compares the u-mouth runs; finish AI material tools; weathering in hollows check on a creased piece; then the not-started list. Guy to test: Gmail accepts the new plain-script preview (`Simflate pending test\Phone test\Simflate preview - plain script.html`); `Scene 1 - faster preview.html` in his browser.

**Working method this session (Guy):** one helper at a time (the computer crashed twice with several); test copies off-screen; after a hot reload restart the 1499 test server before scripted tests; the AI connection may need /mcp reconnect for the new tools (item_bounds, model_recipe, model_export).

## Session 41: Guy's review list (kept at his request, 2026-11-25)

**From the session 41 brief**
| # | Item | State |
|---|---|---|
| 1 | iPhone Web 3D preview | Parked. iPhone Quick Look (Mail, WhatsApp, Files) runs no JavaScript, so a saved .html can't show 3D. Only a .usdz opens as interactive 3D from an attachment (Apple's lighting); everything else needs a web page (link, or a fixed "opener" page that loads the file on the phone) or an own viewer app. Guy's tests: turning pictures choppy, swipe one frame per swipe, video smooth but not interactive, .usdz showed raw data from WhatsApp (try from Mail). Test kit: `Simflate pending test\Phone test\`. Guy doesn't like any phone option yet. |
| 2 | Black peg / strings with "Pieces reflect each other" | Done (NaN pixels from the weld shading spread by PMREM; guard in opaque_fragment). |
| 3 | HDRI ground-projection artefacts | Mock ready, **waiting for Guy's OK**: walls stand upright at the room's real distance (`groundSky(…, room)`, uncommitted, default 0 = today). Pictures: `Simflate pending test\HDRI floor\` (Loft: 5 m right, 9 m too far). Plan: per-HDRI room size + camera height, "Room size" row under Background → HDRI. Bigger HDRIs (4K) only if the join still looks jagged. |
| 4 | AI model recipes | Done (model_recipe, import_model recipe), plus model_edit remake in place, model files as text, model_export, welds via scene tools, item_bounds. |
| 5 | Web preview speed | Done: lower resolution only while dragging and slow; phones fit the scene; Guy's Scene 1 opens in 4.1 s (was 11–28 s) with a progress bar, 8.5 ms a frame (was 15–21), drag median 6 ms; 50k detail level, preview density 0.035, one parallel shader compile, plain finish while moving as last resort. Also: plain-script page (Gmail "virus"), size estimate recalibrated. |

**Added in session 41**
| Item | State |
|---|---|
| Library materials get the weld (shape always; dirty TIG on library metals / patinas; bead shape on paint etc.; switch belongs to the piece) | Done |
| Labels: embossed / engraved bevel (raised shoulder; engraved = bare-metal cut shaded to its walls) | Mock live, uncommitted in `labels.ts`, **waiting for Guy's OK**. Pictures: `Simflate pending test\Labels\` |
| U/O clipping: pieces passing through each other | Done as solver Rev C (pieces touch), side by side with Rev B: O in a U's mouth Fast 422 points inside → none, ~+15 % time only when touching. Open: Steel Rev C over-stretches when squeezed; a U's own arms (self-contact) not handled. App needs `npm run wasm`. Runs: u-mouth-fast-rev1/rev2, u-mouth-steel-rev1/rev2. |
| AI: whole word in one run; mesh judgement (strokes vs tips) | Done |
| AI material tools ("AI made" category) | Half done (`state/aiMaterials.ts`, uncommitted); resume |
| Parallel session's piece-moving work (App.tsx, scenes.ts, RenderPanel.tsx, Viewport3D.tsx) | Still uncommitted: **Guy to decide** |
| Weathering in the KeyShot bake | Done (the viewer's own weathering, before the weld). Library materials in KeyShot need a scene-level KeyShot export first (only forms export today). |
| Weathering in hollows | Started, uncommitted in `materials.ts` (`WEATHER_CAVITY`: concave curvature from screen-space normal change adds to the weather blotches; only when Weather > 0). Detection checked with a debug render (finds fold valleys); strength not yet judged on a creased piece. Test-copy note: after a hot reload, restart the 1499 server before scripted tests (else the script gets a second copy of the stores). |

**Handoff items not started:** KeyShot-style material linking; per-part materials inside CAD assemblies; labels drag-to-move and library material as label finish; depth of field; Render / KeyShot matching buttons in Export (mock first); scene-level KeyShot export; Claude for desktop bridge (low).

## Next chat (session 41): where it stands

Session 40 done and pushed (BUILD_LOG session 40). **Note:** a parallel session ("session 41": moving pieces inside a form, `scenes.setPiecePlace`, `onMovePiece`, piece selection) has uncommitted work in `App.tsx`, `state/scenes.ts`, `ui/RenderPanel.tsx`, `viewer/Viewport3D.tsx`. Session 40 did not commit it: check with Guy before committing or discarding.

**Open issues found in session 40, most urgent first**
1. **Web 3D preview won't open on an iPhone** (Guy: iPhone 15, file sent by WhatsApp, downloaded, tapped Open: spins on "Opening..." for 30 s+). Likely causes, test in this order: (a) WhatsApp / Mail / Files show HTML in Quick Look, which runs no JavaScript (the loading screen now says to open it in Safari / Chrome); (b) Safari limits for local files: the viewer script is unpacked from gzip into a blob-URL script; DecompressionStream needs iOS 16.4+; half-float cube targets / PMREM on iOS WebGL; (c) memory: 2K HDRI decode + 512 half-float cube + 1024 PMREM + per-piece cubes; (d) a WebKit-only error. Test with Playwright WebKit (Safari's engine, `.../31e8a6bd-.../scratchpad/wk`) on a saved preview, then a real iPhone in Safari. Consider: a fallback message if the viewer hasn't started after ~5 s; a lighter mobile path (1K HDRI, no per-piece cubes) on small screens; test Android Chrome too.
2. **Render: "Pieces reflect each other" turns some CAD models black** (Full Blown: the wooden peg (oak library material) and the new strings (stainless finish); the concrete base and all letters are fine; switch off = correct). Reproduced in the off-screen Edge copy (`%TEMP%\sfx\fb.mjs` on `scratchpad/fullblown/fullblown.simscene`). Suspect `neighbourReflections` in Viewport3D (per-item cube for thin models, or the material copy for model items). Hiding items with `scenes.updatePart(hidden)` in the test page didn't take effect: check that first.
3. **HDRI ground-projection artefacts** (Guy's challenge): things near the photographer smear across the floor; walls and cabinets lean; jagged brick at the floor-wall join (KeyShot shows this too). Ideas: per-HDRI camera height (all 1650 mm now) and room radius (finite walls instead of an infinite sphere); blend from projected floor to sphere higher up; soft floor radius; blur only the stretched band; a floor mask.
4. **Labels:** embossed reads as flat grey print (no raise); engraved looks the same as black colour fill (no cut). Etched, colour fill and cylinder wrap are right. Look change: discuss first.
5. **Imported model files can't be got back out:** the Full Blown strings came from a temporary file, gone, so they had to be regenerated. Options put to Guy (no answer yet): (1) export any model back to a file (tool + menu), recommended; (2) swap a model's file for every item using it; (3) strings as a built-in item that follows the letters. **Guy's answer (session 40 close):** not a problem for people (scenes and web previews carry their CAD; a downloaded copy saved in Simflate stays in the project). Fix it for AIs only: when an AI makes a model from a script or parameters (like the strings), keep that recipe with the model in the project, readable through the MCP (e.g. import_model takes `recipe` text, get_scene / inspect models shows which models have one, a tool returns it), so a later AI session can edit and regenerate it. The session 40 strings generator is `docs/private/recipes/full-blown-strings.py` (letter targets + string tubes; laptop only, not in git): save it as the first recipe.
6. **Web 3D preview speed** (Guy, session 40 close: go with a slightly lower resolution while dragging, but as crisp as possible while moving): adaptive, only when frames run slow (e.g. 1.5x -> 1.25x, never a visible blur), full sharpness the moment it stops; no canvas resize hitch (render to a smaller target or set the drawing size once). Options 2 (cheaper finish on tiny distant copies) and 3 (no iridescence layer where unused) still open. Also: background warps when the camera rises far above the photo's height; Render / KeyShot as matching buttons in Export (mock); real-phone check (see 1).
7. From session 39, still open: KeyShot-style material linking; per-part materials inside CAD assemblies; weathering in hollows and in the KeyShot bake; labels drag to move and library material as a label finish; depth of field; AI material tools; Claude for desktop bridge (low).

**Guy to try:** the new HDRIs with Background -> HDRI; the Studio lists (grips, no scrolling); Export -> Web 3D preview from Scenes and Forms (on the PC in Chrome / Edge; on the iPhone in Safari, not inside WhatsApp); the Full Blown bouquet (Render with "Pieces reflect each other" off until issue 2 is fixed).

**Test tools (Claude's scratch, not in the repo):** `%TEMP%\sfx\` share.mjs / share6.mjs (build and open a preview), buildvars.mjs + measure.mjs (performance variants), perf.mjs, isolate.mjs (frame cost by part), probe*.mjs, fb.mjs (black-peg repro). puppeteer-core: `.../13ac3442-.../scratchpad/node_modules`.

## Earlier: session 40 start (from session 39)

Session 39 done and pushed (BUILD_LOG session 39). Guy to try by hand: Ctrl+C / V / D in Scenes; Frames; the materials column (Metals, library, weather); labels; per-piece materials (tree piece rows, double-click); Snap down; the Studio tab (camera Save / Revert / lock, HDRI background, warmth, reflections slider).

Open, roughly in Guy's order:
1. **Check by eye** what wasn't: twist and warmth / HDRI background in a final Render; embossed, colour-fill and cylinder labels; the background switch (equal parts) and its colour picker position (may need to open leftwards).
2. **KeyShot-style material linking** (planned in the "Simflate materials plan" artifact): copy / paste linked / paste unique / make unique; multi-pick with different materials shows the last-picked.
3. **Per-part materials inside CAD assemblies** (parts in the tree, pickable in the view), like form pieces.
4. **Weathering in hollows** (needs crease / cavity data in the metal shader); weathering and library materials in the KeyShot bake.
5. **Labels:** drag to move on the surface; library materials as a label finish.
6. **Depth of field** (camera; needs work in the tiled Render).
7. **AI material tools** (MCP only: layered materials, textures from files / CC0 web, "AI made" category).
8. **Claude for desktop bridge** for the dev build (low).

Design rules this session (memory has them): settings open under their choice, one line per setting, nothing pops out except weld styles and the colour picker; Black / White are colours; Studio keeps Camera and Environment in one tab; no repeated headings; equal-width controls; test windows off-screen.

## Pending right now (session 37 → 38)

- **Done in session 38 (no path tracer, Guy's call): render quality / photoreal, in a new chat: ray bounces, samples and the like (KeyShot-style render settings).** Options given in session 37: (a) path tracer for Render only (three-gpu-pathtracer, MIT: reflections between pieces, shadows on the pieces, contact darkening; big scenes may need the detail levels or instancing to fit GPU memory), recommended; (b) screen-space effects (SSAO / reflections) for the live view; (c) KeyShot via OBJ. Guy doesn't know the trade-offs: start with small side-by-side test pictures (today's render vs path-traced, with times) on a copy of one of his scenes before committing. Guy's app runs on the RTX 3070 Ti (view_stats); Edge test copies get the Iris Xe.
- **AI work finished this session** (BUILD_LOG session 37 has it all): own AI windows, working beside the person (no view changes while they use the window, "the person changed X" notes), background inflating, pause pauses the run, AI switch with job / progress / place / DEV, one "Allow AI control" setting with Connect per AI app, inspect (read only, every build), record, view_stats, console_log, developer access behind a click (request_dev_access → pop-up; dev_eval), Undo list (Edit → hover Undo: a compact KeyShot-style flyout, two columns You / AI, one-line rows, strike-through of what goes on hover; right-click / hold the undo arrow for the same).
- **For Steve, discussed, not built:** a bug report the AI writes for Guy; a developer copy built from source beside the install (restore = delete it; fixes go back to Guy). Ask which OS Steve uses and whether he has Claude Code / Claude for desktop.
- **Installer:** nothing from session 37 has reached Steve's copy; build one once photoreal settles (CLAUDE.md: OpenCourant check first).
- **Still untested by hand:** dragging the handles with a real mouse; save + reopen with scenes, environments, CAD (STEP too) and a packed HDRI; Render several in the desktop app (render_batch passed). Shift 15° steps: work (Guy).
- **Guy's dev project** has test scenes: "Orbit test 400", "CAD test", "CAD test (2)" (Untitled, unsaved; his drawing untouched).
- **Small known:** the Undo list can't take back only an AI job when the person changed things after it (it says so and takes those back too; Redo restores); joined Scenes steps (within 0.5 s) can mix the person's and the AI's change.

## Earlier (session 37, during)

- **Next, agreed with Guy: photoreal.** Options given: (a) path tracer for Render only (three-gpu-pathtracer, MIT: real reflections between pieces, shadows on the pieces, contact darkening; hundreds of full-detail forms may need the detail levels or instancing to fit in GPU memory), recommended; (b) screen-space effects (SSAO / reflections) for the live view; (c) KeyShot via OBJ for hero shots. Guy doesn't know the trade-offs: show small, comparable test pictures before committing.
- **Guy's question, to discuss** (numbered options in BUILD_REQUIREMENTS "F28. AI and person in one window"): the AI and a person working at once. Today the AI bar's Take over pauses the AI (it can still read) until Hand back / resume_control; but AI tools switch the tab (inflate to Inflate, scene tools to Scenes) and share the one drawing, solver and view, and Guy says orbiting interrupts the AI now (not reproduced yet: find what). Wanted: Guy works in Scenes while the AI inflates in the background, in the same window, without fighting.
- **AI connection built out (later in session 37):** own AI windows (window_open …, `window:` on any tool), separate storage per AI window, no view changes under Guy while he's using his window (20 s), "the person changed X" notes, record / console_log / view_stats / dev_eval. Claude Code: reconnect (/mcp) to see new tools. **Since built:** the AI switch showing what / where the AI works with a job name and progress (`ai_status`), one "Allow AI control" setting with Connect buttons per AI app, inspect. Guy to try: Settings → AI apps rows; watch the switch while an AI works. **Also built:** AI inflating in the background (person keeps their tab), Pause pauses the AI's run, developer access behind a pop-up click (request_dev_access, red DEV mark). **Asked Guy:** labelled undo steps ("Undo AI: placed 100 forms") + "Undo the AI's last job" when he hasn't changed anything since (recommended) vs true separate undo (big). **Discussed for Steve, not built:** a developer copy built from source beside the install (restore = delete it), a bug report the AI writes for Guy. **Not built yet from Guy's list:** separate undo for AI changes, inflating in the background while Guy stays in another tab (needs a second solver run without the Inflate tab), MCP progress for long jobs. Guy to try: use his window while asking the AI to switch tab / render there (should refuse and suggest its own window).
- **Built this session:** detail levels + cached shadow (200 / 500 items about 26–29 ms a frame on Iris Xe), 4K / 8K Render, STEP / IGES / BREP import, AI finishes bare unless coated. All AI scene tools now tried in the desktop app.
- **Guy's dev window project** has test scenes from this session: "Orbit test 400" (385 forms), "CAD test", "CAD test (2)" (unsaved Untitled project; his drawing on the board untouched).
- **Still untested by hand:** handles and Shift 15° steps with a real mouse; save + reopen with scenes, environments, CAD models (now STEP too) and a packed HDRI; Render several in the desktop app (render_batch passed).
- **Cameras need more work later** (which camera Render uses, lock).
- **Instancing** not needed for 500 items; keep for Gherkin-size scenes (13 shapes × 552 pieces) if needed.

## Earlier (session 36 → 37)

- **Next goal 1 — huge polygon counts (Guy: the Gherkin, hundreds of AI-placed pillows, ordinary PCs).** A smooth form is ~146k triangles; 200 copies froze a browser copy (draw + shadow pass ≈ 60 M vertices a frame). Plan agreed: **detail levels per form** with meshoptimizer (already a dependency, see `io/reduce.ts`): full, ~25k, ~6k, ~1.5k triangles as extra index buffers on the same vertices (little memory); each placed copy a `THREE.LOD` switching by size on screen; the final Render forces full detail. Then, if needed, **instancing** (one draw for all copies of a form in one finish: Gherkin = 13 shapes × 552 pieces). Also check: Viewport rebuild loop is per change over all items (now cheap: shared materials built once, `sharedMats` in `viewer/Viewport3D.tsx`), the idle full-quality frame and shadows with many items.
- **Next goal 2 — STEP / IGES import.** Needs `npm install --save-exact occt-import-js@0.0.23` (free, LGPL-2.1, ~11 MB wasm, loaded only when a STEP is imported; it powers Online 3D Viewer). The install was blocked pending Guy's OK. Then add 'step' / 'iges' to `state/models.ts` (parse via occt → meshes in mm, Z up).
- **Built this session (part 2):** CAD models in scenes (`state/models.ts`; + Model in the Scene tab; GLB, glTF, OBJ, STL, PLY, FBX, 3MF, DAE, 3DS, USDZ, VRML, AMF; units / up guessed per format, changeable as "Read as"; own materials or a Simflate finish; kept in .simflate / .simscene as the original files). AI tools for Scenes (`mcp/sceneTools.ts`, 19 tools: items in bulk with refs, CAD import from a path, lighting, environments, cameras, render_picture up to 4K, render_batch, .simform / .simscene, scene_undo). Rust `mcp_read_bytes` (the dev window restarted once for it).
- **Not tried yet:** the AI tools through the real MCP connection in the desktop app (tested by calling them in a browser copy: 201-item vine added in one call; lighting / environment / camera / undo calls); render_picture / render_batch / import_model / import_sim_file need the desktop app (file access).
- **Still from part 1:** cameras need more work later; the handles and Shift steps with a real mouse; save + reopen with scenes, environments, models and a packed HDRI.

## Earlier (session 36, first part)

- **Guy to try in his dev window** (Ctrl+R): the Draw rename, Scenes (+ Scene / + Form / Import, pick several → Group), the Studio tab (Cameras + Environments), Export → Render several, Ctrl+Z in Scenes.
- **Model now (Guy, session 36):** a scene is like KeyShot's model set (which forms, where, their materials, groups). **Environments** (HDRI, lights, background, floor, shadow softness) and **Cameras** (view + lens) are separate lists in the file, shared by every scene; the view and Render use one scene + one environment + one camera (label top-left: Scene · Environment · Camera). Both lists start empty. No "Studios" bundle (dropped as more complex).
- **Not yet tried with a real mouse:** the move / turn handles, Shift 15° steps, G / R / S; Render several in the desktop app (one Save dialog for all pictures); save + reopen of a .simflate with scenes, environments and a packed HDRI.
- **Cameras need more work later** (Guy): only lens for now (e.g. which camera Render uses when the view is free, camera lock, copy between files).
- **Next (agreed):** CAD models as scene items (kind `model`) and AI commands for scenes (add form / group, hang, place, environments, cameras, render), built for hundreds of items (Guy's vine example).
- **Decided, not built:** per-piece material; a material per environment (KeyShot multi-materials); hiding forms per environment (use another scene).
- **Rewind point** before the scenes work: tag `backup/before-scenes-2026-11-21`.

## Earlier (session 35 → 36)

- **Guy to try in his dev window** (Ctrl+R): Scenes mode (4th tab), the File overview (click the project name), the material question in Forms.
- **Known rough edges in Scenes:** a form added into a group lands at the group's middle, i.e. half below the floor (place the group / drop the new form sensibly); the X / Y / Z number boxes run a little off the panel; handles and G / R / S not yet tried with a real mouse; Render to file from a scene and save / reopen of a .simflate with scenes not yet tested.
- **Done since (session 36, commit d2d72fd):** + Scene / + Form / + Group / Import tools, open scene highlighted blue, `.simform` import (Browse this computer in the + Form window), `.simscene` export (scene rows) and import, first-version cameras, simpler handles (arrows + rings, Shift = 15° steps, size only in the panel), Snap to ground, Shadow softness slider back, group placement and XYZ overflow fixed.
- **Jobs to come back to:** **Cameras need proper work** (Guy, session 36: small item now, more later: e.g. lens / focal length, which camera Render uses, cameras shared between looks). **Groups:** Guy prefers KeyShot's way (pick several forms → Group; no empty-group button), needs multi-select first. **Studios question open:** day / night HDRI of the same scene and shot without copying the scene (see the session 36 discussion).
- **Next, in order (agreed):** (4) CAD models as scene items (kind `model`) and AI commands for scenes (add form / group, hang, place, render to file), built for hundreds of items (Guy: e.g. an AI building a vine: stem, branches, forms hung on them).
- **Decided, not built:** pieces of a form are only listed in the tree (move / material together); per-piece material would need the form's mesh split by piece. Delete in the Forms tab now asks first (no more click-twice).
- **Rewind point** before this work: tag `backup/before-scenes-2026-11-21`.
- Full plan and every decision: `docs/private/BUILD_REQUIREMENTS.md` F8, "File, forms and scenes model" (+ file types, Scenes UI).

## Earlier (session 34 → 35)

- **Guy to click through** the new Export tabs in Draft and Inflate (built session 34, in his dev window; commit c7a646b).
- **Next session: Scenes / full AI flow** (Guy's choice). Plan agreed in session 34 (see BUILD_REQUIREMENTS F4 / F5 / F8):
  1. A **Scene**: several saved forms, each with position, turn and finish. Saving the scene **saves copies of every form it uses into the project file** (Guy).
  2. Render: add forms from the Forms list, select / move / turn parts in the view, finish per part; saved cameras later.
  3. AI commands: add form to scene, place part by numbers, save scene, render to file; save forms to a folder; run queue with one message back per batch.
  The imported-model route (Simflate places each pillow on its face) and Guy's freeform route (the AI supplies positions) both end in the same Scene.
- **Two windows open at end of session 34:** the dev window and the installed copy; the AI connection was on the installed copy (which never updates live). Close one before AI testing.

## Earlier (session 33 → 34)

- Session 33 (BUILD_LOG): installed copy passed the validator 19 / 19; Inflate dial; softer internal welds while inflating; Corners greyed not hidden; switch sizes.
- Open from session 33: Guy's "inflation finished" toast idea (show him a mock first); code signing for the installer (Defender pop-up, below).

## Earlier (session 32 → 33)

- **Fresh installer** with everything from session 32 was building at the end: `D:\Gaia\Projects\Stephen Newby\Simflate pending test\Windows\Simflate_1.1.3_x64-setup (session 32, latest).exe` (the older "AI connection, installer fix" one beside it can be deleted). Check it exists (`target/release/bundle/nsis/` has the same file); if the build failed, rebuild: `npx tauri build --bundles nsis`.
- **Guy installs it**, then session 33: `python scripts/mcp-validate.py --steel` on the installed copy, then a **real job through Claude for desktop** (e.g. a folder of SVG panels inflated and saved) and Claude Code, and fix what it shows.

- **Installer + Windows security (Guy, session 33):** installing over an existing copy (Repair), the session 32 installer had trouble reading its files until Guy waited for, and approved, a Windows Defender / security pop-up; after that it extracted and ran properly. Before it appears, the install can be broken by clicking on. For the 1.1.3 install notes: "if a Windows security box appears, wait for it and approve it before carrying on". Real fix: code signing (talk to Guy).
- **Dev window and installed copy both want the AI port 47830** (each remembers its switch). Only one gets it; the other now says so plainly (session 33). Close the dev window, or switch it off there, before testing the installed copy.

## Session 32 in short (BUILD_LOG has it all)

Weld styles A (default, as shipped) / B dark oxide / C clean bright TIG / D fused edge: long press or right-click the Weld button. Corners setting beside Smooth (default 3 mm, 0 = sharp). Fast Rev B (held level) fixes Fast tipping over with one-sided clamps. AI switch: throw switch with a round knob, always visible; Settings cog by File / Edit holds the AI connection. Installer closes running copies first. Welds-off cut edge shaded round.

## Next (session 33), in order

1. Installed copy: validator, then the real Claude for desktop job (above).
2. Reference single fold: run the 600 × 300 rectangle at gentler pressure (40, 55) via the CLI and compare; if folds break up, it's just how hard the piece is blown.
3. Guy judges Fast Rev B and the weld styles with Steve; when picked, the chosen one becomes the default (old ones stay selectable).
4. Known: a tall fold stands up beside a flat weld loop (Fast B and Steel); faint dotted line along the top of the cut edge on coloured finishes; clamps / flats on Reference / Symmetric / Geometric not built.
5. From before: AI-connection ideas (progress notifications, outputSchema, batch queue inside Simflate, Reference with progress), Mac later.

Working method (Guy, session 32): changes go into his open dev window (`npm run app` = desktop shortcut) so he sees them live; installers only for release tests. Discuss look changes before making them.

**Simflate** lives in this folder (`Sheet Metal Inflation Simulator v2`,
branch `v2-thickness`, port 1430, window "Simflate"). v1 (BlownSim) is
untouched in the sibling folder (branch `main`, tag `v1-character`). Push to
`origin v2-thickness`. Guy opens the app with the desktop shortcut
**Simflate** (runs `Start BlownSim v2.cmd` = `npm run app` = tauri dev).
Guy's reference photos: v1 folder `Refrence images/`.

## Where we are

**Session 28:** features for the next release (Steve's quick wins, `Simflate - Suggested features Rev H.docx`, untracked, leave out of git). Built and pushed: Weight readout, Split risk look with alert dot, plates on Reference / Symmetric, solver Rev A / Rev B plumbing, Steel Rev B (plates in its energy). Studies (tuning log): Fast's thickness gap is fold formation, not calibration; Fast's plate edge matches Reference, Steel's doesn't. No installer built (Guy: keep developing; 1.1.3 still parked). GitHub: installers kept locally, private repo at 0 MB of build downloads.

**Steve** has tried the first version and wants the quick wins; no time for bug reports or tests: keep adding features, don't plan around tests.

**Session 27 state:** features are being added to 1.1.3 (Guy: keep developing, no installer for now). Committed and pushed since the parked 1.1.3 build: touching Illustrator outlines pass the weld check, red rings mark problems, hairlines fixed, X fine on Steel, faster fillet, analysis looks toggle off, Iridescent Colour shift, .ai opening. See BUILD_LOG session 27. **The parked installer below doesn't have these:** rebuild both installers when 1.1.3 is finished.

**Session 26 state:** 1.1.3 is committed and pushed (193c603): universal Mac engine (fork commit 4e4233a, run 41345080291), so Reference / Symmetric now run on Intel Macs. Published to the public copy (Guy's OK; da3ba22) and the Mac installer is built, never opened or run. No Windows installer needed: its engine and behaviour are unchanged. The share folder and the client still have 1.1.2. Client's Mac: M1 2024 (Guy), macOS version not known yet.

Version **1.1.2** (Simflate v1.12; package.json; not tagged). Everything is
committed and pushed. Share folder `D:\Gaia\Projects\Stephen Newby\Simflate 1.1 installers\`:
`Windows\Simflate_1.1.2_x64-setup.exe` (built here, commit c59cf99) and
`Mac\Simflate_1.1.2_universal.dmg` (public-copy build of c59cf99) plus the
install notes (Mac note updated for Reference). **Both sent to the client
2026-11-01.** Specified geometric was not tried on the real MacBook (checked
in WebKit in session 23); ask Guy / the client if it behaves.

**Reference on the Mac works on Apple silicon** (M1–M4): our OpenCourant
build (fork commit 84a0325) is packed in `vendor/opencourant-mac/` and
bundled; results match Windows (test model identical to every printed digit;
Guy's 500 × 300 rectangle 192.3 mm on both; Symmetric within 0.001 mm).
In **1.1.2 Intel Macs** show Reference / Symmetric as "(not on this Mac yet)"; 1.1.3 offers them.

**SSH to the MacBook runs with no prompt on that Mac** and its user normally sees nothing: check with Guy first if someone may be using it (session 26). **Guy's MacBook (test Mac):** MacBook Air M2, 8 GB, macOS 14.6.1 (can't be
updated, user `moe` not admin, no Homebrew).
`ssh -i ~/.ssh/simflate_mac moe@100.93.253.97` (Tailscale
`delaneys-macbook-air-2`). **It sleeps after 1 minute idle** and drops off
Tailscale: keep it awake with `nohup caffeinate -i -t 10800 &` over SSH.
Simflate 1.1.2 installed in /Applications and approved (Open Anyway).
`~/simflate-build/`: `oc/` fork clone (old), `b12/`, `t112/` (test copy of
the app, quarantine test), `symrun/` (Symmetric test), conda envs, Rust,
Command Line Tools (clang works). **Running anything quarantined there pops
Apple's warning on Guy's screen** — clear the mark first or warn him.

**Money rule (Guy):** no paid GitHub, no paid signing, no paid tools. Build
Windows locally; Mac on the public copy `guyarmstrong/simflate`
(`node scripts/publish-public.mjs`, then `gh workflow run build.yml -R
guyarmstrong/simflate --ref main`; gitleaks on a `git archive` export first —
the one hit in `ui/src/io/recent.ts` is a localStorage key name).

## Next session — in this order

**Session 31 (done, pushed): AI connection (MCP), Rev H feature 8 first slice.** About & diagnostics → AI connection switch; server on 127.0.0.1:47830 inside the desktop app; 34 tools (BUILD_LOG session 31; how to use: HOW_TO_TEST "New in session 31"). Claude Code is connected at user scope (`claude mcp list` → simflate ✓ when the app is open with the switch on).

**What works (checked on a second desktop copy, Guy's window untouched):** drawing, line types, clamps / holes / flat loops, settings, inflate-and-wait on Fast and Steel, results and heights inside a shape, pictures of board and 3D, save / open projects by path, forms, real drag and drop in the Shapes tree, SVG folder batch (import → inflate → form → .simflate beside each), OBJ / STL export, headless Claude Code calling the tools.

**After Guy's first test report (same session):** web pages refused, arguments checked, waits ≤ 45 s with progress and an early "steady" finish, settings change without re-running, sweep tool, JPEG pictures, tool annotations, `Simflate --mcp-stdio` (BUILD_LOG session 31 "Then (Guy)").

**Validation (Windows first, Mac later: Guy):** `python scripts/mcp-validate.py [--steel]` = 18 checks; 18 / 18 on the release program. Installer for this build: `D:\Gaia\Projects\Stephen Newby\Simflate pending test\Windows\` (not yet installed: needs Guy's admin approval). Claude for desktop config written; to check after install + Claude restart.

**Since (same session):** Illustrator-style board grouping; Steel Rev A fixed for clamp areas (now = Rev B there; plain plates unchanged); who-is-driving switch in the top bar (AI in a circle | pause sign); validator 21 / 21 on the release program (Steel A and B: ring 9.06…10 / −10…−9.19, 61.3 mm, 2.29 L). Final installer in `D:\Gaia\Projects\Stephen Newby\Simflate pending test\Windows\` (AI connection test build): Guy installs it, then `python scripts/mcp-validate.py --steel`.

**Next session (32): refine the AI connection, then the weld look.** Connector items, roughly in order:
1. Install the final build; run the validator on the installed copy; try Claude for desktop on a real job (it has only answered "what's on the board" so far), e.g. a folder of panels inflated and saved.
2. Things noticed: the AI's Pause doesn't stop a run already going (by design, Stop is the person's); Steel Rev B (and now Rev A on clamps) throws a tall fold beside a flat weld loop; testing tools (`ui_click`, `ui_drag_row`, `ui_board_click`) only with `SIMFLATE_MCP_DEBUG=1`, and synthetic board clicks were unreliable.
3. Ideas from the first test report not done: MCP progress notifications (we poll instead), outputSchema per tool, a batch queue inside Simflate (run a folder unattended, tell the AI when done: Rev H feature 8's Gherkin example), Reference runs with progress through the AI.
4. Mac: later (Guy).

**Next chat (Guy): the weld look.** Decided: **smooth bump shading + gentler ripples only; no colour changes; not destructive** (today's weld stays selectable beside the new one, default unchanged until Guy says). Decisions, cause analysis, code pointers and Guy's 5 reference screenshots: `docs/private/weld-look-2026-11-17/` (README.md). Paste-ready start: `docs/NEXT_SESSION_PROMPT.md`.

**Untested:** the newest installed copy (Guy installs, then `python scripts/mcp-validate.py --steel`); Claude for desktop through `--mcp-stdio` (needs the install and a Claude restart); the AI connection row's look in About & diagnostics (built, type-checked, not seen); Reference / Symmetric through the tools (they should work but take minutes per call); the installed (release) build; a Mac.

**Found by the test, open:** **Steel Rev A crumples the clamp-ring piece on the desktop** (ring breached to +25 mm, split red) where session 30 saw it hold in the browser; Rev B holds. Same settings JSON, so suspect the native multi-core build of Steel Rev A with clamps (compare CLI / WebAssembly on the same piece). Steel Rev B and Fast both throw up a tall fold beside a flat weld loop.

**Next session (32) starts with:** the Steel Rev A desktop crumple above; then more of feature 8 as Guy wants: a batch tool inside Simflate (queue a folder, run unattended, message when done), Reference runs that report progress, height rules across many panels (the Gherkin example in Rev H), a window picture of the whole app, shape editing by points. An API key / assistant panel inside the app is a later, separate step.

**Session 30 (done, pushed):** Draft reworked with Guy (BUILD_LOG session 30): Shapes tree with a layer per line type (layer and line eyes = view only, drag and drop between layers, per-layer columns Inflate / Top / Bot / Hole as faint-or-lit ticks, headings dim only when collapsed); colours weld red, top clamp orange, bottom yellow (both dashed), errors as a red ring + "!" with zoom-to; grey = material, light red = weld loops kept flat only; Shape builder fades other lines; names follow proportions (Square, Circle, Hexagon …); Weld check as status + two columns. Clamps: areas on a plate join, Hole is explicit, one Gap centred on the weld (0 = flat), R capped at half the plate's widest part. 3D: drawing as in Draft before inflating, faded start outline after; shaped plates drawn from the solver's depth rule.

**End-of-session check (30):** 46 Rust tests + type check; in the browser: project save / reload keeps hidden, hole, built, flat, gap; clamp ring with a hole and Gap 20 holds the ring at exactly ±10 mm on Fast, Steel Rev A and Rev B while the hole and frame rise freely; a form with shaped plates saves and reopens; undo after an eye toggle.

**Not tested (can't from here):** the desktop app itself (only the browser build), a real mouse drag in the tree (checked with script drag events), a Mac; SVG / DXF export of clamp holes to other programs (the hole flag only survives Simflate's own copy inside the SVG; DXF puts holes on the clamp layers); whether clamp-gap results match a real piece. Steel Rev B on the test ring at P 90 looked crumpled round the hole: worth a look when judging A v B.

**Session 31 was planned as:** the first slice of Rev H feature 8 (AI-driven workflow): an MCP server inside the desktop app, local only, with a switch to turn it on. First tools: read state, set drawing (shapes, line types, clamps, holes, eyes; `move_shape(id, layer, before)` = the tree's drag), set settings, inflate and wait, read results (height, volume, on plates, split risk), picture of the board or 3D view, save project / form. Then connect Claude Code to it and run a full test on the real desktop app, including the tree's drag (fired inside the app's own window). Guy agreed (session 30). Not covered by it: Windows file dialogs, the installer, real trackpad / mouse feel: Guy checks those by hand. An API key (the app calling an AI, e.g. an assistant panel) is a later, separate step.

Open from session 30:
- Guy judges Steel Rev A v Rev B (still open).
- Export: a "Clamp hole" layer in SVG / DXF so holes survive other programs.
- Clamp edges on Medium: local mesh refinement (unchanged).
- Flats and clamps on Reference / Symmetric (unchanged).

**Session 29 (done, pushed):** Steel Rev B flat-face fix; Draft line types (Clamp Top / Bottom / Both, Don't inflate inside, options row, type column, resizable list); flat regions and clamp-shaped plates on Fast and Steel. BUILD_LOG session 29. For Guy to try in the app: a frame with a centre Clamp (Both) and Clamp plates on; a weld loop with Don't inflate; a round piece with a top ring clamp (two loops) for a bowl. Use **Final** mesh for clean clamp edges (Medium is wavy at R 10).

Open from session 29, roughly in order:
- Guy judges Steel Rev A v Rev B (plates) in the app; if B, it becomes Steel.
- Clamp edges on Medium: refine the mesh locally near clamp edges (the fillet is narrower than the mesh spacing).
- ~~Draw shaped plates in the 3D view~~ (done session 30).
- Wall mirror and bowl rise little at pressure 90 (bottom sheet held flat, top sheet must stretch): check against a real piece / Guy's expectation.
- Flats and clamps on Reference / Symmetric (OpenCourant rigid walls are planes; shaped clamps need a rigid mesh); clamp holes are now explicit (session 30).
- Glass / mirror parts in flat regions or clamp areas (F2 #3, F8).

Before session 29:

1. **Steel Rev B (plates) for Guy to judge:** measured at session end: edge 6° v Reference 5° (Rev A 174°, a drum), side folds kept, 116 s v 260 s (tuning log). Guy compares Rev A / Rev B in the app; if he prefers B, it becomes Steel and Rev A goes. Session 29, example form 2 (tuning log): Rev B's edge matches Reference at 0.18 and 1 mm (Rev A folds over, 179°), but **Rev B's flat face is too small** (7 % v 29 % at 1 mm, 20 % v 39 % at 0.18, 33 % v 43 % on the square). Fix next: stiffer plate term or a settle check that waits for contact to stop growing.
2. **Plates on Reference in the app:** only the CLI path is checked. Try Reference with plates on in Guy's app (Workshop shows just the plates row there).
3. **Spring-back (F22), Guy's version:** after plates and pressure come off, the edge kink relaxes a little, the face stays flat. Fast keeps fold set angles apart from elastic bend, so a release step (plates off, pressure 0, settle) gives it; Reference can unload at the end. A release choice: Held / Released.
4. **Fast Rev B: folds** (the real cause of thin settings): Fast at 1 mm has half Reference's folds; folds can't start narrow (bending floor tied to mesh size) and hinges yield at once. Try a lower floor with a finer seam mesh, or a hinge that yields through the thickness; compare with `runs/cmp-ref-*` (tuning log table), timed. 304 hardening alone made folds fewer: dropped.
5. Other quick wins (Steve's list): Flat regions, glass and mirror (#2), Blended weld look (#6), Clamp area (#3). Ask Guy the order.
6. From before: 1.1.3 test on a Mac (parked, `HOW_TO_TEST.md` "To test later"), licence files, older macOS question, upstream offer.

**Requirements:** `docs/private/BUILD_REQUIREMENTS.md` (F1 and F23 marked built, session-28 direction added; backup `docs/private/backups/BUILD_REQUIREMENTS-2026-11-17.md`).

## Mac engine — how it's made

- Fork `guyarmstrong/opencourant-mac`, branch `macos`; local clone
  `D:\Gaia\Projects\Stephen Newby\opencourant-mac` (remote `fork`, sparse
  checkout; `MSYS_NO_PATHCONV=1` for `git sparse-checkout add`; some files are
  CRLF in the working copy — edit with scripts that keep line endings).
- Workflow `.github/workflows/macos_build.yml`: matrix arm64 (macos-15) +
  x86_64 (macos-15-intel), cached build folders (key: tools + deployment
  target), `build_all.sh` → `bundle_deps.sh` → minos list → "Package for
  Simflate" → test model (must print NORMAL TERMINATION) → artifacts
  `simflate-opencourant-macos-<chip>`; job `universal` lipos both. A cached
  build with a small change takes ~1 min; a full one ~16 min (arm).
- Into Simflate: `gh run download <run> -R guyarmstrong/opencourant-mac -n
  simflate-opencourant-macos-<chip>`, then `node scripts/opencourant.mjs pack
  --mac <folder>`, update `vendor/opencourant-mac/SOURCE.md` (commit, run) and
  the Diagnostics label (`ui/src/ui/Diagnostics.tsx` OC_RELEASE), version
  bump, publish, build.

## Resume in 60 seconds

1. Read `CLAUDE.md`, this file, the session 24 entry of `docs/BUILD_LOG.md`,
   DECISIONS → "Session 23" / "Session 24". `docs/VERSIONS.md` = versions and releases.
2. Bash PATH: `export PATH="/c/Users/guyke/AppData/Roaming/nvm/v22.20.0:/c/Users/guyke/.cargo/bin:$PATH"`
3. `npm test` (40 Rust tests incl. blown-dwg + type check); `cargo test -p
   blown-ref` (2). **`npm run wasm` after any Rust change in crates/.** Mac
   Rust: `CARGO_TARGET_DIR=target/check-mac cargo check --target aarch64-apple-darwin -p blown-ref`.
4. **Guy's app is `tauri dev` and opens his real project.** Edits under
   `crates/` or `src-tauri/` rebuild and restart his window; `ui/`
   hot-reloads. Own checks: `CARGO_TARGET_DIR=target/check-native`.
5. **UI tests without touching Guy's work:** `npx vite --config
   scripts/vite-isolated.config.mjs --strictPort` (port 1499) + puppeteer-core
   (`…/9f0521ec-…/scratchpad/node_modules/puppeteer-core`, Chrome headless,
   own `userDataDir`), or Playwright (WebKit = Safari's engine, `channel:
   'chrome'`) in `…/31e8a6bd-…/scratchpad/wk`. The preview answers on
   `localhost`, not 127.0.0.1. `window.__app` is the store in dev. Stop it by
   killing the node processes whose command line has `vite-isolated`.
6. **Reference from the CLI** (the command must contain the OpenCourant
   path): `target/release/blown-cli.exe ref-run runs/leafm-mesh --root .
   --oc C:/Users/guyke/OpenCourant/OpenCourant --name x [--t 0.19 --height 40]
   [--prepare]`; results in `ref/<name>/` (model.k, last frame). One at a
   time. Last runs of the app: `%LOCALAPPDATA%\app.blownsim.v2\reference\run-*`
   (Windows), `~/Library/Application Support/app.blownsim.v2/reference/` (Mac);
   a new run clears them. Frames → shape: `anim_to_vtk_win64.exe modelA0NN`
   reads Mac frames too.

## State

| Area | State |
|---|---|
| Version | 1.1.3 (Simflate v1.13; 1.1.2 is the last shipped), App ID `app.blownsim.v2`. Windows installer perMachine + firewall hooks (`src-tauri/windows/hooks.nsh`); Mac ad-hoc signed, universal app. |
| Reference | Windows: OpenCourant latest-20261011, 4 MPI copies, "Simflate Reference engine.exe". Mac: our build, universal; one engine, 1 thread on Intel and small models, otherwise half the cores; offered only when the engine has this chip's code (`for_this_chip`); quarantine cleared on first use. Prepared ahead and remembered (`reference-prepared`). |
| Mac | Icon without tile, NSPasteboard clipboard, ⌘ in messages, Reference / Symmetric on Apple silicon. Display engine (WebKit) checked identical to Chrome. |
| Import | DXF, DWG, SVG, .ai, Illustrator / Word paste. Outlines that touch are tidied in `buildPieces` (`model/heal.ts`, 0.1 mm), for every route. Problems carry a place, shown as a red ring. |
| Forms | Nine example forms on a fresh install; Recent keeps 30. Reference / Symmetric examples restore as such on an Apple-silicon Mac (Guy checked). |
| Defaults | Seam stiffness 50, Edge ripples 0 (older forms keep 0 / 50). Height view from the seam. |
| Session 28 | Weight readout (bottom bar, Weld check); Split risk look + alert dot; plates on Reference / Symmetric; drop-down lists Steel · Rev A / Rev B (plates). |
| Draft board, solvers, materials, export | As session 20 (Pebble / star, Export outline, Ctrl+C, reproducible re-runs; Fast, Steel, Reference, Symmetric, Specified geometric; KeyShot GLB / OBJ, DAE, STEP, STL, PNG). |

## Open questions for Guy

- Client's Mac is an M1 2024 (Guy). Which macOS? Below 14 changes next step 3. Any Intel Macs still in use?
- Real Illustrator on a Mac: does paste work as tested (SVG code setting)? Does a .ai open there?
- Offer the OpenCourant fixes upstream under his name?
- Fast speed-up: OK for volume sums to change results very slightly (not
  visibly) if that's needed for the bigger gain?
- From before: Ctrl+C → Illustrator paste OK (Windows)? Double start-up screen
  seen again? Fold over amount; Min bend default; Steve's patterns.

## Known issues

- Steel Rev A's plates make a drum with steep walls; Rev B fixes it (matches Reference, tuning log) but Guy hasn't compared them in the app yet.
- Fast needs very thin sheet for folds (half Reference's folds at 1 mm); thin sheet then makes a sharp plate edge, as real thin sheet would.

- The hairline fix hasn't been tried in a KeyShot bake (same weld distance, so it should carry over).
- .ai needs "Create PDF Compatible File" (the default), otherwise Simflate says to re-save or paste. It has no size-switch button like a paste: size follows Edit → Illustrator pastes.
- Old folders in `runs/` are from earlier sessions: left for Guy to decide.
- Intel Macs (from 1.1.3): Reference / Symmetric run on one thread, never tried on a real Intel Mac.
- 1.1.2 Macs still have the unset-count bug (read as 0 on an M1 in CI, harmless so far); 1.1.3 removes it.
- Mac engine dylibs need macOS 14 / 15 per Homebrew (run on 14.6); older macOS untested.
- Test laptop (Trend Micro Apex One): the Windows starter is held ~50 s each
  time it runs; preparing ahead hides it once the piece has been on Reference
  a few seconds or was run before. IT won't add an exclusion.
- GitHub tag `v1.1.0` build failed (no free minutes) — don't rerun.
- DWG import: desktop only; DWG export not offered (DXF opens in AutoCAD).
- From before: Pebble / star 4 of 960 extreme combinations cross themselves
  (weld check flags them); Specified geometric note past ~½ the narrowest
  width; patterns shading only; STEP has no thickness; Illustrator opens DXFs
  2.83× small; dev launcher shows a console window; GitHub warns about the
  OpenCourant pieces (90 / 75 MB).
